import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { abortError } from './source';

/** Only call this for a process created and owned by this plugin. */
export function terminateOwnedProcess(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* Already gone. */ } }
    return;
  }
  // taskkill /T kills the owned tree, including dot/browser descendants. Never
  // search by image name: that could terminate the user's own applications.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const taskkill = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const killer = spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
  killer.once('error', () => { try { child.kill('SIGKILL'); } catch { /* Already gone. */ } });
  killer.unref();
}
export interface ProcessResult { code: number; stdout: string; stderr: string }
export interface ProcessOptions { cwd?: string; input?: string; timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv; maxBytes?: number }
export function runProcess(executable: string, args: string[], options: ProcessOptions = {}): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(abortError());
    const child = spawn(executable, args, { cwd: options.cwd, env: options.env ?? process.env, shell: false, windowsHide: true, detached: process.platform !== 'win32' });
    let stdout = '', stderr = '', bytes = 0, failure: Error | undefined;
    const stop = (error: Error) => { failure ??= error; terminateOwnedProcess(child); };
    const abort = () => stop(abortError());
    const timer = setTimeout(() => stop(new Error(`Process timed out after ${options.timeoutMs ?? 20000} ms`)), options.timeoutMs ?? 20000);
    options.signal?.addEventListener('abort', abort, { once: true });
    const clean = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
    for (const [stream, append] of [[child.stdout, (text: string) => stdout += text], [child.stderr, (text: string) => stderr += text]] as const) {
      stream.setEncoding('utf8');
      stream.on('data', (text: string) => { bytes += Buffer.byteLength(text); if (bytes > (options.maxBytes ?? 32 * 1024 * 1024)) stop(new Error('Process output exceeded the size limit')); else append(text); });
    }
    child.once('error', error => { clean(); reject(error); });
    child.once('close', code => { clean(); failure ? reject(failure) : resolve({ code: code ?? -1, stdout, stderr }); });
    child.stdin.on('error', () => { /* Classify early exits using close and stderr. */ });
    child.stdin.end(options.input ?? '');
  });
}
