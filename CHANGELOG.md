# Changelog

## 0.4.0 — development candidate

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

Cross-platform qualification and customer release acceptance remain pending. This entry does not announce a public release.

## 0.3.2

Existing macOS ARM64 baseline with PlantUML/Mermaid reading, verified text editing, drafts, large-image navigation and static exports.
