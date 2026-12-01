import { nativeExecutable } from '../native-tools';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PlantUmlRuntime, NATIVE_NAME } from '../../src/runtime';
import { DEFAULTS } from '../../src/settings';
import { mapSvgText, svgText, validateTextChange } from '../../src/text-mapping';

test('Text editing reuses the displayed diagram renderer instead of restarting the native process per probe', {timeout:30000}, async () => {
  const runtime = new PlantUmlRuntime(() => ({...DEFAULTS}), nativeExecutable());
  const source = '/tmp/crossnote-performance.md', code = '@startuml\nA -> B: hello\n@enduml';
  try {
    const baseline = {...await runtime.render(code, source), code, source, document: '```plantuml\n'+code+'\n```', line: 0};
    const start = performance.now();
    const target = await mapSvgText(baseline, svgText(baseline.svg).texts.indexOf('hello'), c => runtime.render(c, source));
    const opened = performance.now();
    await validateTextChange(baseline, target, target, code, 'changed', c => runtime.render(c, source));
    const submitted = performance.now();
    assert.ok(opened-start < 1000, `Opening took ${Math.round(opened-start)} ms after initial display`);
    assert.ok(submitted-opened < 1000, `Submission took ${Math.round(submitted-opened)} ms after initial display`);
  } finally { runtime.close(); }
});

test('Duplicate labels reject unrelated candidates after one probe and still verify the selected field twice', {timeout:30000}, async () => {
  const runtime = new PlantUmlRuntime(() => ({...DEFAULTS}), nativeExecutable());
  const source = '/tmp/crossnote-duplicates-performance.md';
  const code = '@startuml\n'+Array.from({length:8}, () => 'A -> B: hello').join('\n')+'\n@enduml';
  try {
    const baseline = {...await runtime.render(code, source), code, source, document:'```plantuml\n'+code+'\n```', line:0};
    let calls = 0;
    const target = await mapSvgText(baseline, svgText(baseline.svg).texts.lastIndexOf('hello'), c => { calls++; return runtime.render(c, source); });
    assert.equal(target.from, code.lastIndexOf('hello'));
    assert.equal(calls, 10, 'one baseline check, seven rejected probes and two selected-field probes');
    await validateTextChange(baseline, target, target, code, 'changed', c => runtime.render(c, source));
  } finally { runtime.close(); }
});
