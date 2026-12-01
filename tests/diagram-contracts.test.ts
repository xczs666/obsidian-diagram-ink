import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { applyChanges, sourceFamily, type RenderBaseline } from '../src/domain';
import { diagramFences, fieldPatch } from '../src/source';
import { locateDiagram } from '../src/text-mapping';
import { displayPath, inverseRename, modelDifferences, modelSnapshot, semanticPath } from '../src/mermaid-model';
import { mapMermaidText, mermaidVisible, relocateMermaid, renameRanges, validateMermaidChange } from '../src/mermaid-mapping';
import { mermaidReplacement } from '../src/mermaid-codec';
import { DraftStore } from '../src/drafts';
import { loadSettings } from '../src/settings';
import { validateSvg } from '../src/runtime';
import { DiagramSession } from '../src/diagram-session';
import { RenderQueue } from '../src/render-queue';

test('Shared changes validate overlap, UTF-16 offsets and container/CRLF preservation', () => {
  assert.equal(applyChanges('😀hello other', [{ from: 2, to: 7, insert: '你好' }, { from: 8, to: 13, insert: '末尾' }]), '😀你好 末尾');
  assert.throws(() => applyChanges('abc', [{ from: 0, to: 2, insert: '' }, { from: 1, to: 3, insert: '' }]));
  assert.throws(() => applyChanges('abc', [{ from: -1, to: 2, insert: '' }]));
  const md = '> ```mermaid\r\n> flowchart LR\r\n> A[你好😀]\r\n> ```\r\n';
  const fence = diagramFences(md)[0], from = fence.code.indexOf('你好');
  const change = fieldPatch(md, fence, from, from + 4, '新\n文字');
  assert.equal(applyChanges(md, [change]), '> ```mermaid\r\n> flowchart LR\r\n> A[新\r\n> 文字]\r\n> ```\r\n');
});

test('Queued validation precedes previews, cancelled waiters release cleanly and release is idempotent', async () => {
  const queue = new RenderQueue(1), order: string[] = [], release = await queue.acquire('preview');
  const controller = new AbortController();
  const first = queue.acquire('preview').then(done => { order.push('preview'); done(); });
  const cancelled = queue.acquire('export', controller.signal); controller.abort(); await assert.rejects(cancelled, /cancelled/);
  const priority = queue.acquire('validation').then(done => { order.push('validation'); done(); done(); });
  release(); release(); await Promise.all([first, priority]);
  assert.deepEqual(order, ['validation', 'preview']);
  const last = await queue.acquire('probe'); last();
});

test('Fence relocation partitions language and Mermaid family, including frontmatter and aliases', () => {
  const code = 'flowchart LR\nA[hello]';
  const document = '```plantuml\n' + code + '\n```\n\n```mermaid\n' + code + '\n```';
  const baseline: RenderBaseline = { code, document, source: 'x.md', language: 'mermaid', svg: '', environment: '' };
  assert.equal(locateDiagram(document, baseline).language, 'mermaid');
  assert.equal(locateDiagram('Intro\n' + document, baseline).language, 'mermaid');
  assert.throws(() => locateDiagram(document.replace('```mermaid\n' + code, '```mermaid\nsequenceDiagram\nA->>B: hello'), baseline));
  assert.equal(sourceFamily('---\ntitle: hi\n---\n%% comment\ngraph TD\nA-->B', 'mermaid'), 'flowchart');
  assert.equal(sourceFamily('stateDiagram-v2\nA-->B', 'mermaid'), 'statediagram');
  assert.notEqual(sourceFamily('railroad-ebnf-beta', 'mermaid'), sourceFamily('railroad-peg-beta', 'mermaid'));
});

test('Semantic snapshots retain graph data across realms, aliases, dates and cycles', () => {
  const model = vm.runInNewContext(`(() => {const a={id:'A',label:'one',values:new Set([3,4]),date:new Date('2026-11-30')};a.self=a;return {type:'flowchart',nodes:new Map([['A',a]])}})()`);
  const snapshot = modelSnapshot(model) as any;
  assert.deepEqual(snapshot.nodes.$map[0][1].values, { $set: [3, 4] });
  assert.equal(snapshot.nodes.$map[0][1].date.$date, '2026-11-30T00:00:00.000Z');
  assert.ok(snapshot.nodes.$map[0][1].self.$cycle);
  assert.equal(semanticPath(snapshot, '/nodes/$map/0/1/label'), '/nodes/$map/@%22A%22/1/label');
  const other = modelSnapshot({ type: 'flowchart', nodes: new Map([['A', { id: 'A', label: 'two' }]]) });
  assert.ok(modelDifferences(snapshot, other).length);
  assert.ok(!displayPath('flowchart', '/nodes/$map/0/1/id'));
  assert.ok(!displayPath('er', '/entities/$map/0/1/attributes/0/type'));
  assert.ok(!displayPath('requirement', '/requirements/$map/0/1/risk'));
});

