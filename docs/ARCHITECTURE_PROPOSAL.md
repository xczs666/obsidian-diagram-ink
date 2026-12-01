# Diagram Ink 架构

本版在一个 TypeScript 插件中运行原生 PlantUML 与宿主 Mermaid，复用图表交互与文档提交。实现保留现有扁平目录，按实际接口隔离职责，不为了目录层级引入转发模块。当前兼容环境见 [BASELINE.md](BASELINE.md)，客户版实施与验收状态见 [CUSTOMER_RELEASE.md](CUSTOMER_RELEASE.md)。

## 职责与依赖

```mermaid
flowchart TB
  H[Obsidian 阅读与 Live Preview] --> U[共享画布、输入框、大图、缩略图]
  U --> C[DiagramRegistry / DiagramSession]
  C --> P[PlantUML 字段与编码]
  C --> M[Mermaid 字段与语义模型]
  P --> N[本机原生 PlantUML]
  M --> O[宿主 Pele parse / render]
  C --> D[DocumentPort / 原子 CM 事务]
  U --> S[版本化草稿]
  E[完整静态快照与 PDF] --> H
```

| 层次 | 生产文件 | 承担的责任 |
| --- | --- | --- |
| 共享契约 | `domain.ts` | 语言、基线、文字身份、渲染用途、补丁数组和文档端口；不引用 DOM、Obsidian 或 CM |
| 编辑协调 | `diagram-session.ts` | 读取当前文档，异步准备，检查补丁结果，最终同步核对版本并提交 |
| 语言路由 | `diagram-registry.ts` | 路由渲染、来源映射、重绑定、编码与校验，管理绑定缓存和预算 |
| PlantUML 语言 | `text-mapping.ts` | 源字段、富文本编码、两次渲染探查、重定位与非目标文字/结构校验 |
| Mermaid 语言 | `mermaid-mapping.ts`、`mermaid-model.ts`、`mermaid-codec.ts` | 源范围候选、显示值、语义身份、语义后置条件与原子关联改名 |
| 本机环境 | `platform.ts`、`tools.ts`、`process.ts`、`capabilities.ts`、`environment-ui.ts` | 平台与架构、工具识别与校验、自有进程、独立能力检测和安装指引 |
| 渲染执行 | `runtime.ts`、`renderer-pipe.ts`、`mermaid-runtime.ts`、`render-queue.ts` | 已验证本机工具、宿主 API、队列、缓存、取消、失效和计时 |
| 源码公共工具 | `source.ts`、`source-context.ts`、`svg-text.ts` | fence、容器与 UTF-16 偏移、图块锚定、字段上下文、纯 SVG 文字解码 |
| 文档宿主 | `main.ts`、`editor.ts`、`source-documents.ts`、`source-location.ts` | 阅读处理器、Live Preview replacement、一次原生事务与近似导航 |
| 共享展示 | `diagrams.ts`、`text-editing.ts`、`viewer.ts`、`svg.ts` | 生命周期、光标、草稿、缩放、拖动、缩略图、SVG 实例隔离 |
| 持久状态/导出 | `drafts.ts`、`settings.ts`、`export.ts`、`sharing.ts`、`pdf.ts` | 草稿迁移、设置兼容、静态快照、来源信息清理、浏览器打印 |

这些层按实际依赖隔离。Mermaid 不导入 PlantUML 的字段解析；两种语言通过纯工具共享源码上下文和 SVG 文字。历史 `text-mapping.ts` 导出仍转发公共工具，避免破坏已有测试入口。

## 渲染和托管

PlantUML 调用插件外安装的同平台原生 1.2026.10 程序；旧 ARM64 安装保留的官方程序校验通过后可只读复用。三文件安装包不含原生程序，插件不下载或安装工具。`ToolResolver` 依次检查自动发现候选，跳过包装脚本与不兼容程序；显式路径无效时返回错误，不改用其他程序。文件头、架构、版本和内容摘要参与校验，六平台资格状态见 [PLATFORMS.md](PLATFORMS.md)。环境身份包含程序、Graphviz、源目录及本地依赖内容，运行前后检查依赖变化。最多两个插件管理的按需原生会话，空闲 60 秒释放；停用插件、刷新、失败、取消及超时关闭对应会话。没有系统守护服务或 Java fallback。

Mermaid 先用公开 `loadMermaid()` 加载宿主，再使用实际 `window.pele.parse/render`。1.15.1 的兼容 shim 不提供可用的语义模型，不能把其 `parse()` 当作 AST。宿主的 parse 返回原对象交给 render，因为宿主用对象身份关联配置；语义快照在 render 之前保存，防止渲染期间模型变化。跨 realm 的 Map、Set、Date 和循环引用均规范化。

语义接口不可用时，仅预览和导出可尝试通过宿主兼容 API 显示；降级基线标记为不可编辑，来源绑定、旧绑定缓存和拟提交校验均不能绕过此限制。宿主显示 API 也不可用时保留已有图像并说明错误，接口恢复后可重新验证编辑。

