# Diagram Ink 0.4.2 validation

Validated on December 1, 2026. This record covers the warning fixes included in 0.4.2 and preserves the historical 0.4.1 validation record separately. The application regression results cover the same functional source before the release version was incremented.

## Changes

- Settings use Obsidian setting definitions for native rendering and search. Existing controls retain validation, serialized saves, feedback, shortcut conflict protection and rollback after a failed write.
- Static export reads HTTP images and fonts with Obsidian's transport. Local files, application fonts, blobs and data URLs retain their respective handling. Font and element checks use the owning document where applicable.
- PDF export validates the local browser endpoint, protocol messages and returned fields. Connection failures reject pending work and preserve the existing timeout, cancellation and owned-process cleanup.
- Mermaid host interfaces accept unknown values at the boundary and validate semantic models and SVG results before use. Incompatible semantic results retain host display and disable unverified text editing; a restored interface can recover editing. Caching, light diagram colors and semantic field paths remain covered by regression tests.

The desktop regression runner also uses its bounded, owned-process shutdown during restart and preserves the original failure when no browser page remains available.

## Verification

Desktop validation used macOS ARM64, Obsidian 1.15.1 and native PlantUML 1.2026.10. Tests used isolated application profiles and synthetic notes, with Java prohibited in owned desktop process trees. The normal vault supplied only read-only copies of the Tasks and Dataview plugin files for integration checks.

| Check | Result |
| --- | --- |
| TypeScript | Pass |
| Ordinary source tests, including seven new boundary tests | 71 passed, none skipped |
| Native PlantUML tests | 69 passed, none skipped |
| Real PDF browser: success, cancellation, timeout and invalid executable | 4 passed |
| Three-file customer installation, settings and resource checks | 34 passed |
| Full Mermaid family, field and interaction matrix | 634 passed |
| Native reading, viewer, inline editing and restart regression | 310 passed |
| Selected community and type-aware lint rules | 0 errors; 118 remaining warnings |
| Script syntax and patch whitespace | Pass |

The new checks exercise actual settings search, invalid numeric and executable input, shortcut collisions, write failure recovery, HTTP image/font embedding without CORS response headers, incompatible Mermaid semantic results and editing recovery.

The broader desktop checks cover zoom and pan, overview navigation, text editor focus and resizing, unchanged-editor dismissal, modified draft retention, configurable keys, source conflicts, undo/redo, enlarged editing, native note interactions and HTML/PDF export. The completed native regression recorded no uncaught renderer errors or content security policy errors; its console also recorded missing-resource messages. The HTTP font fixture intentionally exercises browser CORS rejection before export embeds the resource through the host transport.

Reproduction entry points, after building and preparing the documented native tools:

```sh
npm run check
npm test
npm run test:native
npm run test:pdf
node scripts/customer-test.mjs --native /path/to/native-plantuml
node scripts/mermaid-test.mjs
node scripts/obsidian-test.mjs --plugins /path/to/read-only/plugin-files
```

## Limits and remaining work

The lint run covered selected official rules for forbidden elements, static UI styles, settings definitions, deprecated settings rendering and cross-window element checks, together with type-aware TypeScript rules. The remaining 118 warnings are in existing draft, mapping, source-document, main, navigation and SVG code. This is not a claim that all marketplace warnings have been eliminated. Necessary compatibility behavior and permission information remain in place.

Obsidian's HTTP transport does not expose cancellation of its underlying request. Cancelling an export stops waiting immediately and ignores late results; the host request may finish in the background. Mermaid semantic editing still depends on the host interface; runtime validation and display fallback contain incompatibility rather than removing that dependency.

Other desktop platforms were not device-validated in this pass. Mobile remains unsupported. Raw reports, profiles, logs, screenshots and source maps remain excluded from source publication and release assets. The installation package contains only `main.js`, `manifest.json` and `styles.css`.
