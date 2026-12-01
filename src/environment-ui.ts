import { Modal, Setting, Notice } from 'obsidian';
import type DiagramInk from './main';
import { NATIVE_CATALOG, PLANTUML_VERSION } from './tools';
import { platformInfo } from './platform';
import type { Capability, CapabilityId } from './capabilities';

const names: Record<CapabilityId, string> = { plantuml: 'PlantUML', graphviz: 'Graphviz', mermaid: 'Mermaid 图上编辑', pdf: 'PDF 浏览器' };
const status = { ready: '可用', missing: '尚未安装', unavailable: '需要处理', timeout: '检查超时', cancelled: '检查已取消' };
const effect: Record<CapabilityId, string> = { plantuml: '仅影响 PlantUML 图；Mermaid 可继续使用。', graphviz: '仅影响需要 dot 布局的图型；时序图等可继续使用。', mermaid: '增强编辑不可用时保留宿主可提供的 Mermaid 显示。草稿继续保留。', pdf: '仅影响 PDF；阅读、编辑和 HTML 导出可继续使用。' };
const reasons: Record<string, string> = { invalid_path: '已配置的路径不可用，请重新选择。', permission: '没有执行权限，请在系统中处理后复检。', wrong_format: '请选择原生可执行程序，Java 包装脚本或 JAR 不适用。', wrong_arch: '程序的系统或芯片架构不匹配。', version_mismatch: `请选择 PlantUML ${PLANTUML_VERSION}。`, startup_failed: '程序启动失败，请检查系统版本、运行库或系统拦截提示。', changed: '程序在检查中发生变化，请重试。' };

