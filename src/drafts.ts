import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { RenderBaseline, TextTarget } from './text-mapping';
import { MERMAID_FAMILIES } from './mermaid-model';

export interface TextDraft { id: string; baseline: RenderBaseline; target: TextTarget; value: string; updatedAt: number }

/** Separate from data.json: settings saves can never replace drafts. Atomic,
 * synchronous writes also finish before an Electron window can quit. */
export class DraftStore {
  private records = new Map<string, TextDraft>();
  private failure?: Error;
  constructor(readonly filename: string, private version: 1 | 2 = 1) {
    if (!existsSync(filename)) return;
    try {
      const data = JSON.parse(readFileSync(filename, 'utf8'));
      if (data.version !== version || !Array.isArray(data.drafts)) throw new Error('Unsupported diagram draft format');
      for (const d of data.drafts) {
        if (!d || typeof d.id !== 'string' || typeof d.value !== 'string' || !Number.isFinite(d.updatedAt)
          || typeof d.baseline?.source !== 'string' || typeof d.baseline.code !== 'string' || typeof d.baseline.document !== 'string' || typeof d.baseline.svg !== 'string' || typeof d.baseline.environment !== 'string'
          || d.baseline.line !== undefined && (!Number.isInteger(d.baseline.line) || d.baseline.line < 0)
          || typeof d.target?.raw !== 'string' || typeof d.target.value !== 'string' || !['plain','quoted','json'].includes(d.target.mode) || typeof d.target.multiline !== 'boolean'
          || d.target.decoration !== undefined && d.target.decoration !== 'brackets'
          || d.target.codec !== undefined && !['yaml', 'yaml-single', 'node-label', 'boundary-label', 'sequence-alias'].includes(d.target.codec)
          || d.target.symbol !== undefined && typeof d.target.symbol !== 'string'
          || !Number.isInteger(d.target.from) || !Number.isInteger(d.target.to) || d.target.from < 0 || d.target.to <= d.target.from || d.target.to > d.baseline.code.length || d.baseline.code.slice(d.target.from,d.target.to) !== d.target.raw
          || !['before','after','previous','next'].every(key=>typeof d.target[key] === 'string') || !Array.isArray(d.target.indices) || !d.target.indices.length || !d.target.indices.every((i: unknown)=>Number.isInteger(i) && Number(i)>=0)) throw new Error('Invalid diagram draft record');
        if (d.baseline.language !== undefined && !['plantuml', 'mermaid'].includes(d.baseline.language)) throw new Error('Invalid diagram draft language');
        if (d.baseline.language === 'mermaid') {
          const s = d.target.semantic;
          if (version !== 2 || !s || !MERMAID_FAMILIES.includes(s.family) || !Array.isArray(s.paths) || !s.paths.length || !s.paths.every((p: unknown) => typeof p === 'string' && p.startsWith('/'))
            || s.rename !== undefined && typeof s.rename !== 'boolean'
            || s.rename && (!Array.isArray(s.ranges) || !s.ranges.length || !s.ranges.every((r: any) => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to > r.from && r.to <= d.baseline.code.length && d.baseline.code.slice(r.from, r.to) === r.raw && (r.codec === undefined || ['csv', 'yaml-key', 'quoted-id'].includes(r.codec))))) throw new Error('Invalid Mermaid draft field identity');
        }
        this.records.set(d.id, d);
      }
    } catch (e) { this.failure = e instanceof Error ? e : new Error(String(e)); }
  }
  get error(): Error | undefined { return this.failure; }
  static migrate(directory: string): DraftStore {
    const current = new DraftStore(path.join(directory, 'drafts-v2.json'), 2);
    if (existsSync(current.filename) || !existsSync(path.join(directory, 'drafts-v1.json'))) return current;
    const previous = new DraftStore(path.join(directory, 'drafts-v1.json'));
    if (previous.error) { current.failure = previous.error; return current; }
    for (const d of previous.all()) current.records.set(d.id, { ...d, baseline: { ...d.baseline, language: 'plantuml' } });
    // The original v1 file is an immutable migration backup.
    try { current.save(); } catch (e) { current.failure = e instanceof Error ? e : new Error(String(e)); }
    return current;
  }
  all(source?: string): TextDraft[] { return [...this.records.values()].filter(d => source === undefined || d.baseline.source === source).sort((a, b) => b.updatedAt - a.updatedAt); }
  get(id: string): TextDraft | undefined { return this.records.get(id); }
  put(draft: TextDraft): void { this.records.set(draft.id, { ...draft, updatedAt: Date.now() }); this.save(); }
  remove(id: string): void { const old = this.records.get(id); if (!old) return; this.records.delete(id); try { this.save(); } catch (e) { this.records.set(id, old); throw e; } }
  private save(): void {
    // An unreadable/future file is preserved, rather than silently overwritten.
    if (this.failure) throw this.failure;
    mkdirSync(path.dirname(this.filename), { recursive: true });
    const temporary = this.filename + '.tmp';
    writeFileSync(temporary, JSON.stringify({ version: this.version, drafts: this.all() }), 'utf8');
    renameSync(temporary, this.filename);
  }
}
