import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { diagramFences } from '../src/source';
import { renderedSourceLine, sourceLocation, sourceLocationMessage } from '../src/source-location';
import { labelFields, relocateTarget, type RenderBaseline, type TextTarget } from '../src/text-mapping';
import { PlantUmlRuntime, NATIVE_NAME } from '../src/runtime';
import { DEFAULTS } from '../src/settings';

const baseline = (code: string): RenderBaseline => ({ code, document: '# Source\n\n```plantuml\n' + code + '\n```\n\nTail.\n', line: 2, source: 'test.md', svg: '', environment: 'test' });
const target = (b: RenderBaseline, value: string): TextTarget => {
  const from = b.code.lastIndexOf(value), field = labelFields(b.code, value).find(f => f.from === from && f.raw === value)!;
  assert.ok(field);
  const start = b.code.lastIndexOf('\n', from - 1) + 1, end = b.code.indexOf('\n', field.to);
  return { ...field, indices: [0], before: b.code.slice(start, from), after: b.code.slice(field.to, end), previous: '', next: '' };
};

test('Renderer line hints account for explicit, implicit and leading blank wrappers and reject invalid ranges', () => {
  assert.equal(renderedSourceLine('@startuml\nA -> B: hello\n@enduml', '1'), 1);
  assert.equal(renderedSourceLine('A -> B: hello', '1'), 0);
  assert.equal(renderedSourceLine('\n\n@startuml\nA -> B: hello\n@enduml', '1'), 3);
  for (const raw of [null, '', '-1', '1.2', 'Infinity', '999999999999999999999999']) assert.equal(renderedSourceLine('A -> B: hello', raw), undefined);
});

test('A repeated rendered label navigates to the hinted occurrence without granting an exact binding', () => {
  const b = baseline('@startuml\nA -> B: hello\nA -> B: hello\n@enduml');
  const found = sourceLocation(b.document, b, undefined, { text: 'hello', line: 2 })!;
  assert.equal(found.line, 5); assert.equal(found.kind, 'candidate');
  assert.match(sourceLocationMessage(found), /可能.*第 6 行.*核对/);
});

test('Macro output prefers the indicated statement while metadata-free output can reach its definition', () => {
  const b = baseline('@startuml\n!define MSG hello\nA -> B: MSG\n@enduml');
  assert.equal(sourceLocation(b.document, b, undefined, { text: 'hello', line: 2 })?.line, 5);
  assert.equal(sourceLocation(b.document, b, undefined, { text: 'hello' })?.line, 4);
});

test('Hints follow independent unsaved insertions both outside and inside the diagram', () => {
  const b = baseline('@startuml\nA -> B: first\nA -> B: hello\n@enduml');
  const current = '# Unsaved heading\n' + b.document.replace('A -> B: first', "' Added line\nA -> B: first");
  const found = sourceLocation(current, b, undefined, { text: 'hello', line: 2 })!;
  assert.equal(current.split('\n')[found.line], 'A -> B: hello');
  assert.equal(found.line, 7); assert.equal(found.kind, 'candidate');
});

test('Changed target navigation reaches the replacement statement and strict relocation still refuses it', () => {
  const b = baseline('@startuml\nparticipant A\nA -> B: hello\nA -> B: hello\n@enduml'), t = target(b, 'hello');
  const changed = b.code.slice(0, t.from) + 'external change' + b.code.slice(t.to);
  assert.throws(() => relocateTarget(changed, b, t));
  const doc = b.document.replace(b.code, changed), found = sourceLocation(doc, b, t)!;
  assert.equal(doc.split('\n')[found.line], 'A -> B: external change');
  assert.equal(found.kind, 'candidate'); assert.equal(found.ch, t.before.length);
});

test('Deleted target navigation remains a candidate and never makes another duplicate writable', () => {
  const b = baseline('@startuml\nA -> B: hello\nA -> B: hello\n@enduml'), t = target(b, 'hello');
  const changed = '@startuml\nA -> B: hello\n@enduml';
  assert.throws(() => relocateTarget(changed, b, t));
  assert.equal(sourceLocation(b.document.replace(b.code, changed), b, t)?.kind, 'candidate');
});

test('Verified source navigation preserves an exact cursor at the field, including container prefixes and CRLF', () => {
  for (const eol of ['\n', '\r\n']) for (const [opening, prefix] of [['```plantuml', ''], ['> ```plantuml', '> '], ['- ```plantuml', '  '], ['> - ```plantuml', '>   ']]) {
    const code = '@startuml\nA -> B: 中文 hello\n@enduml', b = baseline(code);
    b.document = ['# Keep', '', opening, ...code.split('\n').map(l => prefix + l), prefix + '```'].join(eol);
    b.line = diagramFences(b.document)[0].line;
    const t = target(b, '中文 hello'), found = sourceLocation(b.document, b, t)!;
    assert.equal(found.kind, 'exact'); assert.equal(found.line, 4);
    assert.equal(b.document.split('\n')[found.line].slice(found.ch).replace(/\r$/, ''), '中文 hello');
    const guessed = sourceLocation(b.document, b, undefined, { text: 'hello', line: 1 })!;
    assert.equal(guessed.line, found.line); assert.equal(guessed.ch, prefix.length);
  }
});

test('Projected rich text and JSON escapes can supply candidates without SVG line metadata', () => {
  for (const [code, text] of [['@startuml\nA -> B: **hello**\\nworld\n@enduml', 'hello'], ['@startjson\n{"key":"\\u4e2d\\u6587"}\n@endjson', '中文']]) {
    const b = baseline(code), found = sourceLocation(b.document, b, undefined, { text })!;
    assert.equal(found.line, 4); assert.equal(found.kind, 'candidate');
  }
});

test('Generated labels can reach a statement hint or an include and fall back to the block only without candidates', () => {
  const b = baseline('@startuml\nautonumber\nA -> B: hello\n@enduml');
  assert.equal(sourceLocation(b.document, b, undefined, { text: '1', line: 2 })?.line, 5);
  assert.equal(sourceLocation(b.document, b, undefined, { text: 'generated' })?.kind, 'diagram');
  const included = baseline('@startuml\n!include shared.puml\n@enduml');
  assert.equal(sourceLocation(included.document, included, undefined, { text: 'external label' })?.line, 4);
});

test('Ambiguous blocks allow a labelled navigation guess while ordinary block navigation stays strict', () => {
  const b = baseline('@startuml\nA -> B: hello\n@enduml'), doc = b.document + '\n' + b.document;
  assert.equal(sourceLocation(doc, b), undefined);
  const found = sourceLocation(doc, b, undefined, { text: 'hello', line: 1 })!;
  assert.equal(found.kind, 'candidate'); assert.equal(doc.split('\n')[found.line], 'A -> B: hello');
  assert.equal(sourceLocation('# Deleted\n', b, undefined, { text: 'hello', line: 1 }), undefined);
});
