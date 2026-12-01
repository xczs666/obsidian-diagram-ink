# Diagram Ink for Obsidian

[简体中文](docs/README.zh-CN.md)

Display PlantUML and Mermaid diagrams in Obsidian's native reading view and Live Preview, and double-click supported labels to edit their source in place. Note text follows your Obsidian theme; diagrams use a light style while preserving explicit source colors and data-series palettes.

**Version 0.4.1 is desktop-only.** Full desktop functionality has been verified on macOS ARM64 with Obsidian 1.15.1. Intel Mac, Windows x64/ARM64 and Linux x64/ARM64 still require native-tool, interaction and performance qualification. Mobile and tablet environments are not supported. See [platform status](docs/PLATFORMS.md) and [validation scope](docs/CUSTOMER_RELEASE.md).

## Installation

Open the [Diagram Ink community listing](https://community.obsidian.md/plugins/diagram-ink) and choose **Add to Obsidian**, then follow the installation and enablement controls in Obsidian. Open Diagram Ink's environment settings to check available features and configure local tools.

Alternatively, install manually:

1. Download `main.js`, `manifest.json` and `styles.css` from the same [GitHub Release](https://github.com/xczs666/obsidian-diagram-ink/releases), or extract its three-file ZIP.
2. Put those three files directly in your vault's `.obsidian/plugins/diagram-ink/` directory. Avoid a nested `diagram-ink/diagram-ink/` directory.
3. Open Obsidian's **Settings → Community plugins**, enable community plugins if needed, and enable **Diagram Ink**.
4. Open Diagram Ink's environment settings to check available features and configure any local tools.

The display name is **Diagram Ink**, the plugin ID and installation directory are `diagram-ink`, and the author is `xczs666`.

### Local tools

Features are checked independently, so missing tools do not disable everything:

| Feature | Local requirement | If unavailable |
| --- | --- | --- |
| Mermaid display and enhanced editing | Obsidian's built-in renderer and semantic interface | Attempt native host display; pause enhanced editing |
| PlantUML | A compatible native PlantUML **1.2026.10** executable | Mermaid remains available |
| Some PlantUML layouts | Graphviz `dot` | Independent layouts, including sequence diagrams, remain available |
| PDF export | Chrome, Edge or Chromium | Reading, editing and HTML export remain available |

End users do **not** need Java, Node.js or Python. Install or extract native tools separately, then select their executable files in the plugin settings. The plugin detects tools, provides file selection and official installation guides, and can recheck the environment. It does not download, install or update dependencies. An invalid explicit path reports an error rather than silently selecting another tool. A verified official ARM64 executable retained from an older installation can be reused read-only.

Use the **Installation guide** control beside a tool path or a failed environment check. These links open official pages and do not trigger installation. After preparing a tool, select **Recheck and retry diagrams**. Select the executable itself, rather than a JAR, Java wrapper script or `.app` directory.

| Tool | Official installation source |
| --- | --- |
| Native PlantUML 1.2026.10 | [Fixed upstream release](https://github.com/plantuml/plantuml/releases/tag/v1.2026.10); choose the native archive for your platform and extract it completely |
| Graphviz | [Official installation instructions](https://graphviz.org/download/); detect or select `dot` afterwards |
| PDF browser | Reuse installed Chrome, Edge or Chromium, or install [Chrome](https://www.google.com/chrome/) or [Edge](https://www.microsoft.com/edge/download) separately |

## Usage

Create a fenced `mermaid` or `plantuml` code block in a note. For example:

````markdown
```mermaid
flowchart LR
    A[Draft] --> B[Review]
    B --> C[Done]
```

```plantuml
@startuml
Alice -> Bob: Hello
Bob --> Alice: Ready
@enduml
```
````

Switch to reading view to see diagrams. Live Preview enhancement can be enabled or disabled in the plugin settings.

- **Open a large view:** single-click a diagram. Small diagrams open at 100%; larger diagrams shrink to fit. Scroll to zoom and drag to pan. Click or drag the synchronized overview to navigate; its size is configurable.
- **Restore your view:** press Space to switch between fitting the screen and your previous zoom and position.
- **Edit text:** double-click a supported label in either the inline diagram or large view. The input can be resized.
- **Submit or add a line:** by default, Command+Enter on Mac or Control+Enter on Windows/Linux submits; Enter inserts a line break. Both shortcuts are configurable. Input-method composition does not submit text.
- **Keep a draft:** clicking outside an unchanged input closes it. Changed text remains a draft until you explicitly submit, and drafts can be recovered after switching notes or restarting.
- **Handle ambiguous text:** source identity, duplicate labels and conflicts are checked before writing. If a label cannot be bound reliably, the plugin explains why, retains the draft and navigates to a possible source location.
- **Undo:** a successful edit keeps the current reading position and supports Obsidian's native undo and redo.

The fixed Mermaid functional target covers 33 diagram families and 40 basic entry points; field support and exceptions are documented in the [Mermaid field matrix](docs/MERMAID_FIELDS.md). PlantUML's special `@startflow` format supports display and source navigation, with enhanced editing disabled because native output order is unstable. Generated numbers, computed values and ambiguous fields also use source editing rather than guessed replacements.

## Export and privacy

Open a static preview in your default browser, export HTML/PDF, or copy a static SVG. Export uses the current unsaved note and completed supported query results, without editor inputs or unsubmitted drafts. Internal provenance attributes and hidden PlantUML source comments are removed; diagram IDs, fonts and valid user links are retained. User content, images and links remain part of the export, so review them before sharing.

Rendering happens locally. Diagram source is not sent to a rendering server, and there is no remote-rendering fallback or background telemetry. The plugin requires no account, payment or rendering service.

Network requests may fetch resources referenced by your notes, such as templates, images, fonts or styles; the destinations are determined by note content. Installation guides open official tool pages in your system browser. The plugin may access files outside the vault to run tools you select, read local resources referenced by notes or diagrams, and write to export locations you choose. Existing external local references are preserved.

The copied environment summary contains only platform, version and capability status, without note text, diagram source, drafts, raw errors or local tool paths.

PDF export uses an isolated browser profile and cleans up its own browser processes and temporary files on completion, cancellation or failure. Static browser previews remain in the plugin's `exports/` directory and can be removed after closing the preview. User-selected export files are not automatically deleted.

## Upgrade and migration

Disable the plugin, replace only `main.js`, `manifest.json` and `styles.css`, then enable it again. Preserve `data.json`, `drafts-v1.json`, `drafts-v2.json`, `exports/` and any existing `resources/` directory. Draft v1 is imported atomically into v2 while retaining the original; corrupt or unknown formats are not overwritten. Source bindings are revalidated when the host or tools change.

To migrate an earlier `crossnote-preview` trial, first exit Obsidian and back up the old plugin directory, `.obsidian/community-plugins.json` and `.obsidian/hotkeys.json` if present. Rename the entire old directory to `diagram-ink`, preserving settings, drafts and resources, then replace the three program files. Change the enabled plugin ID from `crossnote-preview` to `diagram-ink`, and custom shortcut command prefixes from `crossnote-preview:` to `diagram-ink:`. Update any configured tool path that points into the renamed directory. Reopen Obsidian and recheck the environment; avoid enabling both copies. Older trial packages used the previous ID; use the current package for a new installation.

## Development and validation

Use Node.js 22 or later in an independent checkout:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run package
npm run release:check
```

Building needs no native renderer or system archive tool. `dist/community/` and the ZIP contain only the three installation files, with bundled JavaScript license texts embedded in `main.js`. Source maps are excluded; `npm run build -- --sourcemap` creates one for local debugging only.

Native integration tests are separate. Install the same-platform native PlantUML version and Graphviz, set `DIAGRAM_INK_NATIVE` to the executable's absolute path, and run `npm run test:native`. Missing tools fail this suite; ordinary source checks do not certify native functionality.

Run the isolated desktop customer flow with `npm run test:desktop -- --app /absolute/path/to/Obsidian --native /absolute/path/to/native-plantuml`. It creates a separate application profile and synthetic vault, without opening your personal vault. Mac checks additionally prohibit Java in the test process tree; equivalent evidence on other systems is still pending. Existing Mermaid, native and performance entry points are listed in [the validation record](docs/CUSTOMER_RELEASE.md).

Runtime evidence belongs under `.test-artifacts/` and is excluded from public source and attachments. Before publishing, inspect exact files, reachable history, documents, images and release assets. Automated scanning does not replace manual content review.

## License

The plugin source is MIT-licensed. Native PlantUML, Graphviz, browsers and Obsidian are independent components with their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).
