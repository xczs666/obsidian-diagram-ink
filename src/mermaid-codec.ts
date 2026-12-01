import type { LabelField } from './domain';
import { xmlText } from './svg-text';

export function visibleProjection(raw: string): { value: string; units: { from: number; to: number }[] } {
  let value = ''; const units: { from: number; to: number }[] = [];
  const emphasis = new Set<number>();
  let marked = 0;
  // Mirror the host's paired emphasis rules. Intraword underscores and
  // unmatched markers are literal text, so they must retain source units.
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]; if (ch === '\n') { marked = 0; continue; }
    if (ch !== '*' && ch !== '_') continue;
    const size = raw[i + 1] === ch ? 2 : 1, bit = size === 2 ? 2 : 1;
    const prev = raw[i - 1] ?? ' ', next = raw[i + size] ?? ' ';
    if (ch === '_' && /\w/.test(prev) && /\w/.test(next)) continue;
    const open = !(marked & bit) && next.trim() && raw.indexOf(ch.repeat(size), i + size) >= 0;
    const close = (marked & bit) && prev.trim();
    if (open || close) { marked = open ? marked | bit : marked & ~bit; for (let j = 0; j < size; j++) emphasis.add(i + j); i += size - 1; }
  }
  for (let i = 0; i < raw.length;) {
    const from = i, rest = raw.slice(i);
    const br = /^<br\s*\/?\s*>/i.exec(rest);
    const format = /^(?:<[^>]+>)/i.exec(rest);
    if (format && !br) { i += format[0].length; continue; }
    if (emphasis.has(i)) { i++; continue; }
    const entity = /^#(quot|amp|lt|gt|\d+);/.exec(rest);
    let char: string;
    if (br) { i += br[0].length; char = '\n'; }
    else if (entity) {
      i += entity[0].length;
      char = ({ quot: '"', amp: '&', lt: '<', gt: '>' } as Record<string, string>)[entity[1]] ?? String.fromCodePoint(Number(entity[1]));
    } else if (/^&(?:#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/i.test(rest)) {
      const token = rest.slice(0, rest.indexOf(';') + 1); i += token.length; char = xmlText(token);
    } else if (raw[i] === '\\' && /[nrt"\\]/.test(raw[i + 1] ?? '')) {
      i += 2; char = ({ n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' } as Record<string, string>)[raw[i - 1]];
    } else char = raw[i++];
    value += char; for (let j = 0; j < char.length; j++) units.push({ from, to: i });
  }
  return { value, units };
}
export function encodeMermaid(value: string, multiline = false): string {
  // Mermaid's entity preprocessing keeps punctuation inside the display field,
  // rather than allowing a new quote, bracket, link or statement to be parsed.
  return value.replace(/[#&<>"\\\[\]{}|*`]/g, c => `#${c.codePointAt(0)};`).replace(/\r?\n/g, multiline ? '\n' : '<br/>');
}
export function mermaidReplacement(field: LabelField, value: string): string {
  if (value === field.value) return field.raw;
  if (field.codec === 'yaml') return field.mode === 'json' ? JSON.stringify(value).slice(1, -1) : JSON.stringify(value);
  if (field.codec === 'yaml-single') return value.replace(/'/g, "''");
  if (field.codec === 'node-label') return `${field.raw}["${encodeMermaid(value)}"]`;
  if (field.codec === 'boundary-label') return `${field.symbol}["${encodeMermaid(value)}"]`;
  if (field.codec === 'sequence-alias') return `${field.raw} as ${encodeMermaid(value)}`;
  const p = visibleProjection(field.raw);
  let start = 0, end = p.value.length, tail = value.length;
  while (start < end && start < tail && p.value[start] === value[start]) start++;
  while (end > start && tail > start && p.value[end - 1] === value[tail - 1]) { end--; tail--; }
  const insertAt = p.units[start]?.from ?? p.units.at(-1)?.to ?? 0;
  const removed = new Set<number>(), insertions = new Map<number, string>();
  const replacement = value.slice(start, tail), units = p.units.slice(start, end);
  if (!units.length) insertions.set(insertAt, encodeMermaid(replacement, field.multiline));
  for (let j = 0; j < units.length; j++) {
    const unit = units[j]; for (let i = unit.from; i < unit.to; i++) removed.add(i);
    const a = Math.floor(j * replacement.length / units.length), b = Math.floor((j + 1) * replacement.length / units.length);
    const encoded = encodeMermaid(replacement.slice(a, b), field.multiline);
    insertions.set(unit.from, (insertions.get(unit.from) ?? '') + encoded);
  }
  let result = ''; for (let i = 0; i <= field.raw.length; i++) result += (insertions.get(i) ?? '') + (i < field.raw.length && !removed.has(i) ? field.raw[i] : '');
  return result;
}
