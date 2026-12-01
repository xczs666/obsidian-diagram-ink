import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { diagramFences, fieldPatch } from '../src/source';
import { labelFields, labelReplacement, mapSvgText, locateDiagram, relocateTarget, svgText, validateTextChange, type RenderBaseline } from '../src/text-mapping';
import { DraftStore } from '../src/drafts';
import { DEFAULTS, loadSettings, textKeyMatches } from '../src/settings';
import { NATIVE_NAME, PlantUmlRuntime } from '../src/runtime';

const fixtures: Record<string, string> = JSON.parse(readFileSync('tests/fixtures/diagram-text.json', 'utf8'));
const source = path.join(tmpdir(), 'crossnote-text.md');
const document = (code: string) => '# Test\n\n```plantuml\n' + code + '\n```\n\nEnd.\n';
const baseline = (code: string): RenderBaseline => ({code, document: document(code), source: 'crossnote-text.md', line: 2, svg: '', environment: 'test'});

test('Field patches preserve raw offsets, CRLF and nested Markdown container prefixes', () => {
  for (const eol of ['\n', '\r\n']) for (const [opening, prefix] of [['```plantuml', ''], ['> ```plantuml', '> '], ['- ```plantuml', '  '], ['> - ```plantuml', '>   ']]) {
    const code = '@startuml\nnote left\nfirst\nsecond\nend note\n@enduml';
    const md = ['# Keep', '', opening, ...code.split('\n').map(l => prefix + l), prefix + '```', '', 'Tail'].join(eol);
    const fence = diagramFences(md)[0]; assert.equal(fence.code, code, opening);
    for (const [from, to, raw] of [[code.indexOf('first'), code.indexOf('end note')-1, 'changed\nmore\ntext'], [code.length-7, code.length, '@enduml'], [0, 0, "' comment\n"]] as const) {
      const patch=fieldPatch(md,fence,from,to,raw), next=md.slice(0,patch.from)+patch.insert+md.slice(patch.to);
      assert.equal(diagramFences(next)[0].code, code.slice(0,from)+raw+code.slice(to));
      assert.ok(next.startsWith('# Keep'+eol)); assert.ok(next.endsWith('Tail'));
      if(eol==='\r\n') assert.ok(!/(?<!\r)\n/.test(next));
    }
  }
});

test('Replacement retains Creole formatting and encodes JSON, quotes and line breaks', () => {
  const quoted = labelFields('@startuml\nparticipant "**hello**" as A\n@enduml', 'hello').find(f=>f.mode==='quoted')!;
  assert.equal(labelReplacement(quoted,'changed'), '**changed**');
  assert.equal(labelReplacement(quoted,'hello'), '**hello**');
  assert.equal(labelReplacement(quoted,'a"b\nc'), '**a\\"b\\nc**');
  const rich = labelFields('@startuml\nA -> B: **hello**\\nworld\n@enduml','hello').find(f=>f.raw==='**hello**\\nworld')!;
  assert.equal(labelReplacement(rich,'HELLO\nWORLD'),'**HELLO**\\nWORLD');
  const json = labelFields('@startjson\n{"key":"hello"}\n@endjson','hello').find(f=>f.mode==='json')!;
  assert.equal(JSON.parse('"'+labelReplacement(json,'a"b\nc\\d')+'"'),'a"b\nc\\d');
});

test('Separate shortcut settings reject conflicts and require exact modifiers', () => {
  assert.equal(loadSettings({textSubmitKey:'Enter',textNewlineKey:'Enter'}).textSubmitKey,'Mod-Enter');
  assert.equal(loadSettings({textSubmitKey:'unknown'}).textSubmitKey,'Mod-Enter');
  assert.equal(loadSettings({textSubmitKey:'Shift-Enter',textNewlineKey:'Mod-Enter'}).textSubmitKey,'Shift-Enter');
  const event = {key:'Enter',metaKey:true,ctrlKey:false,shiftKey:false,altKey:false} as KeyboardEvent;
  assert.ok(textKeyMatches(event,'Mod-Enter',true)); assert.ok(!textKeyMatches(event,'Enter',true));
  assert.ok(!textKeyMatches({...event,ctrlKey:true} as KeyboardEvent,'Mod-Enter',true));
});

test('Atomic drafts restore independently of settings and preserve corrupt/future files', () => {
  const dir=mkdtempSync(path.join(tmpdir(),'crossnote-drafts-')), filename=path.join(dir,'drafts-v1.json');
  try {
    const store=new DraftStore(filename), b=baseline(fixtures.sequence);
    const target={...labelFields(b.code,'hello')[0],indices:[2],before:'A -> B: ',after:'',previous:'',next:''};
    store.put({id:'one',baseline:b,target,value:'unsaved',updatedAt:0});
    store.put({id:'two',baseline:b,target,value:'other',updatedAt:0});
    writeFileSync(path.join(dir,'data.json'),JSON.stringify({livePreview:false}));
    assert.equal(new DraftStore(filename).get('one')?.value,'unsaved');
    store.remove('one'); assert.deepEqual(new DraftStore(filename).all().map(d=>d.id),['two']);
    for(const raw of ['corrupt','{"version":2,"drafts":[]}']) {
      writeFileSync(filename,raw); const invalid=new DraftStore(filename); assert.ok(invalid.error);
      assert.throws(()=>invalid.put({id:'one',baseline:b,target,value:'x',updatedAt:0}));
      assert.equal(readFileSync(filename,'utf8'),raw);
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});
