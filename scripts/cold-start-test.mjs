#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Measure first-use diagram performance in fresh isolated Obsidian processes.\nUsage: node scripts/cold-start-test.mjs [--samples N] [--app PATH]\nDefault: 5 samples, /Applications/Obsidian.app/Contents/MacOS/Obsidian.\nN must be 1-20. Requires npm ci, npm run build and macOS. Writes .test-artifacts/cold-start-* and closes only its own applications. Does not access the normal vault. Run sequentially with other desktop tests.\nExample: node scripts/cold-start-test.mjs --samples 5');
  process.exit(0);
}
let samples = 5, appPath;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--samples' && /^\d+$/.test(args[i + 1] ?? '')) samples = Number(args[++i]);
  else if (args[i] === '--app' && args[i + 1] && !args[i + 1].startsWith('--')) appPath = args[++i];
  else throw new Error('Unknown or incomplete argument: ' + args[i]);
}
if (samples < 1 || samples > 20) throw new Error('--samples must be between 1 and 20');
const { desktopSession } = await import('./desktop-session.mjs');
const results = [];
let reportDirectory;
for (let i = 0; i < samples; i++) {
  const start = performance.now(), session = await desktopSession({ appPath, prefix: 'cold-start-' });
  reportDirectory ??= session.directory;
  try {
    const startupMs = performance.now() - start;
    const result = await session.page.evaluate(async () => {
      const p = app.plugins.plugins['diagram-ink'], source = 'cold-start.md', absolute = p.absolute(source);
      const noJava = require('child_process').spawnSync('/usr/bin/java', ['-version']).error?.code;
      if (!['EPERM', 'EACCES'].includes(noJava)) throw new Error('No-Java policy is not active');
      const output = [];
      for (const [language, code] of [['mermaid', 'flowchart LR\nA[hello] --> B[Other]'], ['plantuml', '@startuml\nA -> B: hello\n@enduml']]) {
        let start = performance.now();
        const rendered = await p.engines.render(code, absolute, undefined, language);
        const firstRenderMs = performance.now() - start;
        const svg = new DOMParser().parseFromString(rendered.svg, 'image/svg+xml');
        const index = [...svg.querySelectorAll('text')].findIndex(el => el.textContent === 'hello');
        const baseline = { ...rendered, language, code, document: '```' + language + '\n' + code + '\n```', source };
        start = performance.now(); const target = await p.engines.map(baseline, index, absolute);
        const firstBindingMs = performance.now() - start;
        start = performance.now(); await p.engines.map(baseline, index, absolute);
        const cachedBindingMs = performance.now() - start;
        start = performance.now(); await p.engines.prepare(baseline, target, code, 'changed', absolute);
        output.push({ language, firstRenderMs, firstBindingMs, cachedBindingMs, validationMs: performance.now() - start });
      }
      return output;
    });
    results.push({ directory: session.directory, startupMs, engines: result });
    console.error(`PASS Fresh process ${i + 1}/${samples}: first render, binding, cached binding and validation`);
  } finally { await session.close(); }
}
const percentile = (a, q) => { const s = [...a].sort((a, b) => a - b); return Math.round(s[Math.ceil(s.length * q) - 1] * 100) / 100; };
const summary = {};
for (const language of ['mermaid', 'plantuml']) {
  summary[language] = {};
  const records = results.flatMap(r => r.engines).filter(r => r.language === language);
  for (const key of ['firstRenderMs', 'firstBindingMs', 'cachedBindingMs', 'validationMs']) summary[language][key] = { p50: percentile(records.map(r => r[key]), .5), p95: percentile(records.map(r => r[key]), .95) };
}
const { writeFile } = await import('node:fs/promises');
const report = { conditions: 'Fresh Obsidian processes and empty isolated profiles/vaults; Mermaid first render includes host engine loading and fonts, native first render includes executable validation and new pipe. OS disk caches are not flushed. Backend operations exclude gestures. Desktop startup includes trust setup and is reported separately.', sampleCount: samples, results, summary };
await writeFile(reportDirectory + '/cold-start.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ directory: reportDirectory, ...report }));
