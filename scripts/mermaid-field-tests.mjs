import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** Uses the installed host API and production language adapter, not a copied
 * renderer or a fixture-specific parser. Each named field is independently
 * proven and prepared, including fields split across SVG text elements. */
export async function runMermaidFields({ session, check }) {
  const fixtures = JSON.parse(await readFile(new URL('../tests/fixtures/mermaid-fields.json', import.meta.url), 'utf8'));
  const families = JSON.parse(await readFile(new URL('../tests/fixtures/mermaid-text.json', import.meta.url), 'utf8'));
  for (const [name, original] of Object.entries(families)) fixtures.push({ name: name + '-chinese', code: name === 'eventmodeling' ? 'eventmodeling\ntf 01 ui A `text`"hello"' : original, label: 'hello', value: '中文标签' });
  const results = [];
  for (const fixture of fixtures) {
    const result = await session.page.evaluate(async f => {
      const p = app.plugins.plugins['diagram-ink'], source = 'field-contract.md', absolute = p.absolute(source);
      const rendered = await p.mermaid.render(f.code, absolute);
      const baseline = { ...rendered, code: f.code, source, document: '```mermaid\n' + f.code + '\n```', language: 'mermaid' };
      const svg = new DOMParser().parseFromString(rendered.svg, 'image/svg+xml');
      svg.querySelectorAll('.pele-sankey-value').forEach(el => el.remove());
      const texts = [...svg.querySelectorAll('text')].map(el => el.textContent.trimEnd());
      const index = texts.lastIndexOf(f.label);
      if (index < 0) throw new Error(`Missing field ${f.name}: ${JSON.stringify(texts)}`);
      const start = performance.now(), target = await p.engines.map(baseline, index, absolute);
      const boundMs = performance.now() - start;
      const value = f.value ?? 'Changed';
      const proposed = await p.engines.prepare(baseline, target, f.code, value, absolute);
      const changed = [...proposed.changes].sort((a, b) => b.from - a.from).reduce((code, c) => code.slice(0, c.from) + c.insert + code.slice(c.to), f.code);
      if (!proposed.changes.length || changed !== proposed.baseline.code) throw new Error('Prepared ranges differ from validated source');
      return { name: f.name, family: rendered.family, label: f.label, target: target.value, paths: target.semantic.paths, changes: proposed.changes, boundMs, svg: proposed.baseline.svg.includes(value) };
    }, fixture).catch(error => { throw new Error(`${fixture.name}: ${error.message}`, { cause: error }); });
    assert.ok(result.svg, fixture.name + ': changed text is visible');
    results.push(result);
    check(`Field ${fixture.name}: host parser, semantic guard and rendered text agree`, result.paths.length > 0);
  }
  await session.report('fields.json', results);
  return results;
}
