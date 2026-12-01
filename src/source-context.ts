import { createHash } from 'node:crypto';
import { diagramFences, type DiagramFence } from './source';
import { diagramLanguage, sourceFamily, type LabelField, type TextTarget, type RenderBaseline } from './domain';

export function contexts(code: string, field: LabelField) {
  const start = code.lastIndexOf('\n', field.from - 1) + 1;
  const end = code.indexOf('\n', field.to); const stop = end < 0 ? code.length : end;
  return { before: code.slice(start, field.from), after: code.slice(field.to, stop), previous: code.slice(0, start).split('\n').slice(-3).join('\n'), next: code.slice(stop).split('\n').slice(0, 3).join('\n') };
}

export function locateDiagram(document: string, baseline: RenderBaseline): DiagramFence {
  const language = diagramLanguage(baseline.language);
  const family = (code: string) => sourceFamily(code, language);
  const fences = diagramFences(document).filter(f => diagramLanguage(f.language) === language), original = diagramFences(baseline.document).filter(f => diagramLanguage(f.language) === language);
  const old = original.filter(f => f.code === baseline.code && (baseline.line === undefined || f.line === baseline.line));
  if (document === baseline.document && old.length === 1) return fences.find(f => f.from === old[0].from)!;
  const exact = fences.filter(f => f.code === baseline.code);
  if (exact.length === 1 && original.filter(f => f.code === baseline.code).length === 1) return exact[0];
  if (old.length === 1) {
    const before = baseline.document.slice(0, old[0].from).slice(-512), after = baseline.document.slice(old[0].to, old[0].to + 512);
    const anchored = fences.filter(f => family(f.code) === family(baseline.code) && (before.trim() || after.trim()) && document.slice(0, f.from).endsWith(before) && document.slice(f.to).startsWith(after));
    if (anchored.length === 1) return anchored[0];
  }
  const same = fences.filter(f => family(f.code) === family(baseline.code));
  if (same.length === 1 && original.filter(f => family(f.code) === family(baseline.code)).length === 1) return same[0];
  throw new Error('图表已移动、删除或出现重复，无法唯一定位；草稿已保留');
}
export function draftKey(baseline: RenderBaseline, target: TextTarget): string {
  return createHash('sha256').update(JSON.stringify([diagramLanguage(baseline.language), baseline.source, baseline.document, baseline.code, baseline.line, target.from, target.to, target.semantic])).digest('hex');
}
