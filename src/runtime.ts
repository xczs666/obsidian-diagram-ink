import { readFile, stat } from "node:fs/promises";
import { watchFile, unwatchFile } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import type { Settings } from "./settings";
import { abortError, plantUmlDocument } from "./source";
import { RendererPipe } from './renderer-pipe';
import type { RenderMetric, RenderPurpose } from './domain';
import { RenderQueue } from './render-queue';

export { PLANTUML_VERSION, PLANTUML_SHA256, NATIVE_NAME, findExecutable } from './tools';
export { runProcess, type ProcessResult, type ProcessOptions } from './process';
export { expandPath } from './platform';
import { runProcess, type ProcessResult } from './process';
import { expandPath } from './platform';
import { ToolResolver, findExecutable, nativeEnvironment, type NativeTool } from './tools';

export async function localIncludes(code: string, directory: string, seen = new Set<string>()): Promise<string[]> {
  for (const match of code.matchAll(/^\s*!include(?:_once|_many|sub)?[\t ]+([^\r\n]+)/gm)) {
    let target = match[1].trim().replace(/^"(.*)"$/, '$1');
    if (/^(?:https?:|<|%|\$)/.test(target)) continue;
    target = target.replace(/!.*$/, "");
    const filename = path.resolve(directory, expandPath(target));
    if (seen.has(filename)) continue;
    if (seen.size >= 256) throw new Error("PlantUML include graph exceeds 256 files");
    seen.add(filename);
    try { await localIncludes(await readFile(filename, "utf8"), path.dirname(filename), seen); } catch (error) {
      if (error instanceof Error && error.message.includes("exceeds 256")) throw error;
      // Missing includes stay in the dependency set so creating them triggers recovery.
    }
  }
  for (const match of code.matchAll(/<img:([^>{}]+)(?:\{[^}]*\})?>|^\s*!import[\t ]+([^\r\n]+)/gm)) {
    const target = (match[1] ?? match[2]).trim().replace(/^"(.*)"$/, '$1');
    if (!/^(?:https?:|data:|%|\$)/.test(target)) seen.add(path.resolve(directory, expandPath(target)));
  }
  return [...seen];
}

