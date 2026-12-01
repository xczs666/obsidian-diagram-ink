# Diagram Ink 0.4.1 validation

Validated on December 1, 2026, on macOS ARM64 with Obsidian 1.15.1 and native PlantUML 1.2026.10. Desktop checks use separate application profiles and synthetic notes. They prohibit Java in their owned process trees and do not open a personal vault.

| Check | Result |
| --- | --- |
| TypeScript check | Pass |
| Ordinary source tests | 64 passed, none skipped |
| Native reading, viewer, resource and export baseline | 93 passed |
| Mermaid interactions, themes, performance and lifecycle | 52 passed |
| Three-file customer installation and native-tool recovery | 22 passed |
| Official community rules for forbidden style elements, static UI styles and settings headings | No errors |

The desktop baseline covers note CSS refresh and replacement cleanup, nested online CSS imports with media rules, standalone CSS serialization, local-resource HTML and PDF export, Live Preview, viewer navigation, text drafts, plugin unload and reload. Packaged diagram styles load without content security policy errors.

The Mermaid checks cover light and dark host themes, node/text/line colors in the note, enlarged viewer, overview and standalone HTML, explicit source colors, second-window editing, source conflicts, persistent drafts and restart recovery. These are targeted interaction checks; the full family field matrix from the previous release was not repeated.

The customer flow installs only `main.js`, `manifest.json` and `styles.css`. It checks independent capability failures, installation guidance, viewer sizing, Mermaid fallback and recovery, inline editing, static export and selection of an external native PlantUML executable.

Source CI on additional operating systems does not qualify native tools, desktop interactions or performance on those platforms. The other five desktop targets still require device validation. Mobile remains unsupported. Historical broader results and outstanding gates are recorded in [CUSTOMER_RELEASE.md](CUSTOMER_RELEASE.md) and [VALIDATION_0.4.0.md](VALIDATION_0.4.0.md).

Raw reports, profiles, logs and screenshots remain local and are excluded from release files.
