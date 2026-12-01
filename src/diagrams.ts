import { MarkdownRenderChild, Notice, type MarkdownPostProcessorContext } from 'obsidian';
import { createHash } from 'node:crypto';
import type { Settings } from './settings';
import { ResourceWatcher, localIncludes } from './runtime';
import type { DiagramRegistry } from './diagram-registry';
import { diagramLanguage, type DiagramLanguage } from './domain';
import { errorMessage } from './source';
import path from 'node:path';
import { DiagramClick, interactivePath, type ClickTiming } from './gestures';
import type { DiagramViewer } from './viewer';
import type { TextEditing } from './text-editing';
import type { RenderBaseline } from './text-mapping';
import { namespaceSvg } from './svg';
import { shareSvg } from './sharing';

export function svgElement(svg: string, doc: Document): SVGSVGElement {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') throw new Error('Invalid SVG XML');
  parsed.querySelectorAll('script,foreignObject,iframe,object,embed').forEach(el => el.remove());
  for (const el of [parsed.documentElement, ...parsed.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) if (/^on/i.test(attr.name) || (/^(?:href|xlink:href)$/i.test(attr.name) && /^\s*(?:javascript|vbscript):/i.test(attr.value))) el.removeAttribute(attr.name);
  }
  const result = doc.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
  return result.classList.contains('pele') ? namespaceSvg(result) : result;
}

export class DiagramService {
  readonly watcher = new ResourceWatcher();
  readonly blocks = new Set<DiagramBlock>();
  private good = new Map<string, RenderBaseline>();
  private owners = new WeakMap<HTMLElement, number>();
  private counter = 0;
  constructor(readonly runtime: DiagramRegistry, readonly settings: () => Settings, readonly absolute: (source: string) => string, readonly navigate: (source: string, line?: number) => void, readonly viewer: DiagramViewer, readonly timing: ClickTiming, readonly editing?: TextEditing, readonly setup?: () => void) {}
  key(el: HTMLElement, source: string, line?: number, language = 'plantuml'): string {
    const root = el.closest<HTMLElement>('.crossnote-export-host,.workspace-leaf-content') ?? el.parentElement ?? el;
    let id = this.owners.get(root); if (!id) { id = ++this.counter; this.owners.set(root, id); }
    return `${language}:${id}:${source}:${line ?? `unknown-${++this.counter}`}`;
  }
  remember(key: string, baseline: RenderBaseline): void { this.good.set(key, baseline); if (this.good.size > 200) this.good.delete(this.good.keys().next().value!); }
  previous(key: string): RenderBaseline | undefined { return this.good.get(key); }
  attach(code: string, el: HTMLElement, source: string, line?: number, owner?: HTMLElement, document = '', language: DiagramLanguage = 'plantuml'): DiagramBlock { return new DiagramBlock(this, code, el, source, line, owner, document, language); }
  reading(code: string, el: HTMLElement, ctx: MarkdownPostProcessorContext, line?: number, document = '', language: DiagramLanguage = 'plantuml'): void {
    const block = this.attach(code, el, ctx.sourcePath, line, undefined, document, language);
    ctx.addChild(block);
  }
  refresh(): void { this.runtime.clear(); for (const block of this.blocks) block.schedule(); }
  close(): void { for (const block of [...this.blocks]) { block.restoreSource(); block.unload(); } this.watcher.close(); this.runtime.close(); this.good.clear(); }
}

