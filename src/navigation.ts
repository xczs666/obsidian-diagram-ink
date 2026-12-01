import { MarkdownView, MarkdownRenderChild, Menu, Notice, type App, type MarkdownPostProcessorContext } from 'obsidian';
import type { EditorView } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import type { Settings } from './settings';
import type { EditorBridge } from './editor';
import { parser } from '@lezer/markdown';

export interface Heading { text: string; level: number; line: number }
export function headings(text: string): Heading[] {
  const found: Heading[] = [];
  parser.parse(text).iterate({ enter(ref) {
    if (!/^(?:ATX|Setext)Heading/.test(ref.name)) return;
    const raw = text.slice(ref.from, ref.to);
    const first = raw.split('\n')[0].replace(/^(?:\s*>\s*)*/, '');
    const match = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/.exec(first);
    found.push({ text: (match?.[2] ?? first).trim(), level: Number(ref.name.slice(-1)) || match?.[1].length || 1, line: text.slice(0, ref.from).split('\n').length - 1 });
    return false;
  }});
  return found;
}
export class Navigation implements EditorBridge {
  readonly editors = new Set<EditorView>();
  private views = new Map<MarkdownView, { outline: HTMLElement; cleanup: () => void; text: string }>();
  private suppressed = new WeakMap<MarkdownView, number>();
  private disposed = false;
  constructor(private app: App, private settings: () => Settings, private save: () => Promise<void>) {}
  markdownViews(): MarkdownView[] { const views: MarkdownView[] = []; this.app.workspace.iterateAllLeaves(l => { if (l.view instanceof MarkdownView) views.push(l.view); }); return views; }
  async source(source: string, line?: number, ch = 0): Promise<void> {
    if (line === undefined) { new Notice('此内容没有可用的源码位置'); return; }
    let view = this.markdownViews().find(v => v.file?.path === source && v.getMode() === 'source');
    if (!view) {
      const file = this.app.vault.getFileByPath(source); if (!file) { new Notice(`Source file not found: ${source}`); return; }
      const leaf = this.app.workspace.getLeaf('split'); await leaf.openFile(file, { state: { mode: 'source' } });
      if (leaf.view instanceof MarkdownView) view = leaf.view;
    }
    if (view) {
      for (const peer of this.markdownViews()) if (peer.file?.path === source) this.suppressed.set(peer, Date.now() + 350);
      this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
      const row = Math.max(0, Math.min(line, view.editor.lineCount() - 1));
      const pos = { line: row, ch: Math.max(0, Math.min(ch, view.editor.getLine(row).length)) };
      view.editor.setCursor(pos); view.editor.focus();
      // A new split first lays out at its inherited position. Apply the explicit
      // navigation after that layout so its initial scroll event cannot undo it.
      await new Promise<void>(resolve => { const win = view!.containerEl.ownerDocument.defaultView!; win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())); });
      view.editor.scrollIntoView({ from: pos, to: pos }, true);
    }
  }
  async reading(view: MarkdownView): Promise<void> {
    const line = view.editor.getCursor().line;
    let target = this.markdownViews().find(v => v !== view && v.file?.path === view.file?.path && v.getMode() === 'preview');
    if (!target && view.file) { const leaf = this.app.workspace.getLeaf('split'); await leaf.openFile(view.file, { state: { mode: 'preview' } }); if (leaf.view instanceof MarkdownView) target = leaf.view; }
    target?.previewMode.applyScroll(line);
  }
  annotate(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const info = ctx.getSectionInfo(el);
    if (info) { el.dataset.crossnoteSource = ctx.sourcePath; el.dataset.crossnoteLine = String(info.lineStart); }
    const handler = (event: MouseEvent) => {
      // Child processors (including embeds) own the more specific mapping.
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-crossnote-source]') !== el || target?.closest('.crossnote-diagram')) return;
      if (target?.closest('a,button,input,textarea,select,summary')) return;
      event.preventDefault(); event.stopPropagation();
      const menu = new Menu(); menu.addItem(i => i.setTitle('定位源码 · Diagram Ink').setIcon('code').onClick(() => { const current = ctx.getSectionInfo(el); void this.source(ctx.sourcePath, current?.lineStart); })); menu.showAtMouseEvent(event);
    };
    el.addEventListener('contextmenu', handler);
    const child = new MarkdownRenderChild(el); child.register(() => el.removeEventListener('contextmenu', handler)); ctx.addChild(child);
  }
  scrolled(editor: EditorView): void {
    const owner = this.markdownViews().find(v => v.getMode() === 'source' && v.contentEl.contains(editor.dom));
    if (owner) this.sync(owner);
  }
  private sync(owner: MarkdownView): void {
    if (!this.settings().syncScroll || !owner.containerEl.getClientRects().length || Date.now() < (this.suppressed.get(owner) ?? 0)) return;
    const line = owner.currentMode.getScroll();
    for (const other of this.markdownViews()) if (other !== owner && owner.file?.path === other.file?.path && other.getMode() !== owner.getMode()) {
      this.suppressed.set(other, Date.now() + 180); other.currentMode.applyScroll(line);
    }
    this.highlight(owner);
  }
  refresh(): void {
    if (this.disposed) return;
    const current = new Set(this.markdownViews());
    for (const [view, state] of this.views) if (!current.has(view)) { state.cleanup(); this.views.delete(view); }
    for (const view of current) {
      let entry = this.views.get(view);
      if (!entry) {
        const outline = view.contentEl.createDiv('crossnote-outline');
        const scroll = (e: Event) => { if ((e.target as HTMLElement).classList?.contains('markdown-preview-view')) { this.sync(view); this.highlight(view); } };
        view.contentEl.addEventListener('scroll', scroll, true);
        entry = { outline, text: '', cleanup: () => { view.contentEl.removeEventListener('scroll', scroll, true); outline.remove(); } }; this.views.set(view, entry);
      }
      entry.outline.hidden = !this.settings().outline;
      const text = view.getViewData();
      if (entry.text !== text || !entry.outline.firstChild) { entry.text = text; this.draw(view, entry.outline, headings(text)); }
      this.layout(entry.outline); this.highlight(view);
    }
  }
  private layout(el: HTMLElement): void {
    const s = this.settings();
    el.style.width = `${s.outlineWidth}px`; el.style.height = s.outlineOpen ? `${s.outlineHeight}px` : 'auto';
    el.style.maxHeight = '80%';
    el.style.left = s.outlineX < 0 ? 'auto' : `${Math.min(s.outlineX, Math.max(0, (el.parentElement?.clientWidth ?? 700) - 160))}px`;
    el.style.right = s.outlineX < 0 ? '16px' : 'auto'; el.style.top = `${s.outlineY}px`;
    el.classList.toggle('is-collapsed', !s.outlineOpen);
  }
  private draw(view: MarkdownView, el: HTMLElement, items: Heading[]): void {
    el.replaceChildren();
    const header = el.createDiv('crossnote-outline-header');
    const collapse = header.createEl('button', { text: this.settings().outlineOpen ? '▾ 目录' : '▸ 目录', attr: { type: 'button', 'aria-label': '折叠目录' } });
    collapse.onclick = () => { this.settings().outlineOpen = !this.settings().outlineOpen; for (const [v, entry] of this.views) this.draw(v, entry.outline, headings(v.getViewData())); void this.save(); };
    const close = header.createEl('button', { text: '×', attr: { type: 'button', 'aria-label': '关闭目录' } });
    close.onclick = () => { this.settings().outline = false; this.refresh(); void this.save(); };
    const list = el.createDiv('crossnote-outline-list'); list.hidden = !this.settings().outlineOpen;
    for (const item of items) {
      const button = list.createEl('button', { text: item.text, attr: { type: 'button', 'data-line': String(item.line) } });
      button.style.paddingLeft = `${8 + (item.level - 1) * 12}px`;
      button.onclick = () => { view.currentMode.applyScroll(item.line); if (view.getMode() === 'source') view.editor.setCursor({ line: item.line, ch: 0 }); };
    }
    header.onpointerdown = event => {
      if ((event.target as Element).closest('button')) return;
      event.preventDefault(); header.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, left: el.offsetLeft, top: el.offsetTop };
      header.onpointermove = e => { const s = this.settings(); s.outlineX = Math.max(0, Math.min(start.left + e.clientX - start.x, (el.parentElement?.clientWidth ?? 700) - el.offsetWidth)); s.outlineY = Math.max(0, Math.min(start.top + e.clientY - start.y, (el.parentElement?.clientHeight ?? 700) - 40)); this.layout(el); };
      header.onpointerup = () => { header.onpointermove = null; header.onpointerup = null; void this.save(); };
    };
    const resize = el.createDiv('crossnote-outline-resize'); resize.setAttribute('aria-label', '调整目录大小'); resize.hidden = !this.settings().outlineOpen;
    resize.onpointerdown = event => {
      event.preventDefault(); resize.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, w: el.offsetWidth, h: el.offsetHeight };
      resize.onpointermove = e => { const s = this.settings(); s.outlineWidth = Math.max(160, Math.min(600, start.w + e.clientX - start.x)); s.outlineHeight = Math.max(100, Math.min(800, start.h + e.clientY - start.y)); this.layout(el); };
      resize.onpointerup = () => { resize.onpointermove = null; resize.onpointerup = null; void this.save(); };
    };
    this.layout(el);
  }
  private highlight(view: MarkdownView): void {
    const outline = this.views.get(view)?.outline; if (!outline) return;
    const line = view.currentMode.getScroll(); const buttons = [...outline.querySelectorAll<HTMLButtonElement>('button[data-line]')];
    let selected: HTMLButtonElement | undefined; for (const button of buttons) if (Number(button.dataset.line) <= line + 1) selected = button;
    for (const button of buttons) button.classList.toggle('is-active', button === selected);
  }
  close(): void { this.disposed = true; for (const value of this.views.values()) value.cleanup(); this.views.clear(); this.editors.clear(); }
}
