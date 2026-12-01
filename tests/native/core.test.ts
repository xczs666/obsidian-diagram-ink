import { nativeExecutable } from '../native-tools';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { diagramFences, plantUmlDocument } from '../../src/source';
import { DEFAULTS, loadSettings } from '../../src/settings';
import { localIncludes, runProcess, validateSvg, ResourceWatcher, PlantUmlRuntime, NATIVE_NAME } from '../../src/runtime';
import { xmlText } from '../../src/text-mapping';

const native = nativeExecutable();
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

test('Pinned native engine renders ten diagram types and preserves explicit colors', async () => {
  const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS }), native);
  try {
    const results = await Promise.all(Object.values(fixtures).map(code => runtime.render(code, path.join(tmpdir(), 'crossnote.md'))));
    assert.equal(results.length, 10); for (const result of results) assert.match(result.svg, /<svg/);
    assert.match(results[0].svg, /E2E2F0/i); assert.match(results[1].svg, /F1F1F1/i);
    const explicit = await runtime.render('@startuml\nskinparam sequenceParticipantBackgroundColor #12AB34\nA -> B: color\n@enduml', path.join(tmpdir(), 'crossnote.md')); assert.match(explicit.svg, /12AB34/i);
    await assert.rejects(runtime.render('@startuml\nthis is invalid !!!\n@enduml', path.join(tmpdir(), 'crossnote.md')), /ERROR|Syntax|failed/i);
    const repaired = await runtime.render(fixtures.sequence, path.join(tmpdir(), 'crossnote.md')); assert.equal(repaired.svg, results[0].svg);
  } finally { runtime.close(); }
});
test('Include content changes invalidate successful cache; watcher releases after disposal', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crossnote-watch-')); const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS }), native); const watcher = new ResourceWatcher();
  try {
    const file = path.join(dir, 'a.puml'); await writeFile(file, 'Alice -> Bob: old');
    const first = await runtime.render('!include a.puml', path.join(dir, 'a.md'));
    let calls = 0; const unwatch = watcher.watch([file], () => calls++);
    await writeFile(file, 'Alice -> Bob: new');
    await new Promise(r => setTimeout(r, 1000)); assert.ok(calls > 0); unwatch(); const count = calls;
    const second = await runtime.render('!include a.puml', path.join(dir, 'a.md')); assert.notEqual(first.svg, second.svg); assert.match(second.svg, />new</);
    await writeFile(file, 'Alice -> Bob: final'); await new Promise(r => setTimeout(r, 900)); assert.equal(calls, count);
  } finally { watcher.close(); runtime.close(); await rm(dir, { recursive: true, force: true }); }
});
test('Invalid explicit Graphviz affects dependent diagrams and keeps sequence working', async () => {
  const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS, dotPath: '/missing/crossnote-dot' }), native);
  try { await assert.rejects(runtime.render(fixtures.class, path.join(tmpdir(), 'crossnote.md')), /Graphviz|dot|IOException/i); assert.match(xmlText((await runtime.render(fixtures.sequence, path.join(tmpdir(), 'crossnote.md'))).svg), /中文贷款/); } finally { runtime.close(); }
});
test('Identical include source resolves independently per note directory', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crossnote-paths-')); const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS }), native);
  try { for (const name of ['first','second']) { await mkdir(path.join(dir,name)); await writeFile(path.join(dir,name,'same.puml'), `A -> B: ${name}`); } const [first,second] = await Promise.all(['first','second'].map(name=>runtime.render('!include same.puml',path.join(dir,name,'note.md')))); assert.match(first.svg, />first</); assert.match(second.svg, />second</); assert.notEqual(first.svg,second.svg); } finally { runtime.close(); await rm(dir,{recursive:true,force:true}); }
});
test('Closing a runtime cancels queued renders and prevents new work', async () => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),native); const runs=Array.from({length:5},(_,i)=>runtime.render(`A -> B: close${i}`,path.join(tmpdir(),'close.md'))); runtime.close(); const outcomes=await Promise.allSettled(runs); assert.ok(outcomes.every(r=>r.status==='rejected')); await assert.rejects(runtime.render('A -> B',path.join(tmpdir(),'close.md')),/unloaded/);
});
