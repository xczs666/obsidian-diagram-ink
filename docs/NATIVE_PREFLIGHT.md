# 原生 PlantUML 迁移预检历史记录

本文件保留最初预检阶段的结论和故障证据；后续接收与修复已完成，当前状态见 [BASELINE.md](BASELINE.md) 和 [VALIDATION_0.3.0.md](VALIDATION_0.3.0.md)。

2026-11-30 的预检结论：官方原生程序能够脱离本机 Java 运行，并在简单时序图上取得速度收益，但尚未达到完整迁移的兼容门槛。按照已接受方案，暂不更换默认后端，不生成迁移版安装包。

## 基线与目标

- 当前插件源码与安装版本基线为 0.2.5，使用 Java PlantUML 1.2026.6。预检开始时记录的 35 个源码、测试、构建入口及产物文件摘要均保持不变。
- 用户在实施中指出最新正式版，应以 1.2026.10 为新引擎目标。GitHub `releases/latest` 在本次检查中返回 `v1.2026.10`，发布时间为 2026-11-11T11:23:55Z。
- 保留原方案的全部图型、文字编辑及无 Java 运行要求。1.2026.6 原生程序仅作为问题定位对照，不自动改回旧目标版本。
- 测试主机为 arm64、macOS 26.7.3；Java 对照使用本机 OpenJDK 27.0.1.1，Graphviz 为同一个 `/opt/homebrew/bin/dot`。

## 官方原生资源

| 项目 | 实测结果 |
| --- | --- |
| 文件 | `native-plantuml-macos-arm64-1.2026.10.zip` |
| ZIP 大小 | 53,860,643 字节 |
| 解压后内容 | 单个 `plantuml`，135,664,664 字节，0755 |
| ZIP SHA-256 | `2048ee3fcaa99e43db4ff5e242b06ee9c0346c047f4649eec61fcf6f68b72372` |
| 程序 SHA-256 | `f7fee7873b8a76b45794565d131010c204eb7349e79bb523894db60fd3efd380` |
| 架构 | Mach-O arm64 |
| Mach-O 最低系统 | macOS 26.0；旧目标 1.2026.6 为 macOS 15.0 |
| 签名 | ad hoc，`codesign --verify` 通过；没有 Developer ID 团队标识 |
| 链接库 | 列表中均为系统库/框架，未发现外部 JDK/JRE 或 Homebrew 私有库 |
| 下载、校验及解压 | 本机本次合计约 10.5 秒；不计入渲染测速 |

系统 `JavaRuntimeSupport.framework` 是 macOS 框架，不能据其名称判定依赖用户安装的 Java。隔离测试通过系统执行规则禁止启动 `java`、`javac`、`jshell`，并禁止读取常见 JDK 目录及 `libjvm`/`libjli` 动态库：对照启动 `/usr/bin/java -version` 被拒绝，原生程序仍成功生成中文时序 SVG。该结果证明本次渲染不需要可用的本机 Java；尚未完成完整 Obsidian 编辑和导出的无 Java 验收。

官方资源仍只有 macOS ARM64；最低系统要求必须加入未来安装器的设备匹配条件。不能只按 CPU 架构安装，也不能通过修改 Mach-O 标记宣称支持更旧 macOS。

## 兼容结果

使用现有 `RendererPipe`、`mapSvgText`、两次文字探查及 `validateTextChange` 执行实验，复用当前实现的缓存与特殊 `@startflow` 独立进程策略。共 46 项检查，43 项通过、3 项失败，实验入口返回非零。

