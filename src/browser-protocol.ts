/** Validate data received from the separately owned PDF browser. */
export type BrowserResult = Record<string, unknown>;
export type BrowserMessage =
  | { kind: 'event' }
  | { kind: 'result'; id: number; result: BrowserResult }
  | { kind: 'error'; id: number; error: Error };

function record(value: unknown): value is BrowserResult {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function browserEndpoint(body: string, port: string): string {
  const value: unknown = JSON.parse(body);
  if (!record(value) || typeof value.webSocketDebuggerUrl !== 'string') throw new Error('PDF browser returned an invalid debugging endpoint');
  const url = new URL(value.webSocketDebuggerUrl);
  if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port !== port || !url.pathname.startsWith('/devtools/browser/') || url.username || url.password) throw new Error('PDF browser debugging endpoint must belong to its local port');
  return url.href;
}

export function browserMessage(body: string): BrowserMessage {
  const value: unknown = JSON.parse(body);
  if (!record(value)) throw new Error('PDF browser returned an invalid message');
  if (!('id' in value) && typeof value.method === 'string') return { kind: 'event' };
  if (typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || value.id <= 0) throw new Error('PDF browser returned an invalid response identifier');
  if ('error' in value) {
    if (!record(value.error) || typeof value.error.message !== 'string') throw new Error('PDF browser returned an invalid error response');
    return { kind: 'error', id: value.id, error: new Error(value.error.message) };
  }
  if (!record(value.result)) throw new Error('PDF browser returned an invalid command result');
  return { kind: 'result', id: value.id, result: value.result };
}

export function browserString(result: BrowserResult, key: string): string {
  const value = result[key];
  if (typeof value !== 'string' || !value) throw new Error(`PDF browser returned an invalid ${key}`);
  return value;
}

export function browserValue(result: BrowserResult): unknown {
  if (result.exceptionDetails) throw new Error('PDF browser could not evaluate the snapshot');
  if (!record(result.result)) throw new Error('PDF browser returned an invalid evaluation result');
  return result.result.value;
}
