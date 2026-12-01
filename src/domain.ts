/** Host-independent diagram contracts. Source offsets always refer to fenced code. */
export type DiagramLanguage = 'plantuml' | 'mermaid';
export type RenderPurpose = 'preview' | 'export' | 'probe' | 'validation';
export interface RenderMetric { purpose: RenderPurpose; cached: boolean; shared?: boolean; queueMs: number; dependencyMs: number; parseMs: number; renderMs: number; totalMs: number }
export function diagramLanguage(value?: string): DiagramLanguage { return value === 'mermaid' ? 'mermaid' : 'plantuml'; }
export function sourceFamily(code: string, language?: string): string {
  if (diagramLanguage(language) === 'plantuml') return /^\s*@start(\w+)/m.exec(code)?.[1] ?? 'uml';
  const body = code.replace(/^\s*---\s*\n[\s\S]*?\n---\s*(?:\n|$)/, '').replace(/%%\{[\s\S]*?\}%%/g, '');
  const header = body.split('\n').find(line => line.trim() && !/^\s*%%/.test(line))?.trim().split(/[\s;]/)[0].toLowerCase() ?? '';
  return header.replace(/(?:-beta|-v2)$/, '').replace(/^graph$/, 'flowchart');
}
export interface SourceChange { from: number; to: number; insert: string }
export interface LabelField {
  from: number; to: number; raw: string; value: string;
  mode: 'plain' | 'quoted' | 'json'; multiline: boolean; decoration?: 'brackets';
  codec?: 'yaml' | 'yaml-single' | 'node-label' | 'boundary-label' | 'sequence-alias';
  symbol?: string;
}
export interface MermaidIdentity {
  family: string;
  /** Verified semantic model paths, never SVG ordinals. */
  paths: string[];
  rename?: boolean;
  /** All grammar-owned references for an atomic identifier rename. */
  ranges?: { from: number; to: number; raw: string; codec?: 'csv' | 'yaml-key' | 'quoted-id' }[];
}
export interface TextTarget extends LabelField {
  indices: number[]; before: string; after: string; previous: string; next: string;
  semantic?: MermaidIdentity;
}
export interface RenderBaseline {
  svg: string; code: string; document: string; source: string; line?: number; environment: string;
  language?: DiagramLanguage;
  editable?: boolean;
}
export interface ProbeResult { svg: string; environment: string }
export interface PreparedEdit { baseline: RenderBaseline; changes: SourceChange[] }
export interface LanguageSupport {
  map(baseline: RenderBaseline, index: number, source: string, signal?: AbortSignal): Promise<TextTarget>;
  bind(baseline: RenderBaseline, target: TextTarget, source: string, signal?: AbortSignal): Promise<number[]>;
  relocate(code: string, baseline: RenderBaseline, target: TextTarget): LabelField;
  prepare(baseline: RenderBaseline, target: TextTarget, code: string, value: string, source: string, signal?: AbortSignal): Promise<PreparedEdit>;
}
/** A document adapter supplies revision checks and the native transaction.
 * The shared session has no knowledge of editors, windows or the filesystem. */
export interface DocumentPort {
  read(): string;
  locate(text: string, baseline: RenderBaseline): { code: string; line: number };
  commit(expectedText: string, prepared: PreparedEdit): void;
}
export interface RenderBackend {
  render(code: string, source: string, signal?: AbortSignal, purpose?: RenderPurpose): Promise<ProbeResult & { dependencies: string[] }>;
  clear(): void;
  close(): void;
}
export function applyChanges(code: string, changes: SourceChange[]): string {
  let end = code.length;
  for (const change of [...changes].sort((a, b) => b.from - a.from)) {
    if (!Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from < 0 || change.to < change.from || change.to > end) throw new Error('Invalid or overlapping diagram changes');
    code = code.slice(0, change.from) + change.insert + code.slice(change.to); end = change.from;
  }
  return code;
}
