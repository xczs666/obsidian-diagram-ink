import { nativeExecutable } from '../native-tools';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { RendererPipe } from '../../src/renderer-pipe';
import { PlantUmlRuntime, NATIVE_NAME } from '../../src/runtime';
import { DEFAULTS } from '../../src/settings';

test('Warm rendering isolates styles and macros, recovers from malformed input and resets on refresh', {timeout:30000}, async () => {
  const runtime = new PlantUmlRuntime(() => ({...DEFAULTS}), nativeExecutable());
  const source = path.join(tmpdir(), 'crossnote-pipe-isolation.md');
  try {
    await runtime.render('@startuml\nskinparam sequenceParticipantBackgroundColor #12AB34\n!define MSG private\nA -> B: MSG\n@enduml', source);
    const clean = await runtime.render('A -> B: MSG', source);
    assert.match(clean.svg, />MSG</); assert.doesNotMatch(clean.svg, /12AB34/i);
    await assert.rejects(runtime.render('@startuml\ninvalid !!!\n@enduml', source), /ERROR|Syntax|failed/i);
    const repaired = await runtime.render('A -> B: repaired', source); assert.match(repaired.svg, />repaired</);
    assert.match((await runtime.render('@startuml\nA -> B: missing end', source)).svg, /<svg/);
    await assert.rejects(runtime.render('@startuml\nA -> B\n@enduml\n@startuml\nB -> C\n@enduml', source), /one @start/);
    runtime.clear(); assert.equal((await runtime.render('A -> B: MSG', source)).svg, clean.svg);
  } finally { runtime.close(); }
});
