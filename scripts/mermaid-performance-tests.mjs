import { readFile } from 'node:fs/promises';

export async function runDiagramPerformance({ session, check }) {
  const fixtures = JSON.parse(await readFile(new URL('../tests/fixtures/mermaid-text.json', import.meta.url), 'utf8'));
  const report = await session.page.evaluate(async fixtures => {
    const p = app.plugins.plugins['diagram-ink'];
    const samples = [];
    const measure = async (language, name, code, count) => {
      const source = 'performance.md', absolute = p.absolute(source);
      for (let n = 0; n < count; n++) {
        p.engines.clear();
        let start = performance.now();
        const r = await p.engines.render(code, absolute, undefined, language);
        const coldMs = performance.now() - start;
        const svg = new DOMParser().parseFromString(r.svg, 'image/svg+xml');
        svg.querySelectorAll('.pele-sankey-value').forEach(el => el.remove());
        const index = [...svg.querySelectorAll('text')].map(el => el.textContent.trimEnd()).lastIndexOf('hello');
        if (index < 0) throw new Error('Missing performance label: ' + name);
        const baseline = { ...r, code, document: '```' + language + '\n' + code + '\n```', source, language };
        start = performance.now();
        const target = await p.engines.map(baseline, index, absolute);
        const firstBindingMs = performance.now() - start;
        const hits = [];
        for (let i = 0; i < 5; i++) {
          start = performance.now(); await p.engines.map(baseline, index, absolute); hits.push(performance.now() - start);
        }
        start = performance.now();
        await p.engines.prepare(baseline, target, code, 'changed', absolute);
        const validationMs = performance.now() - start;
        samples.push({ language, name, utf16Length: code.length, coldMs, firstBindingMs, cachedBindingMs: hits, validationMs });
      }
    };
    for (const [name, code] of Object.entries(fixtures)) await measure('mermaid', name, code, 1);
    await measure('plantuml', 'sequence', '@startuml\nA -> B: hello\n@enduml', 5);
    await app.vault.create('performance-common.puml', 'participant A\nparticipant B\n');
    await measure('plantuml', 'include', '@startuml\n!include performance-common.puml\nA -> B: hello\n@enduml', 3);
    await measure('plantuml', 'complex-sequence', '@startuml\n' + Array.from({ length: 80 }, (_, i) => 'A -> B: message ' + i).join('\n') + '\nA -> B: hello\n@enduml', 3);
    return { samples, metrics: { native: p.runtime.metrics, mermaid: p.mermaid.metrics, binding: p.engines.metrics } };
  }, fixtures);
  const percentile = (a, q) => { const sorted = [...a].sort((a, b) => a - b); return Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 100) / 100; };
  report.summary = {};
  for (const group of ['mermaid', 'plantuml-sequence', 'plantuml-include', 'plantuml-complex-sequence']) {
    const samples = report.samples.filter(s => (s.language === 'mermaid' ? 'mermaid' : 'plantuml-' + s.name) === group);
    const summary = { count: samples.length };
    for (const key of ['coldMs', 'firstBindingMs', 'cachedBindingMs', 'validationMs']) {
      const values = samples.flatMap(s => s[key]); summary[key] = { p50: percentile(values, .5), p95: percentile(values, .95) };
    }
    report.summary[group] = summary;
  }
  report.conditions = 'Backend/cache cold within the same owned Obsidian 1.15.1 process; native cold closes its renderer pipes. First binding includes both probes; cached binding has five repetitions per sample. Validation excludes UI gesture and document transaction; UI timings are in report.json. Complex/include sample sizes are reported separately.';
  await session.report('performance.json', report);
  check('All Mermaid families and native simple/include/complex samples have cold, first, cached and validation timings', report.samples.length === 51);
}
