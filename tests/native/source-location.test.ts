import { nativeExecutable } from '../native-tools';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { diagramFences } from '../../src/source';
import { renderedSourceLine, sourceLocation, sourceLocationMessage } from '../../src/source-location';
import { labelFields, relocateTarget, type RenderBaseline, type TextTarget } from '../../src/text-mapping';
import { PlantUmlRuntime, NATIVE_NAME } from '../../src/runtime';
import { DEFAULTS } from '../../src/settings';

const baseline = (code: string): RenderBaseline => ({ code, document: '# Source\n\n```plantuml\n' + code + '\n```\n\nTail.\n', line: 2, source: 'test.md', svg: '', environment: 'test' });
const target = (b: RenderBaseline, value: string): TextTarget => {
  const from = b.code.lastIndexOf(value), field = labelFields(b.code, value).find(f => f.from === from && f.raw === value)!;
  assert.ok(field);
  const start = b.code.lastIndexOf('\n', from - 1) + 1, end = b.code.indexOf('\n', field.to);
  return { ...field, indices: [0], before: b.code.slice(start, from), after: b.code.slice(field.to, end), previous: '', next: '' };
};

test('Pinned renderer source metadata lands on actual statements for wrapped and macro SVG output', { timeout: 30000 }, async () => {
  const runtime = new PlantUmlRuntime(() => ({ ...DEFAULTS }), nativeExecutable());
  try {
    for (const code of ['@startuml\n!define MSG hello\nA -> B: MSG\n@enduml', 'A -> B: hello', '\n\n@startuml\nA -> B: hello\n@enduml']) {
      const b = baseline(code), { svg } = await runtime.render(code, '/tmp/crossnote-source-location.md');
      const group = /<g\b[^>]*class="message"[^>]*data-source-line="(\d+)"/.exec(svg);
      assert.ok(group, 'The actual renderer must provide the tested message provenance');
      const line = renderedSourceLine(code, group[1]), found = sourceLocation(b.document, b, undefined, { text: 'hello', line })!;
      assert.match(b.document.split('\n')[found.line], /^A -> B:/); assert.equal(found.kind, 'candidate');
    }
  } finally { runtime.close(); }
});
