#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Run isolated Obsidian Mermaid compatibility and editing tests.\nUsage: node scripts/mermaid-test.mjs [--app PATH] [--probe-only | --fields-only | --interactions-only]\nDefault app: /Applications/Obsidian.app/Contents/MacOS/Obsidian.\nRequires npm ci and npm run build. Creates an isolated profile/vault and JSON reports under .test-artifacts/mermaid-*. Never opens the normal vault.\n--probe-only  Inspect the actual host API and render representative samples.\n--fields-only  Run the complete field contracts in the actual host.\n--interactions-only  Run editing, lifecycle, conflict and restart tests.\nWith no scope flag, exercise all 33 target families, C4 and railroad variants through real desktop editing and native undo/redo.\nExample: node scripts/mermaid-test.mjs');
  process.exit(0);
}
let appPath, probeOnly = false, fieldsOnly = false, interactionsOnly = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--app' && args[i + 1] && !args[i + 1].startsWith('--')) appPath = args[++i];
  else if (args[i] === '--probe-only') probeOnly = true;
  else if (args[i] === '--fields-only') fieldsOnly = true;
  else if (args[i] === '--interactions-only') interactionsOnly = true;
  else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
}
if ([probeOnly, fieldsOnly, interactionsOnly].filter(Boolean).length > 1) throw new Error('Test scope arguments are mutually exclusive');
const { desktopSession } = await import('./desktop-session.mjs');
const { readFile } = await import('node:fs/promises');
const { default: assert } = await import('node:assert/strict');
const fixtures = JSON.parse(await readFile(new URL('../tests/fixtures/mermaid-text.json', import.meta.url), 'utf8'));
const session = await desktopSession({ appPath });
let page = session.page;
await page.evaluate(() => { const p = app.plugins.plugins['diagram-ink']; p.settings.outline = false; p.navigation.refresh(); });
const results = [];
const check = (name, value, details) => { assert.ok(value, name + (details ? ': ' + JSON.stringify(details) : '')); results.push({ passed: name, ...details }); console.error('PASS ' + name); };
const current = file => page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text, file);
const input = () => page.locator('.crossnote-label-editor textarea');
const ready = () => page.waitForFunction(() => document.querySelector('.markdown-preview-view .crossnote-diagram')?.dataset.crossnoteState === 'ready', null, { timeout: 30000 });
async function open(name, code) {
  await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const file = `mermaid-${name}.md`, md = '# Mermaid test\n\n```mermaid\n' + code + '\n```\n\nEnd.\n';
  await page.evaluate(async ({ file, md }) => {
    for (const leaf of app.workspace.getLeavesOfType('markdown')) { await leaf.view.save?.(); leaf.detach(); }
    const existing = app.vault.getFileByPath(file); if (existing) await app.vault.modify(existing, md); else await app.vault.create(file, md);
    await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(file), { state: { mode: 'preview' } });
  }, { file, md });
  await ready();
  return { file, md };
}
async function editFixture(name, code) {
  const { file, md } = await open(name, code);
  const count = await page.locator('.markdown-preview-view .crossnote-diagram').count();
  check(`${name}: one Mermaid owner and one visible diagram`, count === 1 && await page.locator('.markdown-preview-view .mermaid').count() === 0);
  const target = page.locator('.markdown-preview-view .crossnote-canvas').locator('svg text').filter({ hasText: 'hello' }).last();
  const start = performance.now();
  await target.dblclick();
  await input().waitFor({ timeout: 15000 });
  const beginMs = performance.now() - start;
  const draft = await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.drafts.all(file)[0], file);
  check(`${name}: double click opens the real inline editor`, await input().inputValue() === 'hello' && draft?.target.semantic?.paths?.length > 0);
  let expectedCode = code;
  const ranges = draft.target.semantic.rename ? draft.target.semantic.ranges : [draft.target];
  for (const range of [...ranges].sort((a, b) => b.from - a.from)) expectedCode = expectedCode.slice(0, range.from) + (draft.target.codec === 'yaml' && draft.target.mode !== 'json' ? '"changed"' : 'changed') + expectedCode.slice(range.to);
  const expected = md.replace(code, expectedCode);
  await input().fill('changed');
  const submit = performance.now();
  await input().press('Meta+Enter');
  await page.waitForFunction(({ file, expected }) => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text === expected, { file, expected }, { timeout: 15000 });
  const submitMs = performance.now() - submit;
  check(`${name}: verified edit changes exactly its grammar fields`, await current(file) === expected, { beginMs: Math.round(beginMs), submitMs: Math.round(submitMs) });
  check(`${name}: successful edit preserves reading focus`, await page.evaluate(() => app.workspace.getMostRecentLeaf().view.getMode() === 'preview'));
  await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).view.editor.undo(), file);
  await page.waitForFunction(({ file, md }) => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text === md, { file, md }, { timeout: 15000 });
  check(`${name}: one native undo restores every reference`, await current(file) === md);
  await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).view.editor.redo(), file);
  await page.waitForFunction(({ file, expected }) => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text === expected, { file, expected }, { timeout: 15000 });
  check(`${name}: native redo restores the verified result`, await current(file) === expected);
  await page.waitForFunction(() => document.querySelector('.markdown-preview-view .crossnote-canvas')?.shadowRoot?.querySelector('svg')?.textContent.includes('changed'));
  await page.locator('.markdown-preview-view .crossnote-diagram button').filter({ hasText: '查看大图' }).click();
  await page.locator('.crossnote-viewer-viewport').waitFor();
  await page.locator('.crossnote-viewer-stage').locator('svg text').filter({ hasText: 'changed' }).last().dblclick();
  await input().waitFor({ timeout: 15000 });
  check(`${name}: enlarged diagram opens the shared text editor`, await input().inputValue() === 'changed');
  await input().fill('large'); await input().press('Meta+Enter');
  await page.waitForFunction(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text.includes('large'), file, { timeout: 15000 });
  const enlarged = await current(file);
  check(`${name}: viewer commit refreshes its diagram and minimap`, await page.locator('.crossnote-viewer-stage').locator('svg').first().evaluate(el => el.textContent.includes('large')) && await page.locator('.crossnote-viewer-overview-image').locator('svg').first().evaluate(el => el.textContent.includes('large')));
  await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).view.editor.undo(), file);
  await page.waitForFunction(({ file, expected }) => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text === expected, { file, expected });
  check(`${name}: viewer edit is one native undo transaction`, await current(file) === expected);
  await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).view.editor.redo(), file);
  // Source transactions and Obsidian's reading-view data propagate separately.
  // Wait for the intended final revision before beginning a fixed snapshot.
  await page.waitForFunction(({ file, enlarged }) => {
    const p = app.plugins.plugins['diagram-ink'];
    const preview = app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === file && l.view.getMode() === 'preview');
    return p.editing.documents.current(file).text === enlarged && preview?.view.getViewData() === enlarged;
  }, { file, enlarged });
  await page.keyboard.press('Escape');
  const html = await page.evaluate(async file => { const p = app.plugins.plugins['diagram-ink']; const leaf = app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === file && l.view.getMode() === 'preview'); return p.snapshot(leaf.view); }, file);
  check(`${name}: static HTML captures final text and isolated SVG`, html.includes('large') && html.includes('pele-') && !html.includes('<script') && !html.includes('crossnote-label-editor'));
  assert.ok(enlarged.includes('large'));
}
try {
  const noJava = await page.evaluate(() => { const r = require('child_process').spawnSync('/usr/bin/java', ['-version']); return { error: r.error?.code, status: r.status }; });
  check('The owned desktop process is prevented from launching Java', ['EPERM', 'EACCES'].includes(noJava.error), noJava);
  const host = await page.evaluate(async () => {
    const plugin = app.plugins.plugins['diagram-ink'], api = await plugin.mermaid.load();
    const samples = ['flowchart LR\nA[hello] --> B[hello]', 'sequenceDiagram\nA->>B: hello', 'sankey-beta\nA,hello,3\nhello,C,2', '---\ntitle: hello\n---\ninfo'];
    const renders = [];
    for (const code of samples) { try { const r = await plugin.mermaid.render(code, 'probe.md'); renders.push({ family: r.family, svg: r.svg, environment: r.environment }); } catch (e) { renders.push({ error: e.message }); } }
    return { apiKeys: Object.keys(api), hostKeys: Object.keys(window.pele ?? {}), renders };
  });
  await session.report('host-probe.json', host);
  check('Actual host parser and renderer handle the four vertical slices', host.renders.every(r => r.svg && !r.error));
  if (!probeOnly) {
    if (!fieldsOnly && !interactionsOnly) for (const [name, code] of Object.entries(fixtures)) await editFixture(name, code);
    if (!interactionsOnly) {
      const { runMermaidFields } = await import('./mermaid-field-tests.mjs');
      await runMermaidFields({ session, check });
    }
    if (!fieldsOnly) {
      const { runDiagramPerformance } = await import('./mermaid-performance-tests.mjs');
      await runDiagramPerformance({ session, check });
      const { runMermaidInteractions } = await import('./mermaid-interaction-tests.mjs');
      await runMermaidInteractions({ session, check, open, ready, input, current });
      page = session.page;
    }
  }
  await session.report('timings.json', await session.page.evaluate(() => { const p = app.plugins.plugins['diagram-ink']; return { plantuml: p.runtime.metrics, mermaid: p.mermaid.metrics }; }));
  console.log(JSON.stringify({ directory: session.directory, passed: results.length, results }));
} catch (error) {
  page = session.page; results.push({ failure: error.message });
  await page.screenshot({ path: session.directory + '/failure.png' }).catch(() => {});
  await session.report('failure-state.json', await page.evaluate(() => ({ text: document.body.innerText.slice(-3500), diagrams: [...document.querySelectorAll('.crossnote-diagram')].map(e => ({ ...e.dataset })), drafts: app.plugins.plugins['diagram-ink']?.editing.drafts.all() })).catch(e => ({ error: e.message })));
  throw error;
} finally { await session.report('report.json', results); await session.close(); }
