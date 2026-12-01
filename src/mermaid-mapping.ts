import { applyChanges, type LabelField, type MermaidIdentity, type PreparedEdit, type RenderBaseline, type SourceChange, type TextTarget } from './domain';
import { contexts } from './source-context';
import { svgText } from './svg-text';
import { displayPath, inverseRename, modelDifferences, semanticPath, type ModelValue } from './mermaid-model';
import { mermaidReplacement, visibleProjection } from './mermaid-codec';

export interface SemanticRender { svg: string; environment: string; family: string; model: ModelValue }
type Render = (code: string) => Promise<SemanticRender>;
type Candidate = LabelField & { rename?: boolean; ranges?: MermaidIdentity['ranges'] };
const MAX_CANDIDATES = 80;
const word = /[\p{L}\p{N}_.$-]/u;

export function mermaidVisible(raw: string): string {
  return visibleProjection(raw).value;
}
const comparable = (value: string) => value.replace(/\s+/g, '');
export function mermaidTexts(svg: string): string[] {
  // Values are generated from link data and must never become Sankey names.
  return svgText(svg.replace(/<tspan\b[^>]*class="[^"]*pele-sankey-value[^\"]*"[^>]*>[\s\S]*?<\/tspan>/g, '')).texts.map(s => s.trimEnd());
}
function candidate(code: string, from: number, to: number, mode: LabelField['mode'] = 'plain'): Candidate {
  const raw = code.slice(from, to);
  const line = code.slice(code.lastIndexOf('\n', from - 1) + 1, from);
  const frontmatter = /^\s*---\s*\n[\s\S]*?\n---(?:\n|$)/.exec(code);
  const yaml = !!frontmatter && from < frontmatter[0].length && /^\s*title:\s*["']?$/.test(line);
  const single = yaml && code[from - 1] === "'";
  return { from, to, raw, value: single ? raw.replace(/''/g, "'") : mermaidVisible(raw), mode: yaml && mode === 'quoted' ? 'json' : mode, multiline: raw.includes('\n'), ...(yaml ? { codec: single ? 'yaml-single' as const : 'yaml' as const } : {}) };
}

/** Source spans are hypotheses, never write authorization. Both parser and
 * renderer must prove every accepted span against two independent markers. */
export function mermaidCandidates(code: string, selected: string): Candidate[] {
  const found = new Map<string, Candidate>();
  const add = (field: Candidate) => {
    if ((field.raw.startsWith('"') && field.raw.endsWith('"')) || (field.raw.startsWith("'") && field.raw.endsWith("'"))) field = candidate(code, field.from + 1, field.to - 1, field.raw[0] === '"' ? 'quoted' : 'plain');
    const key = `${field.from}:${field.to}`;
    if (!found.has(key) && field.value.trim() && (comparable(selected).includes(comparable(field.value)) || comparable(field.value).includes(comparable(selected)))) found.set(key, field);
  };
  for (const m of code.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g)) {
    let from = m.index! + 1, to = m.index! + m[0].length - 1;
    if (code[from] === '`' && code[to - 1] === '`') { from++; to--; }
    add(candidate(code, from, to, m[0][0] === '"' ? 'quoted' : 'plain'));
  }
  const values = new Set([selected, selected.replace(/^\[([\s\S]*)\]$/, '$1'), selected.trim()]);
  for (const token of selected.matchAll(/[\p{L}_][\p{L}\p{N}_.$-]*/gu)) values.add(token[0]);
  let offset = 0;
  for (const line of code.split('\n')) {
    if (!/^\s*%%/.test(line)) {
      for (const value of values) if (value.trim()) for (let at = line.indexOf(value); at >= 0; at = line.indexOf(value, at + Math.max(1, value.length))) {
        if (at && word.test(line[at - 1]) && word.test(value[0]) || at + value.length < line.length && word.test(line[at + value.length]) && word.test(value.at(-1)!)) continue;
        add(candidate(code, offset + at, offset + at + value.length));
      }
      // Full grammar fields preserve rich text / line breaks when an SVG label
      // consists of several formatted runs or a decorated fragment condition.
      const pieces = [...line.matchAll(/\[([^\[\]]+)\]|\|([^|]+)\||(?:^\s*(?:title|section|alt|else|opt|loop|par|and|critical|option|break)\s+|:\s*)([^\n]+)$/g)];
      for (const m of pieces) { const value = m[1] ?? m[2] ?? m[3]; if (value) { const at = m.index! + m[0].lastIndexOf(value); add(candidate(code, offset + at, offset + at + value.trimEnd().length)); } }
    }
    offset += line.length + 1;
  }
  return [...found.values()].sort((a, b) => b.to - b.from - (a.to - a.from));
}

