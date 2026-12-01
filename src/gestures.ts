import { runProcess } from './runtime';

export class ClickTiming {
  nativeMs?: number;
  private controller?: AbortController;
  constructor(private override: () => number) {}
  get delayMs(): number { return this.override() || (this.nativeMs === undefined ? 600 : this.nativeMs + 80); }
  get source(): string { return this.override() ? 'user override' : this.nativeMs === undefined ? 'compatibility fallback' : 'macOS NSEvent.doubleClickInterval + 80ms'; }
  async refresh(): Promise<void> {
    this.controller?.abort();
    const controller = this.controller = new AbortController();
    this.nativeMs = undefined;
    if (process.platform !== 'darwin') return;
    try {
      const result = await runProcess('/usr/bin/osascript', ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); $.NSEvent.doubleClickInterval'], { timeoutMs: 3000, signal: controller.signal });
      const seconds = Number(result.stdout.trim());
      if (!controller.signal.aborted && result.code === 0 && seconds >= .1 && seconds <= 3) this.nativeMs = Math.ceil(seconds * 1000);
    } catch { /* A failed system read uses the documented compatibility delay. */ }
  }
  diagnostic(): string { return `Diagram click delay: ${this.delayMs}ms (${this.source}); native interval: ${this.nativeMs === undefined ? 'unavailable' : `${this.nativeMs}ms`}`; }
  close(): void { this.controller?.abort(); }
}

export function interactivePath(event: Event): boolean {
  for (const node of event.composedPath()) {
    if (typeof (node as Element).matches === 'function' && (node as Element).matches('a,button,input,textarea,select,[contenteditable="true"],[role="button"]')) return true;
    if (node === event.currentTarget) break;
  }
  return false;
}

// Kept independent of DOM so cancellation and second-press timing can be tested.
export class DiagramClick {
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private delay: () => number, private open: () => void, private edit?: () => void) {}
  cancel(): void { clearTimeout(this.timer); this.timer = undefined; }
  press(): void { this.cancel(); }
  click(detail: number): void {
    this.cancel();
    if (detail < 2) this.timer = setTimeout(() => { this.timer = undefined; this.open(); }, this.delay());
  }
  doubleClick(): void { this.cancel(); this.edit?.(); }
}
