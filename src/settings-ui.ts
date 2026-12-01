import { PluginSettingTab, type Setting, type SettingDefinitionItem, type TextComponent } from 'obsidian';
import type DiagramInk from './main';
import { TEXT_KEYS, textKeyLabel, type Settings } from './settings';
import { findExecutable, ToolResolver } from './tools';
import { browserExecutable } from './pdf';
import { errorMessage } from './source';

interface Feedback { element: HTMLElement; revision: number }

export class DiagramInkSettings extends PluginSettingTab {
  private writes: Promise<void> = Promise.resolve();
  constructor(private plugin: DiagramInk) { super(plugin.app, plugin); }

  private feedback(setting: Setting, key: string, text = '当前配置已载入；修改后自动保存。'): Feedback {
    setting.settingEl.dataset.crossnoteSetting = key;
    const element = setting.descEl.createDiv({ cls: 'crossnote-setting-feedback', text, attr: { role: 'status', 'aria-live': 'polite' } });
    element.dataset.state = 'current';
    return { element, revision: 0 };
  }

  private show(feedback: Feedback, revision: number, state: string, text: string): void {
    if (feedback.revision !== revision) return;
    feedback.element.dataset.state = state;
    feedback.element.setText(text);
  }

  private async save<K extends keyof Settings>(key: K, value: Settings[K], feedback: Feedback, revision: number, refresh: boolean, detail: () => string = () => '已生效。'): Promise<void> {
    this.show(feedback, revision, 'saving', '正在保存…');
    const operation = this.writes.then(async () => {
      // A slower path check or a queued earlier keystroke cannot overwrite
      // the user's latest value. Serialize UI writes before taking snapshots.
      if (feedback.revision !== revision) return;
      const previous = this.plugin.settings[key];
      this.plugin.settings[key] = value;
      try { await this.plugin.persistSettings(); }
      catch (error) {
        if (this.plugin.settings[key] === value) this.plugin.settings[key] = previous;
        this.show(feedback, revision, 'error', `保存失败：${errorMessage(error)}。请重新输入以重试。`);
        return;
      }
      try {
        this.plugin.applySettings(refresh);
        this.show(feedback, revision, 'saved', `已保存 · ${detail()}`);
      } catch (error) {
        this.show(feedback, revision, 'error', `已保存，但应用失败：${errorMessage(error)}。请重新加载插件。`);
      }
    });
    this.writes = operation.catch(() => {});
    await operation;
  }

  private clickDetail(): string {
    const timing = this.plugin.clickTiming;
    return this.plugin.settings.diagramClickDelayMs === 0
      ? `当前实际等待 ${timing.delayMs} 毫秒（自动${timing.nativeMs === undefined ? '；系统读取失败，使用默认值' : `：系统 ${timing.nativeMs} ＋ 80`}）。`
      : `当前实际等待 ${timing.delayMs} 毫秒（自定义）。`;
  }

  private number(setting: Setting, key: 'diagramClickDelayMs' | 'debounceMs' | 'renderTimeoutMs' | 'exportTimeoutMs', min: number, max: number, refresh: boolean): void {
    const click = key === 'diagramClickDelayMs';
    const detail = () => click ? this.clickDetail() : `当前生效 ${this.plugin.settings[key]} 毫秒。`;
    const feedback = this.feedback(setting, key, detail());
    setting.addText(input => {
      input.inputEl.setAttribute('inputmode', 'numeric');
      input.inputEl.setAttribute('aria-label', setting.nameEl.textContent ?? key);
      input.setValue(String(this.plugin.settings[key])).onChange(async raw => {
        const revision = ++feedback.revision, value = Number(raw.trim());
        const valid = /^\d+$/.test(raw.trim()) && Number.isSafeInteger(value)
          && (click ? value === 0 || value >= 150 && value <= 3000 : value >= min && value <= max);
        input.inputEl.setAttribute('aria-invalid', String(!valid));
        if (!valid) {
          const range = click ? '请输入 0（自动模式），或 150–3000 的整数；0 不表示立即打开。' : `请输入 ${min}–${max} 的整数。`;
          this.show(feedback, revision, 'error', `输入无效，未保存：${range} ${detail()}`);
          return;
        }
        await this.save(key, value, feedback, revision, refresh, detail);
      });
    });
  }

