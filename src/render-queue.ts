import type { RenderPurpose } from './domain';
const priorities: Record<RenderPurpose, number> = { preview: 0, export: 1, probe: 2, validation: 3 };

/** Only queued work can be preempted. FIFO is retained within each purpose. */
export class RenderQueue {
  private active = 0;
  private waiting: { priority: number; start(): void }[] = [];
  constructor(private concurrency: number) {}
  acquire(purpose: RenderPurpose, signal?: AbortSignal): Promise<() => void> {
    const cancelled = () => new Error('Operation cancelled');
    if (signal?.aborted) return Promise.reject(cancelled());
    return new Promise((resolve, reject) => {
      const entry = { priority: priorities[purpose], start: () => {
        signal?.removeEventListener('abort', abort); this.active++;
        let released = false;
        resolve(() => { if (released) return; released = true; this.active--; this.waiting.shift()?.start(); });
      } };
      const abort = () => { this.waiting = this.waiting.filter(e => e !== entry); reject(cancelled()); };
      if (this.active < this.concurrency) entry.start();
      else { this.waiting.push(entry); this.waiting.sort((a, b) => b.priority - a.priority); signal?.addEventListener('abort', abort, { once: true }); }
    });
  }
}
