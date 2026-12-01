import { nativeExecutable } from '../native-tools';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { diagramFences, fieldPatch } from '../../src/source';
import { labelFields, labelReplacement, mapSvgText, locateDiagram, relocateTarget, svgText, validateTextChange, type RenderBaseline } from '../../src/text-mapping';
import { DraftStore } from '../../src/drafts';
import { DEFAULTS, loadSettings, textKeyMatches } from '../../src/settings';
import { NATIVE_NAME, PlantUmlRuntime } from '../../src/runtime';

const fixtures: Record<string, string> = JSON.parse(readFileSync('tests/fixtures/diagram-text.json', 'utf8'));
const source = path.join(tmpdir(), 'crossnote-text.md');
const document = (code: string) => '# Test\n\n```plantuml\n' + code + '\n```\n\nEnd.\n';
const baseline = (code: string): RenderBaseline => ({code, document: document(code), source: 'crossnote-text.md', line: 2, svg: '', environment: 'test'});

test('Renderer-verified mapping and replacement covers every renderable family fixture', {timeout:600000}, async t => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {
    for(const [name,code] of Object.entries(fixtures)) await t.test(name,async()=>{
      const rendered=await runtime.render(code,source), b={...baseline(code),...rendered};
      const labels=svgText(b.svg).texts, indices=labels.flatMap((s,i)=>s==='hello'?[i]:[]);
      assert.ok(indices.length,name+' must expose the test label');
      if (name === 'flow') {
        await assert.rejects(mapSvgText(b, indices.at(-1)!, c => runtime.render(c, source)), /@startflow.*不稳定/);
        return;
      }
      const index=indices.at(-1)!, target=await mapSvgText(b,index,c=>runtime.render(c,source));
      assert.equal(target.value,'hello'); assert.ok(target.indices.includes(index));
      const raw=labelReplacement(target,'changed'), proposed=code.slice(0,target.from)+raw+code.slice(target.to);
      const validated=await validateTextChange(b,target,target,code,'changed',c=>runtime.render(c,source));
      assert.equal(validated.code,proposed); assert.equal(validated.environment,b.environment);
      assert.equal(validated.svg,(await runtime.render(proposed,source)).svg);
      const next=svgText(validated.svg).texts;
      assert.ok(next.includes('changed')); assert.equal(next.filter(s=>s==='hello').length,indices.length-target.indices.length);
      const current=code.replace('@end','\n@end'); assert.equal(relocateTarget(current,b,target).raw,'hello');
      const conflict=code.slice(0,target.from)+'somebody else'+code.slice(target.to);
      assert.throws(()=>relocateTarget(conflict,b,target),/已修改|无法唯一/);
    });
  } finally {runtime.close();}
});

test('Repeated field relocation never selects a remaining peer after edit or deletion', async () => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {
    const code=fixtures.sequence,b={...baseline(code),...await runtime.render(code,source)};
    const index=svgText(b.svg).texts.lastIndexOf('hello'),target=await mapSvgText(b,index,c=>runtime.render(c,source));
    for(const modified of [code.replace(/A -> B: hello\n@enduml/,'A -> B: changed\n@enduml'),code.replace(/A -> B: hello\n@enduml/,'@enduml')]) assert.throws(()=>relocateTarget(modified,b,target));
    const independent=code.replace('A -> B: hello','A -> B: earlier');
    assert.equal(relocateTarget(independent,b,target).from,independent.lastIndexOf('hello'));
    assert.equal(locateDiagram('Introduction\n'+b.document,b).code,code);
    assert.throws(()=>locateDiagram(b.document+'\n'+document(code),b),/无法唯一/);
    const moved=b.document.replace(code,code.replace('A -> B: hello','A -> B: other'));
    assert.equal(locateDiagram(moved,b).line,2);
  } finally {runtime.close();}
});