Mermaid 不调用全局 `initialize()`。宿主 Pele 通过 `--pele-*` CSS 变量决定颜色，不识别 Mermaid 的 `theme` / `look` 配色选项。渲染结果的 SVG 根节点内声明固定浅色变量，阻止 Obsidian 深色主题变量穿透 Shadow DOM；节点浅灰、文字黑色、边框与线条深色。数据系列保留可区分颜色，源码配置已经写入 SVG 的系列变量及显式元素颜色优先。SVG 自包含这些变量，因此阅读、大图、缩略图、复制和导出使用一致配色。配色进入渲染环境摘要，不修改正文主题或其他插件的全局设置。它的单并发队列逐任务让出主线程，同一请求合并；某个调用者取消只结束自己的等待。宿主同步调用不能物理中断，clear/unload 用代次检查拒绝过期结果。字体加载完成也会使缓存失效。

阅读模式以优先处理器消费 `mermaid` fence。宿主 Live Preview 有硬编码 Mermaid 分支，不经过同一个注册处理器；因此 `editor.ts` 用最高优先级 CM replacement 独占托管。关闭实时预览时展示完整源码入口，点击或 Enter 回到真实源编辑位置；纯源码模式保留源码。实际桌面检查分别验证阅读和实时预览没有双重图表。

## 来源确认与安全回写

`RenderBaseline` 记录源码、文档、源文件、语言、SVG 和环境身份。SVG 索引用于命中当前屏幕上的文字；它本身没有回写权限。源码中的相同文字范围先作为候选，再用两个不同标记实际解析、渲染，证明所选显示与语义字段的对应关系。没有唯一证据时，提示原因并导航可能源码位置，保留草稿。

Mermaid 的普通标签只能改变该家族允许的显示字段，节点 ID、连接、成员关系、数值、日期、类型、枚举及其他语义数据保持一致。类型/日期等即使在图中可见，也不当作自由文字。隐式 Flowchart 节点可转为显式标签，参与者可增加 alias；这些转换必须满足专门的模型等价规则。

名称兼作标识时，语言模块产生 `changes[]`：Sankey 的全部 CSV 引用与块式 nodeColors key、Railroad 规则引用、Git 分支、Wardley 组件等一并改名。通过逆向 alpha rename 恢复原模型，证明引用、节点数和数据不变；碰撞或遗漏引用零写入。标题、消息正文和 ER/class 成员块不由通用引用扫描器改写。

重定位同时使用图块语言/方言、唯一锚点、源字段上下文和不重叠的前后文映射。删除重复字段后不按剩余顺序挑另一个。准备提交时重新绑定当前源字段并验证拟修改结果；`DiagramSession` 的最终文档检查与 `SourceDocuments.commit()` 的 CM `changes[]` 事务之间没有 await。容器、列表、CRLF 与 UTF-16 范围保留，一次提交为一个 undo/redo 步骤。

近似导航只用于定位界面，不能进入回写授权路径。成功提交保留阅读/大图位置；需要原生撤销的源码页在后台准备。

## 展示、草稿和导出

两种语言共用输入框、尺寸、组合输入、快捷键和草稿行为。大图保持打开时快照，外部源码变化不替换；主动提交后同步主图与缩略图，保留浏览位置。空格在适应屏幕和当前缩放/位置之间切换。

每个 Mermaid 挂载实例为 SVG id、url、href、CSS 选择器和 ARIA 引用建立独立命名空间。缓存保存可重复使用的原始结果，实例命名空间不成为源字段身份。根 SVG 的尺寸规则不影响内部图标的嵌套 SVG。交互缩略图和编辑输入不写入静态输出。

`drafts-v2.json` 保存语言、图块/字段锚点、输入与关联改名基线。旧 v1 原子迁移且保留原件，重复启动不重复导入；损坏或未来格式保留。恢复后重新确认当前引擎和源码，失败仍可复制草稿或定位源码。设置保留未知键，旧 Java/JAR 字段不参与渲染。

静态导出固定当前完整笔记，等待图表、字体、图片和已知查询完成；源文档变化或资源失败时拒绝部分结果。快照包含未保存的源码，排除未提交草稿与交互 UI。`sharing.ts` 移除静态结果中的插件来源属性、源码位置及 PlantUML 嵌入源码注释，保留图形 ID、字体和合法用户链接。HTML 和 PDF 共用该结果；PDF 浏览器为用户本机依赖，使用独立配置，并在结束、取消和失败后清理临时 HTML 与自有浏览器进程。

## 调度与性能

渲染用途区分 validation、probe、export、preview，优先级依次降低，只调整未启动任务。绑定缓存包含算法版本、语言、源码、环境、SVG 及当前命中；渲染缓存包含后端身份与布局配置，不能跨语言或引擎混用。来源映射预算 10 秒，不靠取消校验提高速度。

后端记录依赖/环境检查、排队、解析、执行、总耗时和缓存/合并命中；绑定另外记录首次和缓存确认。桌面脚本记录真实双击及提交延迟；性能报告区分缓存冷启动、首次绑定、缓存绑定、普通/复杂/include 样例，避免把小图结果推广到所有图。

## 扩展与兼容边界

新增语言只需实现来源映射、重绑定、重定位和 `PreparedEdit`，再提供 render 后端；输入框、大图和 CM 事务继续复用。新增 Mermaid 家族同时需要显示字段模型规则、正向字段与负向语义测试、真实桌面回写/撤销/导出证据。不能仅凭 render 成功宣称支持编辑。

当前宿主内部 `window.pele` API 以及 SVG 输出有版本耦合，升级需使绑定失效并重跑矩阵。特殊 PlantUML `@startflow` 的原生文字顺序不稳定，编辑安全回退源码；其渲染与导出保留。详见兼容和验收文档。
