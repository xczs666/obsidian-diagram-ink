# Desktop platform qualification

This is a qualification record, not a claim that every target is supported.

| Target | Native engine route | Current evidence | Remaining qualification |
| --- | --- | --- | --- |
| macOS ARM64 | Official PlantUML 1.2026.10 macOS ARM64 | Native, customer, full desktop and PDF regressions on macOS 26.7.3 / Obsidian 1.15.1 | Required release performance sampling and customer trials |
| macOS Intel x64 | Build the same upstream source using a compatible Liberica NIK x64 Full toolchain | Source/build route documented; no Intel machine available | Real Intel build, fonts/AWT/libraries, SVG pipe protocol, complete functions and timings |
| Windows x64 | Official Windows AMD64 native archive, preserving adjacent DLLs | Platform decisions and header recognition covered by unit tests | Real native startup, external Graphviz, DLLs/fonts, process cleanup and full UI |
| Windows ARM64 | Official AMD64 executable under Windows 11 x64 emulation | Route accepted; no Windows ARM machine available | Real ARM execution, file/process trace, complete functions and performance |
| Linux x64 | Official Linux AMD64 native archive | Platform decisions and ELF recognition covered by unit tests | Distribution/glibc baseline, fonts, native startup and full UI |
| Linux ARM64 | Official Linux ARM64 native archive | Platform decisions and ELF recognition covered by unit tests | Native architecture environment, distribution/glibc baseline and full UI |

No minimum Windows/Linux distribution, glibc, Intel macOS or future Obsidian version has been certified. `minAppVersion` retains the existing tested host baseline of 1.15.1. Mobile and tablet environments are outside this desktop release.

## Fixed upstream assets

Source: https://github.com/plantuml/plantuml/releases/tag/v1.2026.10 . Asset metadata was checked on 2026-11-30. These archive digests document upstream assets, not validation on a customer platform.

| Archive | SHA256 |
| --- | --- |
| native-plantuml-macos-arm64-1.2026.10.zip | 2048ee3fcaa99e43db4ff5e242b06ee9c0346c047f4649eec61fcf6f68b72372 |
| native-plantuml-windows-amd64-1.2026.10.zip | 15cbbed35cbc7a35a22090168b0b346ee3babd290dc23b6e51b291cc9554d709 |
| native-plantuml-linux-amd64-1.2026.10.zip | ff48ceb0e2c01d80fa96f09d44c84c00f9b8625f711ccc64cd34de57742ba801 |
| native-plantuml-linux-arm64-1.2026.10.zip | ea47dd16801b249cf27a641acae507eae9398fcaa1794d94095f2da2c7ffc48a |

There is no Intel macOS archive in that fixed upstream release. Do not relabel an ARM64 package or fall back to Java, JavaScript PlantUML or a remote renderer. The existing ARM64 executable digest is pinned for legacy reuse; externally selected native tools are checked for file type, architecture and exact version, and fingerprinted for cache isolation. A version match is not a signature or platform certification.

## Intel build gate

Use a real Intel Mac and the exact v1.2026.10 source. Record the source commit/archive digest, Liberica NIK Full x64 version (the planned route is 23.1.12 / JDK 21.0.12), Xcode command-line tools, Gradle wrapper, flags, libraries and resulting executable digest. Follow the fixed upstream `native-image-release.yml` steps: patch compilation metadata, then `:plantuml-natif:nativeCompile -x test`. Build-time Java does not introduce a customer Java runtime dependency.

Validate `-version`, UTF-8 `-pipe -tsvg`, Chinese fonts, sequence/activity/class diagrams, standard-library assets, nested local includes, framing and both text-provenance probes before collecting performance. Keep the corresponding source and all required notices with any future self-built binary distribution. No self-built Intel binary is currently provided.

## External Graphviz and Windows gate

`src/tools.ts` always supplies a nonempty `GRAPHVIZ_DOT`. When unavailable, it points below the native executable file and cannot resolve as a directory. In the fixed upstream `AbstractGraphviz.searchDotExe()`, a nonempty setting bypasses `specificDotExe()`, which is the route that reaches `WindowsDotArchive` through `GraphvizWindowsLite`.

This source review supports the implementation; it does not replace Windows file/process tracing. On Windows x64 and real Windows ARM, test missing DOT, invalid explicit DOT, a valid external DOT, deletion during execution and a Graphviz requirement introduced through includes. Prove that no bundled dot is extracted, installed or launched. Test native DLL failures and teardown of owned process trees. These remain required before claiming full Windows support.