  private executablePath(setting: Setting, key: 'nativePath' | 'dotPath' | 'browserPath'): void {
    const feedback = this.feedback(setting, key, '可手动输入；有效路径自动保存。点击“检查文件”可重新检查。');
    let input: TextComponent;
    const check = async (raw: string) => {
      const revision = ++feedback.revision, value = raw.trim();
      this.show(feedback, revision, 'checking', '正在检查文件…');
      let resolved: string | undefined;
      try { resolved = key === 'nativePath' ? (await new ToolResolver().native(value)).executable : key === 'dotPath' ? await findExecutable(value, ['dot']) : await browserExecutable(value); }
      catch (error) {
        if (feedback.revision !== revision) return;
        if (value) {
          input.inputEl.setAttribute('aria-invalid', 'true');
          this.show(feedback, revision, 'error', '路径无效，未保存：文件不存在、不是可执行文件或没有执行权限。原有配置继续生效。');
          feedback.element.title = errorMessage(error);
          return;
        }
      }
      if (feedback.revision !== revision) return;
      input.inputEl.setAttribute('aria-invalid', 'false');
      feedback.element.removeAttribute('title');
      await this.save(key, value, feedback, revision, key !== 'browserPath', () => resolved
        ? `${value ? '手动路径' : '自动检测'} · 已找到可执行文件：${resolved}`
        : '自动检测模式；暂未找到程序。安装后可重新检查。');
    };
    setting.addText(component => {
      input = component;
      input.inputEl.setAttribute('aria-label', setting.nameEl.textContent ?? key);
      input.inputEl.spellcheck = false;
      input.setPlaceholder('留空自动检测').setValue(this.plugin.settings[key]).onChange(raw => { void check(raw); });
    });
    setting.addButton(button => button.setButtonText('检查文件').onClick(() => check(input.getValue())));
    setting.addButton(button => button.setButtonText('选择文件').onClick(async () => { if (await this.plugin.chooseTool(key)) input.setValue(this.plugin.settings[key]); }));
    setting.addButton(button => button.setButtonText('安装指引').onClick(() => this.plugin.diagnose(key === 'nativePath' ? 'plantuml' : key === 'dotPath' ? 'graphviz' : 'pdf')));
  }

  private toggle(setting: Setting, key: 'livePreview' | 'outline' | 'syncScroll'): void {
    const feedback = this.feedback(setting, key);
    setting.addToggle(component => component.setValue(this.plugin.settings[key]).onChange(value => this.save(key, value, feedback, ++feedback.revision, key === 'livePreview')));
  }

