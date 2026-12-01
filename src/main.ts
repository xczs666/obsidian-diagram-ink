import { apiVersion, FileSystemAdapter, MarkdownView, Modal, Notice, Plugin, Setting } from 'obsidian';
import { mkdir, writeFile, readFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { loadSettings, type Settings } from './settings';
import { DiagramInkSettings } from './settings-ui';
import { NATIVE_NAME, PlantUmlRuntime } from './runtime';
import { DiagramService } from './diagrams';
import { Navigation } from './navigation';
import { editorExtension, refreshEditor } from './editor';
import { collectSnapshot } from './export';
import { printPdf, browserExecutable } from './pdf';
import { LANGUAGES, diagramFences, errorMessage } from './source';
import { processResources } from './resources';
import { ClickTiming } from './gestures';
import { DiagramViewer } from './viewer';
import { DraftStore } from './drafts';
import { SourceDocuments } from './source-documents';
import { TextEditing } from './text-editing';
import { MermaidHostBackend } from './mermaid-runtime';
import { DiagramRegistry } from './diagram-registry';
import { CapabilityService, type CapabilityId } from './capabilities';
import { EnvironmentModal } from './environment-ui';
import { findExecutable } from './tools';
import { runProcess } from './process';

declare const require: (name: string) => any;
export default class DiagramInk extends Plugin {
  declare settings: Settings;
  runtime!: PlantUmlRuntime;
  diagrams!: DiagramService;
  navigation!: Navigation;
  viewer!: DiagramViewer;
  clickTiming!: ClickTiming;
  editing!: TextEditing;
  mermaid = new MermaidHostBackend();
  engines!: DiagramRegistry;
  capabilities!: CapabilityService;
  private settingsWrites: Promise<void> = Promise.resolve();
  private exports = new Set<AbortController>();
  private pluginDirectory = '';
  private interval?: number;
  private disposed = false;
  private capabilityPaths = '';
  async onload(): Promise<void> {
    if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error('Diagram Ink requires a desktop filesystem vault');
    this.settings = loadSettings(await this.loadData());
    this.pluginDirectory = this.app.vault.adapter.getFullPath(this.manifest.dir!);
    this.runtime = new PlantUmlRuntime(() => this.settings, path.join(this.pluginDirectory, 'resources', NATIVE_NAME));
    this.engines = new DiagramRegistry(this.runtime, this.mermaid);
    this.navigation = new Navigation(this.app, () => this.settings, () => this.saveSettings(false));
    const documents = new SourceDocuments(this.app, this.navigation);
    this.editing = new TextEditing(this.app, documents, DraftStore.migrate(this.pluginDirectory), this.engines, () => this.settings, source => this.absolute(source));
    const stylesheet = await readFile(path.join(this.pluginDirectory, 'styles.css'), 'utf8');
    this.viewer = new DiagramViewer(this.app, () => this.settings, stylesheet, this.editing);
    this.clickTiming = new ClickTiming(() => this.settings.diagramClickDelayMs);
    await this.clickTiming.refresh();
    this.diagrams = new DiagramService(this.engines, stylesheet, () => this.settings, source => this.absolute(source), (source, line) => { void this.navigation.source(source, line); }, this.viewer, this.clickTiming, this.editing, () => { void this.diagnose(); });
    this.capabilities = new CapabilityService({
      plantuml: async signal => {
        const { native } = await this.runtime.paths(signal);
        await this.runtime.render('A -> B: 中文示例', path.join(tmpdir(), 'diagram-ink-diagnostic.md'), signal);
        return { version: native.version, architecture: native.binary.arches.join('+'), mode: native.origin };
      },
      graphviz: async signal => {
        const executable = await findExecutable(this.settings.dotPath, ['dot']);
        const result = await runProcess(executable, ['-Tsvg'], { signal, timeoutMs: 8000, input: 'digraph test { a [label="中文"]; a -> b }', maxBytes: 1024 * 1024 });
        if (result.code !== 0 || !result.stdout.includes('<svg')) throw new Error('Graphviz SVG check failed');
        return {};
      },
      mermaid: signal => this.mermaid.check(signal),
      pdf: async signal => {
        const executable = await browserExecutable(this.settings.browserPath);
        const result = await runProcess(executable, ['--version'], { signal, timeoutMs: 8000, maxBytes: 65536 });
        if (result.code !== 0) throw new Error('Browser version check failed');
        return { version: /\b\d+\.\d+(?:\.\d+){0,2}/.exec(result.stdout + result.stderr)?.[0], mode: 'browser discovered; export checked on use' };
      },
    });
    this.capabilityPaths = JSON.stringify([this.settings.nativePath, this.settings.dotPath, this.settings.browserPath]);
    // Reading consumes Mermaid before the built-in postprocessor. Live Preview
    // has a hardcoded Mermaid route, overridden by our higher-priority CM field.
    this.registerMarkdownCodeBlockProcessor('mermaid', async (code, el, ctx) => {
      if (this.disposed) return;
      if (!this.settings.livePreview && el.closest('.markdown-source-view')) { el.createEl('pre').createEl('code', { text: code }); return; }
      let text = ''; try { text = await documents.capture(ctx.sourcePath, el); } catch { /* Rendering may continue; writes require a confirmed source. */ }
      const section = ctx.getSectionInfo(el);
      const candidates = diagramFences(text).filter(f => f.language === 'mermaid' && f.code.trimEnd() === code.trimEnd());
      const fence = candidates.find(f => f.line === section?.lineStart) ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (!this.disposed) this.diagrams.reading(fence?.code ?? code.replace(/\n$/, ''), el, ctx, fence?.line ?? section?.lineStart, text, 'mermaid');
    }, -100);
    // The postprocessor participates in native rendering, including transclusions.
    this.registerMarkdownPostProcessor(async (el, ctx) => {
      if (this.disposed) return;
      const section = ctx.getSectionInfo(el);
      const codes = [...el.querySelectorAll<HTMLElement>('pre > code')].filter(code => [...code.classList].some(c => c !== 'language-mermaid' && LANGUAGES.includes(c.replace(/^language-/, ''))));
      let text = '';
      if (codes.length) { try { text = await documents.capture(ctx.sourcePath, el); } catch { /* Reading remains available when a source document cannot be confirmed. */ } }
      for (const code of codes) {
        const language = [...code.classList].map(c => c.replace(/^language-/, '')).find(c => LANGUAGES.includes(c));
        if (!language) continue;
        // Live Preview is owned by our CM6 extension so its toggle never changes reading mode.
        if (el.closest('.markdown-source-view')) continue;
        const pre = code.parentElement!;
        const container = document.createElement('div'); pre.replaceWith(container);
        let line = codes.length === 1 ? section?.lineStart : undefined;
        const candidates = diagramFences(text).filter(f => f.code.trimEnd() === (code.textContent ?? '').trimEnd());
        const matched = candidates.find(f => f.line === line) ?? (candidates.length === 1 ? candidates[0] : undefined);
        if (matched) line = matched.line;
        if (!this.disposed) this.diagrams.reading(matched?.code ?? (code.textContent ?? '').replace(/\n$/, ''), container, ctx, line, text);
      }
      this.navigation.annotate(el, ctx);
      processResources(el, ctx, this.diagrams.watcher, source => this.absolute(source));
    }, 100);
    this.registerEditorExtension(editorExtension(this.diagrams, this.navigation));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.navigation.refresh()));
    this.registerEvent(this.app.workspace.on('file-open', () => this.navigation.refresh()));
    this.registerEvent(this.app.workspace.on('editor-change', () => this.navigation.refresh()));
    this.app.workspace.onLayoutReady(() => { if (this.disposed) return; this.navigation.refresh(); for (const view of this.navigation.markdownViews()) view.previewMode.rerender(true); void this.capabilities.check(); });
    this.interval = window.setInterval(() => this.navigation.refresh(), 1500); this.registerInterval(this.interval);
    this.addSettingTab(new DiagramInkSettings(this));
    const withView = (action: (view: MarkdownView) => unknown | Promise<unknown>) => (checking: boolean) => { const view = this.app.workspace.getActiveViewOfType(MarkdownView); if (!view?.file) return false; if (!checking) void Promise.resolve(action(view)).catch(e => new Notice(errorMessage(e), 10000)); return true; };
    this.addCommand({ id: 'open-browser', name: '在默认浏览器打开静态预览', checkCallback: withView(view => this.exportNote(view, 'browser')) });
    this.addCommand({ id: 'export-html', name: '导出静态 HTML', checkCallback: withView(view => this.chooseExport(view, 'html')) });
    this.addCommand({ id: 'export-pdf', name: '导出 PDF', checkCallback: withView(view => this.chooseExport(view, 'pdf')) });
    this.addCommand({ id: 'locate-reading', name: '在阅读分栏定位当前源码', checkCallback: withView(view => this.navigation.reading(view)) });
    this.addCommand({ id: 'refresh', name: '刷新图表与本地资源', callback: () => this.diagrams.refresh() });
    this.addCommand({ id: 'toggle-live-preview', name: '切换编辑时的图表预览', callback: async () => { this.settings.livePreview = !this.settings.livePreview; await this.saveSettings(); new Notice(`图表实时预览已${this.settings.livePreview ? '开启' : '关闭'}`); } });
    this.addCommand({ id: 'toggle-outline', name: '显示或隐藏浮动目录', callback: async () => { this.settings.outline = !this.settings.outline; await this.saveSettings(false); } });
    this.addCommand({ id: 'diagnose', name: '检查本机渲染环境', callback: () => void this.diagnose() });
    this.addCommand({ id: 'text-drafts', name: '恢复图中文字草稿', callback: () => this.editing.showDrafts() });
    this.addCommand({ id: 'cancel-exports', name: '取消正在进行的导出', callback: () => { for (const controller of this.exports) controller.abort(); } });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, _editor, info) => {
      if (!(info instanceof MarkdownView)) return;
      menu.addSeparator(); menu.addItem(i => i.setTitle('Diagram Ink：浏览器静态预览').setIcon('globe').onClick(() => { void this.exportNote(info, 'browser').catch(e => new Notice(errorMessage(e), 10000)); }));
      menu.addItem(i => i.setTitle('Diagram Ink：导出 PDF').setIcon('file-down').onClick(() => this.chooseExport(info, 'pdf')));
      menu.addItem(i => i.setTitle('Diagram Ink：定位阅读内容').setIcon('book-open').onClick(() => { void this.navigation.reading(info); }));
    }));
  }
  absolute(source: string): string { return (this.app.vault.adapter as FileSystemAdapter).getFullPath(source); }
  async saveSettings(refresh = true): Promise<void> {
    await this.persistSettings();
    this.applySettings(refresh);
  }
  async persistSettings(): Promise<void> {
    const snapshot = { ...this.settings };
    const write = this.settingsWrites.then(() => this.saveData(snapshot));
    this.settingsWrites = write.catch(() => {});
    await write;
  }
  applySettings(refresh = true): void {
    const paths = JSON.stringify([this.settings.nativePath, this.settings.dotPath, this.settings.browserPath]);
    if (paths !== this.capabilityPaths) { this.capabilityPaths = paths; this.capabilities?.invalidate(); }
    if (refresh) { this.diagrams.refresh(); for (const editor of this.navigation.editors) editor.dispatch({ effects: refreshEditor.of() }); this.app.workspace.trigger('post-processor-change'); }
    this.navigation.refresh();
    this.viewer.refresh();
    this.editing.refreshKeys();
  }
  chooseExport(view: MarkdownView, format: 'html' | 'pdf'): void { new ExportDestination(this, view, format).open(); }
  async snapshot(view: MarkdownView, signal?: AbortSignal): Promise<string> { return collectSnapshot({ app: this.app, view, timeoutMs: this.settings.exportTimeoutMs, signal }); }
  async exportNote(view: MarkdownView, format: 'browser' | 'html' | 'pdf', destination?: string, overwrite = false): Promise<string> {
    const controller = new AbortController(); this.exports.add(controller);
    const notice = new Notice('正在收集完整笔记与已完成的查询结果…', 0);
    try {
      const html = await this.snapshot(view, controller.signal);
      const exports = path.join(this.pluginDirectory, 'exports'); await mkdir(exports, { recursive: true });
      const name = `${view.file!.basename.replace(/[/\\:]/g, '_')}-${Date.now()}.html`;
      const temporary = path.join(exports, name);
      if (format === 'browser') { await writeFile(temporary, html, { flag: 'wx' }); await require('electron').shell.openExternal(pathToFileURL(temporary).href); new Notice('已打开静态预览'); return temporary; }
      if (!destination || !path.isAbsolute(destination)) throw new Error('Choose an absolute destination path');
      let bytes: string | Buffer = html;
      if (format === 'pdf') {
        const scratch = await mkdtemp(path.join(tmpdir(), 'diagram-ink-pdf-'));
        try { const input = path.join(scratch, 'snapshot.html'); await writeFile(input, html, { flag: 'wx' }); bytes = await printPdf(input, this.settings.browserPath, this.settings.exportTimeoutMs, controller.signal); }
        finally { await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
      }
      await writeFile(destination, bytes, { flag: overwrite ? 'w' : 'wx' });
      new Notice(`已导出：${destination}`, 8000); return destination;
    } finally { notice.hide(); this.exports.delete(controller); }
  }
  async diagnose(installation?: CapabilityId): Promise<void> {
    new EnvironmentModal(this, installation).open();
  }
  environmentDiagnostic(): string { return this.capabilities.diagnostic(this.manifest.version, apiVersion); }
  async chooseTool(key: 'nativePath' | 'dotPath' | 'browserPath'): Promise<boolean> {
    const input = activeDocument.body.createEl('input', { attr: { type: 'file', hidden: '' } });
    return new Promise(resolve => {
      input.addEventListener('cancel', () => { input.remove(); resolve(false); }, { once: true });
      input.addEventListener('change', () => { void (async () => {
        try { const file = input.files?.[0]; if (!file) return resolve(false); const value = require('electron').webUtils?.getPathForFile(file) || (file as File & { path?: string }).path; if (!value) throw new Error('File path unavailable'); this.settings[key] = value; await this.saveSettings(); resolve(true); }
        catch { new Notice('无法选择该文件，请手动填写可执行文件的完整路径。'); resolve(false); }
        finally { input.remove(); }
      })(); }, { once: true });
      input.click();
    });
  }
  onunload(): void { this.disposed = true; this.capabilities?.close(); this.editing?.close(); this.viewer?.close(); this.clickTiming?.close(); for (const c of this.exports) c.abort(); const views = this.navigation?.markdownViews() ?? []; this.navigation?.close(); this.diagrams?.close(); for (const view of views) view.previewMode.rerender(true); }
}
class ExportDestination extends Modal {
  constructor(private plugin: DiagramInk, private view: MarkdownView, private format: 'html' | 'pdf') { super(plugin.app); }
  onOpen(): void {
    this.titleEl.setText(`导出 ${this.format.toUpperCase()}`);
    let destination = path.join(homedir(), 'Downloads', `${this.view.file!.basename}.${this.format}`); let overwrite = false;
    new Setting(this.contentEl).setName('保存路径').addText(t => t.setValue(destination).onChange(v => { destination = v.trim(); }));
    new Setting(this.contentEl).setName('覆盖已有同名文件').addToggle(t => t.onChange(v => { overwrite = v; }));
    new Setting(this.contentEl).addButton(b => b.setButtonText('导出').setCta().onClick(async () => { b.setDisabled(true); try { await this.plugin.exportNote(this.view, this.format, destination, overwrite); this.close(); } catch (e) { new Notice(errorMessage(e), 10000); b.setDisabled(false); } }));
  }
  onClose(): void { this.contentEl.empty(); }
}