export function validateSvg(result: ProcessResult): string {
  const start = result.stdout.indexOf("<svg");
  const runtimeFailure = /(?:java\.[\w.]+Exception|Cannot find Graphviz|Dot executable does not exist|Error: (?:dot|syntax)|status=ERROR|Exception in thread)/i;
  if (result.code !== 0 || start < 0 || !result.stdout.includes("</svg>") || runtimeFailure.test(result.stderr) || /(?:Dot executable does not exist|Cannot find Graphviz|An error has occurred|PlantUML has crashed)/i.test(result.stdout)) {
    const detail = (result.stderr || (start < 0 ? result.stdout : '')).replace(/\n\s*at [^\n]+/g, "").trim().slice(0, 1800);
    throw new Error(detail || `PlantUML failed (exit ${result.code}); check the source and Graphviz path`);
  }
  // An SVG may legally contain nested SVG viewports. Count top-level roots,
  // ignoring XML comments and CDATA, rather than rejecting every second tag.
  const markup = result.stdout.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, m => ' '.repeat(m.length));
  let depth = 0, roots = 0;
  for (const token of markup.matchAll(/<svg\b(?:[^>"']|"[^"]*"|'[^']*')*\/?>|<\/svg\s*>/g)) {
    if (token[0].startsWith('</')) depth--;
    else { if (!depth) roots++; if (!token[0].endsWith('/>')) depth++; }
    if (depth < 0) throw new Error('Unbalanced SVG output');
  }
  if (roots !== 1 || depth !== 0) throw new Error("Use one @start/@end diagram per code block");
  return result.stdout.slice(start, result.stdout.lastIndexOf("</svg>") + 6);
}

export class ResourceWatcher {
  private listeners = new Map<string, { callback: () => void; refs: Set<() => void> }>();
  watch(files: string[], changed: () => void): () => void {
    for (const file of new Set(files)) {
      let entry = this.listeners.get(file);
      if (!entry) {
        const refs = new Set<() => void>();
        const callback = () => { for (const ref of refs) ref(); };
        entry = { callback, refs }; this.listeners.set(file, entry);
        watchFile(file, { persistent: false, interval: 700 }, callback);
      }
      entry.refs.add(changed);
    }
    return () => {
      for (const file of new Set(files)) {
        const entry = this.listeners.get(file); if (!entry) continue;
        entry.refs.delete(changed);
        if (!entry.refs.size) { unwatchFile(file, entry.callback); this.listeners.delete(file); }
      }
    };
  }
  close(): void { for (const [file, entry] of this.listeners) unwatchFile(file, entry.callback); this.listeners.clear(); }
}

export class PlantUmlRuntime {
  private cache = new Map<string, string>();
  private queue = new RenderQueue(2);
  readonly metrics: RenderMetric[] = [];
  private controllers = new Set<AbortController>();
  private tools: ToolResolver;
  private nativeSignature = "";
  private closed = false;
  private pipes: RendererPipe[] = [];
  constructor(private settings: () => Settings, legacyNative?: string) { this.tools = new ToolResolver(legacyNative); }

  async paths(signal?: AbortSignal): Promise<{ executable: string; dot?: string; native: NativeTool }> {
    if (this.closed) throw new Error('Renderer has been unloaded');
    const settings = this.settings(), native = await this.tools.native(settings.nativePath, signal);
    if (this.closed) throw new Error('Renderer has been unloaded');
    if (this.nativeSignature && this.nativeSignature !== native.signature) { for (const pipe of this.pipes) pipe.close(); this.pipes = []; this.cache.clear(); }
    this.nativeSignature = native.signature;
    let dot: string | undefined;
    try { dot = await findExecutable(settings.dotPath, ['dot']); } catch { dot = settings.dotPath.trim() ? expandPath(settings.dotPath.trim()) : undefined; }
    return { executable: native.executable, dot, native };
  }

  async render(code: string, sourceFile: string, signal?: AbortSignal, purpose: RenderPurpose = 'preview'): Promise<{ svg: string; dependencies: string[]; environment: string }> {
    const started = performance.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    this.controllers.add(controller);
    let release: (() => void) | undefined;
    try {
      const { executable, dot, native } = await this.paths(controller.signal);
      const dependencies = await localIncludes(code, path.dirname(sourceFile));
      const signature = async (files: string[]) => {
        const hash = createHash("sha256").update(sourceFile).update(executable).update(native.sha256).update("INSECURE").update(dot ?? "");
        hash.update(String((await stat(executable)).mtimeMs));
        if (dot) { try { const s = await stat(dot); hash.update(`${s.mtimeMs}:${s.size}`); } catch { hash.update('<missing-dot>'); } }
        for (const file of files) { hash.update(file); try { hash.update(await readFile(file)); } catch { hash.update("<missing>"); } }
        return hash.digest('hex');
      };
      const environment = await signature(dependencies);
      const dependenciesDone = performance.now();
      const key = createHash('sha256').update(environment).update(code).digest('hex');
      if (controller.signal.aborted) throw abortError();
      const cached = this.cache.get(key); if (cached) { this.metrics.push({ purpose, cached: true, dependencyMs: dependenciesDone - started, queueMs: 0, parseMs: 0, renderMs: 0, totalMs: performance.now() - started }); if (this.metrics.length > 200) this.metrics.shift(); return { svg: cached, dependencies, environment }; }
      release = await this.queue.acquire(purpose, controller.signal);
      const executionStarted = performance.now();
      if (controller.signal.aborted) throw abortError();
      // A render that waited may have been completed by another caller.
      const completed = this.cache.get(key); if (completed) return { svg: completed, dependencies, environment };
      const args = ["-tsvg", "-pipe", "-charset", "UTF-8", "-stdrpt:1"];
      const env = nativeEnvironment(executable, dot), cwd = path.dirname(sourceFile);
      const document = plantUmlDocument(code);
      // Incomplete or multiple documents require EOF to terminate reliably;
      // retain the one-shot path for them, including its existing diagnostics.
      const starts = [...document.matchAll(/^\s*@start(\w+)\b/gm)], ends = [...document.matchAll(/^\s*@end(\w+)\b/gm)];
      let svg: string;
      // PlantUML Flow stores boxes in an identity-hashed collection: a second
      // document in the same JVM can reorder SVG text nodes. Keep its original
      // process isolation so duplicate-label provenance remains trustworthy.
      if (starts.length !== 1 || ends.length !== 1 || starts[0][1] !== ends[0][1] || starts[0][1] === 'flow') {
        svg = validateSvg(await runProcess(executable, args, { cwd, input: document, timeoutMs: this.settings().renderTimeoutMs, signal: controller.signal, env }));
      } else {
        this.pipes = this.pipes.filter(pipe => !pipe.closed);
        let pipe = this.pipes.find(pipe => !pipe.busy && pipe.environment === environment);
        if (!pipe) {
          if (this.pipes.length >= 2) { const idle = this.pipes.find(pipe => !pipe.busy); idle?.close(); this.pipes = this.pipes.filter(pipe => !pipe.closed); }
          pipe = new RendererPipe(environment, executable, args, cwd, env); this.pipes.push(pipe);
        }
        try {
          const stdout = await pipe.render(document, this.settings().renderTimeoutMs, controller.signal);
          svg = validateSvg({ code: 0, stdout, stderr: '' });
        } catch (error) { pipe.close(); throw error; }
      }
      // Inspect the renderer's actual parsed family. Source keyword guesses
      // misclassify sequence actors and definitions introduced through includes.
      if (this.settings().dotPath.trim() && /data-diagram-type="(?:CLASS|OBJECT|DESCRIPTION|STATE|COMPOSITE|CHEN_EER)"/.test(svg) && !/^\s*!pragma\s+layout\s+(?:smetana|elk)\b/im.test(code)) await findExecutable(this.settings().dotPath, ['dot']);
      const after = await localIncludes(code, path.dirname(sourceFile));
      if (environment !== await signature(after)) throw new Error('Local diagram resources changed during rendering. Refresh the diagram and try again.');
      this.cache.set(key, svg);
      this.metrics.push({ purpose, cached: false, dependencyMs: dependenciesDone - started, queueMs: executionStarted - dependenciesDone, parseMs: 0, renderMs: performance.now() - executionStarted, totalMs: performance.now() - started });
      if (this.metrics.length > 200) this.metrics.shift();
      if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value!);
      return { svg, dependencies, environment };
    } finally {
      signal?.removeEventListener("abort", abort); this.controllers.delete(controller);
      release?.();
    }
  }

  async diagnose(): Promise<string> {
    const controller = new AbortController(); this.controllers.add(controller);
    try {
      const { executable, dot } = await this.paths(controller.signal), env = nativeEnvironment(executable, dot);
      const version = await runProcess(executable, ['-version'], { timeoutMs: 10000, signal: controller.signal, env });
      if (version.code !== 0) throw new Error(version.stderr || 'Native PlantUML version check failed');
      const dotResult = await runProcess(executable, ['-testdot'], { timeoutMs: 10000, signal: controller.signal, env });
      await this.render('@startuml\nAlice -> Bob: 中文示例\n@enduml', path.join(homedir(), 'crossnote-diagnostic.md'), controller.signal);
      const dotText = (dotResult.stdout + dotResult.stderr).trim();
      const dotOk = dotResult.code === 0 && /Installation seems OK/i.test(dotText);
      return `Engine: local native PlantUML\nPlantUML: ${executable}\n${version.stdout.trim()}\nGraphviz: ${dot ?? 'NOT FOUND (required for some diagram types)'}\nGraphviz check: ${dotOk ? 'OK' : 'FAILED'}\n${dotText}\nChinese sequence SVG: OK`;
    } finally { this.controllers.delete(controller); }
  }

  clear(): void { this.cache.clear(); for (const pipe of this.pipes) pipe.close(); this.pipes = []; }
  close(): void { this.closed = true; for (const c of this.controllers) c.abort(); this.tools.clear(); this.clear(); }
}
