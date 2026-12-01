import { Modal, Notice, Scope, type App } from 'obsidian';
import type { DiagramRegistry } from './diagram-registry';
import { DraftStore, type TextDraft } from './drafts';
import { SourceDocuments } from './source-documents';
import { contexts, draftKey, locateDiagram } from './source-context';
import type { RenderBaseline } from './domain';
import { errorMessage } from './source';
import { textKeyLabel, textKeyMatches, type Settings } from './settings';
import { renderedSourceLine, type TextSourceHint } from './source-location';
import { DiagramSession } from './diagram-session';

export interface InlineSurface {
  baseline: RenderBaseline;
  canvas: HTMLElement;
  svg?: () => SVGSVGElement | null;
  viewport?: boolean;
  committed?(baseline: RenderBaseline): void;
  beforeSource?(): void;
  cancelClick(): void;
  status(message: string): void;
}
interface SurfaceState { surface: InlineSurface; abort: AbortController; mount?: EditorMount; busy: boolean }
interface EditorMount { id: string; index: number; form: HTMLDivElement; input: HTMLTextAreaElement; message: HTMLElement; unchanged(): boolean; position(): void; cleanup(): void }

export class TextEditing {
  private surfaces = new Set<SurfaceState>();
  private commits = new Set<string>();
  private dismissedClicks = new WeakSet<Event>();
  private disposed = false;
  constructor(private app: App, readonly documents: SourceDocuments, readonly drafts: DraftStore, private runtime: DiagramRegistry, private settings: () => Settings, private absolute: (source: string) => string) {
    if (drafts.error) new Notice(`无法读取图中文字草稿，原文件已保留：${drafts.error.message}`, 12000);
  }
  connect(surface: InlineSurface): () => void {
    const state: SurfaceState = { surface, abort: new AbortController(), busy: false };
    this.surfaces.add(state);
    void this.restore(state);
    return () => { state.abort.abort(); state.mount?.cleanup(); this.surfaces.delete(state); };
  }
  active(canvas: HTMLElement, event?: Event): boolean { return !!event && this.dismissedClicks.has(event) || [...this.surfaces].some(s => s.surface.canvas === canvas && (!!s.mount || s.busy)); }
  reposition(canvas: HTMLElement): void { for (const state of this.surfaces) if (state.surface.canvas === canvas) state.mount?.position(); }
  private svg(state: SurfaceState): SVGSVGElement | null { return state.surface.svg ? state.surface.svg() : state.surface.canvas.shadowRoot?.querySelector('svg') ?? null; }
  refreshKeys(): void {
    for (const state of this.surfaces) if (state.mount) {
      state.mount.form.querySelector('button')!.textContent = `提交 ${textKeyLabel(this.settings().textSubmitKey)}`;
      state.mount.message.textContent = state.mount.message.textContent!.replace(/ · .* 换行$/, ` · ${textKeyLabel(this.settings().textNewlineKey)} 换行`);
    }
  }
  private render(state: SurfaceState, code: string) {
    if (state.abort.signal.aborted || this.disposed) throw new Error('Operation cancelled');
    return this.runtime.render(code, this.absolute(state.surface.baseline.source), state.abort.signal, state.surface.baseline.language);
  }
  private async restore(state: SurfaceState): Promise<void> {
    const { baseline } = state.surface;
    for (const draft of this.drafts.all(baseline.source)) {
      try {
        const fence = locateDiagram(baseline.document, draft.baseline);
        if (fence.code !== baseline.code || fence.line !== baseline.line) continue;
        state.busy = true;
        const field = this.runtime.relocate(baseline.code, draft.baseline, draft.target);
        const unchanged = baseline.svg === draft.baseline.svg && baseline.environment === draft.baseline.environment;
        const target = unchanged && baseline.language !== 'mermaid' ? { ...draft.target, ...field } : await this.runtime.rebind(baseline, { ...draft.target, ...field }, this.absolute(baseline.source), state.abort.signal);
        if (!state.abort.signal.aborted) {
          // A commit/cancel can remove the draft while this surface is proving
          // its binding. Never resurrect an earlier asynchronous snapshot.
          const latest = this.drafts.get(draft.id); if (!latest) return;
          const restored = { ...latest, baseline, target: { ...target, ...contexts(baseline.code, field) } };
          this.saveDraft(restored); this.mount(state, restored, target.indices[0], false);
        }
        return;
      } catch (error) {
        if (!state.abort.signal.aborted) state.surface.status(`草稿已保留：${errorMessage(error)}。可用“恢复图中文字草稿”查看。`);
      } finally { state.busy = false; }
    }
  }
  async begin(canvas: HTMLElement, event: MouseEvent): Promise<void> {
    const state = [...this.surfaces].find(s => s.surface.canvas === canvas);
    if (!state || state.abort.signal.aborted) return;
    state.surface.cancelClick();
    if (state.busy) return;
    const node = event.composedPath().find(n => (n as Element).localName === 'text') as SVGTextElement | undefined;
    const texts = [...(this.svg(state)?.querySelectorAll('text') ?? [])];
    const index = node ? texts.indexOf(node) : -1;
    if (state.mount && (state.mount.index === index || !this.dismissUnchanged(state))) { state.mount.input.focus({ preventScroll: true }); return; }
    if (index < 0) return;
    const baseline = state.surface.baseline;
    const hint: TextSourceHint = { text: node!.textContent ?? '', line: renderedSourceLine(baseline.code, node!.closest('[data-source-line]')?.getAttribute('data-source-line') ?? null) };
    if (baseline.language === 'mermaid' && event.composedPath().some(n => (n as Element).classList?.contains('pele-sankey-value'))) {
      await this.fallback(baseline, '该数值由连接数据自动计算，请在源码中修改', undefined, state.surface.beforeSource, hint); return;
    }
    state.busy = true; state.surface.status('正在确认文字来源…');
    try {
      locateDiagram(state.surface.baseline.document, state.surface.baseline);
      const target = await this.runtime.map(state.surface.baseline, index, this.absolute(baseline.source), state.abort.signal);
      if (state.abort.signal.aborted) return;
      const id = draftKey(state.surface.baseline, target);
      const draft = this.drafts.get(id) ?? { id, baseline: state.surface.baseline, target, value: target.value, updatedAt: Date.now() };
      const saved = this.saveDraft(draft);
      const mounted = this.mount(state, draft, index, true);
      if (!saved && mounted) mounted.message.textContent = '草稿保存失败，请保留当前窗口';
      state.surface.status('文字编辑中');
    } catch (error) {
      if (!state.abort.signal.aborted) await this.fallback(baseline, errorMessage(error), undefined, state.surface.beforeSource, hint);
    } finally { state.busy = false; }
  }
  private saveDraft(draft: TextDraft): boolean {
    try { this.drafts.put(draft); return true; }
    catch (error) { new Notice(`草稿暂存在当前会话，保存失败：${errorMessage(error)}`, 10000); return false; }
  }
  private mount(state: SurfaceState, draft: TextDraft, index: number, focus: boolean): EditorMount | undefined {
    state.mount?.cleanup();
    const { canvas } = state.surface, doc = canvas.ownerDocument;
    const anchor = this.svg(state)?.querySelectorAll<SVGTextElement>('text')[index];
    if (!anchor) { state.surface.status('草稿已保留，请用“恢复图中文字草稿”查看'); return; }
    const form = doc.createElement('div'); form.className = 'crossnote-label-editor'; form.slot = 'editor'; form.setAttribute('role', 'group'); form.setAttribute('aria-label', '图中文字编辑');
    const input = doc.createElement('textarea'); input.value = draft.value; input.setAttribute('aria-label', '图中文字'); input.spellcheck = false;
    input.rows = Math.min(10, Math.max(2, draft.value.split('\n').length)); form.append(input);
    const actions = doc.createElement('div'); actions.className = 'crossnote-label-actions'; form.append(actions);
    const button = (label: string, action: () => void) => { const b = doc.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', action); actions.append(b); return b; };
    const submit = button(`提交 ${textKeyLabel(this.settings().textSubmitKey)}`, () => { void this.submit(draft.id, state); });
    button('取消 Esc', () => this.cancel(draft.id));
    button('定位源码', () => { state.surface.beforeSource?.(); void this.documents.source(draft.baseline, draft.target); });
    const message = doc.createElement('span'); message.className = 'crossnote-label-message'; message.textContent = `${focus ? '草稿已保存' : '草稿已恢复'} · ${textKeyLabel(this.settings().textNewlineKey)} 换行`; form.append(message);
    const resize = doc.createElement('button'); resize.type = 'button'; resize.className = 'crossnote-label-resize'; resize.setAttribute('aria-label', '调整文字输入框大小'); resize.title = '拖动调整宽度和高度；方向键微调'; form.append(resize);
    let composing = false;
    input.addEventListener('compositionstart', () => composing = true);
    input.addEventListener('compositionend', () => { composing = false; update(); });
    const update = () => {
      const current = this.drafts.get(draft.id); if (!current) return;
      const ok = this.saveDraft({ ...current, value: input.value });
      message.textContent = ok ? `草稿已保存 · ${textKeyLabel(this.settings().textNewlineKey)} 换行` : '草稿保存失败，请保留当前窗口';
      for (const peer of this.surfaces) if (peer !== state && peer.mount?.id === draft.id) peer.mount.input.value = input.value;
    };
    input.addEventListener('input', update);
    const handleKey = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.isComposing || composing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); this.cancel(draft.id); }
      else if (textKeyMatches(event, this.settings().textSubmitKey)) { event.preventDefault(); if (!event.repeat) void this.submit(draft.id, state); }
      else if (textKeyMatches(event, this.settings().textNewlineKey)) { event.preventDefault(); input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end'); update(); }
      else if (event.key === 'Enter') event.preventDefault();
    };
    const scope = new Scope();
    scope.register(null, 'Enter', event => { handleKey(event); return !event.defaultPrevented; });
    scope.register(null, 'Escape', event => { handleKey(event); return !event.defaultPrevented; });
    let scoped = false;
    const releaseScope = () => { if (scoped) { this.app.keymap.popScope(scope); scoped = false; } };
    input.addEventListener('focus', () => { if (!scoped) { this.app.keymap.pushScope(scope); scoped = true; } });
    input.addEventListener('blur', releaseScope);
    form.addEventListener('keydown', event => { if (!event.defaultPrevented) handleKey(event); });
    for (const name of ['mousedown', 'pointerdown', 'click', 'dblclick'] as const) form.addEventListener(name, event => event.stopPropagation());
    form.addEventListener('wheel', event => event.stopPropagation());
    const outsideClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.composedPath().includes(form)) return;
      // The same draft can be open in the embedded diagram and its viewer.
      // Interacting with either input must not remove the other input's draft.
      if ([...this.surfaces].some(peer => peer.mount?.id === draft.id && event.composedPath().includes(peer.mount.form))) return;
      if (this.dismissUnchanged(state)) {
        this.dismissedClicks.add(event);
        state.surface.cancelClick();
      }
    };
    // Dismiss on a completed click, leaving pointer capture, dragging, input
    // selection and IME composition to their existing handlers.
    doc.addEventListener('click', outsideClick, true);
    // Keep the textarea in light DOM so Obsidian recognizes native text input
    // focus instead of handling its shortcuts as diagram/workspace shortcuts.
    canvas.append(form); canvas.classList.add('crossnote-is-editing');
    const block = canvas.closest('.crossnote-diagram'); block?.classList.add('crossnote-has-editor');
    let preferredWidth = Math.max(220, Math.min(440, Math.max(anchor.getBoundingClientRect().width + 30, draft.value.length > 40 ? 360 : 240)));
    let preferredHeight: number | undefined;
    let resizing: { id: number; x: number; y: number; width: number; height: number } | undefined;
    const maxInputHeight = () => state.surface.viewport ? Math.max(62, canvas.clientHeight - 120) : Math.max(280, doc.defaultView!.innerHeight * .7);
    const position = () => {
      if (!anchor.isConnected) return;
      const box = anchor.getBoundingClientRect(), parent = canvas.getBoundingClientRect();
      const width = preferredWidth;
      form.style.width = `${Math.min(width, canvas.clientWidth - 8)}px`;
      input.style.maxHeight = `${maxInputHeight()}px`;
      if (preferredHeight !== undefined) input.style.height = `${Math.min(preferredHeight, maxInputHeight())}px`;
      const top = Math.max(4, Math.min(box.top - parent.top + canvas.scrollTop - 6, state.surface.viewport ? canvas.clientHeight - form.offsetHeight - 4 : Infinity));
      if (!state.surface.viewport) canvas.style.minHeight = `${Math.max(170, top + form.offsetHeight + 8)}px`;
      form.style.left = `${Math.max(4, Math.min(box.left - parent.left + canvas.scrollLeft, canvas.clientWidth - Math.min(width, canvas.clientWidth - 8) - 4))}px`;
      form.style.top = `${top}px`;
      submit.textContent = `提交 ${textKeyLabel(this.settings().textSubmitKey)}`;
    };
    const setSize = (width: number, height: number) => {
      preferredWidth = Math.max(Math.min(220, canvas.clientWidth - 8), Math.min(width, canvas.clientWidth - 8));
      preferredHeight = Math.max(62, Math.min(height, maxInputHeight()));
      position();
    };
    resize.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      resizing = { id: event.pointerId, x: event.clientX, y: event.clientY, width: form.offsetWidth, height: input.offsetHeight };
      resize.setPointerCapture(event.pointerId);
    });
    resize.addEventListener('pointermove', event => {
      if (resizing?.id !== event.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      setSize(resizing.width + event.clientX - resizing.x, resizing.height + event.clientY - resizing.y);
    });
    const stopResize = () => {
      const id = resizing?.id; resizing = undefined;
      if (id !== undefined && resize.hasPointerCapture(id)) resize.releasePointerCapture(id);
    };
    resize.addEventListener('pointerup', event => { if (resizing?.id === event.pointerId) { stopResize(); input.focus({ preventScroll: true }); } });
    resize.addEventListener('pointercancel', stopResize);
    resize.addEventListener('lostpointercapture', stopResize);
    resize.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const delta = event.shiftKey ? 40 : 10;
      setSize(form.offsetWidth + (event.key === 'ArrowRight' ? delta : event.key === 'ArrowLeft' ? -delta : 0), input.offsetHeight + (event.key === 'ArrowDown' ? delta : event.key === 'ArrowUp' ? -delta : 0));
    });
    const observer = new doc.defaultView!.ResizeObserver(position); observer.observe(canvas); observer.observe(form); position();
    state.mount = { id: draft.id, index, form, input, message, unchanged: () => !composing && input.value === draft.target.value, position, cleanup: () => { const focused = form.contains(doc.activeElement); doc.removeEventListener('click', outsideClick, true); stopResize(); releaseScope(); observer.disconnect(); form.remove(); canvas.style.removeProperty('min-height'); canvas.classList.remove('crossnote-is-editing'); block?.classList.remove('crossnote-has-editor'); state.mount = undefined; if (focused && state.surface.viewport && canvas.isConnected) canvas.focus({ preventScroll: true }); } };
    if (focus) input.focus({ preventScroll: true });
    return state.mount;
  }
  private dismissUnchanged(state: SurfaceState): boolean {
    const mount = state.mount;
    if (!mount || state.busy || [...this.surfaces].some(peer => peer.mount?.id === mount.id && !peer.mount.unchanged())) return false;
    return this.cancel(mount.id);
  }
  private cancel(id: string): boolean {
    if (this.commits.has(id)) return false;
    try { this.drafts.remove(id); } catch (error) { new Notice(`无法清理草稿：${errorMessage(error)}`); return false; }
    this.unmount(id);
    return true;
  }
  private unmount(id: string): void {
    for (const state of this.surfaces) if (state.mount?.id === id) { state.mount.cleanup(); state.surface.status(state.surface.baseline.language === 'mermaid' ? 'Mermaid' : 'PlantUML'); }
  }
  private async submit(id: string, state: SurfaceState): Promise<void> {
    const draft = this.drafts.get(id); if (!draft || this.commits.has(id)) return;
    this.commits.add(id);
    if (state.mount) state.mount.message.textContent = '正在检查当前源码…';
    try {
      const view = await this.documents.writer(draft.baseline, state.surface.canvas);
      const operation = await new DiagramSession(this.runtime).prepare(draft.baseline, draft.target, draft.value, this.absolute(draft.baseline.source), {
        read: () => this.documents.current(draft.baseline.source, view.contentEl).text,
        locate: locateDiagram,
        commit: (expected, prepared) => this.documents.commit(draft.baseline, draft.target, draft.value, expected, view, prepared),
      });
      const { prepared } = operation;
      if (this.disposed) return;
      if (this.drafts.get(id)?.value !== draft.value) throw new Error('检查期间输入又发生变化，请重试提交；草稿已保留');
      operation.commit();
      try { this.drafts.remove(id); } catch (error) { new Notice(`文字已提交，但草稿清理失败：${errorMessage(error)}`, 10000); }
      this.unmount(id);
      if (!state.abort.signal.aborted) {
        try { state.surface.committed?.({ ...prepared.baseline, document: view.getViewData(), line: operation.line }); }
        catch (error) { new Notice(`文字已提交，但预览更新失败，请重新打开图表：${errorMessage(error)}`, 10000); }
      }
      new Notice('图中文字已更新');
    } catch (error) {
      if (state.mount) state.mount.message.textContent = `未提交：${errorMessage(error)}`;
      if (!this.disposed) await this.fallback(draft.baseline, errorMessage(error), draft, state.surface.beforeSource);
    } finally { this.commits.delete(id); }
  }
  private async fallback(baseline: RenderBaseline, reason: string, draft?: TextDraft, beforeSource?: () => void, hint?: TextSourceHint): Promise<void> {
    beforeSource?.();
    await this.documents.source(baseline, draft?.target, { hint, reason: `${reason}。${draft ? '草稿保留在“恢复图中文字草稿”。' : ''}` });
  }
  showDrafts(): void {
    const modal = new Modal(this.app); modal.titleEl.setText('图中文字草稿');
    const drafts = this.drafts.all();
    if (!drafts.length) modal.contentEl.createEl('p', { text: '没有未提交的草稿。' });
    for (const draft of drafts) {
      const entry = modal.contentEl.createDiv('crossnote-draft-entry');
      entry.createEl('p', { text: draft.baseline.source });
      const text = entry.createEl('textarea', { attr: { 'aria-label': '未提交草稿', readonly: 'true' } }); text.value = draft.value; text.style.width = '100%';
      entry.createEl('button', { text: '复制草稿' }).onclick = () => { void navigator.clipboard.writeText(draft.value).then(() => new Notice('已复制草稿')).catch(e => new Notice(errorMessage(e))); };
      entry.createEl('button', { text: '定位源码' }).onclick = () => { modal.close(); void this.documents.source(draft.baseline, draft.target); };
      entry.createEl('button', { text: '丢弃草稿' }).onclick = () => { this.cancel(draft.id); if (!this.drafts.get(draft.id)) entry.remove(); };
    }
    modal.open();
  }
  close(): void { this.disposed = true; for (const state of [...this.surfaces]) { state.abort.abort(); state.mount?.cleanup(); } this.surfaces.clear(); }
}
