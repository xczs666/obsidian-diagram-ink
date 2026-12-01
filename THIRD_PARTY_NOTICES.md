# Third-party components

The TypeScript plugin code is MIT-licensed. Other components retain their own licenses.

## JavaScript bundled into main.js

`ws`, `@lezer/markdown`, `@lezer/common` and `@lezer/highlight` are MIT-licensed. Their license texts are under `resources/licenses/` and are embedded in the built `main.js`, so a three-file installation retains the notices. Exact versions and integrity metadata are in `package-lock.json`.

`obsidian` and CodeMirror are external imports supplied by the host. Build/test tools, including `fflate`, are development dependencies and are not included in the installed plugin.

## User-installed native renderer

PlantUML 1.2026.10, Copyright Arnaud Roques and contributors, is a separate program under GPL-3.0-or-later. The community-format plugin does not distribute or install it. The plugin invokes its local command-line interface without a separately installed Java runtime. Reference texts are retained in `resources/plantuml-license.txt` and `resources/plantuml-notice.txt`.

- Project: https://plantuml.com/
- Corresponding source: https://github.com/plantuml/plantuml/tree/v1.2026.10
- Source archive: https://github.com/plantuml/plantuml/archive/refs/tags/v1.2026.10.tar.gz
- Native releases: https://github.com/plantuml/plantuml/releases/tag/v1.2026.10

Fixed archive checksums and platform qualification status are in `docs/PLATFORMS.md`. A previous macOS ARM64 installation may retain the unmodified official executable with SHA256 `f7fee7873b8a76b45794565d131010c204eb7349e79bb523894db60fd3efd380`; the candidate can verify and reuse that file read-only. It is not included in the community package. Any future self-built binary distribution must provide its corresponding source, build information and upstream notices separately.

PlantUML's libraries and standard-library assets retain their upstream licenses. Graphviz, Chrome, Edge, Chromium, Obsidian, Tasks and Dataview are not distributed in this plugin.

## Host Mermaid implementation

The existing tested host Obsidian 1.15.1 supplies Pele 1.13.0 (MIT, Copyright (c) 2026 kepano). Diagram Ink calls the host instance; it does not bundle Pele or upstream Mermaid. The fixed functional target is the 33 Mermaid 12.1.0 core diagram families, not a claim that upstream Mermaid itself executes them in the host.

The enhancement uses `loadMermaid()` and the host-specific `window.pele` semantic parser/renderer. When enhancement is unavailable, the plugin attempts display through the host compatibility interface and disables enhanced source writes. Future host changes require requalification. Probe artifacts and upstream research source are development-only and excluded from public release attachments.
