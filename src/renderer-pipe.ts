import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout, clearTimeout } from 'node:timers';
import { abortError } from './source';
import { terminateOwnedProcess } from './process';

/** One request at a time, framed by PlantUML's pipe delimiter. A failed or
 * cancelled request destroys the process so its output cannot reach a peer. */
export class RendererPipe {
  readonly delimiter = `CROSSNOTE_${randomUUID()}`;
  private child: ChildProcessWithoutNullStreams;
  private pending?: { resolve(value: string): void; reject(error: Error): void; clean(): void };
  private output = '';
  private errors = '';
  private idle?: ReturnType<typeof setTimeout>;
  closed = false;
  get busy(): boolean { return !!this.pending; }

  constructor(readonly environment: string, executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(executable, [...args, '-pipedelimitor', this.delimiter, '-pipenostderr'], {
      cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32',
    });
    this.child.stdout.setEncoding('utf8'); this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (text: string) => {
      this.output += text;
      if (Buffer.byteLength(this.output) + Buffer.byteLength(this.errors) > 32 * 1024 * 1024) return this.close(new Error('Renderer output exceeded the size limit'));
      const end = this.output.indexOf(this.delimiter);
      if (end < 0) return;
      const result = this.output.slice(0, end), trailing = this.output.slice(end + this.delimiter.length);
      if (!this.pending || trailing.trim()) return this.close(new Error('Unexpected renderer response'));
      const request = this.pending; this.pending = undefined; this.output = ''; this.errors = '';
      request.clean(); this.armIdle(); request.resolve(result);
    });
    this.child.stderr.on('data', (text: string) => {
      this.errors += text;
      if (Buffer.byteLength(this.errors) > 32 * 1024 * 1024) this.close(new Error('Renderer output exceeded the size limit'));
    });
    this.child.once('error', error => this.close(error));
    this.child.once('close', code => this.close(new Error(this.errors.trim().slice(0, 1800) || `PlantUML process exited (${code})`)));
    this.child.stdin.on('error', error => this.close(error));
  }

  render(document: string, timeoutMs: number, signal: AbortSignal): Promise<string> {
    if (this.closed) return Promise.reject(new Error('Renderer has been closed'));
    if (this.pending) return Promise.reject(new Error('Renderer is busy'));
    if (signal.aborted) { this.close(); return Promise.reject(abortError()); }
    clearTimeout(this.idle); this.errors = '';
    return new Promise((resolve, reject) => {
      const abort = () => this.close(abortError());
      const timer = setTimeout(() => this.close(new Error(`Process timed out after ${timeoutMs} ms`)), timeoutMs);
      this.pending = { resolve, reject, clean: () => { clearTimeout(timer); signal.removeEventListener('abort', abort); } };
      signal.addEventListener('abort', abort, { once: true });
      this.child.stdin.write(document + '\n');
    });
  }

  private armIdle(): void {
    this.idle = setTimeout(() => this.close(), 60_000);
    this.idle.unref();
  }

  close(error = abortError()): void {
    if (this.closed) return;
    this.closed = true; clearTimeout(this.idle);
    const pending = this.pending; this.pending = undefined;
    pending?.clean(); pending?.reject(error);
    terminateOwnedProcess(this.child);

  }
}
