import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { resourceDataUrl, type HttpResource } from '../src/export-resources';
import { browserEndpoint, browserMessage, browserString, browserValue } from '../src/browser-protocol';
import { displayRenderer, displaySvg, semanticModel, semanticRenderer, semanticSvg } from '../src/mermaid-host';
import { modelSnapshot, semanticPath } from '../src/mermaid-model';

const image = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>').buffer;
const resource = (): HttpResource => ({ status: 200, headers: { 'Content-Type': 'image/svg+xml' }, arrayBuffer: image });

test('HTTP export resources use the supplied host transport, preserve bytes and report HTTP failures', async () => {
  const urls: string[] = [];
  const read = async (url: string) => { urls.push(url); return resource(); };
  const url = 'https://example.test/image.svg';
  const result = await resourceDataUrl(url, read);
  assert.equal(result, `data:image/svg+xml;base64,${Buffer.from(image).toString('base64')}`);
  assert.deepEqual(urls, [url]);
  await assert.rejects(resourceDataUrl(url, async () => ({ ...resource(), status: 404 })), /HTTP 404/);
  await assert.rejects(resourceDataUrl(url, async () => { throw new Error('Network unavailable'); }), /Network unavailable/);
  await assert.rejects(resourceDataUrl('file:///outside.svg', read), /Unsupported resource URL/);
});

test('Export cancellation stops waiting for a host request and safely ignores its late failure', async () => {
  const controller = new AbortController();
  let rejectRequest!: (error: Error) => void;
  const request = new Promise<HttpResource>((_, reject) => { rejectRequest = reject; });
  const result = resourceDataUrl('https://example.test/font.woff2', () => request, controller.signal);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(result, /cancelled/);
  rejectRequest(new Error('Late network error'));
  await new Promise(resolve => setImmediate(resolve));
  let requested = false;
  await assert.rejects(resourceDataUrl('https://example.test/image.svg', async () => { requested = true; return resource(); }, controller.signal), /cancelled/);
  assert.equal(requested, false);
});

test('Data and blob resources stay local and never pass through the HTTP transport', async () => {
  const read = async (): Promise<HttpResource> => { throw new Error('Local resources must not use HTTP'); };
  const data = 'data:image/svg+xml;base64,PHN2Zy8+';
  assert.equal(await resourceDataUrl(data, read), data);
  const url = URL.createObjectURL(new Blob([image], { type: 'image/svg+xml' }));
  try { assert.equal(await resourceDataUrl(url, read), `data:image/svg+xml;base64,${Buffer.from(image).toString('base64')}`); }
  finally { URL.revokeObjectURL(url); }
});

test('PDF browser endpoints must match the independently started local browser', () => {
  const endpoint = (url: unknown) => JSON.stringify({ webSocketDebuggerUrl: url });
  const url = 'ws://127.0.0.1:12345/devtools/browser/owned';
  assert.equal(browserEndpoint(endpoint(url), '12345'), url);
  for (const value of ['{}', 'null', '{', endpoint(5), endpoint('ws://example.test:12345/devtools/browser/remote'), endpoint(url.replace('12345', '12346')), endpoint(url.replace('/browser/', '/page/'))]) assert.throws(() => browserEndpoint(value, '12345'));
});

test('PDF protocol distinguishes events, results and command errors and rejects malformed input', () => {
  assert.deepEqual(browserMessage('{"method":"Page.loadEventFired","params":{}}'), { kind: 'event' });
  assert.deepEqual(browserMessage('{"id":1,"result":{"targetId":"owned"}}'), { kind: 'result', id: 1, result: { targetId: 'owned' } });
  const failure = browserMessage('{"id":2,"error":{"code":-1,"message":"Print failed"}}');
  assert.equal(failure.kind, 'error');
  if (failure.kind === 'error') assert.match(failure.error.message, /Print failed/);
  for (const input of ['{', 'null', '[]', '{}', '{"id":"1","result":{}}', '{"id":1.5,"result":{}}', '{"id":1,"result":null}', '{"id":1,"error":{}}']) assert.throws(() => browserMessage(input));
  assert.equal(browserString({ data: 'JVBERi0=' }, 'data'), 'JVBERi0=');
  for (const value of [{}, { data: 5 }, { data: '' }]) assert.throws(() => browserString(value, 'data'));
  assert.equal(browserValue({ result: { type: 'boolean', value: false } }), false);
  assert.equal(browserValue({ result: { type: 'boolean', value: true } }), true);
  assert.throws(() => browserValue({ exceptionDetails: { text: 'Image failed' }, result: {} }), /evaluate/);
  assert.throws(() => browserValue({}), /evaluation/);
});

test('Mermaid adapters preserve method receivers and reject incompatible host results', async () => {
  const engine = {
    family: 'flowchart',
    parse() { return { type: this.family, nodes: [] }; },
    render() { return { type: this.family, svg: '<svg/>' }; },
  };
  const supported = semanticRenderer(engine)!;
  const parsed = semanticModel(supported.parse('flowchart LR', {}));
  assert.equal(parsed.type, 'flowchart');
  assert.deepEqual(semanticSvg(supported.render(parsed, {})), { type: 'flowchart', svg: '<svg/>' });
  for (const value of [null, [], {}, { parse: true, render() {} }]) assert.equal(semanticRenderer(value), undefined);
  for (const value of [null, {}, { type: 1 }, { type: '' }]) assert.throws(() => semanticModel(value), /semantic model/);
  for (const value of [null, {}, { type: 'flowchart', svg: '' }, { svg: '<svg/>' }]) assert.throws(() => semanticSvg(value), /invalid diagram/);
  const fallback = { svg: '<svg/>', render() { return Promise.resolve({ svg: this.svg }); } };
  assert.equal(displaySvg(await displayRenderer(fallback).render('diagram', 'flowchart LR', {} as HTMLElement)), '<svg/>');
  assert.equal(displaySvg('<svg/>'), '<svg/>');
  assert.throws(() => displayRenderer({}), /unavailable/);
  assert.throws(() => displaySvg({ svg: 5 }), /no SVG/);
});

test('Semantic snapshots retain foreign-window Maps, Sets, Dates, cycles and canonical field paths', () => {
  const foreign: unknown = runInNewContext(`(() => { const model = { type: 'pie', sections: new Map([['hello', 3]]), labels: new Set(['one']), date: new Date('2026-01-01T00:00:00Z'), missing: undefined }; model.self = model; return model; })()`);
  const snapshot = modelSnapshot(foreign);
  assert.deepEqual(snapshot, { type: 'pie', sections: { $map: [['hello', 3]] }, labels: { $set: ['one'] }, date: { $date: '2026-01-01T00:00:00.000Z' }, missing: { $undefined: true }, self: { $cycle: '' } });
  assert.equal(semanticPath(snapshot, '/sections/$map/0/0'), '/sections/$map/@%22hello%22/0');
  assert.throws(() => modelSnapshot({ type: 'future', unexpected: BigInt(1) }), /Unsupported Mermaid semantic value/);
});