test('Macros, generated ticks and changed dependency provenance never guess a writable field', async () => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {
    const code='@startuml\n!define MSG hello\nA -> B: MSG\n@enduml',b={...baseline(code),...await runtime.render(code,source)};
    await assert.rejects(mapSvgText(b,svgText(b.svg).texts.indexOf('hello'),c=>runtime.render(c,source)),/无法确认/);
    await assert.rejects(mapSvgText({...b,environment:'old'},0,c=>runtime.render(c,source)),/依赖已变化/);
    const packet={...baseline(fixtures.packetdiag),...await runtime.render(fixtures.packetdiag,source)};
    await assert.rejects(mapSvgText(packet,svgText(packet.svg).texts.indexOf('0'),c=>runtime.render(c,source)));
  } finally {runtime.close();}
});

test('Submission validation permits multiline text but rejects valid syntax that adds diagram nodes', async () => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {
    const code='@startuml\nA -> B: other\nnote left\nhello\nworld\nend note\n@enduml',b={...baseline(code),...await runtime.render(code,source)};
    const target=await mapSvgText(b,svgText(b.svg).texts.indexOf('hello'),c=>runtime.render(c,source));
    await validateTextChange(b,target,target,code,'first\nsecond',c=>runtime.render(c,source));
    await assert.rejects(validateTextChange(b,target,target,code,'new\nend note\nA -> B: injected\nnote left\nsecond',c=>runtime.render(c,source)));
  } finally {runtime.close();}
});

test('Fragment hits bind full multiline and rich fields while preserving display syntax', {timeout:180000}, async t => {
  const cases: Record<string,[string,string]> = {
    message: ['@startuml\nA -> B: **hello**\\nworld\n@enduml','hello\nworld'],
    participant: ['@startuml\nparticipant "**hello**\\nworld" as A\nA -> B: message\n@enduml','hello\nworld'],
    note: ['@startuml\nA -> B: message\nnote left\n**hello**\nworld\nend note\n@enduml','hello\nworld'],
    member: ['@startuml\nclass A {\n+**hello**: String\n}\n@enduml','hello: String'],
    method: ['@startuml\nclass A {\n+**hello**(arg): String\n}\n@enduml','hello(arg): String'],
    gantt: ['@startgantt\n[hello\\nworld] as [a] lasts 2 days\n@endgantt','hello\nworld'],
    json: ['@startjson\n{"a":"hello\\nworld"}\n@endjson','hello\nworld'],
    creole: ['@startcreole\n**hello** world\n@endcreole','hello world'],
    title: ['@startuml\ntitle **hello**\\nworld\nA -> B: message\n@enduml','hello\nworld'],
  };
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {for(const [name,[code,value]] of Object.entries(cases)) await t.test(name,async()=>{
    const b={...baseline(code),...await runtime.render(code,source)};
    const texts=svgText(b.svg).texts,index=texts.findIndex(s=>s.includes('hello'));
    assert.ok(index>=0,JSON.stringify(texts));
    const target=await mapSvgText(b,index,c=>runtime.render(c,source));
    assert.equal(target.value,value);
    await validateTextChange(b,target,target,code,value.replace('hello','HELLO'),c=>runtime.render(c,source));
    assert.equal(labelReplacement(target,value.replace('hello','HELLO')),target.raw.replace('hello','HELLO'));
  });} finally {runtime.close();}
});

test('Duplicate class members remain distinct and unique members relocate after reordering', async () => {
  const runtime=new PlantUmlRuntime(()=>({...DEFAULTS}),nativeExecutable());
  try {
    const code='@startuml\nclass A {\nhello\nhello\n}\n@enduml',b={...baseline(code),...await runtime.render(code,source)};
    const texts=svgText(b.svg).texts;assert.equal(texts.filter(s=>s==='hello').length,2);
    const target=await mapSvgText(b,texts.lastIndexOf('hello'),c=>runtime.render(c,source));
    assert.equal(target.from,code.lastIndexOf('hello'));assert.equal(target.indices.length,1);
    await validateTextChange(b,target,target,code,'changed',c=>runtime.render(c,source));
    const unique='@startuml\nclass A {\nfirst\nhello\nlast\n}\n@enduml',u={...baseline(unique),...await runtime.render(unique,source)};
    const field=await mapSvgText(u,svgText(u.svg).texts.indexOf('hello'),c=>runtime.render(c,source));
    const moved=unique.replace('first\nhello\nlast','last\nfirst\nhello');
    assert.equal(relocateTarget(moved,u,field).from,moved.indexOf('hello'));
    const owners='@startuml\nclass A {\nhello\n}\nclass B {\nother\n}\n@enduml',o={...baseline(owners),...await runtime.render(owners,source)};
    const owned=await mapSvgText(o,svgText(o.svg).texts.indexOf('hello'),c=>runtime.render(c,source));
    assert.throws(()=>relocateTarget(owners.replace('hello\n','').replace('other','hello'),o,owned));
    const messages='@startuml\nA -> B: hello\nA -> B: other\n@enduml',s={...baseline(messages),...await runtime.render(messages,source)};
    const message=await mapSvgText(s,svgText(s.svg).texts.indexOf('hello'),c=>runtime.render(c,source));
    assert.throws(()=>relocateTarget(messages.replace('A -> B: hello\n','').replace('other','hello'),s,message));
  } finally {runtime.close();}
});

