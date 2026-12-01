import { platformInfo } from './platform';
import { ToolError } from './tools';

export type CapabilityId = 'plantuml' | 'graphviz' | 'mermaid' | 'pdf';
export type CapabilityState = 'ready' | 'missing' | 'unavailable' | 'timeout' | 'cancelled';
export interface ProbeResult { version?: string; architecture?: string; mode?: string }
export interface Capability extends ProbeResult { id: CapabilityId; state: CapabilityState; code?: string }
export type CapabilityProbes = Record<CapabilityId, (signal: AbortSignal) => Promise<ProbeResult>>;
export const CAPABILITY_IDS: CapabilityId[] = ['plantuml', 'graphviz', 'mermaid', 'pdf'];

/** A probe failure must not cancel or conceal another feature's result. */
export class CapabilityService {
  private active?: Promise<Capability[]>;
  private controller?: AbortController;
  private closed = false;
  results: Capability[] = [];
  constructor(private probes: CapabilityProbes, private timeoutMs = 12000) {}
  check(): Promise<Capability[]> {
    if (this.closed) return Promise.resolve(CAPABILITY_IDS.map(id => ({ id, state: 'cancelled' as const })));
    if (this.active) return this.active;
    const controller = this.controller = new AbortController();
    const active = Promise.all(CAPABILITY_IDS.map(id => this.probe(id, controller.signal))).then(results => { if (!this.closed && this.controller === controller) this.results = results; return results; });
    this.active = active;
    void active.finally(() => { if (this.active === active) this.active = undefined; }).catch(() => {});
    return active;
  }
  private async probe(id: CapabilityId, parent: AbortSignal): Promise<Capability> {
    const controller = new AbortController();
    let timedOut = false, rejectAbort!: (error: Error) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const abort = () => { controller.abort(); rejectAbort(new Error('Probe cancelled')); };
    parent.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => { timedOut = true; abort(); }, this.timeoutMs);
    try {
      if (parent.aborted) abort();
      const result = await Promise.race([Promise.resolve().then(() => this.probes[id](controller.signal)), cancelled]);
      if (controller.signal.aborted) throw new Error('Probe cancelled');
      // Copy only the small declared fields; never retain raw tool output.
      const version = result.version && /^\d+(?:\.\d+){1,4}$/.test(result.version) ? result.version : undefined;
      const architecture = result.architecture && /^(?:x64|arm64)(?:\+(?:x64|arm64))*$/.test(result.architecture) ? result.architecture : undefined;
      const modes = ['configured', 'legacy', 'detected', 'host semantic parser and renderer', 'browser discovered; export checked on use'];
      return { id, state: 'ready', version, architecture, mode: result.mode && modes.includes(result.mode) ? result.mode : undefined };
    } catch (error) {
      return { id, state: timedOut ? 'timeout' : parent.aborted ? 'cancelled' : error instanceof ToolError && error.code === 'missing' ? 'missing' : 'unavailable', code: error instanceof ToolError ? error.code : undefined };
    } finally { clearTimeout(timer); parent.removeEventListener('abort', abort); }
  }
  diagnostic(pluginVersion: string, hostVersion: string): string {
    const info = platformInfo();
    return JSON.stringify({ plugin: pluginVersion, host: hostVersion, platform: info.key, hostProcessArchitecture: info.processArch, capabilities: this.results.map(({ id, state, code, version, architecture, mode }) => ({ id, state, code, version, architecture, mode })) }, null, 2);
  }
  invalidate(): void { this.controller?.abort(); this.controller = undefined; this.active = undefined; this.results = []; }
  close(): void { this.closed = true; this.controller?.abort(); }
}
