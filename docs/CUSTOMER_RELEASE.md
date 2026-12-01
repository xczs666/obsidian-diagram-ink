# Customer release implementation status

The independent source repository uses plugin identity `diagram-ink`, matching the installed directory and Diagram Ink product name. Earlier trial packages used `crossnote-preview`; upgrade instructions in the README preserve settings, drafts and custom command bindings. Version 0.4.3 retains the desktop feature set and macOS ARM64 qualification scope, with searchable settings, host-transport resource export and validated PDF/Mermaid interfaces. Environment setup remains in plugin settings; diagram toolbars expose source navigation, viewer and SVG copy actions. Plugin styles load from the packaged stylesheet, note-authored CSS is preserved in standalone exports, and the README provides complete English and Simplified Chinese setup and usage instructions. GitHub Releases and the community listing are authoritative for download and publication status.

## Implemented work

- Independent Git root and remote association, preserving the original source and installed plugin. A private baseline outside this repository holds source/program digests and the original migration record. Parent repository history, personal vault data and unfiltered runtime artifacts were not imported.
- Three-file build without a native binary, source map or system ZIP command. Bundled JavaScript notices remain in `main.js`.
- Platform and native-tool boundaries: six target decisions, executable header/architecture checks, explicit-path behavior, same-version checks, legacy ARM64 checksum verification and content fingerprints.
- Separate asynchronous capability checks, local tool selection, installation links and per-feature recovery. A missing tool does not prevent unrelated checks or Mermaid from working.
- Host Mermaid display fallback when its semantic enhancement interface is unavailable. Fallback surfaces do not authorize source edits; verified editing can recover when the interface returns.
- Platform-aware Command/Control submission, preservation of existing settings/drafts and shared viewer/editing behavior.
- Export provenance cleanup, removal of PlantUML embedded source comments and temporary PDF HTML cleanup. Owned browser processes use an isolated profile.
- Separate ordinary and native integration suites, isolated customer desktop checks, frozen synthetic performance inputs and source-only CI configuration.
- Local release inspection for permitted files, secret/home-path/private-network patterns, public npm registry URLs, version consistency and reachable Git objects. Additional private-content patterns can be supplied locally; matched values are never printed. Package registry checks apply to current files and reachable history.

## Validation and outstanding gates

The 0.4.3 toolbar change passes type checking, packaging, 71 ordinary tests and 32 isolated customer desktop checks on macOS ARM64, including environment setup through plugin settings, viewer interaction, inline editing and static export. This focused regression does not replace the broader 0.4.2 results below or expand platform qualification.

The 0.4.2 fixes pass 71 ordinary tests, 69 native PlantUML tests, four real-browser PDF cases, 34 customer checks, 634 Mermaid checks and 310 native desktop checks on the existing macOS ARM64 target. See [VALIDATION_0.4.2.md](VALIDATION_0.4.2.md) for the exact scope and remaining warnings. This does not change the outstanding device qualification below.

The migration baseline passed 121 existing tests before changes. The renamed candidate passes 64 ordinary tests and 22 isolated customer checks, including a new-ID three-file installation with Mermaid editing, native PlantUML recovery, installation guidance and viewer sizing. Earlier native integration, real-browser PDF lifecycle, full desktop and Mermaid matrices remain scoped to the source revisions recorded in [VALIDATION_0.4.0.md](VALIDATION_0.4.0.md); overlapping checks are not added together. A local existing installation was backed up, renamed, restarted and checked with settings and drafts preserved. Raw reports, logs and screenshots remain local and excluded from public material.

| Task range | Status |
| --- | --- |
| T00 independent repository / baseline / synthetic corpus | Implemented; independent clone passes locked Node 22 install, type check, 63 ordinary tests, packaging and release inspection without a native binary |
| T01 Intel native build | Awaiting a real Intel Mac; no binary built or certified |
| T02 Windows ARM native / Graphviz qualification | Awaiting a real Windows 11 ARM device |
| T03–T05 platform / tool / process boundaries | Implemented provisionally; real platform qualification must settle the final contract |
| T06–T09 capability UI / Mermaid fallback / input | Implemented and covered by Mac customer checks; other desktop UI/input environments pending |
| T10 PDF / exports | Mac export regression and four real-browser lifecycle cases pass; Windows/Linux lifecycle checks pending |
| T11 upgrade / drafts / diagnostics | Draft migration, restart, conflict and diagnostics regressions pass on Mac; full customer upgrade/rollback and cross-platform trials pending |
| T12 portable build / tests | Source CI checks installation, typing, tests, packaging and history on macOS, Windows and Linux; current results are in GitHub Actions and do not certify native desktop functionality |
| T13 six-platform functionality and performance | Not complete; no cross-platform pass is claimed |
| T14 public materials and disclosure review | Clean source/history/three-file checks pass; documentation discloses network use, external local files, independent tools and unqualified platform targets; recheck every concrete release |
| T15 customer trial / submission handoff | Initial desktop release and community submission use the verified scope; remaining customer platform trials stay open |

## Reproduction

Use Node 22+ and the lockfile. `npm ci --ignore-scripts --no-audit --no-fund`, `npm run check`, `npm test` and `npm run package` need no native renderer. `npm run release:check` requires an independent Git checkout with the intended candidate files tracked.

For native integration, set `DIAGRAM_INK_NATIVE` to an installed same-platform native executable and run `npm run test:native`. Graphviz must also be available for dependent fixtures. Missing tools fail the native suite; that suite is not silently skipped by an environment detector.

`node scripts/customer-test.mjs --app /absolute/path/to/Obsidian --native /absolute/path/to/native-plantuml` runs the three-file customer flow in an isolated profile/vault. Omit `--native` to run only the community-format/missing-tool/Mermaid checks. All test notes are synthetic.

Existing full Mermaid tests use `node scripts/mermaid-test.mjs`; the Mac-specific no-Java and full native-reading/Tasks/Dataview suite uses `node scripts/obsidian-test.mjs --plugins /absolute/path/to/readonly/plugins`. The latter copies only the Tasks/Dataview program files. Tests must run sequentially when they control application focus. `npm run test:pdf` independently checks real-browser success, cancellation, timeout and startup failure with temporary-profile cleanup; set `DIAGRAM_INK_BROWSER` to choose an installed browser.

Performance input files and byte/hash metadata are frozen under `examples/performance/`. Keep simple, complex, first-use and cached measurements separate. Per platform and sample collect at least 20 fresh-application first uses, 30 first bindings/commits and 30 cached bindings, reporting P50/P95/max/failures. The full release targets remain 3 seconds simple initial display, 1 second simple first binding/visible commit, 5 seconds complex display, 2 seconds complex binding/commit and 200 milliseconds cached binding. Preserve the 10-second provenance budget and all conflict checks.

## Publishing boundary

The initial 0.4.0 public release discloses that full functionality has been verified only on macOS ARM64. Complete the remaining native-tool, customer installation/upgrade and performance gates before describing other platforms as fully supported. The source-check workflow performs no release, upload or native dependency installation. It does not replace desktop validation.

Before any public push, inspect tracked files and reachable history with the local release checker and a dedicated secret scanner. Manually review all documents, screenshots and proposed attachments. Only synthetic material belongs in public samples. Raw reports, private baselines, personal notes, drafts, local paths, business material and unreviewed source maps are excluded. Obtain authorization for the concrete reviewed public action separately.