test('Sequence fragment conditions and group headings bind their source without generated brackets', { timeout: 180000 }, async t => {
  const cases: [string, string, string, string][] = [
    ...['alt', 'opt', 'loop', 'par', 'break', 'critical'].map(kind => [kind, `${kind} hello`, '[hello]', 'hello'] as [string, string, string, string]),
    ['else', 'alt first\nA -> B: first\nelse #pink hello', '[hello]', 'hello'],
    ['colored', 'alt#Gold #LightBlue hello', '[hello]', 'hello'],
    ['rich', 'alt **hello**\\nworld', 'hello', 'hello\nworld'],
    ['group-title', 'group **hello**\\nworld [secondary]', 'hello', 'hello\nworld'],
    ['group-secondary', 'group primary [**hello**\\nworld]', 'hello', 'hello\nworld'],
    ['explicit-brackets', 'alt [hello]', 'hello', 'hello'],
  ];
  const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS }), nativeExecutable());
  try {
    for (const [name, statement, selected, value] of cases) await t.test(name, async () => {
      const code = `@startuml\n${statement}\nA -> B: message\nend\n@enduml`, b = { ...baseline(code), ...await runtime.render(code, source) };
      const index = svgText(b.svg).texts.indexOf(selected); assert.ok(index >= 0, name);
      const target = await mapSvgText(b, index, c => runtime.render(c, source));
      assert.equal(target.value, value);
      const next = value.replace('hello', 'changed');
      const result = await validateTextChange(b, target, target, code, next, c => runtime.render(c, source));
      assert.equal(result.code, code.replace('hello', 'changed'));
      assert.equal(relocateTarget("' independent\n" + code, b, target).raw, target.raw);
      assert.throws(() => relocateTarget(code.replace('hello', 'external'), b, target));
      if (name === 'alt') {
        await assert.rejects(mapSvgText(b, svgText(b.svg).texts.indexOf('alt'), c => runtime.render(c, source)), /结构关键字/);
        const escaped = await validateTextChange(b, target, target, code, 'changed\nend\nA -> B: injected\nalt second', c => runtime.render(c, source));
        assert.equal(escaped.code.split('\n').length, code.split('\n').length);
        assert.ok(escaped.code.includes('changed\\nend\\nA -> B: injected\\nalt second'));
        await assert.rejects(validateTextChange(b, target, target, code, '[[https://example.invalid injected]]', c => runtime.render(c, source)));
      }
    });
    const code = '@startuml\nalt hello\nloop hello\nA -> B: message\nend\nelse hello\nA -> B: other\nend\n@enduml';
    const b = { ...baseline(code), ...await runtime.render(code, source) }, texts = svgText(b.svg).texts;
    for (const index of texts.flatMap((text, i) => text === '[hello]' ? [i] : [])) {
      const target = await mapSvgText(b, index, c => runtime.render(c, source));
      assert.deepEqual(target.indices, [index]);
      const result = await validateTextChange(b, target, target, code, 'unique', c => runtime.render(c, source));
      assert.equal(svgText(result.svg).texts.filter(text => text === '[hello]').length, 2);
    }
  } finally { runtime.close(); }
});
