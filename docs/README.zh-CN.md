# Diagram Ink for Obsidian

[English](../README.md)

Diagram Ink 在 Obsidian 原生阅读和实时预览中显示 PlantUML 与 Mermaid，并支持直接双击图中文字修改源码。正文跟随 Obsidian 主题，图表保持浅色风格；源码明确指定的颜色和数据系列配色保留。

**0.4.1 面向桌面端。** 当前桌面功能验证环境为 macOS ARM64、Obsidian 1.15.1。macOS Intel、Windows x64/ARM64、Linux x64/ARM64 是后续完整支持目标，仍须分别完成原生工具、交互和性能验收；手机和平板暂不支持。详见 [平台状态](PLATFORMS.md) 和 [开发验收状态](CUSTOMER_RELEASE.md)。

## 安装与本机工具

打开 [Diagram Ink 社区插件页面](https://community.obsidian.md/plugins/diagram-ink)，点击 **Add to Obsidian**，然后在 Obsidian 中按页面提示安装并启用插件。打开插件环境设置，检查可用功能并配置本机工具。

也可以从 [GitHub Releases](https://github.com/xczs666/obsidian-diagram-ink/releases) 下载同一版本的 `main.js`、`manifest.json`、`styles.css`，或解压三文件安装包。将三者放入笔记库的 `.obsidian/plugins/diagram-ink/`，然后在第三方插件中启用 Diagram Ink。插件显示名为 `Diagram Ink`，内部 ID 和安装目录为 `diagram-ink`，源码仓库为 `obsidian-diagram-ink`。

从旧的 `crossnote-preview` 试用版升级时，先退出 Obsidian 并备份旧插件目录、`.obsidian/community-plugins.json` 和 `.obsidian/hotkeys.json`（若存在）。将整个旧插件目录重命名为 `diagram-ink`，保留 `data.json`、`drafts-v1.json`、`drafts-v2.json` 和已有 `resources/`，再用新版三个文件覆盖程序文件。将启用列表中的 `crossnote-preview` 改为 `diagram-ink`，自定义快捷键的命令前缀 `crossnote-preview:` 改为 `diagram-ink:`；若配置的工具绝对路径位于旧目录内，同步调整该路径。重新打开 Obsidian 并检查环境；不要同时启用新旧两份插件。此前发出的试用包仍使用旧 ID，新安装请使用当前包。

打开「Diagram Ink → 环境设置」，插件分别检查以下能力：

| 能力 | 本机依赖 | 缺失时 |
| --- | --- | --- |
| Mermaid 显示与增强编辑 | Obsidian 内置引擎与语义接口 | 增强不可用时尝试保留宿主原生显示，暂停图上编辑 |
| PlantUML | 原生 PlantUML 1.2026.10 可执行程序 | 只影响 PlantUML；Mermaid 继续可用 |
| 部分 PlantUML 布局 | Graphviz `dot` | 时序图等独立图型继续可用 |
| PDF | Chrome、Edge 或 Chromium | 阅读、编辑及 HTML 导出继续可用 |

客户运行无需安装 Java、Node 或 Python。原生工具由用户在插件外独立安装或解压，插件提供检测、文件选择、安装指引和复检，不下载、安装或更新依赖。选择原生可执行文件，不能选择 JAR、Java 包装脚本或 `.app` 目录。显式路径失效时不会静默改用其他工具。旧版安装中校验通过的随包 ARM64 程序仍可只读复用。

插件设置中各工具路径旁的“安装指引”，以及环境检查失败项中的“查看安装指引”，都可以直接跳到对应说明。指引按当前平台说明要选择的安装包或程序，链接只打开官方页面，不触发下载或安装。安装完成后点击“重新检查并重试图表”；已有工具可直接复用。

| 工具 | 官方安装入口 |
| --- | --- |
| 原生 PlantUML 1.2026.10 | [固定版本发布页](https://github.com/plantuml/plantuml/releases/tag/v1.2026.10)，选择指引中对应平台的 native 压缩包并完整解压 |
| Graphviz | [官方安装说明](https://graphviz.org/download/)，安装后检测或选择 `dot` |
| PDF 浏览器 | 已安装的 Chrome、Edge 或 Chromium 可以复用；需要安装时任选 [Chrome](https://www.google.com/chrome/) 或 [Edge](https://www.microsoft.com/edge/download) |

## 阅读、编辑和大图

- 阅读模式始终显示图表，实时预览可在设置中开关。
- 单击打开无多余边框的大图；原图能放入窗口时保持 100%，超出可用范围时缩小适应窗口，不会自动放大小图。滚轮缩放、拖动查看，右上角缩略图支持点击与拖动导航，大小可配置。
- 空格在适应屏幕与上一次查看状态之间切换，保留位置和缩放比例。
- 内嵌图和大图均可双击文字原位编辑，输入框可以调整宽高。
- 默认 ⌘Enter（Mac）或 Ctrl+Enter（Windows/Linux）提交，Enter 换行；两种按键可分别配置。中文输入法选词不会触发提交。
- 未修改时点击外部关闭输入框；已修改时保留草稿，等待手动提交。草稿跨笔记和重启恢复。
- 来源确认、重复标签检查与提交前冲突检查通过后才修改源码。无法可靠定位时保留草稿，提示原因并导航到可能的源码位置。
- 成功提交留在当前视图，支持 Obsidian 原生一步撤销和重做。

Mermaid 的固定目标为 33 个图型家族、40 个基础入口，字段能力及例外见 [Mermaid 字段矩阵](MERMAID_FIELDS.md)。PlantUML 特殊 `@startflow` 因原生绘制顺序不稳定，只显示和导航，不猜测文字来源。生成编号、计算值和歧义字段同样转源码处理。

## 导出与数据处理

可打开默认浏览器静态预览、导出 HTML/PDF、复制静态 SVG。导出使用当前未保存笔记及已完成的受支持查询结果，不包含编辑输入框或未提交草稿。内部来源属性和 PlantUML 隐藏源码注释会移除；图形 ID、字体和合法用户链接保留。

渲染在本机进行，不把图表源码发送到渲染服务器，不设远程渲染兜底或后台遥测。图表引用的在线模板、图片和字体默认可以联网读取；已有库外本地引用也保留。用户写入正文、图片或合法链接中的内容仍会随导出保留，分享前应自行检查。复制环境摘要只包含平台、版本及能力状态，不包含正文、源码、草稿、原始错误或本机工具路径。

联网仅用于用户内容引用的资源（如模板、图片、字体或样式），访问目标由笔记内容决定；安装指引在系统浏览器打开对应工具的官方页面。插件不要求注册账号、付费或接入图表渲染服务。为运行用户选定的本机工具、读取图表及笔记引用的本地资源，以及写入用户选择的导出位置，插件可能访问笔记库之外的文件。

PDF 使用独立浏览器配置，结束、取消或失败后清理自己的浏览器与临时文件。默认浏览器静态预览保存在插件目录的 `exports/`，可在关闭预览后手动清理；个人选择的导出目标不会自动删除。

## 升级

停用插件，替换三个程序文件，再重新启用。保留 `data.json`、`drafts-v1.json`、`drafts-v2.json`、`exports/` 和旧安装的 `resources/`。v1 草稿原子迁移到 v2，保留 v1 原件；损坏或未知格式不覆盖。工具或宿主变更后重新确认文字来源，不沿用旧偏移授权写入。

## 开发与验证

需要 Node 22+。在独立仓库中执行：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run package
npm run release:check
```

构建不需要原生程序，不调用系统压缩工具。`dist/community/` 和 ZIP 中仅有社区安装所需三文件；第三方 JavaScript 许可嵌入 `main.js`。默认不生成 source map；本地调试可用 `npm run build -- --sourcemap`，它不会进入安装包。

原生集成测试与普通测试分开。先准备本机同版原生程序和 Graphviz，再设置 `DIAGRAM_INK_NATIVE` 为其绝对路径，执行 `npm run test:native`。未安装工具时该套件会失败，不能把普通测试通过当作原生验收。

桌面客户流程使用 `npm run test:desktop -- --app /absolute/path/to/Obsidian --native /absolute/path/to/native-plantuml`。测试创建独立应用配置及合成笔记库，不打开个人笔记库。Mac 测试额外禁止测试应用及其子进程执行 Java；其他系统的等效环境证明仍待验收。现有完整 Mermaid 矩阵、Mac 集成及性能入口见 [开发验收状态](CUSTOMER_RELEASE.md)。

所有运行产物位于 `.test-artifacts/`，不纳入源码或公开附件。公开前必须检查候选文件、全部可达历史、文档、图像及发布附件；自动扫描通过不能替代人工内容审查。

## 许可

插件源码使用 MIT。原生 PlantUML、Graphviz、浏览器和 Obsidian 是独立组件，遵循各自许可。详见 [第三方说明](../THIRD_PARTY_NOTICES.md)。