export class EnvironmentModal extends Modal {
  private revision = 0;
  private panel!: HTMLElement;
  private guides = new Map<CapabilityId, HTMLElement>();
  constructor(private plugin: DiagramInk, private installation?: CapabilityId) { super(plugin.app); }
  onOpen(): void {
    this.titleEl.setText('Diagram Ink · 环境设置');
    const info = platformInfo();
    this.contentEl.createEl('p', { text: `当前平台：${info.key}。图表在本机渲染，客户运行无需 Java、Node 或 Python。` });
    this.contentEl.createEl('p', { text: '原生工具由你在插件外安装或解压。插件不会下载、安装或更新工具。图表引用的在线模板、图片和字体默认允许读取，也允许已有的库外本地引用。' });
    this.panel = this.contentEl.createDiv();
    new Setting(this.contentEl).addButton(b => b.setButtonText('重新检查并重试图表').setCta().onClick(async () => { b.setDisabled(true); try { await this.check(); this.plugin.applySettings(); } finally { b.setDisabled(false); } }));
    for (const [key, name] of [['nativePath', 'PlantUML 原生程序'], ['dotPath', 'Graphviz dot'], ['browserPath', 'PDF 浏览器']] as const) {
      new Setting(this.contentEl).setName(name).setDesc('留空自动检测，或选择本机可执行文件。路径只保存在本机。').addText(t => t.setPlaceholder('留空自动检测').setValue(this.plugin.settings[key]).onChange(async value => { this.plugin.settings[key] = value.trim(); try { await this.plugin.saveSettings(); } catch { new Notice('路径保存失败，请重试。'); } })).addButton(b => b.setButtonText('选择文件').onClick(async () => {
        const selected = await this.plugin.chooseTool(key); if (selected) { this.close(); this.plugin.diagnose(); }
      }));
    }
    this.contentEl.createEl('h3', { text: '安装指引' });
    this.contentEl.createEl('p', { text: '以下链接只打开官方安装页面，不会自动下载或执行安装。已有可用工具可以直接复用，无需重复安装。' });
    for (const id of ['plantuml', 'graphviz', 'pdf'] as const) this.installationGuide(id, info);
    this.contentEl.createEl('p', { text: 'Mermaid 随 Obsidian 提供，无需单独安装。工具准备好后点击上方“重新检查并重试图表”；未能自动找到时，用“选择文件”指定程序。显式路径失效时不会静默切换到其他工具。' });
    new Setting(this.contentEl).setName('复制诊断摘要').setDesc('仅包含插件与宿主版本、平台、工具状态；不含笔记、源码、草稿、原始错误和本机路径。').addButton(b => b.setButtonText('复制').onClick(async () => { await navigator.clipboard.writeText(this.plugin.environmentDiagnostic()); new Notice('已复制环境摘要'); }));
    void this.check();
    if (this.installation) queueMicrotask(() => {
      if (this.contentEl.isConnected && this.installation) this.showGuide(this.installation);
    });
  }
  private installationGuide(id: 'plantuml' | 'graphviz' | 'pdf', info: ReturnType<typeof platformInfo>): void {
    const guide = this.contentEl.createDiv({ cls: 'crossnote-install-guide' });
    guide.dataset.installGuide = id;
    guide.tabIndex = -1;
    guide.createEl('h4', { text: names[id] });
    this.guides.set(id, guide);
    const link = (text: string, href: string) => guide.createEl('p').createEl('a', { text, href, attr: { target: '_blank', rel: 'noopener noreferrer' } });
    if (id === 'plantuml') {
      link(`PlantUML ${PLANTUML_VERSION} 官方原生工具下载页`, `https://github.com/plantuml/plantuml/releases/tag/v${PLANTUML_VERSION}`);
      const catalog = NATIVE_CATALOG[info.key as keyof typeof NATIVE_CATALOG];
      if (catalog?.asset) guide.createEl('p', { text: `下载 native-plantuml-${catalog.asset}-${PLANTUML_VERSION}.zip，完整解压并保留同目录的运行库，再点击“选择文件”指定其中的可执行程序。不要选择 JAR 或 Java 包装脚本。` });
      else guide.createEl('p', { text: 'Intel Mac 同版原生构建仍待实机验证；目前没有已认证的 Intel 下载包，不能将 ARM64 包用于 Intel。' });
      if (info.key === 'win32-arm64') guide.createEl('p', { text: 'Windows ARM 目标路线为 Windows 11 的 x64 兼容运行，仍待 ARM 设备全功能与性能验收。' });
    } else if (id === 'graphviz') {
      link('Graphviz 官方安装说明与下载', 'https://graphviz.org/download/');
      if (info.os === 'darwin') {
        const step = guide.createEl('p', { text: 'Mac 已安装 Homebrew 时，可在终端运行 ' });
        step.createEl('code', { text: 'brew install graphviz' });
        step.appendText('；其他安装方式请参考官方说明。插件不会执行此命令。');
      } else if (info.os === 'win32') guide.createEl('p', { text: '从官方页面选择 Windows 安装包，在插件外完成安装，再选择安装目录 bin 中的 dot.exe。' });
      else guide.createEl('p', { text: '按官方页面的发行版说明，通过系统软件管理器安装 graphviz，再选择 dot 可执行程序。' });
      guide.createEl('p', { text: '安装后先尝试自动检测；未找到时选择 dot 可执行文件。只需安装一次，供需要布局的 PlantUML 图型使用。' });
    } else {
      guide.createEl('p', { text: 'PDF 导出使用本机 Chrome、Edge 或 Chromium。已安装其中任意一个时无需再装浏览器；没有时可任选一个官方下载入口。' });
      link('Google Chrome 官方下载', 'https://www.google.com/chrome/');
      link('Microsoft Edge 官方下载', 'https://www.microsoft.com/edge/download');
      guide.createEl('p', { text: info.os === 'darwin' ? '在插件外安装到“应用程序”后重新检查。手动指定路径时，选择 .app 内 Contents/MacOS 中的可执行文件。' : '在插件外完成浏览器安装后重新检查。未找到时，选择浏览器的可执行文件。' });
    }
  }
  private showGuide(id: CapabilityId): void {
    const guide = this.guides.get(id);
    guide?.scrollIntoView({ block: 'start' });
    guide?.focus({ preventScroll: true });
  }
  private async check(): Promise<void> {
    const revision = ++this.revision;
    this.panel.setText('正在分别检查各项能力…');
    const results = await this.plugin.capabilities.check();
    if (revision !== this.revision) return;
    this.panel.empty();
    for (const item of results) this.row(item);
  }
  private row(item: Capability): void {
    const row = this.panel.createDiv({ cls: 'crossnote-environment-capability' }); row.dataset.capability = item.id; row.dataset.state = item.state;
    row.createEl('strong', { text: `${names[item.id]}：${status[item.state]}` });
    if (item.version) row.createEl('span', { text: ` · ${item.version}` });
    if (item.state !== 'ready') {
      row.createEl('p', { text: `${item.code && reasons[item.code] ? reasons[item.code] + ' ' : ''}${effect[item.id]}` });
      if (item.id !== 'mermaid') row.createEl('button', { text: '查看安装指引' }).addEventListener('click', () => this.showGuide(item.id));
    }
  }
  onClose(): void { this.revision++; this.guides.clear(); this.contentEl.empty(); }
}