  private shortcut(setting: Setting, key: 'textSubmitKey' | 'textNewlineKey'): void {
    const other = key === 'textSubmitKey' ? 'textNewlineKey' : 'textSubmitKey';
    const feedback = this.feedback(setting, key);
    setting.addDropdown(dropdown => {
      for (const value of TEXT_KEYS) dropdown.addOption(value, textKeyLabel(value));
      dropdown.setValue(this.plugin.settings[key]).onChange(async value => {
        const revision = ++feedback.revision;
        if (value === this.plugin.settings[other]) {
          dropdown.setValue(this.plugin.settings[key]);
          this.show(feedback, revision, 'error', '未保存：换行与提交需要使用不同按键。');
          return;
        }
        await this.save(key, value, feedback, revision, false);
      });
    });
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // One set of definitions supplies both host search and rendering. Custom
    // renderers retain validation, serialized writes and save feedback.
    return [{ type: 'group', heading: '图表与编辑', cls: 'crossnote-settings', items: [
      { name: '', desc: '设置自动保存，无需额外点击保存。每项下方会显示保存结果；输入无效时保留原先设置。', searchable: false },
      { name: '编辑时预览图表', desc: '实时预览模式下，光标进入图块时显示源码；阅读模式始终显示图表。', aliases: ['live preview', '实时预览'], render: setting => this.toggle(setting, 'livePreview') },
      { name: '浮动目录', desc: '可拖动标题栏、拖动右下角调整大小，位置自动保存。', aliases: ['outline'], render: setting => this.toggle(setting, 'outline') },
      { name: '同笔记分栏滚动同步', desc: '同步编辑与阅读分栏的源码行位置。', aliases: ['sync scroll'], render: setting => this.toggle(setting, 'syncScroll') },
      { name: '图中文字：提交按键', desc: '仅在图中文字输入框中生效。Esc 取消；中文输入法选词不会提交。', aliases: ['keyboard', '快捷键'], render: setting => this.shortcut(setting, 'textSubmitKey') },
      { name: '图中文字：换行按键', desc: '仅在图中文字输入框中生效。Esc 取消；中文输入法选词不会提交。', aliases: ['keyboard', '快捷键'], render: setting => this.shortcut(setting, 'textNewlineKey') },
      { name: '未提交文字草稿', desc: '草稿会保留到手动提交或取消，切换笔记和重启后可恢复。', aliases: ['drafts'], render: setting => { setting.addButton(b => b.setButtonText('查看草稿').onClick(() => this.plugin.editing.showDrafts())); } },
      { name: '缩略图大小', desc: '最大宽度 100–400 像素，默认 220；按图表比例和窗口空间自动收缩。单击跳转，按住左键拖动实时移动视图。', aliases: ['minimap', 'overview'], render: setting => {
        const feedback = this.feedback(setting, 'overviewSize');
        setting.addSlider(slider => slider.setLimits(100, 400, 10).setValue(this.plugin.settings.overviewSize).onChange(value => this.save('overviewSize', value, feedback, ++feedback.revision, false, () => `最大宽度 ${this.plugin.settings.overviewSize} 像素。`)));
      } },
      { name: '单击放大等待（毫秒，高级）', desc: '0＝自动模式，并非立即打开。自定义范围 150–3000 毫秒；短于系统双击间隔时，可能先打开放大窗口。', aliases: ['double click', 'diagramClickDelayMs'], render: setting => this.number(setting, 'diagramClickDelayMs', 0, 3000, false) },
      { name: '渲染引擎', desc: 'PlantUML 使用本机原生程序 1.2026.10；Mermaid 使用 Obsidian 内置引擎。插件只自动检测，不会自动下载、安装或更新工具；点击各项“安装指引”查看官方入口。旧版随包程序可继续复用。' },
      { name: 'PlantUML 原生程序路径', desc: '选择解压后的原生可执行文件，不接受 Java 包装脚本或 JAR。留空自动检测；完整平台范围仍待逐项实机验收。', aliases: ['nativePath', 'native'], render: setting => this.executablePath(setting, 'nativePath') },
      { name: 'Graphviz 路径', desc: '可输入 dot 可执行文件的完整路径，留空自动检测。类图等图型会使用它；这里只检查文件与执行权限，功能检查请使用下方“环境检查”。', aliases: ['dot', 'dotPath'], render: setting => this.executablePath(setting, 'dotPath') },
      { name: 'PDF 浏览器路径', desc: '可输入 Chrome、Edge 或 Chromium 可执行文件的完整路径，留空自动检测。macOS 的 .app 目录需要填写到 Contents/MacOS 中的可执行文件。', aliases: ['Chrome', 'Edge', 'Chromium', 'browserPath'], render: setting => this.executablePath(setting, 'browserPath') },
      { name: '编辑延迟（毫秒）', desc: '修改图表源码后开始渲染前的等待时间。范围 0–5000。', aliases: ['debounceMs'], render: setting => this.number(setting, 'debounceMs', 0, 5000, true) },
      { name: '渲染超时（毫秒）', desc: '范围 1000–120000。', aliases: ['renderTimeoutMs'], render: setting => this.number(setting, 'renderTimeoutMs', 1000, 120000, true) },
      { name: '导出超时（毫秒）', desc: '范围 3000–180000。', aliases: ['exportTimeoutMs'], render: setting => this.number(setting, 'exportTimeoutMs', 3000, 180000, false) },
      { name: '环境设置', desc: '分项检查可用功能、查看安装指引、选择本机工具并复制不含笔记或路径的诊断摘要。', aliases: ['environment', 'install'], render: setting => { setting.addButton(b => b.setButtonText('打开').onClick(() => this.plugin.diagnose())); } },
      { name: '重置目录位置', render: setting => {
        const feedback = this.feedback(setting, 'resetOutline');
        setting.addButton(b => b.setButtonText('重置').onClick(async () => {
          const revision = ++feedback.revision;
          Object.assign(this.plugin.settings, { outlineX: -1, outlineY: 20, outlineWidth: 230, outlineHeight: 320, outlineOpen: true });
          await this.save('outlineOpen', true, feedback, revision, false, () => '目录位置已重置。');
        }));
      } },
    ] }];
  }
}
