import { apiVersion, loadMermaid } from 'obsidian';
import { createHash } from 'node:crypto';
import { abortable, abortError } from './source';
import { modelSnapshot, type ModelValue } from './mermaid-model';
import type { RenderMetric, RenderPurpose } from './domain';
import { RenderQueue } from './render-queue';

export interface MermaidResult { svg: string; environment: string; dependencies: string[]; model: ModelValue; family: string }
const options = Object.freeze({ fontFamily: 'Arial, "PingFang SC", sans-serif', fontFamilyMono: 'Menlo, monospace', fontSize: 14, idPrefix: 'crossnote', responsive: false, autoDirection: false, links: true, images: true, limit: 200000, maxEdges: 5000, outputLimit: 12000000 });
// Pele consumes CSS variables, not Mermaid's theme/look options. Bind the
// palette to the SVG itself so host theme variables cannot cross the shadow
// boundary, and clones, copied SVG and standalone exports keep the same paint.
const lightPalette = Object.freeze({
  '--pele-bg': '#FFFFFF', '--pele-fg': '#000000', '--pele-muted': '#000000',
  '--pele-surface': '#F1F1F1', '--pele-surface-alt': '#EEEEEE',
  '--pele-border': '#181818', '--pele-line': '#181818', '--pele-accent': '#181818',
  '--pele-fg-on-light': '#000000', '--pele-fg-on-dark': '#FFFFFF',
  '--pele-critical': '#e45756', '--pele-error': '#e45756',
  '--pele-series-1': '#4c78a8', '--pele-series-2': '#f58518',
  '--pele-series-3': '#54a24b', '--pele-series-4': '#e45756',
  '--pele-series-5': '#72b7b2', '--pele-series-6': '#eeca3b',
  '--pele-series-7': '#b279a2', '--pele-series-8': '#9d755d',
});

function lightSvg(svg: string): string {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') throw new Error('The host Mermaid renderer returned invalid SVG');
  const root = parsed.documentElement as unknown as SVGSVGElement;
  // Source-configured chart series are already declared on the root. Keep
  // these and all explicit element/class styles ahead of the light defaults.
  // These declarations are serialized into the output SVG so copied diagrams
  // retain their palette independently of the application stylesheet.
  const paint = { ...lightPalette, 'color-scheme': 'light', 'background-color': lightPalette['--pele-bg'] };
  for (const [name, value] of Object.entries(paint)) if (!name.startsWith('--') || !root.style.getPropertyValue(name)) root.style.setProperty(name, value);
  return new XMLSerializer().serializeToString(root);
}

