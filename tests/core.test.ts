import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { diagramFences, plantUmlDocument } from '../src/source';
import { DEFAULTS, loadSettings } from '../src/settings';
import { localIncludes, runProcess, validateSvg, ResourceWatcher, PlantUmlRuntime, NATIVE_NAME } from '../src/runtime';
import { xmlText } from '../src/text-mapping';

const native = path.resolve('resources', NATIVE_NAME);
const fixtures: Record<string, string> = {
  sequence: '@startuml\nparticipant 借款人\nparticipant 核心\n借款人 -> 核心: 中文贷款\n@enduml',
  activity: '@startuml\nstart\n:校验余额;\nif (成功?) then (是)\n:还款;\nelse (否)\n:拒绝;\nendif\nstop\n@enduml',
  class: '@startuml\nclass 贷款\nclass 还款\n贷款 --> 还款\n@enduml',
  usecase: '@startuml\nactor 客户\n客户 --> (贷款)\n@enduml',
  object: '@startuml\nobject 贷款\nobject 还款\n贷款 --> 还款\n@enduml',
  component: '@startuml\n[贷款] --> [还款]\n@enduml',
  deployment: '@startuml\nnode 核心 {\n component 贷款\n}\n@enduml',
  state: '@startuml\n[*] --> 申请\n申请 --> 完成\n完成 --> [*]\n@enduml',
  mindmap: '@startmindmap\n* 贷款\n** 申请\n** 还款\n@endmindmap',
  wbs: '@startwbs\n* 贷款\n** 申请\n** 还款\n@endwbs',
};

test('Markdown fence parser excludes inline/indented code and retains real container contents', () => {
  const md = '# Title\n\n```plantuml\nA -> B: 中文\n```\n\n> ```puml\n> Alice -> Bob: quoted\n> ```\n\n- Item\n\n  ~~~~uml\n  A -> B: list\n  ~~~~\n\n```text\n```plantuml\n```\n';
  const blocks = diagramFences(md);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].code, 'A -> B: 中文');
  assert.equal(blocks[1].code, 'Alice -> Bob: quoted');
  assert.equal(blocks[2].code, 'A -> B: list');
  assert.equal(blocks[0].line, 2);
  assert.equal(plantUmlDocument('A -> B'), '@startuml\nA -> B\n@enduml');
  assert.equal(plantUmlDocument(fixtures.mindmap), fixtures.mindmap);
});
test('Settings retain independent toggles and clamp invalid limits', () => {
  const s = loadSettings({ livePreview: false, outline: 'false', renderTimeoutMs: -3, outlineX: Infinity, debounceMs: NaN });
  assert.equal(s.livePreview, false); assert.equal(s.outline, true); assert.equal(s.renderTimeoutMs, 1000); assert.equal(s.outlineX, -1); assert.equal(s.debounceMs, 300);
});
test('Overview size has a larger upgrade default and validates persisted settings', () => {
  assert.equal(loadSettings({}).overviewSize, 220);
  assert.equal(loadSettings({ overviewSize: 310 }).overviewSize, 310);
  for (const value of [NaN, Infinity, '300', null]) assert.equal(loadSettings({ overviewSize: value }).overviewSize, 220);
  assert.equal(loadSettings({ overviewSize: 1 }).overviewSize, 100);
  assert.equal(loadSettings({ overviewSize: 9999 }).overviewSize, 400);
});
test('Error SVGs, zero-exit Graphviz failures and multiple documents are rejected', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  assert.equal(validateSvg({ code: 0, stdout: svg, stderr: '' }), svg);
  for (const result of [{ code: 200, stdout: svg, stderr: 'status=ERROR' }, { code: 0, stdout: svg, stderr: 'java.io.IOException: Cannot find Graphviz' }, { code: 0, stdout: '<svg>Dot executable does not exist</svg>', stderr: '' }, { code: 0, stdout: svg + svg, stderr: '' }]) assert.throws(() => validateSvg(result));
});
test('Local include dependency traversal resolves Chinese paths, cycles and missing includes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crossnote-includes-'));
  try {
    await mkdir(path.join(dir, '资源 中文'));
    await writeFile(path.join(dir, '资源 中文/a.puml'), '!include b.puml\n!include ../missing.puml');
    await writeFile(path.join(dir, '资源 中文/b.puml'), '!include a.puml');
    const files = await localIncludes('!include "资源 中文/a.puml"\n!include <stdlib>\n!include https://example.test/a', dir);
    assert.deepEqual(new Set(files), new Set(['资源 中文/a.puml', '资源 中文/b.puml', 'missing.puml'].map(f => path.join(dir, f))));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Subprocess arguments preserve spaces, cancellation and timeout fail explicitly', async () => {
  const r = await runProcess(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', '中文 space $notAShell'], { timeoutMs: 2000 });
  assert.equal(r.stdout, '中文 space $notAShell');
  await assert.rejects(runProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeoutMs: 40 }), /timed out/);
  const controller = new AbortController(); const pending = runProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { signal: controller.signal }); controller.abort(); await assert.rejects(pending, /cancelled/);
});
test('Cancellation kills a process group, including renderer descendants', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'crossnote-process-'));
  try { const sentinel=path.join(dir,'leaked-child'); const child=`setTimeout(()=>require('fs').writeFileSync(process.argv[1],'leaked'),700)`;
    const parent=`const {spawn}=require('child_process');spawn(process.execPath,['-e',process.argv[1],process.argv[2]],{stdio:'ignore'});setInterval(()=>{},1000)`;
    const controller=new AbortController(); const running=runProcess(process.execPath,['-e',parent,child,sentinel],{signal:controller.signal}); setTimeout(()=>controller.abort(),120); await assert.rejects(running,/cancelled/); await new Promise(r=>setTimeout(r,800)); await assert.rejects(readFile(sentinel),/ENOENT/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
