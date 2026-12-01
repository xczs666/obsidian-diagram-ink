import { diagramLanguage, type LabelField, type LanguageSupport, type PreparedEdit, type RenderBackend, type RenderBaseline, type RenderPurpose, type TextTarget } from './domain';
import { bindSvgField, labelReplacement, mapSvgText, relocateTarget, validateTextChange } from './text-mapping';
import { bindMermaidField, mapMermaidText, refreshMermaidField, relocateMermaid, validateMermaidChange } from './mermaid-mapping';
import type { MermaidHostBackend } from './mermaid-runtime';
import { createHash } from 'node:crypto';
import { abortable } from './source';

/** Languages own parsing and edits; surfaces and document transactions share
 * these contracts and never branch on language-specific grammar. */
export class DiagramRegistry implements LanguageSupport {
  private bindings = new Map<string, TextTarget>();
  readonly metrics: { language: string; cached: boolean; bindingMs: number }[] = [];
  constructor(readonly plantuml: RenderBackend, readonly mermaid: MermaidHostBackend) {}
  async render(code: string, source: string, signal?: AbortSignal, language?: string, purpose: RenderPurpose = 'preview') {
    if (diagramLanguage(language) !== 'mermaid') return this.plantuml.render(code, source, signal, purpose);
    try { return await this.mermaid.render(code, source, signal, purpose); }
    catch (error) { if (signal?.aborted || !['preview', 'export'].includes(purpose)) throw error; return this.mermaid.renderFallback(code, signal); }
  }
  async map(baseline: RenderBaseline, index: number, source: string, signal?: AbortSignal): Promise<TextTarget> {
    if (baseline.editable === false) throw new Error('Mermaid enhancement is unavailable; use source editing');
    if (diagramLanguage(baseline.language) === 'mermaid' && this.mermaid.supportsEditing?.() === false) throw new Error('Mermaid enhancement is unavailable; use source editing');
    const started = performance.now();
    const key = createHash('sha256').update(JSON.stringify(['mapping-v2', diagramLanguage(baseline.language), baseline.code, baseline.environment, baseline.svg, index])).digest('hex');
    const cached = this.bindings.get(key); if (cached && !signal?.aborted) { this.record(baseline, true, started); return structuredClone(cached); }
    const timeout = AbortSignal.timeout(10000), budget = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const target = await abortable(diagramLanguage(baseline.language) === 'mermaid' ? mapMermaidText(baseline, index, code => this.mermaid.render(code, source, budget, 'probe')) : mapSvgText(baseline, index, code => this.plantuml.render(code, source, budget, 'probe')), budget);
    this.bindings.set(key, structuredClone(target));
    this.record(baseline, false, started);
    if (this.bindings.size > 200) this.bindings.delete(this.bindings.keys().next().value!);
    return target;
  }
  private record(baseline: RenderBaseline, cached: boolean, started: number): void {
    this.metrics.push({ language: diagramLanguage(baseline.language), cached, bindingMs: performance.now() - started });
    if (this.metrics.length > 500) this.metrics.shift();
  }
  bind(baseline: RenderBaseline, target: TextTarget, source: string, signal?: AbortSignal): Promise<number[]> {
    return diagramLanguage(baseline.language) === 'mermaid' ? bindMermaidField(baseline, target, code => this.mermaid.render(code, source, signal, 'probe')) : bindSvgField(baseline, target, code => this.plantuml.render(code, source, signal, 'probe'));
  }
  async rebind(baseline: RenderBaseline, target: TextTarget, source: string, signal?: AbortSignal): Promise<TextTarget> {
    return diagramLanguage(baseline.language) === 'mermaid' ? refreshMermaidField(baseline, target, code => this.mermaid.render(code, source, signal, 'probe')) : { ...target, indices: await this.bind(baseline, target, source, signal) };
  }
  relocate(code: string, baseline: RenderBaseline, target: TextTarget): LabelField { return diagramLanguage(baseline.language) === 'mermaid' ? relocateMermaid(code, baseline, target) : relocateTarget(code, baseline, target); }
  async prepare(baseline: RenderBaseline, target: TextTarget, code: string, value: string, source: string, signal?: AbortSignal): Promise<PreparedEdit> {
    if (baseline.editable === false) throw new Error('Mermaid enhancement is unavailable; use source editing');
    if (diagramLanguage(baseline.language) === 'mermaid') return validateMermaidChange(baseline, target, relocateMermaid(code, baseline, target), code, value, next => this.mermaid.render(next, source, signal, 'validation'));
    const field = relocateTarget(code, baseline, target);
    return { baseline: await validateTextChange(baseline, target, field, code, value, next => this.plantuml.render(next, source, signal, 'validation')), changes: [{ from: field.from, to: field.to, insert: labelReplacement(field, value) }] };
  }
  clear(): void { this.bindings.clear(); this.plantuml.clear(); this.mermaid.clear(); }
  close(): void { this.bindings.clear(); this.plantuml.close(); this.mermaid.close(); }
}
