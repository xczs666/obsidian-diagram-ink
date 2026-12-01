import { svgText } from './svg-text';
import { contexts } from './source-context';
export { xmlText, svgText } from './svg-text';
export { contexts, locateDiagram, draftKey } from './source-context';

import { type LabelField, type TextTarget, type RenderBaseline, type ProbeResult } from './domain';
export type { LabelField, TextTarget, RenderBaseline, ProbeResult } from './domain';
type Unit = { from: number; to: number };

// Retain source offsets for visible characters. Formatting tokens are never
// written back from SVG, and untouched delimiters survive a text replacement.
function projection(raw: string, mode: LabelField['mode']): { value: string; units: Unit[] } {
  let value = ''; const units: Unit[] = [];
  for (let i = 0; i < raw.length;) {
    const start = i;
    if (mode !== 'json') {
      const format = /^(?:<\/?(?:b|i|u|s|w|plain|color|back|size|font|sup|sub|strike)(?::[^>]*)?>|\*\*|__|~~|\/\/)/i.exec(raw.slice(i));
      if (format) { i += format[0].length; continue; }
    }
    let char = raw[i++];
    if (char === '\\' && i < raw.length) {
      const next = raw[i];
      if (next === 'n' || next === 'r' || next === 't' || next === '"' || next === '\\') { i++; char = ({ n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' } as Record<string, string>)[next]; }
      else if (mode === 'json' && /^u[\da-f]{4}/i.test(raw.slice(i))) { char = String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16)); i += 5; }
    }
    value += char; units.push({ from: start, to: i });
  }
  return { value, units };
}
function encode(value: string, field: LabelField): string {
  if (field.mode === 'json') return JSON.stringify(value).slice(1, -1);
  let result = value.replace(/\\/g, '\\\\');
  if (field.mode === 'quoted') result = result.replace(/"/g, '\\"');
  return field.multiline ? result : result.replace(/\r?\n/g, '\\n');
}
export function labelReplacement(field: LabelField, value: string): string {
  if (value === field.value) return field.raw;
  const p = projection(field.raw, field.mode);
  let start = 0, end = p.value.length, tail = value.length;
  while (start < end && start < tail && p.value[start] === value[start]) start++;
  while (end > start && tail > start && p.value[end - 1] === value[tail - 1]) { end--; tail--; }
  const insertAt = p.units[start]?.from ?? p.units.at(-1)?.to ?? 0;
  const removed = new Set<number>();
  const insertions = new Map<number, string>();
  const replacement = value.slice(start, tail), units = p.units.slice(start, end);
  if (!units.length) insertions.set(insertAt, encode(replacement, field));
  for (let j = 0; j < units.length; j++) {
    const unit = units[j];
    // Preserve formatting boundaries between the replaced characters. In
    // particular, equal-length probes must not move a bold/color end marker
    // across a later unformatted line of the same display field.
    const a = Math.floor(j * replacement.length / units.length), b = Math.floor((j + 1) * replacement.length / units.length);
    insertions.set(unit.from, encode(replacement.slice(a, b), field));
    for (let i = unit.from; i < unit.to; i++) removed.add(i);
  }
  let raw = '';
  for (let i = 0; i <= field.raw.length; i++) {
    raw += insertions.get(i) ?? '';
    if (i < field.raw.length && !removed.has(i)) raw += field.raw[i];
  }
  return raw;
}

function displayValue(field: LabelField, value = field.value): string {
  return field.decoration === 'brackets' ? `[${value}]` : value;
}

function allowedLines(code: string): Set<number> {
  const allowed = new Set<number>(); let macro = false; let offset = 0;
  for (const line of code.split('\n')) {
    if (/^\s*!(?:startsub|function|procedure|definelong)\b/i.test(line)) macro = true;
    if (!macro && !/^\s*(?:!|@|skinparam\b|style\b|hide\b|show\b|scale\b|autonumber\b|'|\/')/i.test(line)) allowed.add(offset);
    if (/^\s*!(?:endsub|endfunction|endprocedure|enddefinelong)\b/i.test(line)) macro = false;
    offset += line.length + 1;
  }
  return allowed;
}

/** Candidates are hypotheses only. Two successful renderer probes must bind a
 * concrete range to the selected SVG text; source order is never an identity. */
export function labelFields(code: string, selected?: string): LabelField[] {
  const fields: LabelField[] = []; const allowed = allowedLines(code);
  const add = (from: number, to: number, mode: LabelField['mode'] = 'plain', decoration?: LabelField['decoration']) => {
    if (mode === 'plain') {
      while (from < to && /[ \t]/.test(code[from])) from++;
      while (to > from && /[ \t\r]/.test(code[to - 1])) to--;
    }
    const line = code.lastIndexOf('\n', from - 1) + 1;
    if (from >= to || !allowed.has(line) || fields.some(f => f.from === from && f.to === to)) return;
    const raw = code.slice(from, to), value = projection(raw, mode).value;
    const field: LabelField = { from, to, raw, value, mode, multiline: raw.includes('\n'), ...(decoration ? { decoration } : {}) };
    if (selected !== undefined && !displayValue(field).includes(selected)) return;
    fields.push(field);
  };
  // Sequence fragments decorate their condition with brackets in SVG. Keep
  // that generated display separate from the writable source and color tokens.
  // These remain hypotheses: both renderer probes must confirm the binding.
  for (const m of code.matchAll(/^([ \t]*(?:&[ \t]*)?(opt|alt|loop|par|par2|break|critical|else|also|group|partition)\b(?:#\w+)?(?:[ \t]+#\w+)?[ \t]+)([^\n]*)/gmi)) {
    const from = m.index! + m[1].length, value = m[3];
    const group = m[2].toLowerCase() === 'group';
    const secondary = group ? /^(.*\[\[.*\]\].*?|.*?)\[(.*)\][ \t\r]*$/.exec(value) : null;
    if (secondary) {
      add(from, from + secondary[1].length);
      add(from + secondary[1].length + 1, from + secondary[1].length + 1 + secondary[2].length, 'plain', 'brackets');
    } else add(from, from + value.length, 'plain', group ? undefined : 'brackets');
  }
  const json = /^\s*@startjson\b/m.test(code);
  for (const m of code.matchAll(/"(?:\\[\s\S]|[^"\\])*"/g)) add(m.index! + 1, m.index! + m[0].length - 1, json ? 'json' : 'quoted');
  for (const m of code.matchAll(/\[(?:\\[^\n]|[^\]\\\n])*\]|\((?:\\[^\n]|[^)\\\n])*\)/g)) add(m.index! + 1, m.index! + m[0].length - 1);
  for (const m of code.matchAll(/^[ \t]*:([\s\S]*?);[ \t]*(?:\n|$)/gm)) add(m.index! + m[0].indexOf(':') + 1, m.index! + m[0].lastIndexOf(';'));
  for (const m of code.matchAll(/^[ \t]*(?:note|rnote|hnote|title|legend|header|footer)\b[^\n]*\n([\s\S]*?)\n[ \t]*end\s*(?:note|rnote|hnote|title|legend|header|footer)\b/gm)) {
    const from = m.index! + m[0].indexOf('\n') + 1; add(from, from + m[1].length);
  }
  for (const m of code.matchAll(/^[ \t]*(?:abstract\s+)?(?:class|object|enum|interface|entity|annotation|struct|record|protocol)\b[^\n{]*(?:\n\s*)?\{([^{}]*?)^[ \t]*\}/gm)) {
    let from = m.index! + m[0].indexOf('{') + 1;
    for (const line of m[1].split('\n')) {
      const member = /^[ \t]*[+#~\-]?[ \t]*(.+)$/.exec(line);
      if (member) add(from + line.indexOf(member[1]), from + line.length);
      from += line.length + 1;
    }
  }
  let offset = 0;
  for (const line of code.split('\n')) {
    if (allowed.has(offset)) {
      const quoteRanges = fields.filter(f => f.mode !== 'plain' && f.from >= offset && f.to <= offset + line.length);
      if (/^\s*@startcreole\b/m.test(code)) add(offset, offset + line.length);
      // The suffix of a PlantUML statement is a common display field (message,
      // member, edge, YAML value). Probing rejects colons that are syntax/data.
      for (let i = 0; i < line.length; i++) if (line[i] === ':' && !quoteRanges.some(f => offset + i >= f.from - 1 && offset + i <= f.to)) {
        let to = offset + line.length; if (code[to - 1] === ';') to--;
        add(offset + i + 1, to); break;
      }
      const tree = /^\s*(?:[*+\-]+|[LR]+)[ \t]+(.+)$/.exec(line);
      if (tree) add(offset + line.indexOf(tree[1]), offset + line.length);
      const heading = /^\s*(?:title|caption|header|footer|legend(?:\s+(?:left|right|center))?)\s+(.+)$/i.exec(line);
      if (heading) add(offset + line.indexOf(heading[1]), offset + line.length);
      if (selected) for (let at = line.indexOf(selected); at >= 0; at = line.indexOf(selected, at + 1)) {
        const word = /[\p{L}\p{N}_]/u;
        if ((at && word.test(line[at - 1]) && word.test(selected[0])) || (at + selected.length < line.length && word.test(line[at + selected.length]) && word.test(selected.at(-1)!))) continue;
        if (!quoteRanges.some(f => offset + at >= f.from && offset + at + selected.length <= f.to)) add(offset + at, offset + at + selected.length);
      }
    }
    offset += line.length + 1;
  }
  // A full field wins over a contained fragment after both have been verified.
  return fields.sort((a, b) => (b.to - b.from) - (a.to - a.from));
}
function scopeIdentity(code: string, field: LabelField): string {
  for (const m of code.matchAll(/^[ \t]*(?:abstract\s+)?(class|object|enum|interface|entity|annotation|struct|record|protocol)\b([^\n{]*)(?:\n\s*)?\{([^{}]*?)^[ \t]*\}/gm)) {
    const start = m.index! + m[0].indexOf('{') + 1, end = m.index! + m[0].lastIndexOf('}');
    if (field.from >= start && field.to <= end) {
      const id = /\bas\s+([\w.$]+)/.exec(m[2])?.[1] ?? m[2].trim();
      return `${m[1]}:${id}`;
    }
  }
  return '';
}
function marker(value: string, seed: number): string {
  let i = 0; const alphabet = 'QZXVJK';
  return value.replace(/[^\s()]/g, c => { let next = alphabet[(i++ + seed) % alphabet.length]; if (next === c) next = 'R'; return next; });
}

export async function bindSvgField(baseline: RenderBaseline, field: LabelField, render: (code: string) => Promise<ProbeResult>, selectedIndex?: number): Promise<number[]> {
  const base = svgText(baseline.svg); let indices: number[] = [];
  for (const seed of [0, 3]) {
    const value = marker(field.value, seed), raw = labelReplacement(field, value);
    const probe = await render(baseline.code.slice(0, field.from) + raw + baseline.code.slice(field.to));
    const result = svgText(probe.svg);
    if (probe.environment !== baseline.environment || result.topology !== base.topology || result.texts.length !== base.texts.length) throw new Error('文字替换改变了图表结构');
    const changes = base.texts.flatMap((text, i) => text === result.texts[i] ? [] : [i]);
    if (selectedIndex !== undefined && !changes.includes(selectedIndex)) throw new Error('该字段不对应所选文字');
    if (!changes.length || changes.some(i => !displayValue(field).includes(base.texts[i]) || !displayValue(field, value).includes(result.texts[i])) || indices.length && indices.join(',') !== changes.join(',')) throw new Error('文字来源无法可靠验证');
    indices = changes;
  }
  return indices;
}

export async function mapSvgText(baseline: RenderBaseline, index: number, render: (code: string) => Promise<ProbeResult>): Promise<TextTarget> {
  if (/^\s*@startflow\b/m.test(baseline.code)) throw new Error('原生 PlantUML 的特殊 @startflow 输出顺序不稳定，无法可靠确认文字来源，请在源码中修改');
  const base = svgText(baseline.svg); const selected = base.texts[index];
  if (!selected?.trim()) throw new Error('这段文字没有可编辑的源码字段');
  const current = await render(baseline.code);
  if (current.environment !== baseline.environment || current.svg !== baseline.svg) throw new Error('图表来源或本地依赖已变化，请刷新图表后重试');
  const candidates = labelFields(baseline.code, selected);
  if (candidates.length > 64) throw new Error('同名文字过多，无法可靠确定来源');
  const matches: TextTarget[] = [];
  for (const field of candidates) {
    // Candidates are largest-first. A contained fragment cannot supersede an
    // already verified complete field, while unrelated overlaps still probe.
    if (matches.some(other => other.from <= field.from && other.to >= field.to)) continue;
    try { const indices = await bindSvgField(baseline, field, render, index); matches.push({ ...field, indices, ...contexts(baseline.code, field) }); } catch { /* A rejected hypothesis is never used to write. */ }
  }
  const full = matches.filter(f => !matches.some(other => other !== f && other.from <= f.from && other.to >= f.to));
  if (!full.length && /^(?:opt|alt|loop|par|par2|break|critical|else|also|group|partition)$/i.test(selected)
    && candidates.some(f => f.value === selected && /^[ \t]*(?:&[ \t]*)?$/.test(baseline.code.slice(baseline.code.lastIndexOf('\n', f.from - 1) + 1, f.from)))) throw new Error(`“${selected}” 是图表结构关键字，请在源码中修改`);
  if (full.length !== 1) throw new Error(full.length ? '这段文字对应多个源码位置，无法唯一确定' : '无法确认这段文字的独立来源；它可能来自宏、外部文件、引用标识或自动生成内容');
  return full[0];
}

/** Syntax can remain valid even when pasted punctuation introduces a new node.
 * Verify the proposed field still affects text only before touching Markdown. */
export async function validateTextChange(baseline: RenderBaseline, target: TextTarget, field: LabelField, code: string, value: string, render: (code: string) => Promise<ProbeResult>): Promise<RenderBaseline> {
  const current = code === baseline.code ? baseline : { ...baseline, code, ...await render(code) };
  if (current.environment !== baseline.environment) throw new Error('渲染依赖已变化，请刷新后确认；草稿已保留');
  const indices = code === baseline.code ? target.indices : await bindSvgField(current, field, render);
  const raw = labelReplacement(field, value), proposed = code.slice(0, field.from) + raw + code.slice(field.to);
  const result = await render(proposed);
  const changed: RenderBaseline = { ...current, ...result, code: proposed };
  const nextIndices = value === '' ? [] : await bindSvgField(changed, { ...field, to: field.from + raw.length, raw, value }, render);
  const shape = (svg: string) => svgText(svg.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, '')).topology;
  const others = (svg: string, editable: number[]) => svgText(svg).texts.filter((_, i) => !editable.includes(i));
  if (result.environment !== baseline.environment || shape(current.svg) !== shape(result.svg) || JSON.stringify(others(current.svg, indices)) !== JSON.stringify(others(result.svg, nextIndices))) throw new Error('输入改变了图表结构或其他文字，无法作为独立文字提交；草稿已保留，请在源码中处理');
  return changed;
}

export function relocateTarget(code: string, baseline: RenderBaseline, target: TextTarget): LabelField {
  if (code === baseline.code) return target;
  const scope = scopeIdentity(baseline.code, target);
  const found = labelFields(code, target.value).filter(f => f.raw === target.raw && f.mode === target.mode && scopeIdentity(code,f) === scope);
  const identityFields = (source: string) => labelFields(source).filter(f=>{const c=contexts(source,f);return f.mode===target.mode && c.before===target.before && c.after===target.after && scopeIdentity(source,f)===scope;});
  if (!scope && identityFields(code).length < identityFields(baseline.code).length) throw new Error('图表中同类字段已删除，无法唯一确认原文字；草稿已保留');
  // Unchanged prefix/suffix regions provide an exact offset mapping even when
  // an independent edit changes an otherwise identical neighboring label.
  // Overlapping alignments after deletion are ambiguous and cannot identify a
  // surviving duplicate: never choose one by its ordinal or remaining count.
  const old = baseline.code;
  let prefix = 0, suffix = 0;
  while (prefix < old.length && prefix < code.length && old[prefix] === code[prefix]) prefix++;
  while (suffix < old.length && suffix < code.length && old[old.length - 1 - suffix] === code[code.length - 1 - suffix]) suffix++;
  const offsets = new Set<number>();
  if (target.to <= prefix) offsets.add(target.from);
  if (target.from >= old.length - suffix) offsets.add(target.from + code.length - old.length);
  if (offsets.size === 1) {
    const from = [...offsets][0], to = from + target.raw.length;
    const overlap = old.length !== code.length && Math.max(from, code.length - suffix) < Math.min(to, prefix);
    const mapped = found.filter(f => f.from === from && f.to === to);
    if (!overlap && mapped.length === 1) return mapped[0];
  }
  const exact = found.filter(f => { const c = contexts(code, f); return c.before === target.before && c.after === target.after; });
  const originalPeers = labelFields(baseline.code, target.value).filter(f => { const c = contexts(baseline.code, f); return f.raw === target.raw && f.mode === target.mode && scopeIdentity(baseline.code,f) === scope && c.before === target.before && c.after === target.after; });
  if (exact.length === 1 && originalPeers.length === 1) {
    // A globally unique value alone is not an identity: deleting one message
    // must not redirect its draft to another message renamed to the same text.
    if (scope || /[\p{L}\p{N}_]/u.test(target.before+target.after) && identityFields(baseline.code).length===1 && identityFields(code).length===1) return exact[0];
  }
  if (exact.length > 0 && exact.length === originalPeers.length) {
    const previousUnique = originalPeers.filter(f => contexts(baseline.code, f).previous === target.previous).length === 1;
    const nextUnique = originalPeers.filter(f => contexts(baseline.code, f).next === target.next).length === 1;
    const anchored = exact.filter(f => { const c = contexts(code, f); return previousUnique && c.previous === target.previous || nextUnique && c.next === target.next; });
    if (anchored.length === 1) return anchored[0];
  }
  throw new Error('目标文字已修改、删除或无法唯一确认；草稿已保留，请在源码中处理');
}