/** Host-owned renderer: the same API instance renders the display and probes. */
export class MermaidHostBackend {
  private api?: Promise<any>;
  private closed = false;
  private cache = new Map<string, MermaidResult>();
  private pending = new Map<string, Promise<MermaidResult>>();
  private queue = new RenderQueue(1);
  readonly metrics: RenderMetric[] = [];
  private record(metric: RenderMetric): void { this.metrics.push(metric); if (this.metrics.length > 500) this.metrics.shift(); }
  private revision = 0;
  private fontChanged = () => this.clear();
  constructor() { globalThis.document?.fonts?.addEventListener('loadingdone', this.fontChanged); }
  load(): Promise<any> {
    if (this.closed) throw new Error('Renderer has been unloaded');
    return this.api ??= loadMermaid().catch(error => { this.api = undefined; throw error; });
  }
  supportsEditing(): boolean { const engine = (window as any).pele; return typeof engine?.parse === 'function' && typeof engine?.render === 'function'; }
  async check(signal?: AbortSignal): Promise<{ mode: string }> {
    await this.render('flowchart LR\nA[Start] --> B[Done]', '<environment-check>', signal);
    return { mode: 'host semantic parser and renderer' };
  }
  async renderFallback(code: string, signal?: AbortSignal): Promise<{ svg: string; dependencies: string[]; environment: string; editable: false }> {
    const api = await abortable(this.load(), signal);
    if (typeof api?.render !== 'function') throw new Error('The host Mermaid display interface is unavailable; edit the source and recheck the environment');
    const id = `diagram_ink_native_${crypto.randomUUID().replace(/-/g, '')}`;
    const staging = document.body.createDiv('crossnote-render-staging');
    try {
      const result = await abortable(Promise.resolve().then(() => api.render(id, code, staging)), signal);
      const svg = typeof result === 'string' ? result : result?.svg;
      if (typeof svg !== 'string' || !svg.includes('<svg')) throw new Error('The host Mermaid display returned no SVG');
      return { svg, dependencies: [], environment: `host-native-display:${apiVersion}`, editable: false };
    } finally { staging.remove(); }
  }
  async render(code: string, source: string, signal?: AbortSignal, purpose: RenderPurpose = 'preview'): Promise<MermaidResult> {
    const started = performance.now();
    if (signal?.aborted || this.closed) throw abortError();
    await abortable(this.load(), signal);
    await abortable(document.fonts.ready, signal);
    const engine = (window as any).pele;
    if (!this.supportsEditing()) throw new Error('This Obsidian build does not expose the required Mermaid semantic parser');
    const now = new Date().setHours(0, 0, 0, 0);
    const environment = createHash('sha256').update(JSON.stringify([apiVersion, engine.parse.toString(), engine.render.toString(), options, lightPalette, source, now, this.revision, navigator.language])).digest('hex');
    const key = createHash('sha256').update(environment).update(code).digest('hex');
    const dependencyDone = performance.now();
    const cached = this.cache.get(key);
    if (cached) { this.record({ purpose, cached: true, dependencyMs: dependencyDone - started, queueMs: 0, parseMs: 0, renderMs: 0, totalMs: performance.now() - started }); return cached; }
    let work = this.pending.get(key);
    const shared = !!work;
    if (!work) {
      const revision = this.revision;
      work = (async () => {
        const release = await this.queue.acquire(purpose), queued = performance.now();
        try {
        // Yield between diagrams. One caller's abort cannot cancel a peer's
        // identical render. Every caller checks its own signal before display.
        await new Promise(resolve => setTimeout(resolve, 0));
        if (this.closed || revision !== this.revision) throw abortError();
        const parseStarted = performance.now(), parsed = engine.parse(code, options);
        const model = modelSnapshot(parsed);
        const renderStarted = performance.now();
        const rendered = engine.render(parsed, { ...options, now });
        if (typeof rendered.svg !== 'string' || !rendered.svg.includes('<svg')) throw new Error('The host Mermaid renderer returned no SVG');
        if (this.closed || revision !== this.revision) throw abortError();
        const result: MermaidResult = Object.freeze({ svg: lightSvg(rendered.svg), dependencies: [], environment, model, family: rendered.type });
        this.cache.set(key, result);
        this.record({ purpose, cached: false, dependencyMs: dependencyDone - started, queueMs: queued - dependencyDone, parseMs: renderStarted - parseStarted, renderMs: performance.now() - renderStarted, totalMs: performance.now() - started });
        if (this.cache.size > 160) this.cache.delete(this.cache.keys().next().value!);
        return result;
        } finally { release(); }
      })();
      this.pending.set(key, work);
      void work.finally(() => { if (this.pending.get(key) === work) this.pending.delete(key); }).catch(() => {});
    }
    const result = await abortable(work, signal);
    if (shared) this.record({ purpose, cached: false, shared: true, dependencyMs: dependencyDone - started, queueMs: performance.now() - dependencyDone, parseMs: 0, renderMs: 0, totalMs: performance.now() - started });
    return result;
  }
  clear(): void { this.revision++; this.cache.clear(); this.pending.clear(); }
  close(): void { this.closed = true; this.clear(); document.fonts.removeEventListener('loadingdone', this.fontChanged); }
}
