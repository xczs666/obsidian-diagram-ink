# Changelog

## 0.4.3 — 2026-12-01

- Remove the repeated environment setup button from diagram toolbars; source navigation, viewer and SVG copy actions remain available.
- Keep environment checks and installation guidance in plugin settings, and cover that entry in the isolated customer flow.

Type checking, packaging, 71 ordinary tests and 32 isolated customer desktop checks pass on macOS ARM64. The tested platform scope remains unchanged.

## 0.4.2 — 2026-12-01

- Make all existing settings available through native Obsidian settings search while retaining validation, save feedback and shortcut conflict protection.
- Embed HTTP images and fonts in static exports through the host transport, preserving local application fonts, files, blobs and data URLs.
- Validate PDF browser endpoints and protocol responses, and handle connection failures without leaving pending export work.
- Validate Mermaid semantic and display interfaces while preserving display fallback and recovery of verified text editing.
- Strengthen boundary tests and isolated desktop restart cleanup while retaining the existing feature set and tested platform scope.

Type checking, 71 ordinary tests, 69 native PlantUML tests, four PDF browser cases, 34 customer checks, 634 Mermaid checks and 310 native desktop checks pass. See the [0.4.2 validation scope](docs/VALIDATION_0.4.2.md), including remaining warnings and platform limits.

## 0.4.1 — 2026-12-01

- Provide English installation, local-tool, usage, migration and privacy instructions in the main README, retaining the complete Simplified Chinese guide.
- Load plugin styles from the packaged stylesheet, including isolated diagram and viewer surfaces, and retain note-authored CSS in standalone exports.
- Use the native settings heading API and remove fixed inline UI styles to meet community review requirements.
- Preserve the existing feature set and tested desktop platform scope.

Type checking, 64 ordinary tests, 93 desktop baseline checks, 52 Mermaid interaction checks and 22 customer installation checks pass. See the [0.4.1 validation scope](docs/VALIDATION_0.4.1.md).

## 0.4.0 — 2026-12-01

- Separate the plugin source into an independent repository.
- Align the plugin ID and installation directory as `diagram-ink`; document migration from earlier `crossnote-preview` trials while preserving settings, drafts and custom shortcuts.
- Build a community-format three-file package without bundling native tools.
- Add local native-tool configuration, platform/architecture checks and independent environment setup.
- Link missing tools and path settings to platform-specific official installation guides; reuse installed PDF browsers without automatic downloads or installation.
- Open small diagrams at natural size and reduce oversized diagrams to fit the viewer; retain manual zoom and Space view restoration.
- Preserve native Mermaid display when enhanced editing is unavailable, with recovery after rechecking.
- Use Command on Mac and Control on Windows/Linux for configurable submission shortcuts.
- Remove internal provenance and embedded PlantUML source from shared static results; clean temporary PDF HTML.
- Add isolated customer checks, separate native integration tests and a local public-content inspection command.
- Resolve build dependencies from the public npm registry and inspect package URLs in both current files and reachable Git history.

Local ordinary/native/desktop, customer installation and PDF lifecycle regressions pass. A fresh independent Node 22 checkout builds and packages without a native binary; details and scope are in [the validation record](docs/VALIDATION_0.4.0.md).

Full desktop functionality is currently verified on macOS ARM64 with Obsidian 1.15.1. Native-tool, desktop-interaction and performance qualification on the other desktop targets remains pending; mobile is not supported. Source CI does not replace that qualification.

## 0.3.2

Existing macOS ARM64 baseline with PlantUML/Mermaid reading, verified text editing, drafts, large-image navigation and static exports.