export class DiagramBlock extends MarkdownRenderChild {
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private unwatch?: () => void;
  private revision = 0;
  private canvas!: HTMLElement;
  private status!: HTMLElement;
  private copy!: HTMLButtonElement;
  private expand!: HTMLButtonElement;
  private click?: DiagramClick;
  private events?: AbortController;
  private svg?: string;
  private displayed?: RenderBaseline;
  private disconnectEditing?: () => void;
  private key = '';
  private disposed = false;
  constructor(private service: DiagramService, readonly code: string, el: HTMLElement, readonly source: string, readonly line?: number, private owner?: HTMLElement, private document = '', readonly language: DiagramLanguage = 'plantuml') { super(el); }
  onload(): void {
    this.disposed = false;
    this.service.blocks.add(this);
    const el = this.containerEl;
    el.replaceChildren(); el.addClass('crossnote-diagram');
    el.dataset.crossnoteSource = this.source;
    el.dataset.crossnoteLanguage = this.language;
    if (this.line !== undefined) el.dataset.crossnoteLine = String(this.line);
    el.dataset.crossnoteCode = createHash('sha256').update(this.code).digest('hex');
    this.key = this.service.key(this.owner ?? el, this.source, this.line, this.language);
    const tools = el.createDiv('crossnote-tools');
    this.status = tools.createSpan({ cls: 'crossnote-status', text: '等待渲染…' });
    const source = tools.createEl('button', { text: '定位源码', attr: { type: 'button' } });
    source.onclick = () => { this.click?.cancel(); if (this.service.editing) void this.service.editing.documents.source(this.displayed ?? { source: this.source, code: this.code, document: this.document, line: this.line, svg: '', environment: '' }); else this.service.navigate(this.source, this.line); };
    this.expand = tools.createEl('button', { text: '查看大图', attr: { type: 'button' } });
    this.expand.disabled = true;
    const open = () => { this.click?.cancel(); const svg = this.canvas.shadowRoot?.querySelector('svg'); if (!this.disposed && this.containerEl.isConnected && svg) this.service.viewer.open(svg, this.displayed); };
    this.expand.onclick = event => { event.stopPropagation(); open(); };
    this.copy = tools.createEl('button', { text: '复制 SVG', attr: { type: 'button' } });
    this.copy.disabled = true;
    tools.createEl('button', { text: '环境设置', attr: { type: 'button' } }).onclick = () => this.service.setup?.();
    this.copy.onclick = async () => { if (this.svg) { try { await navigator.clipboard.writeText(shareSvg(this.svg)); new Notice('已复制 SVG'); } catch (e) { new Notice(errorMessage(e)); } } };
    this.canvas = el.createDiv('crossnote-canvas');
    const shadow = this.canvas.attachShadow({ mode: 'open' });
    const style = el.ownerDocument.createElement('style');
    style.textContent = ':host{display:block;position:relative;color-scheme:light;background:white;color:#181818}:host>svg{display:block;max-width:100%!important;height:auto!important;margin:auto}svg text{cursor:text}';
    shadow.append(style);
    const slot = el.ownerDocument.createElement('slot'); slot.name = 'editor'; shadow.append(slot);
    this.click = new DiagramClick(() => this.service.timing.delayMs, open);
    this.events = new el.ownerDocument.defaultView!.AbortController();
    const options = { signal: this.events.signal };
    this.containerEl.addEventListener('mousedown', () => this.click!.cancel(), options);
    const ordinary = (event: MouseEvent) => event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !interactivePath(event);
    this.canvas.addEventListener('mousedown', event => { this.click!.press(); if (ordinary(event)) event.preventDefault(); }, options);
    this.canvas.addEventListener('click', event => { if (ordinary(event)) { event.stopPropagation(); if (!this.service.editing?.active(this.canvas, event)) this.click!.click(event.detail); } else this.click!.cancel(); }, options);
    this.canvas.addEventListener('dblclick', event => { if (ordinary(event)) { event.stopPropagation(); event.preventDefault(); this.click!.doubleClick(); void this.service.editing?.begin(this.canvas, event); } }, options);
    this.containerEl.addEventListener('contextmenu', () => this.click!.cancel(), options);
    const old = this.service.previous(this.key); if (old) this.show(old);
    this.schedule();
  }
  private show(baseline: RenderBaseline): void {
    this.click?.cancel();
    this.disconnectEditing?.();
    const shadow = this.canvas.shadowRoot!;
    const parent = this.containerEl.closest<HTMLElement>('.markdown-preview-view,.cm-scroller');
    const top = parent?.scrollTop;
    shadow.querySelector('svg')?.remove(); shadow.append(svgElement(baseline.svg, this.containerEl.ownerDocument));
    shadow.querySelector('pre')?.remove();
    if (parent && top !== undefined) parent.scrollTop = top;
    this.svg = baseline.svg; this.displayed = baseline; this.copy.disabled = false; this.expand.disabled = false;
    if (baseline.editable !== false && !this.containerEl.closest('.crossnote-export-host')) this.disconnectEditing = this.service.editing?.connect({ baseline, canvas: this.canvas, cancelClick: () => this.click?.cancel(), status: message => this.status.setText(message) });
  }
  schedule(): void {
    if (this.disposed) return;
    this.click?.cancel();
    this.controller?.abort(); clearTimeout(this.timer); const revision = ++this.revision;
    this.containerEl.dataset.crossnoteState = 'pending'; this.status.setText('正在渲染…');
    this.timer = setTimeout(() => void this.render(revision), this.service.settings().debounceMs);
  }
  private async render(revision: number): Promise<void> {
    const controller = this.controller = new AbortController();
    const file = this.service.absolute(this.source);
    try {
      // Watch even missing includes, so creating a dependency repairs a failed block.
      const dependencies = this.language === 'plantuml' ? await localIncludes(this.code, path.dirname(file)) : [];
      this.unwatch?.(); this.unwatch = this.service.watcher.watch(dependencies, () => this.schedule());
      const result = await this.service.runtime.render(this.code, file, controller.signal, this.language, this.containerEl.closest('.crossnote-export-host') ? 'export' : 'preview');
      if (revision !== this.revision || controller.signal.aborted) return;
      const baseline: RenderBaseline = { svg: result.svg, environment: result.environment, code: this.code, document: this.document, source: this.source, line: this.line, language: this.language, editable: !('editable' in result && result.editable === false) };
      this.show(baseline); this.service.remember(this.key, baseline);
      this.status.setText(baseline.editable === false ? 'Mermaid 原生显示 · 图上编辑暂停，请检查环境' : this.language === 'mermaid' ? 'Mermaid' : 'PlantUML'); this.containerEl.dataset.crossnoteState = 'ready';
      delete this.containerEl.dataset.crossnoteError;
    } catch (error) {
      if (revision !== this.revision || controller.signal.aborted) return;
      const message = errorMessage(error);
      if (this.language === 'mermaid') { this.disconnectEditing?.(); this.disconnectEditing = undefined; if (this.displayed) { this.displayed = { ...this.displayed, editable: false }; this.service.remember(this.key, this.displayed); } }
      if (!this.svg && !this.canvas.shadowRoot!.querySelector('pre')) { const pre = this.containerEl.ownerDocument.createElement('pre'); pre.textContent = this.code; this.canvas.shadowRoot!.append(pre); }
      this.status.setText(this.svg ? `渲染失败，保留上次结果：${message}` : `渲染失败：${message}`);
      this.containerEl.dataset.crossnoteState = 'error'; this.containerEl.dataset.crossnoteError = message;
    }
  }
  restoreSource(): void {
    this.click?.cancel();
    this.disconnectEditing?.();
    this.containerEl.replaceChildren(); this.containerEl.classList.remove('crossnote-diagram');
    for (const key of Object.keys(this.containerEl.dataset)) if (key.startsWith('crossnote')) delete this.containerEl.dataset[key];
    this.containerEl.createEl('pre').createEl('code', { text: this.code, cls: `language-${this.language}` });
  }
  onunload(): void { this.disposed = true; this.click?.cancel(); this.disconnectEditing?.(); this.events?.abort(); ++this.revision; clearTimeout(this.timer); this.controller?.abort(); this.unwatch?.(); this.service.blocks.delete(this); }
}