/** Explicit grammar-owned identifiers. Quoted labels, comments, values and
 * unrelated strings are excluded from the linked source ranges. */
export function renameRanges(code: string, family: string, value: string): Candidate['ranges'] {
  const ranges: NonNullable<Candidate['ranges']> = [];
  const add = (from: number, to: number) => {
    let raw = code.slice(from, to); const leading = raw.length - raw.trimStart().length; const trailing = raw.length - raw.trimEnd().length;
    from += leading; to -= trailing; raw = code.slice(from, to);
    const quoted = raw[0] === '"' && raw.at(-1) === '"';
    if (quoted || raw[0] === "'" && raw.at(-1) === "'") { from++; to--; raw = code.slice(from, to); }
    if (raw === value && !ranges.some(r => r.from === from)) ranges.push({ from, to, raw, ...(quoted ? { codec: 'quoted-id' as const } : {}) });
  };
  let offset = 0, memberBlock = false, proseBlock = false;
  for (const line of code.split('\n')) {
    const prose = /^\s*(?:title|accTitle|accDescr|note|legend)\b/i.test(line);
    if (proseBlock || /^\s*(?:note|legend)\b/i.test(line) && !/\bfor\b|\bof\b|:|["']/.test(line)) {
      proseBlock = !/^\s*end\s+(?:note|legend)\b/i.test(line); offset += line.length + 1; continue;
    }
    // Entity attributes and class members are display/type data, never entity
    // references. Closing a member block permits declarations on later lines.
    if (memberBlock) { if (/^\s*}/.test(line)) memberBlock = false; offset += line.length + 1; continue; }
    const opensMembers = ['er', 'class'].includes(family) && /{\s*$/.test(line) && !/\|[o|]?--|--[o|]?\{/.test(line);
    if (!/^\s*%%/.test(line)) {
      if (family === 'sankey') {
        const m = /^\s*("(?:[^"]|"")*"|[^,]+),("(?:[^"]|"")*"|[^,]+),\s*[-+\d.eE]+\s*$/.exec(line);
        if (m) {
          const first = line.indexOf(m[1]), second = first + m[1].length + 1;
          for (const [at, raw] of [[first, m[1]], [second, m[2]]] as [number, string][]) {
            const trim = raw.trim(); const decoded = trim.startsWith('"') ? trim.slice(1, -1).replace(/""/g, '"') : trim;
            if (decoded === value) { const from = offset + at + raw.indexOf(trim); ranges.push({ from, to: from + trim.length, raw: trim, codec: 'csv' }); }
          }
        }
      } else if (family === 'gitGraph') {
        const branch = /^\s*(?:branch|checkout|switch|merge)\s+("[^"]+"|[^\s:]+)/.exec(line);
        if (branch) { const at = line.indexOf(branch[1], line.indexOf(branch[0].trimStart().split(/\s/)[0]) + 1); add(offset + at, offset + at + branch[1].length); }
        for (const m of line.matchAll(/\b(?:id|parent):\s*("[^"]*"|[^\s]+)/g)) { const at = m.index! + m[0].lastIndexOf(m[1]); add(offset + at, offset + at + m[1].length); }
      } else if (family === 'wardley') {
        const def = /^\s*(?:component|anchor|evolve|pipeline)\s+(.+?)(?=\s*\[|\s+\d|$)/.exec(line);
        if (def) { const at = line.indexOf(def[1]); add(offset + at, offset + at + def[1].length); }
        const edge = prose || /^\s*(?:annotation|evolution|style)\b/.test(line) ? null : /^\s*(.+?)\s*(?:->|\.\.>|-\.->|\+>)\s*(.+?)\s*$/.exec(line);
        if (edge) { add(offset + line.indexOf(edge[1]), offset + line.indexOf(edge[1]) + edge[1].length); const at = line.lastIndexOf(edge[2]); add(offset + at, offset + at + edge[2].length); }
      } else if (family === 'railroad') {
        // Terminals are quoted; bare tokens are grammar rule definitions and
        // nonterminal references. Hyphenated ABNF identifiers stay whole.
        const quote = [...line.matchAll(/"[^"]*"|'[^']*'/g)].map(m => [m.index!, m.index! + m[0].length]);
        for (const m of line.matchAll(/[\p{L}_][\p{L}\p{N}_-]*/gu)) if (!quote.some(([a, b]) => m.index! >= a && m.index! < b)) add(offset + m.index!, offset + m.index! + m[0].length);
      } else if (['flowchart', 'swimlane', 'agentflow', 'class', 'state', 'er', 'architecture', 'block', 'requirement', 'usecase', 'radar', 'venn', 'sequence'].includes(family)) {
        // Only bare identifier positions before labels and style declarations.
        // Full inverse-model validation rejects any unrecognised reference.
        const protectedRanges = [...line.matchAll(/"[^"]*"|'[^']*'|\[[^\]]*\]|\([^)]*\)|\|[^|]*\||:\s+.*$|%%.*$/g)].map(m => [m.index!, m.index! + m[0].length]);
        if (family === 'sequence' && line.includes(':')) protectedRanges.push([line.indexOf(':'), line.length]);
        const message = family === 'sequence' ? /^(\s*)(.+?)\s*(?:<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*[+-]?([^:]+?)\s*:/.exec(line) : null;
        if (message) {
          add(offset + message[1].length, offset + message[1].length + message[2].length);
          const at = line.lastIndexOf(message[3], message[0].length - 1);
          add(offset + at, offset + at + message[3].length);
          protectedRanges.push([0, message[0].length]);
        }
        const referenceProse = /^\s*note\b.*\b(?:for|of)\s+/.test(line);
        if (!prose || referenceProse) for (const m of line.matchAll(/[\p{L}_][\p{L}\p{N}_.$-]*/gu)) if (!protectedRanges.some(([a, b]) => m.index! >= a && m.index! < b)) add(offset + m.index!, offset + m.index! + m[0].length);
      }
    }
    if (opensMembers) memberBlock = true;
    offset += line.length + 1;
  }
  if (family === 'sankey' && ranges.length && /\bnodeColors\s*:/.test(code)) {
    let indent: number | undefined; offset = 0;
    for (const line of code.split('\n')) {
      const header = /^(\s*)nodeColors:\s*$/.exec(line);
      if (header) indent = header[1].length;
      else if (indent !== undefined && line.trim()) {
        if (line.length - line.trimStart().length <= indent) indent = undefined;
        else {
          const key = /^(\s*)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:/.exec(line);
          if (key) {
            const raw = key[2], decoded = raw.startsWith('"') ? JSON.parse(raw) : raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw;
            if (decoded === value) { const from = offset + key[1].length; ranges.push({ from, to: from + raw.length, raw, codec: 'yaml-key' }); }
          }
        }
      }
      offset += line.length + 1;
    }
    if (/\bnodeColors\s*:\s*\{/.test(code)) throw new Error('行内 nodeColors 配置需要在源码中同步重命名');
  }
  return ranges.length ? ranges : undefined;
}
function changesFor(field: Candidate, value: string, family: string): SourceChange[] {
  if (field.rename) {
    if (!value.trim() || /[\r\n]/.test(value)) throw new Error('标识名称不能为空或包含换行');
    return field.ranges!.map(r => ({ from: r.from, to: r.to, insert: r.codec === 'yaml-key' ? JSON.stringify(value) : r.codec === 'csv' ? (/[",]/.test(value) || r.raw.startsWith('"') ? '"' + value.replace(/"/g, '""') + '"' : value) : r.codec === 'quoted-id' ? JSON.stringify(value).slice(1, -1) : family === 'wardley' && /[^\w .-]/.test(value) ? JSON.stringify(value) : value }));
  }
  const encoded = mermaidReplacement(field, value);
  const quoted = field.mode === 'plain' && !field.codec && ['xychart', 'requirement'].includes(family) && /[^\x20-\x7e]/.test(value);
  return [{ from: field.from, to: field.to, insert: quoted ? '"' + encoded + '"' : encoded }];
}
function verifyModel(before: SemanticRender, after: SemanticRender, field: Candidate, value: string, paths?: string[]): string[] {
  if (before.environment !== after.environment || before.family !== after.family) throw new Error('图表环境发生变化，请刷新后重试');
  if (field.rename) {
    if (JSON.stringify(inverseRename(after.model, value, field.value, before.family)) !== JSON.stringify(before.model)) throw new Error('重命名会改变引用、合并节点或影响其他数据');
    const differences = modelDifferences(before.model, after.model);
    if (!differences.length) throw new Error('该名称没有改变图表模型');
    return differences.map(d => semanticPath(before.model, d.path));
  }
  const differences = modelDifferences(before.model, after.model);
  if (!differences.length || differences.some(d => !(typeof d.before === 'string' && typeof d.after === 'string' && (displayPath(before.family, d.path) || ['node-label', 'boundary-label'].includes(field.codec ?? '') && /\/labelType$/.test(d.path) && d.before === 'text' && d.after === 'string') || field.codec === 'node-label' && /\/type$/.test(d.path) && d.before === undefined && d.after === 'square') || paths && !paths.includes(semanticPath(before.model, d.path)))) throw new Error('输入改变了图表结构或其他数据');
  if (before.family === 'class' && differences.some(d => /\/members\/\d+\/id$/.test(d.path) && typeof d.before === 'string' && typeof d.after === 'string' && d.before.replace(/\S+$/, '') !== d.after.replace(/\S+$/, ''))) throw new Error('属性类型必须保持不变，请只修改属性名称');
  if (before.family === 'eventmodeling' && differences.some(d => {
    if (!/\/data$/.test(d.path) || typeof d.before !== 'string' || typeof d.after !== 'string') return false;
    const parent = d.path.split('/').slice(1, -1).reduce<any>((model, key) => model?.[key], before.model);
    if (['text', 'md', 'html'].includes(parent?.dataType)) return false;
    const shape = (text: string) => text.replace(/[^:{}\n]+(?=:)/g, '$key').replace(/'[^']*'|"[^"]*"/g, '$value');
    return shape(d.before) !== shape(d.after);
  })) throw new Error('请保留数据字段的类型、数值和结构');
  return differences.map(d => semanticPath(before.model, d.path));
}
function probeValue(value: string, seed: number): string {
  let n = seed; return value.replace(/[^\s]/gu, () => 'QZXVJK'[n++ % 6]);
}
async function bind(baseline: RenderBaseline, field: Candidate, render: Render, selectedIndex?: number, expectedPaths?: string[]): Promise<{ indices: number[]; paths: string[]; family: string }> {
  const current = await render(baseline.code);
  if (current.environment !== baseline.environment || current.svg !== baseline.svg) throw new Error('渲染环境已改变，请刷新后再编辑');
  const base = mermaidTexts(baseline.svg); let indices: number[] = [], paths: string[] = [];
  for (const seed of [0, 3]) {
    const value = probeValue(field.value, seed);
    const result = await render(applyChanges(baseline.code, changesFor(field, value, current.family)));
    const changedPaths = verifyModel(current, result, field, value, expectedPaths);
    if (seed && JSON.stringify(changedPaths) !== JSON.stringify(paths)) throw new Error('文字语义来源不稳定');
    const texts = mermaidTexts(result.svg);
    if (texts.length !== base.length) throw new Error('文字排版变化，无法可靠识别当前字段');
    const changed = texts.flatMap((text, i) => text !== base[i] ? [i] : []);
    if (!changed.length || selectedIndex !== undefined && !changed.includes(selectedIndex)) throw new Error('该字段不对应所选文字');
    // Every visible change must actually contain this marker; generated totals,
    // unrelated labels and order changes cannot be smuggled through a probe.
    if (changed.some(i => !comparable(texts[i]).includes(comparable(value)) && !comparable(value).includes(comparable(texts[i])) || !comparable(base[i]).includes(comparable(field.value)) && !comparable(field.value).includes(comparable(base[i])))) throw new Error('该字段同时影响其他图中文字');
    if (seed && JSON.stringify(changed) !== JSON.stringify(indices)) throw new Error('文字来源无法可靠验证');
    indices = changed; paths = changedPaths;
  }
  return { indices, paths, family: current.family };
}

export async function mapMermaidText(baseline: RenderBaseline, index: number, render: Render): Promise<TextTarget> {
  const selected = mermaidTexts(baseline.svg)[index];
  if (!selected?.trim()) throw new Error('这段文字没有可编辑的源码字段');
  const current = await render(baseline.code);
  const candidates = mermaidCandidates(baseline.code, selected);
  if (candidates.length > MAX_CANDIDATES) throw new Error('同名文字过多，请在源码中核对修改');
  const matches: TextTarget[] = [];
  for (const field of candidates) {
    if (matches.some(m => m.from <= field.from && m.to >= field.to)) continue;
    try {
      const proven = await bind(baseline, field, render, index);
      matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices, semantic: { family: proven.family, paths: proven.paths } });
    } catch { /* A source-span hypothesis cannot authorize a write. */ }
  }
  if (!matches.length) {
    // An implicit display name can gain an explicit label without renaming its
    // graph ID. The actual parsed model supplies the identity to preserve.
    const model = current.model as any;
    for (const original of candidates) {
      const prefix = baseline.code.slice(baseline.code.lastIndexOf('\n', original.from - 1) + 1, original.from);
      let field: Candidate | undefined;
      if (['flowchart', 'swimlane', 'agentflow'].includes(current.family) && model.nodes?.$map?.some(([id, node]: any[]) => id === original.value && node.text === original.value) && original.raw === original.value && !/[\[({]/.test(baseline.code[original.to] ?? '')) field = { ...original, codec: 'node-label' };
      else if (current.family === 'sequence' && /^\s*(?:actor|participant)\s+$/.test(prefix)) field = { ...original, codec: 'sequence-alias' };
      else if (current.family === 'usecase' && /^\s*systemBoundary\s*["']?$/.test(prefix)) {
        const nodes = model.systemBoundaries?.$map?.filter(([, node]: any[]) => node.label === original.value) ?? [];
        if (nodes.length === 1) {
          const quote = /["']/.test(baseline.code[original.from - 1]);
          const from = original.from - (quote ? 1 : 0), to = original.to + (quote ? 1 : 0);
          field = { ...original, from, to, raw: baseline.code.slice(from, to), codec: 'boundary-label', symbol: nodes[0][0] };
        }
      }
      if (field) try {
        const proven = await bind(baseline, field, render, index);
        // Repeated bare references may each introduce the same explicit label.
        // Collapse only promotions proven to affect the same semantic fields
        // and rendered labels; separate explicit labels remain ambiguous.
        if (!matches.some(m => m.codec === field!.codec && JSON.stringify(m.semantic?.paths) === JSON.stringify(proven.paths) && JSON.stringify(m.indices) === JSON.stringify(proven.indices))) {
          matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices, semantic: { family: proven.family, paths: proven.paths } });
        }
      } catch { /* Explicit labels still need the same proof as literal fields. */ }
    }
  }
  if (!matches.length) {
    for (const value of new Set([selected, selected.replace(/^\[([\s\S]*)\]$/, '$1')])) {
      const ranges = renameRanges(baseline.code, current.family, value);
      if (!ranges) continue;
      const field: Candidate = { ...candidate(baseline.code, ranges[0].from, ranges[0].to), value, rename: true, ranges };
      try {
        const proven = await bind(baseline, field, render, index);
        matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices, semantic: { family: proven.family, paths: proven.paths, rename: true, ranges } });
      } catch { /* Colliding or unresolved identities always fall back. */ }
    }
  }
  if (matches.length !== 1) throw new Error(matches.length ? '文字对应多个可编辑字段，请在源码中确认' : '该文字是生成内容、结构关键字，或无法唯一确认来源');
  return matches[0];
}

export function relocateMermaid(code: string, baseline: RenderBaseline, target: TextTarget): Candidate {
  if (!target.semantic) throw new Error('缺少 Mermaid 字段身份，请重新打开文字编辑');
  let field: Candidate;
  if (code === baseline.code) field = { ...target };
  else {
    const old = baseline.code; let prefix = 0, suffix = 0;
    while (prefix < old.length && prefix < code.length && old[prefix] === code[prefix]) prefix++;
    while (suffix < old.length - prefix && suffix < code.length - prefix && old.at(-suffix - 1) === code.at(-suffix - 1)) suffix++;
    const currentRanges = target.semantic.rename ? renameRanges(code, target.semantic.family, target.value) : undefined;
    const candidates = (currentRanges ? currentRanges.filter(r => r.codec !== 'yaml-key').map(r => ({ ...candidate(code, r.from, r.to), value: target.value })) : mermaidCandidates(code, target.value)).filter(f => f.raw === target.raw && f.mode === target.mode);
    const offsets = new Set<number>(); if (target.to <= prefix) offsets.add(target.from); if (target.from >= old.length - suffix) offsets.add(target.from + code.length - old.length);
    const exact = candidates.filter(f => { const c = contexts(code, f); return c.before === target.before && c.after === target.after; });
    const oldPeers = (target.semantic.rename ? (target.semantic.ranges ?? []).map(r => candidate(old, r.from, r.to)) : mermaidCandidates(old, target.value)).filter(f => { const c = contexts(old, f); return f.raw === target.raw && c.before === target.before && c.after ===target.after; });
    if (!target.semantic.rename && oldPeers.length > 1 && exact.length < oldPeers.length) throw new Error('同类文字已修改或删除，无法唯一确认原字段；草稿已保留');
    const mapped = candidates.filter(f => offsets.size === 1 && offsets.has(f.from) && !(old.length !== code.length && Math.max(f.from, code.length - suffix) < Math.min(f.to, prefix)));
    if (mapped.length === 1) field = { ...mapped[0], codec: target.codec, symbol: target.symbol };
    else if (exact.length === 1 && oldPeers.length === 1) field = { ...exact[0], codec: target.codec, symbol: target.symbol };
    else throw new Error('目标文字已修改、删除或无法唯一确认；草稿已保留');
  }
  if (target.semantic.rename) {
    const ranges = renameRanges(code, target.semantic.family, target.value);
    if (!ranges?.length || !ranges.some(r => r.from === field.from)) throw new Error('重命名引用已发生冲突；草稿已保留');
    field = { ...field, rename: true, ranges };
  }
  return field;
}
export async function bindMermaidField(baseline: RenderBaseline, target: TextTarget, render: Render): Promise<number[]> {
  const field = relocateMermaid(baseline.code, baseline, target);
  return (await bind(baseline, field, render, undefined, target.semantic?.paths)).indices;
}
export async function refreshMermaidField(baseline: RenderBaseline, target: TextTarget, render: Render): Promise<TextTarget> {
  const proven = await bind(baseline, target, render);
  return { ...target, ...contexts(baseline.code, target), indices: proven.indices, semantic: { ...target.semantic!, family: proven.family, paths: proven.paths } };
}
export async function validateMermaidChange(baseline: RenderBaseline, target: TextTarget, field: Candidate, code: string, value: string, render: Render): Promise<PreparedEdit> {
  const result = await render(code), current = { ...baseline, ...result, code };
  if (result.family !== target.semantic?.family) throw new Error('图表类型已改变，请重新确认文字来源；草稿已保留');
  if (result.environment !== baseline.environment) throw new Error('渲染环境已变化，请刷新后确认；草稿已保留');
  // Rebind current source before accepting a restored draft or concurrent edit.
  const binding = await bind(current, field, render, undefined, code === baseline.code ? target.semantic?.paths : undefined);
  const changes = changesFor(field, value, result.family), proposed = applyChanges(code, changes);
  if (value === field.value) return { baseline: current, changes: [] };
  const rendered = await render(proposed);
  verifyModel(result, rendered, field, value, binding.paths);
  if (comparable(value) && !comparable(mermaidTexts(rendered.svg).join('')).includes(comparable(value))) throw new Error('该语法无法按输入内容显示文字，请在源码中修改；草稿已保留');
  if (field.rename) {
    const oldValues = mermaidTexts(result.svg), nextValues = mermaidTexts(rendered.svg);
    if (oldValues.length !== nextValues.length || oldValues.some((s, i) => !binding.indices.includes(i) && s !== nextValues[i])) throw new Error('重命名影响其他文字，草稿已保留');
  }
  return { baseline: { ...current, ...rendered, code: proposed }, changes };
}