| 范围 | 结果 |
| --- | --- |
| 32 类图型基本输出 | 官方配置允许 DOT SVG 后，32 类均能生成包含预期标签的结果 |
| 32 类文字来源与修改验证 | 31 类通过；特殊 `@startflow` 未通过 |
| 中文、多行、富文本、主题、显式配色 | 本次样例通过；不等同于全部视觉回归 |
| 宏、C4 标准库、相对多层 include、复杂活动流程 | 本次样例通过 |
| 本地 PNG 图片 | 有效 PNG 样例通过，检查了实际图片节点而非仅检查 SVG 外壳 |
| 本地 SVG 图片 | 原生程序可输出嵌套 SVG，但当前插件验证器拒绝该结构 |
| `-pipe`、响应分隔符、错误后恢复 | 本次实验通过 |
| 显式错误的 Graphviz 路径 | `-testdot` 能报告失败，但类图渲染仍返回成功 SVG，不符合现有显式失败行为 |

### 1. 特殊 Flow 的文字节点顺序不稳定

本问题仅指 `@startflow`，不是常用的 `@startuml` 活动流程图；普通活动流程图样例已通过。

上游 `flowdiagram/FlowDiagram.java` 使用 `HashMap<Tile, ActivityBox>` 保存并遍历图块。原生程序多次启动后，相同输入会产生不同 SVG 节点排列。将第二个 `hello` 改为等长探查串时，文本序列在 `hello, QZXVJ` 与 `QZXVJ, hello` 之间变化，既可能找不到来源，也可能出现多个候选。

保留当前独立进程与缓存策略后，真实文字探查仍然失败。相同现象也在 1.2026.6 原生程序复现，不能假设退回该原生版本即可解决。

候选上游修复已保存为 `flow-deterministic-candidate.patch`：将该集合改成按插入顺序迭代的 `LinkedHashMap`。这只是尚未编译、未验证的候选补丁，不能宣称已修好。不得移除第二次探查、弱化唯一性判断，或仅凭相同文字的出现顺序提交源码。

### 2. DOT 的默认策略发生变化

1.2026.10 默认 `LEGACY` 配置返回 `This feature has been suppressed`，并非完全移除了 DOT 支持。上游 `SecurityProfile.allowDotSvg()` 对 `INSECURE` 和 `INTERNET_WITH_DOTSVG` 开放此能力。

本次使用官方 `INSECURE` 本地渲染配置完成 DOT 与本地资源组合检查。这是实验条件，尚未写入插件默认环境。后续接入应明确本地资源读取与 SVG 处理策略，不能仅通过进程返回码或存在 `<svg>` 判断渲染成功。

### 3. SVG 与 Graphviz 适配需要修改

启用本地配置后，SVG 图片可能以内嵌 `<svg>` 输出。当前 `validateSvg` 将第二个 `<svg` 一律视为多个文档，因而误拒绝单个文档内的嵌套 SVG。需要区分多个根文档与合法嵌套图片，并保留错误结果、多根文档及导出资源的验证。

显式无效 `GRAPHVIZ_DOT` 时，新引擎类图仍返回成功 SVG，而 `-testdot` 返回失败。新运行时必须在使用配置路径时检查实际工具及失败语义，防止静默改变布局行为。不能删除现有负例断言以取得通过结果。

## 性能实验

这是引擎与文字验证函数的实验，尚未包含 Obsidian 输入框、输入法、草稿、撤销、导出或大图交互验收，也不能将全部收益归因于原生编译：对照同时包含 1.2026.6 → 1.2026.10 的版本变化。

两个引擎使用相同机器、Graphviz、字体、源图复杂度与会话方式，顺序执行。新进程首图各 20 次，两个引擎交替取样；连续渲染与编辑验证各 50 次，先预热 5 次。每次都改变等长标签和未编辑的参与者标识，防止探查源码相同而误测缓存。缓存命中另列。新进程测试不清空系统文件和字体缓存，不代表系统首次运行或重启后的磁盘冷启动。

