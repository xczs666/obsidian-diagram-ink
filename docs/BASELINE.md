# 兼容基线与恢复

| 项目 | 固定或实测值 |
| --- | --- |
| 插件 | 0.4.1 桌面版；完整验收范围见 [CUSTOMER_RELEASE.md](CUSTOMER_RELEASE.md) |
| 最低/已验收 Obsidian | 1.15.1；其他构建尚未全量验收 |
| 当前实测平台 | macOS ARM64；官方原生程序声明最低 macOS 26.0，实际测试为 26.7.3 |
| 测试系统 | macOS 26.7.3 ARM64 |
| 原生 PlantUML | 用户独立安装的 1.2026.10 可执行程序；ARM64 旧安装允许校验后复用 |
| 原生程序 SHA256 | `f7fee7873b8a76b45794565d131010c204eb7349e79bb523894db60fd3efd380` |
| Mermaid 实际后端 | 宿主 Pele 1.13.0；`loadMermaid()` + `window.pele.parse/render` |
| 宿主 Pele 资源 SHA256 | `0b0a46c57a5a6971670c09f5ec4066705bd78505f90fd11adf6260325efa0910` |
| Mermaid 范围 | 12.1.0 核心 33 家族；C4 五种、Railroad 四种，共 40 基础入口 |
| 额外依赖 | 部分 PlantUML 需 Graphviz；PDF 需本机 Chrome/Edge/Chromium；运行无需 Java/Node |
| 构建环境 | Node 22；确切开发依赖以 package-lock.json 为准 |

二进制版本相同不保证任意平台兼容。`manifest.minAppVersion` 限制旧宿主安装，不能替代对未来宿主的验收。Intel Mac、Windows 和 Linux 六平台目标及待验收条件见 [PLATFORMS.md](PLATFORMS.md)。旧 macOS 未通过验收，移动端暂不支持。

## 接收基线

接收版为 0.2.5-native.2，与已安装程序的 source map 对齐。重构前源码、程序、脚本和安装摘要保存在开发目录 `.test-artifacts/refactor-baseline-20261130/`；历史接收测试包含特殊 Flow 绑定、嵌套 SVG 校验等失败，见 [NATIVE_SOURCE_SYNC.md](NATIVE_SOURCE_SYNC.md)。

0.3.0 修复嵌套 SVG 被错误拒绝与显式无效 Graphviz 路径静默回退。特殊 `@startflow` 的顺序问题不以编辑猜测绕过，显示/导出仍可用，编辑明确导航源码；普通活动流程图可编辑。

## 安装、迁移和回退

先停用插件，备份整个现有插件目录及 `data.json`、`drafts-v1.json`、`drafts-v2.json`、`exports/`。安装包只替换 `main.js`、`manifest.json` 和 `styles.css`，保留个人文件及旧 `resources/`，再启用插件。版本显示应为 0.4.1；环境设置分别显示原生引擎、Graphviz、Mermaid 增强和 PDF 浏览器状态。工具缺失时按安装指引独立准备，再选择文件并复检。

v2 首次从 v1 原子导入，不修改原件；已有 v2 不重复导入。草稿恢复需要重新确认当前源码及引擎，不能直接提交旧偏移。遇到损坏/未知版本，保留文件并使用草稿恢复入口复制可用内容，勿以空文件覆盖。旧 Java/JAR 设置保留但不再作为运行选项。

回退时停用插件，恢复备份程序、resources 和原设置；不要删除新版 v2 草稿。旧版只读 v1，不能恢复新版新增的 Mermaid 草稿，应先在新版恢复界面复制需要的输入。笔记源码中的成功提交属于正常文档修改，插件回退不会撤销，应使用笔记版本或正常撤销处理。

自动化验收使用隔离的 profile/vault，只复制程序资源，不读取个人设置、草稿或笔记。日常笔记库升级按上述备份和迁移步骤单独进行。

## 故障处理

- 某个 Mermaid 构建没有所需语义 API：暂停图上编辑并保留草稿，尝试通过宿主兼容 API 显示；宿主显示 API 也不可用时保留已有图像并说明错误。普通正文与 PlantUML 继续工作，接口恢复后重新确认来源。升级宿主后重跑全量矩阵。
- Graphviz 缺失：独立图型仍可用；显式无效路径对确需 dot 的图报错，不静默换引擎。
- 依赖在渲染期间改变：拒绝结果，刷新后重试，避免缓存混合版本。
- 来源歧义或目标冲突：零写入、保留草稿并导航可能源码位置；导航线索不代表字段已验证。
- 挂起/超时：渲染器会关闭失败原生会话；刷新或重新启用插件可重建，个人草稿保留。