test('Semantic alpha-renaming preserves every edge and rejects node merging', () => {
  const before = modelSnapshot({ type: 'sankey', nodes: [{ id: 'A' }, { id: 'B' }], links: [{ source: 'A', target: 'B', value: 3 }] });
  const after = modelSnapshot({ type: 'sankey', nodes: [{ id: 'A' }, { id: 'C' }], links: [{ source: 'A', target: 'C', value: 3 }] });
  assert.deepEqual(inverseRename(after, 'C', 'B'), before);
  assert.notDeepEqual(inverseRename(modelSnapshot({ type: 'sankey', nodes: [{ id: 'A' }], links: [{ source: 'A', target: 'A', value: 3 }] }), 'A', 'B'), before);
});

// A tiny controlled backend exercises the language contract without importing
// Obsidian. Actual grammar and all-family behavior are tested in the desktop.
async function render(code: string) {
  const nodes = [...code.matchAll(/([A-Z])\[([^\]]*)\]/g)].map(m => ({ id: m[1], text: m[2] }));
  return { svg: '<svg>' + nodes.map(n => '<text>' + mermaidVisible(n.text).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>').join('') + '</svg>', model: modelSnapshot({ type: 'flowchart', nodes, edges: ['A-B'], weight: code.includes('evil') ? 2 : 1 }), environment: 'fixed', family: 'flowchart' };
}
async function baseline(code = 'flowchart LR\nA[hello] --> B[hello]'): Promise<RenderBaseline> { return { ...await render(code), code, document: '```mermaid\n' + code + '\n```', source: 'x.md', language: 'mermaid' }; }

test('Duplicate labels bind by two semantic/render probes and change only the selected source field', async () => {
  const b = await baseline(), target = await mapMermaidText(b, 1, render);
  assert.equal(target.from, b.code.lastIndexOf('hello'));
  const prepared = await validateMermaidChange(b, target, relocateMermaid(b.code, b, target), b.code, 'changed', render);
  assert.equal(prepared.baseline.code, 'flowchart LR\nA[hello] --> B[changed]');
  assert.equal(applyChanges(b.code, prepared.changes), prepared.baseline.code);
  await assert.rejects(validateMermaidChange(b, target, target, b.code, 'evil', render), /结构|数据/);
});

test('Independent edits relocate while deletion, conflicting values and changed renderer environments reject', async () => {
  const b = await baseline(), target = await mapMermaidText(b, 1, render);
  const independent = b.code.replace('A[hello]', 'A[elsewhere]');
  assert.equal(relocateMermaid(independent, b, target).from, independent.lastIndexOf('hello'));
  assert.throws(() => relocateMermaid(b.code.replace('B[hello]', 'B[conflict]'), b, target));
  assert.throws(() => relocateMermaid(b.code.replace(' --> B[hello]', ''), b, target));
  await assert.rejects(mapMermaidText({ ...b, environment: 'different' }, 0, render));
  await assert.rejects(mapMermaidText({ ...b, svg: '<svg><text>Generated</text></svg>' }, 0, render));
});

test('A host-independent session validates patches and rejects a revision change before its synchronous commit', async () => {
  const b = await baseline(), target = await mapMermaidText(b, 0, render);
  let text = b.document, writes = 0;
  const language = { prepare: async () => ({ baseline: { ...b, code: b.code.replace('A[hello]', 'A[changed]') }, changes: [{ from: target.from, to: target.to, insert: 'changed' }] }) };
  const port = { read: () => text, locate: (document: string) => diagramFences(document)[0], commit: () => { writes++; } };
  const session = new DiagramSession(language);
  const first = await session.prepare(b, target, 'changed', 'x.md', port);
  text = 'Independent paragraph\n' + text;
  assert.throws(() => first.commit(), /源码又发生变化/); assert.equal(writes, 0);
  const second = await session.prepare(b, target, 'changed', 'x.md', port);
  second.commit(); assert.equal(writes, 1);
  await assert.rejects(new DiagramSession({ prepare: async () => ({ ...await language.prepare(), changes: [] }) }).prepare(b, target, 'changed', 'x.md', port), /补丁/);
});

test('Deleting an identical message never redirects a draft to the surviving message', () => {
  const code = 'sequenceDiagram\nA->>B: hello\nA->>B: hello';
  const from = code.lastIndexOf('hello');
  const target = { from, to: from + 5, raw: 'hello', value: 'hello', mode: 'plain' as const, multiline: false, before: 'A->>B: ', after: '', previous: '', next: '', indices: [1], semantic: { family: 'sequence', paths: ['/messages/1/text'] } };
  const b: RenderBaseline = { code, source: 'x.md', document: code, svg: '', environment: '', language: 'mermaid' };
  assert.throws(() => relocateMermaid(code.replace('\nA->>B: hello', ''), b, target), /无法唯一确认/);
});

test('Identifier reference ranges protect titles, message prose and entity member data', () => {
  const sequence = 'sequenceDiagram\ntitle Actor\nparticipant Actor\nparticipant B\nActor->>B:Actor';
  const ranges = renameRanges(sequence, 'sequence', 'Actor')!;
  assert.equal(ranges.length, 2);
  assert.deepEqual(ranges.map(r => sequence.slice(r.from, r.to)), ['Actor', 'Actor']);
  assert.ok(ranges.every(r => ![sequence.indexOf('Actor'), sequence.lastIndexOf('Actor')].includes(r.from)));
  const er = 'erDiagram\ntitle Actor\nActor {\n  string Actor\n}\nActor ||--o{ Other : Actor';
  const refs = renameRanges(er, 'er', 'Actor')!;
  assert.equal(refs.length, 2);
  assert.ok(refs.every(r => ![er.indexOf('Actor'), er.indexOf('string Actor') + 7, er.lastIndexOf('Actor')].includes(r.from)));
});

test('Mermaid codecs preserve rich formatting and encode syntax, multiline and YAML values', () => {
  const field = { from: 0, to: 20, raw: '<b>hello</b><br/>world', value: 'hello\nworld', mode: 'quoted' as const, multiline: false };
  assert.equal(mermaidReplacement(field, 'HELLO\nworld'), '<b>HELLO</b><br/>world');
  assert.equal(mermaidVisible('hello<br/>#34;世界#34;'), 'hello\n"世界"');
  assert.equal(mermaidVisible('hello_world *emphasis*'), 'hello_world emphasis');
  assert.equal(mermaidVisible('hello__world **bold** unmatched*'), 'hello__world bold unmatched*');
  const plain = { from: 0, to: 5, raw: 'hello', value: 'hello', mode: 'plain' as const, multiline: false };
  assert.equal(mermaidReplacement(plain, 'a]b"c'), 'a#93;b#34;c');
  assert.equal(mermaidReplacement({ ...plain, codec: 'yaml' }, 'a: b\n#x'), '"a: b\\n#x"');
  assert.equal(mermaidReplacement({ ...plain, codec: 'yaml-single' }, "can't"), "can''t");
});

test('Sankey source ranges include escaped CSV names and matching node-colour keys only', () => {
  const code = '---\nconfig:\n  sankey:\n    nodeColors:\n      "A,B": red\n      Other: blue\n---\nsankey-beta\n"A,B",C,3\nC,"A,B",2';
  const ranges = renameRanges(code, 'sankey', 'A,B')!;
  assert.equal(ranges.length, 3); assert.equal(ranges.filter(r => r.codec === 'csv').length, 2); assert.equal(ranges.filter(r => r.codec === 'yaml-key').length, 1);
  for (const range of ranges) assert.equal(code.slice(range.from, range.to), range.raw);
});

test('Draft v2 migration is atomic and repeatable and preserves the original plus unknown settings', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'crossnote-v2-'));
  try {
    const b = await baseline(), target = await mapMermaidText(b, 0, render);
    const old = new DraftStore(path.join(directory, 'drafts-v1.json'));
    old.put({ id: 'old', baseline: { ...b, language: undefined }, target: { ...target, semantic: undefined }, value: 'old draft', updatedAt: 1 });
    const original = readFileSync(old.filename, 'utf8');
    const migrated = DraftStore.migrate(directory);
    assert.equal(migrated.get('old')?.baseline.language, 'plantuml');
    migrated.put({ id: 'new', baseline: b, target, value: 'new draft', updatedAt: 1 });
    assert.equal(DraftStore.migrate(directory).all().length, 2);
    assert.equal(readFileSync(old.filename, 'utf8'), original);
    writeFileSync(migrated.filename, '{"version":99,"drafts":[]}');
    const future = DraftStore.migrate(directory); assert.ok(future.error);
    assert.throws(() => future.put({ id: 'new', baseline: b, target, value: 'value', updatedAt: 1 }));
    assert.equal(readFileSync(migrated.filename, 'utf8'), '{"version":99,"drafts":[]}');
    assert.deepEqual((loadSettings({ futureKey: { keep: true }, livePreview: false }) as any).futureKey, { keep: true });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('SVG root validation permits legal nested viewports and rejects multiple documents', () => {
  const svg = '<svg><svg viewBox="0 0 1 1"><text>hello</text></svg></svg>';
  assert.equal(validateSvg({ code: 0, stdout: svg, stderr: '' }), svg);
  assert.throws(() => validateSvg({ code: 0, stdout: svg + svg, stderr: '' }));
});