| 指标 | Java 1.2026.6 中位数 / P95 | Native 1.2026.10 中位数 / P95 |
| --- | --- | --- |
| 新进程首次渲染，20 次 | 708.89 / 795.29 ms | 351.66 / 570.27 ms |
| 连续渲染，50 次 | 1.83 / 4.52 ms | 0.39 / 0.78 ms |
| 文字来源确认，50 次 | 3.69 / 7.34 ms | 0.84 / 4.19 ms |
| 提交验证，50 次 | 1.84 / 3.55 ms | 0.45 / 0.78 ms |
| 缓存命中，50 次 | 0.0020 / 0.0046 ms | 0.0012 / 0.0028 ms |

以上测速样本均成功。新进程首图中位数下降约 50.4%，达到方案中 30% 的实验目标；完整性能验收仍未通过。简单单标签图的引擎毫秒数不能直接代表复杂笔记的双击操作体验。

连续测试结束时各保留一个渲染进程，单次 RSS 快照为 Java 208,944 KiB、Native 159,520 KiB；这是采样时内存，不是峰值。程序由测试结束逻辑关闭，不创建系统守护进程。

## 后续方案评审

完整替换仍由 Flow 的确定性绑定问题阻断。可评审的修复方向为：基于固定 1.2026.10 源码应用候选补丁，再按官方构建流程生成原生程序，重新执行完整门槛，不能直接发放未验证二进制。

这会改变首版“只接受已验证官方程序”的资源来源约束。新增成本包括：开发侧的 Liberica Native Image Kit 21.0.12 与 Gradle 构建工具链、补丁和构建来源维护、程序摘要及分发清单、相关许可证和源代码交付，以及每版的完整图型/文字来源回归。用户端仍可仅使用编译后的原生程序，无须安装 Java。最低 macOS 能否下调也必须另行构建并实测，不能据源码补丁推断。

另一方向是在插件侧建立能抵抗 Flow 节点重排的可靠绑定，需要单独设计结构身份和冲突规则，验证不会把重复文字写到其他节点；不以几何邻近或文字顺序猜测来源。该设计和风险尚未经过评审。

后续运行时、下载/导入、草稿迁移、轻量打包及真实桌面全量验收均未交付。当前插件的源码、构建产物和日常安装未切换到原生后端。

## 复现与证据

证据目录：`.test-artifacts/native-preflight-1.2026.10-20261130/`。它不属于发布包；包含官方 ZIP、解压程序、机器可读结果、SVG、源码片段与实验入口。

在插件源码目录使用已经安装的开发依赖运行：

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH node --import tsx .test-artifacts/native-preflight-1.2026.10-20261130/compatibility.ts
PATH=/opt/homebrew/opt/node@22/bin:$PATH node --import tsx .test-artifacts/native-preflight-1.2026.10-20261130/performance.ts
```

这些实验会更新各自证据目录，不能并发测速；不启动 Obsidian，也不安装插件。兼容入口目前预期失败，并以非零退出。

关键文件：`artifact.json`、`binary-inspection.json`、`release.json`、`compatibility.json`、`compatibility.log`、`flow-repeat.json`、`dot-security-fixture.json`、`graphviz-verbose.json`、`no-java-isolation.json`、`performance.json`、`performance.log`、`baseline-preservation.json`、`flow-deterministic-candidate.patch`。

上游依据：

- [PlantUML 1.2026.10 官方发布](https://github.com/plantuml/plantuml/releases/tag/v1.2026.10)
- [Flow 图块集合与绘制顺序](https://github.com/plantuml/plantuml/blob/v1.2026.10/src/main/java/net/sourceforge/plantuml/flowdiagram/FlowDiagram.java)
- [DOT 的 SVG 条件](https://github.com/plantuml/plantuml/blob/v1.2026.10/src/main/java/net/sourceforge/plantuml/directdot/PSystemDot.java)
- [安全配置定义](https://github.com/plantuml/plantuml/blob/v1.2026.10/src/main/java/net/sourceforge/plantuml/security/SecurityProfile.java)
- [官方原生构建](https://github.com/plantuml/plantuml/blob/v1.2026.10/.github/workflows/native-image-release.yml)
