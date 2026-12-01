import { MarkdownView, Notice, type App } from 'obsidian';
import { Transaction } from '@codemirror/state';
import type { Navigation } from './navigation';
import { fieldPatch } from './source';
import { locateDiagram } from './source-context';
import type { RenderBaseline, TextTarget } from './domain';
import { applyChanges, type PreparedEdit } from './domain';
import { sourceLocation, sourceLocationMessage, type SourceLocation, type TextSourceHint } from './source-location';

declare const require: (id: string) => any;

export class SourceDocuments {
  constructor(private app: App, private navigation: Navigation) {}
  current(source: string, owner?: HTMLElement): { text: string; view: MarkdownView } {
    const peers = this.navigation.markdownViews().filter(v => v.file?.path === source);
    const writers = peers.filter(v => v.getMode() === 'source');
    const views = writers.length ? writers : peers;
    if (!views.length) throw new Error('源笔记尚未打开，请先通过“定位源码”打开笔记');
    const contents = new Set(views.map(v => v.getViewData()));
    if (contents.size !== 1) throw new Error('同一笔记的多个窗口内容不一致，草稿已保留，请先处理窗口间的修改');
    const view = views.find(v => owner && v.contentEl.contains(owner))
      ?? views.find(v => owner && v.contentEl.ownerDocument === owner.ownerDocument && v.leaf === this.app.workspace.getMostRecentLeaf())
      ?? views.find(v => owner && v.contentEl.ownerDocument === owner.ownerDocument)
      ?? views[0];
    return { text: view.getViewData(), view };
  }
  async capture(source: string, owner?: HTMLElement): Promise<string> {
    if (this.navigation.markdownViews().some(v => v.file?.path === source)) return this.current(source, owner).text;
    const file = this.app.vault.getFileByPath(source);
    if (!file) throw new Error(`Source file not found: ${source}`);
    return this.app.vault.cachedRead(file);
  }
  async source(baseline: RenderBaseline, target?: TextTarget, options?: { hint?: TextSourceHint; reason?: string }): Promise<void> {
    let location: SourceLocation | undefined;
    try {
      const text = await this.capture(baseline.source);
      location = sourceLocation(text, baseline, target, options?.hint);
    } catch { /* Divergent views must not produce a guessed document offset. */ }
    if (location) await this.navigation.source(baseline.source, location.line, location.ch);
    else {
      const file = this.app.vault.getFileByPath(baseline.source);
      if (file) await this.app.workspace.getLeaf('split').openFile(file, { state: { mode: 'source' } });
    }
    if (options?.reason || (target || options?.hint) && location?.kind !== 'exact') new Notice(`${options?.reason ?? ''}${sourceLocationMessage(location)}`, 12000);
  }
  async writer(baseline: RenderBaseline, owner?: HTMLElement): Promise<MarkdownView> {
    if (!this.navigation.markdownViews().some(v => v.file?.path === baseline.source && v.getMode() === 'source')) {
      const file = this.app.vault.getFileByPath(baseline.source);
      if (!file) throw new Error(`Source file not found: ${baseline.source}`);
      // Native undo needs a source editor. Prepare it in an inactive tab without
      // navigation, selection changes, or taking focus from the diagram editor.
      const previous = this.app.workspace.getMostRecentLeaf();
      const focused = owner?.ownerDocument.activeElement as HTMLElement | null;
      const leaf = this.app.workspace.getLeaf('tab');
      const keepPrevious = () => {
        if (previous && this.app.workspace.getMostRecentLeaf() === leaf) {
          this.app.workspace.setActiveLeaf(previous, { focus: false });
          if (focused?.isConnected) focused.focus({ preventScroll: true });
        }
      };
      keepPrevious();
      await leaf.openFile(file, { active: false, state: { mode: 'source', source: true } });
      await leaf.loadIfDeferred();
      keepPrevious();
    }
    const current = this.current(baseline.source, owner);
    if (current.view.getMode() !== 'source') throw new Error('无法打开源笔记编辑器，草稿已保留');
    return current.view;
  }
  commit(baseline: RenderBaseline, _target: TextTarget, _value: string, expectedText: string, view: MarkdownView, prepared: PreparedEdit): void {
    const current = this.current(baseline.source, view.contentEl);
    if (current.text !== expectedText || current.view !== view) throw new Error('检查后源码又发生变化，请重试提交；草稿已保留');
    const fence = locateDiagram(current.text, baseline);
    if (prepared.baseline.source !== baseline.source || applyChanges(fence.code, prepared.changes) !== prepared.baseline.code) throw new Error('图表修改与已校验结果不一致；草稿已保留');
    const patches = prepared.changes.map(change => fieldPatch(current.text, fence, change.from, change.to, change.insert));
    const cm = [...this.navigation.editors].find(editor => view.contentEl.contains(editor.dom) && editor.state.doc.toString() === current.text);
    if (!cm) throw new Error('未找到当前源笔记的编辑器，草稿已保留');
    const isolate = require('@codemirror/commands').isolateHistory;
    if (!isolate) throw new Error('当前编辑器无法隔离撤销记录，草稿已保留');
    // No awaits between the final revision check and this single transaction.
    if (patches.length) cm.dispatch({ changes: patches, annotations: [isolate.of('full'), Transaction.userEvent.of('input.crossnote')] });
  }
}
