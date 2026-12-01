import { access, open, readFile, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { expandPath, platformInfo, searchDirectories, systemDirectories, toolNames, type PlatformInfo } from './platform';
import { runProcess } from './process';
import { abortable } from './source';

export const PLANTUML_VERSION = '1.2026.10';
export const PLANTUML_SHA256 = 'f7fee7873b8a76b45794565d131010c204eb7349e79bb523894db60fd3efd380';
export const NATIVE_NAME = `plantuml-macos-arm64-${PLANTUML_VERSION}`;
export type ToolErrorCode = 'missing' | 'invalid_path' | 'permission' | 'wrong_format' | 'wrong_arch' | 'version_mismatch' | 'startup_failed' | 'changed';
export class ToolError extends Error {
  constructor(readonly code: ToolErrorCode, message: string) { super(message); this.name = 'ToolError'; }
}
export const NATIVE_CATALOG = Object.freeze({
  'darwin-arm64': { name: NATIVE_NAME, asset: 'macos-arm64', compatibility: 'native' },
  'darwin-x64': { name: `plantuml-macos-x64-${PLANTUML_VERSION}`, asset: undefined, compatibility: 'self-built; pending Intel hardware qualification' },
  'win32-x64': { name: 'plantuml.exe', asset: 'windows-amd64', compatibility: 'native; pending qualification' },
  'win32-arm64': { name: 'plantuml.exe', asset: 'windows-amd64', compatibility: 'Windows 11 x64 emulation; pending ARM hardware qualification' },
  'linux-x64': { name: 'plantuml', asset: 'linux-amd64', compatibility: 'native; pending qualification' },
  'linux-arm64': { name: 'plantuml', asset: 'linux-arm64', compatibility: 'native; pending qualification' },
});
export async function findExecutable(configured: string, names: string[], extra: string[] = []): Promise<string> {
  const explicit = configured.trim(), info = platformInfo();
  if (explicit && !path.isAbsolute(expandPath(explicit))) throw new ToolError('invalid_path', 'Choose an absolute executable path');
  const candidates = explicit ? [expandPath(explicit)] : [...extra, ...toolNames(names).flatMap(name => searchDirectories().map(dir => path.join(dir, name)))];
  for (const candidate of [...new Set(candidates)]) {
    try {
      await access(candidate, info.os === 'win32' ? constants.R_OK : constants.X_OK);
      if ((await stat(candidate)).isFile()) return path.resolve(candidate);
    } catch (error) {
      if (explicit && (error as NodeJS.ErrnoException).code === 'EACCES') throw new ToolError('permission', 'The selected executable is not accessible or executable');
    }
  }
  throw new ToolError(explicit ? 'invalid_path' : 'missing', explicit ? `The configured ${names.join(' / ') || 'native executable'} is unavailable. Check its path and permissions.` : `Local ${names.join(' / ')} was not found. Open Diagram Ink environment setup.`);
}
export interface BinaryInfo { os: string; arches: string[] }
export function binaryInfo(bytes: Buffer): BinaryInfo | undefined {
  if (bytes.length < 20) return;
  if (bytes.subarray(0, 4).equals(Buffer.from([0x7f, 69, 76, 70]))) {
    const cpu = bytes[5] === 2 ? bytes.readUInt16BE(18) : bytes.readUInt16LE(18);
    return { os: 'linux', arches: [cpu === 62 ? 'x64' : cpu === 183 ? 'arm64' : `cpu-${cpu}`] };
  }
  const arch = (cpu: number) => cpu === 0x1000007 ? 'x64' : cpu === 0x100000c ? 'arm64' : `cpu-${cpu}`;
  const magic = bytes.readUInt32BE(0);
  if (magic === 0xcffaedfe || magic === 0xfeedfacf) return { os: 'darwin', arches: [arch(magic === 0xcffaedfe ? bytes.readUInt32LE(4) : bytes.readUInt32BE(4))] };
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const count = bytes.readUInt32BE(4), stride = magic === 0xcafebabf ? 32 : 20;
    if (count > 16 || bytes.length < 8 + count * stride) return;
    return { os: 'darwin', arches: Array.from({ length: count }, (_, i) => arch(bytes.readUInt32BE(8 + i * stride))) };
  }
  if (bytes[0] === 77 && bytes[1] === 90 && bytes.length >= 64) {
    const offset = bytes.readUInt32LE(60);
    if (offset + 6 > bytes.length || bytes.toString('ascii', offset, offset + 4) !== 'PE\0\0') return;
    const cpu = bytes.readUInt16LE(offset + 4);
    return { os: 'win32', arches: [cpu === 0x8664 ? 'x64' : cpu === 0xaa64 ? 'arm64' : `cpu-${cpu}`] };
  }
}
export function acceptsBinary(binary: BinaryInfo, info = platformInfo()): boolean {
  const windows11 = !info.osRelease || Number(info.osRelease.split('.')[2]) >= 22000;
  return binary.os === info.os && (binary.arches.includes(info.arch) || info.os === 'win32' && info.arch === 'arm64' && binary.arches.includes('x64') && windows11);
}
export interface NativeTool { executable: string; sha256: string; signature: string; binary: BinaryInfo; origin: 'configured' | 'legacy' | 'detected'; version: string }
export function nativeEnvironment(executable: string, dot?: string, info = platformInfo()): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(JAVA|JDK|JRE|DYLD|CLASSPATH|_JAVA)/i.test(key) && key.toUpperCase() !== 'PATH'));
  env.PATH = [path.dirname(executable), ...systemDirectories(info)].join(info.os === 'win32' ? ';' : ':');
  env.PLANTUML_SECURITY_PROFILE = 'INSECURE';
  // A nonempty explicit DOT path bypasses WindowsDotArchive in the pinned
  // upstream searchDotExe(). A regular file as parent guarantees ENOTDIR when
  // dot is missing; never let the renderer install/extract its bundled dot.
  env.GRAPHVIZ_DOT = dot ?? path.join(executable, 'diagram-ink-no-dot');
  return env;
}
export class ToolResolver {
  private verified = new Map<string, NativeTool>();
  private pending = new Map<string, { work: Promise<NativeTool>; controller: AbortController; users: number }>();
  constructor(private legacyNative?: string, private directories: () => string[] = searchDirectories) {}
  async native(configured = '', signal?: AbortSignal): Promise<NativeTool> {
    const key = configured.trim();
    let entry = this.pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { work: this.resolveNative(configured, controller.signal), controller, users: 0 };
      this.pending.set(key, entry);
      const owned = entry;
      void entry.work.finally(() => { if (this.pending.get(key) === owned) this.pending.delete(key); }).catch(() => {});
    }
    entry.users++;
    try { return await abortable(entry.work, signal); }
    finally { if (--entry.users === 0) entry.controller.abort(); }
  }
  private async resolveNative(configured: string, signal: AbortSignal): Promise<NativeTool> {
    const info = platformInfo();
    if (!info.supported) throw new ToolError('wrong_arch', 'This platform is outside the desktop target matrix');
    const catalog = NATIVE_CATALOG[info.key as keyof typeof NATIVE_CATALOG];
    const candidates = configured.trim() ? [configured] : [...(this.legacyNative ? [this.legacyNative] : []), ...this.directories().flatMap(dir => toolNames([catalog.name, 'plantuml']).map(name => path.join(dir, name)))];
    let failure: ToolError | undefined;
    for (const candidate of [...new Set(candidates)]) {
      signal.throwIfAborted();
      try {
        const executable = await realpath(await findExecutable(candidate, []));
        return await this.inspectNative(executable, candidate, configured, info, signal);
      } catch (error) {
        if (configured.trim() || signal.aborted) throw error;
        if (error instanceof ToolError && error.code !== 'invalid_path' && error.code !== 'missing') failure = error;
      }
    }
    if (failure) throw failure;
    throw new ToolError('missing', 'Native PlantUML is not installed. Open Diagram Ink environment setup; Mermaid remains available.');
  }
  private async inspectNative(executable: string, candidate: string, configured: string, info: PlatformInfo, signal: AbortSignal): Promise<NativeTool> {
    const s = await stat(executable), signature = `${executable}:${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}:${s.mode}`;
    const cached = this.verified.get(signature); if (cached) return cached;
    const handle = await open(executable, 'r');
    let head: Buffer;
    try { head = Buffer.alloc(Math.min(s.size, 1024 * 1024)); await handle.read(head, 0, head.length, 0); } finally { await handle.close(); }
    const binary = binaryInfo(head);
    if (!binary) throw new ToolError('wrong_format', 'Choose the native PlantUML executable, rather than a Java wrapper, shell script or JAR');
    if (!acceptsBinary(binary, info)) throw new ToolError('wrong_arch', 'The selected native tool does not match this operating system and architecture');
    const sha256 = createHash('sha256').update(await readFile(executable)).digest('hex');
    const after = await stat(executable);
    if (s.size !== after.size || s.mtimeMs !== after.mtimeMs || s.ctimeMs !== after.ctimeMs) throw new ToolError('changed', 'The native executable changed while it was being checked');
    const legacy = !!this.legacyNative && path.resolve(candidate) === path.resolve(this.legacyNative);
    if (legacy && info.key === 'darwin-arm64' && sha256 !== PLANTUML_SHA256) throw new ToolError('changed', 'The legacy native executable checksum does not match the pinned release');
    let result;
    try { result = await runProcess(executable, ['-version'], { signal, timeoutMs: 10000, maxBytes: 65536, env: nativeEnvironment(executable) }); }
    catch (error) { if (signal?.aborted) throw error; throw new ToolError('startup_failed', 'The native executable could not start. Check OS compatibility, permissions and required libraries.'); }
    // Pinned PlantUML reports exit 16 when -version succeeds but DOT is
    // absent. This must not disable sequence and other independent diagrams.
    if (result.code !== 0 && !(result.code === 16 && /Dot executable does not exist/.test(result.stdout + result.stderr))) throw new ToolError('startup_failed', 'The native executable failed its version check. Check required system libraries.');
    if (!new RegExp(`PlantUML version ${PLANTUML_VERSION.replace(/\./g, '\\.')}\\b`).test(result.stdout + result.stderr)) throw new ToolError('version_mismatch', `Use native PlantUML ${PLANTUML_VERSION}; this version has not been qualified`);
    const tool: NativeTool = { executable, sha256, signature, binary, origin: configured.trim() ? 'configured' : legacy ? 'legacy' : 'detected', version: PLANTUML_VERSION };
    this.verified.clear(); this.verified.set(signature, tool); return tool;
  }

  clear(): void { this.verified.clear(); for (const entry of this.pending.values()) entry.controller.abort(); this.pending.clear(); }
}
