import { diagramFences, type DiagramFence } from './source';
import { labelFields, relocateTarget, type RenderBaseline, type TextTarget } from './text-mapping';
import { locateDiagram } from './source-context';
import { diagramLanguage, sourceFamily } from './domain';
import { mermaidCandidates, relocateMermaid } from './mermaid-mapping';

export interface TextSourceHint { text: string; line?: number }
export interface SourceLocation { line: number; ch: number; kind: 'exact' | 'candidate' | 'diagram' }

/** PlantUML lines are zero-based from @start, including an implicit wrapper.
 * Renderer metadata is a navigation hint only, including for macros/includes. */
export function renderedSourceLine(code: string, raw: string | null): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return;
  const start = /^[ \t]*@start\w+\b/m.exec(code);
  const offset = start ? code.slice(0, start.index).split('\n').length - 1 : -1;
  const line = Number(raw) + offset;
  return Number.isSafeInteger(line) && line >= 0 && line < code.split('\n').length ? line : undefined;
}

function position(document: string, fence: DiagramFence, offset: number, kind: SourceLocation['kind']): SourceLocation {
  const absolute = fence.codeOffsets[Math.max(0, Math.min(offset, fence.code.length))];
  return { line: document.slice(0, absolute).split('\n').length - 1, ch: absolute - document.lastIndexOf('\n', absolute - 1) - 1, kind };
}

function shiftedOffset(old: string, current: string, at: number): number {
  let prefix = 0, suffix = 0;
  while (prefix < old.length && prefix < current.length && old[prefix] === current[prefix]) prefix++;
  while (suffix < old.length - prefix && suffix < current.length - prefix && old.at(-suffix - 1) === current.at(-suffix - 1)) suffix++;
  if (suffix && at >= old.length - suffix) return Math.max(0, at + current.length - old.length);
  if (at <= prefix) return at;
  return Math.min(at, current.length - suffix);
}

function candidateFence(document: string, baseline: RenderBaseline, text: string): DiagramFence | undefined {
  const family = (code: string) => sourceFamily(code, baseline.language);
  const oldLines = new Set(baseline.code.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('@')));
  const oldFence = diagramFences(baseline.document).find(f => f.code === baseline.code && (baseline.line === undefined || baseline.line === f.line));
  const expected = shiftedOffset(baseline.document, document, oldFence?.from ?? 0);
  const before = oldFence ? baseline.document.slice(0, oldFence.from).slice(-256) : '';
  const after = oldFence ? baseline.document.slice(oldFence.to, oldFence.to + 256) : '';
  return diagramFences(document).filter(f => diagramLanguage(f.language) === diagramLanguage(baseline.language) && family(f.code) === family(baseline.code)).map(f => ({ f,
    score: (f.code === baseline.code ? 100 : 0) + (text && f.code.includes(text) ? 20 : 0)
      + f.code.split('\n').filter(l => oldLines.has(l.trim())).length * 2
      + (before.trim() && document.slice(0, f.from).endsWith(before) ? 40 : 0)
      + (after.trim() && document.slice(f.to).startsWith(after) ? 40 : 0),
  })).filter(c => c.score > 0).sort((a, b) => b.score - a.score || Math.abs(a.f.from - expected) - Math.abs(b.f.from - expected))[0]?.f;
}

/** Approximation is confined to navigation. Never use this result for writes. */
export function sourceLocation(document: string, baseline: RenderBaseline, target?: TextTarget, hint?: TextSourceHint): SourceLocation | undefined {
  let fence: DiagramFence | undefined, exactBlock = true;
  try { fence = locateDiagram(document, baseline); }
  catch { exactBlock = false; if (target || hint) fence = candidateFence(document, baseline, hint?.text ?? target?.value ?? ''); }
  if (!fence) return;
  if (target && exactBlock) {
    try { return position(document, fence, (baseline.language === 'mermaid' ? relocateMermaid(fence.code, baseline, target) : relocateTarget(fence.code, baseline, target)).from, 'exact'); }
    catch { /* Only navigation may continue with unverified candidates. */ }
  }
  if (!target && !hint) return position(document, fence, 0, 'diagram');
  const text = hint?.text ?? target?.value ?? '';
  const oldLines = baseline.code.split('\n');
  const oldLine = target ? baseline.code.slice(0, target.from).split('\n').length - 1 : hint?.line;
  const oldOffset = oldLine === undefined ? undefined : oldLines.slice(0, oldLine).reduce((n, l) => n + l.length + 1, 0);
  const expected = oldOffset === undefined ? 0 : shiftedOffset(baseline.code, fence.code, oldOffset);
  const candidates = new Map<number, number>();
  const add = (at: number, score: number) => candidates.set(at, Math.max(candidates.get(at) ?? 0, score));
  // Projection handles escaped JSON and rich/multiline labels. Definitions
  // excluded by the strict editor are still useful literal navigation matches.
  if (text.trim()) {
    for (const field of baseline.language === 'mermaid' ? mermaidCandidates(fence.code, text) : labelFields(fence.code, text)) add(field.from, 35);
    for (let at = fence.code.indexOf(text); at >= 0; at = fence.code.indexOf(text, at + 1)) add(at, 30);
  }
  const lines = fence.code.split('\n'); let offset = 0;
  const expectedLine = fence.code.slice(0, expected).split('\n').length - 1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let score = 0, ch = 0;
    if (oldLine !== undefined) {
      if (line.trim() && line.trim() === oldLines[oldLine]?.trim()) score = 80;
      if (target && target.before.trim() && line.startsWith(target.before) && line.endsWith(target.after)) { score = Math.max(score, 65); ch = target.before.length; }
      if (score) {
        if (oldLine > 0 && lines[i - 1] === oldLines[oldLine - 1]) score += 15;
        if (oldLine + 1 < oldLines.length && lines[i + 1] === oldLines[oldLine + 1]) score += 15;
      }
      // A replaced/deleted statement can still be reached near its old region.
      if (i === expectedLine && line.trim() && !/^\s*@(?:start|end)/.test(line)) score = Math.max(score, 10);
    }
    if (hint?.line === i && fence.code === baseline.code) score = Math.max(score, 120);
    if (!score && /^\s*!include(?:_once|_many|url)?\b/i.test(line)) score = 5;
    if (score) add(offset + ch, score);
    offset += line.length + 1;
  }
  const candidate = [...candidates].sort((a, b) => b[1] - a[1] || Math.abs(a[0] - expected) - Math.abs(b[0] - expected))[0];
  return position(document, fence, candidate?.[0] ?? 0, candidate ? 'candidate' : exactBlock ? 'diagram' : 'candidate');
}

export function sourceLocationMessage(location?: SourceLocation): string {
  if (!location) return '已打开源笔记，未找到可用的文字候选位置。';
  if (location.kind === 'candidate') return `已跳转到可能的源码位置（第 ${location.line + 1} 行），请核对后修改。`;
  if (location.kind === 'diagram') return '未找到文字候选位置，已跳转到图表源码开头。';
  return '已定位到当前源码。';
}
