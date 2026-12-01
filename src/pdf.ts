import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { get, type ClientRequest } from 'node:http';
import { findExecutable } from './tools';
import { browserCandidates } from './platform';
import { terminateOwnedProcess } from './process';
import { abortable } from './source';

export async function browserExecutable(configured: string): Promise<string> {
  return findExecutable(configured, ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome', 'msedge'], browserCandidates());
}
export async function printPdf(html: string, configured: string, timeoutMs: number, signal?: AbortSignal): Promise<Buffer> {
  const executable = await browserExecutable(configured);
  if (signal?.aborted) throw new Error('PDF export cancelled');
  const profile = await mkdtemp(path.join(tmpdir(), 'crossnote-chrome-'));
  const child = spawn(executable, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
  child.stderr.resume();
  let socket: WebSocket | undefined;
  let endpointRequest: ClientRequest | undefined;
  const stopped = new AbortController();
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  let failure: Error | undefined;
  const stop = (error: Error) => { failure ??= error; stopped.abort(); endpointRequest?.destroy(failure); socket?.terminate(); for (const entry of pending.values()) entry.reject(failure); pending.clear(); terminateOwnedProcess(child); };
  const abort = () => stop(new Error('PDF export cancelled'));
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => stop(new Error(`PDF export timed out after ${timeoutMs} ms`)), timeoutMs);
  child.on('error', error => stop(error));
  child.on('exit', () => { if (!failure) stop(new Error('PDF browser exited before export completed')); });
  if (signal?.aborted) abort();
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> => new Promise((resolve, reject) => {
    if (failure) { reject(failure); return; }
    const id = ++nextId; pending.set(id, { resolve, reject }); socket!.send(JSON.stringify({ id, method, params, sessionId }));
  });
  try {
    const deadline = Date.now() + timeoutMs;
    let port = '';
    while (!port) { if (failure) throw failure; if (Date.now() > deadline) throw new Error('Chrome debugging endpoint did not become ready'); try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { await new Promise(r => setTimeout(r, 70)); } }
    // Use Node HTTP: the renderer's fetch is subject to app-origin CORS restrictions.
    const endpoint = await abortable(new Promise<{ webSocketDebuggerUrl: string }>((resolve, reject) => {
      const request = endpointRequest = get(`http://127.0.0.1:${port}/json/version`, response => {
        let body = ''; response.setEncoding('utf8'); response.on('data', chunk => { body += chunk; });
        response.on('end', () => { try { if (response.statusCode !== 200) throw new Error(`Chrome debugging HTTP ${response.statusCode}`); resolve(JSON.parse(body)); } catch (e) { reject(e); } });
      });
      request.on('error', reject); request.setTimeout(Math.max(1, deadline - Date.now()), () => request.destroy(new Error('Chrome endpoint timed out')));
    }), stopped.signal);
    socket = new WebSocket(endpoint.webSocketDebuggerUrl);
    await abortable(new Promise<void>((resolve, reject) => { socket!.once('open', resolve); socket!.once('error', reject); }), stopped.signal);
    socket.on('message', data => { const message = JSON.parse(data.toString()); if (message.id) { const entry = pending.get(message.id); pending.delete(message.id); if (message.error) entry?.reject(new Error(message.error.message)); else entry?.resolve(message.result); } });
    socket.on('close', () => { for (const entry of pending.values()) entry.reject(new Error('PDF browser connection closed')); pending.clear(); });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Page.navigate', { url: pathToFileURL(html).href }, sessionId);
    let ready = false;
    while (!ready) {
      const result = await send('Runtime.evaluate', { expression: `document.readyState === 'complete' && document.documentElement.dataset.crossnoteSnapshot === 'ready'`, returnByValue: true }, sessionId);
      ready = result.result?.value === true; if (!ready) await new Promise(r => setTimeout(r, 80));
    }
    const assets = await send('Runtime.evaluate', { expression: `(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>{throw new Error('Image failed: '+i.src.slice(0,100))})));return true})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (assets.exceptionDetails) throw new Error('PDF image/font loading failed');
    const result = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 }, sessionId);
    const pdf = Buffer.from(result.data, 'base64'); if (pdf.subarray(0, 5).toString() !== '%PDF-' || pdf.length < 100) throw new Error('Browser returned an invalid PDF');
    return pdf;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); socket?.terminate(); stop(new Error('PDF browser closed')); await new Promise<void>(r => { if (child.exitCode !== null || child.signalCode !== null) r(); else { child.once('exit', () => r()); setTimeout(r, 1500); } }); await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
}
