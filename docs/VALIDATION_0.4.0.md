# Local 0.4.0 candidate validation

Validation completed on 2026-12-01 for implementation commit `d2ac04e3e29ddbcb188afb91649ce7646e4044e6`. This is a local development candidate. No public push, Release or community submission was performed, and the existing daily-use installation was not replaced.

## Environment and results

The desktop environment was macOS 26.7.3 ARM64, Obsidian 1.15.1 and host Pele 1.13.0. Native tests used official PlantUML 1.2026.10 and the local external Graphviz. The independent source checkout used Node 22.23.5 and the committed lockfile.

| Check | Result | Scope |
| --- | --- | --- |
| TypeScript check | Pass | Final production source |
| Ordinary tests | 63 pass, zero fail/skip | Contracts, capability isolation, binary/platform decisions, native candidate discovery, build and release inspection |
| Native integration | 69 pass, zero fail/skip | Actual rendering, provenance, conflicts, includes, process reuse and existing performance guards |
| Full native Obsidian regression | 306 checks pass | Reading, Live Preview, text editing, viewer, drafts, Tasks/Dataview and static exports; recorded 2026-11-30 |
| Final native reading/export regression | 89 checks pass | Rerun 2026-12-01 after final tool/PDF changes; no uncaught renderer errors |
| Full Mermaid matrix | 634 checks pass | 33 families/40 base entries, field semantics, editing, themes, export and recovery; recorded 2026-11-30 |
| Final Mermaid interaction regression | 52 checks pass | Rerun 2026-12-01 after making the shared harness wait for completed plugin setup; includes actual app restart and separate window |
| Three-file customer flow | 12 checks pass | No bundled native file; independent missing tools, setup, Mermaid editing/display fallback/recovery, selected external native and static metadata removal |
| Real-browser PDF lifecycle | 4 pass, zero fail/skip | Successful PDF, active cancellation, timeout and invalid browser executable; temporary profiles removed |
| Independent clean checkout | Pass | Locked install with scripts disabled, type check, 63 ordinary tests, package and local release inspection without a native renderer |

Counts overlap between full and targeted suites and must not be summed. The initial customer rerun exposed a test-harness startup race: Obsidian registers a plugin instance before its asynchronous setup completes. The shared harness now waits for the diagram and capability services; the customer flow and Mermaid interaction suite pass after that fix. Failure artifacts remain local.

Mac desktop tests enforce a no-Java system policy against the owned application and children. This evidence does not establish equivalent isolation on Windows or Linux. PDF lifecycle tests also execute the real browser directly in their own temporary profiles.

## Artifact and disclosure checks

The ZIP contains exactly `diagram-ink/main.js`, `diagram-ink/manifest.json` and `diagram-ink/styles.css`. There is no native executable, source map, personal configuration, draft or raw test report in the installation package. JavaScript dependency notices are embedded in the loadable entry point.

The local release checker inspects permitted tracked files, version identity and all reachable text blobs/commit/tag objects. Candidate source and the complete exported reachable history are additionally scanned with Gitleaks. Reviewed public documents and fixtures contain plugin-specific material and synthetic examples. Raw screenshots, reports and private migration baselines remain outside the public candidate. Recheck the exact final files, history and attachments before any future external transfer.

Original source files, the installed program files and the parent repository status match their private migration baselines. The independent repository has no imported parent-project history. The clean clone is a separate local Git repository with no development native renderer or copied dependency directory.

## Remaining release gates

- Real Intel Mac native build and qualification; no Intel executable is provided.
- Real Windows x64/ARM64 and Linux x64/ARM64 functionality, fonts/libraries, input, paths, PDF and process lifecycle qualification. Windows ARM requires Windows 11 and the accepted x64 compatibility route.
- Windows native/Graphviz file and process tracing proving no bundled tool is extracted or launched.
- Required per-platform performance sampling with the frozen corpus: 20 fresh-app first uses and 30 first/cached editing samples per required case, plus complete visible-update timing.
- Customer clean installation, upgrade/rollback and draft preservation trials on each target; final public materials and marketplace checks.

No cross-platform pass or complete customer-release acceptance is claimed. The available Mac did not provide Intel Mac or Windows ARM evidence.
