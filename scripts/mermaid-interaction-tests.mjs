import assert from 'node:assert/strict';

export async function runMermaidInteractions({ session, check, open, ready, input, current }) {
  const { page } = session;
  const { runMermaidStyles } = await import('./mermaid-style-tests.mjs');
  await runMermaidStyles({ session, check, open });
  const file = 'mermaid-interactions.md';
  await open('interactions', 'flowchart LR\nA[hello] --> B[Other]');
  const canvas = () => page.locator('.markdown-preview-view .crossnote-canvas');
  await canvas().locator('svg text').filter({ hasText: /^hello$/ }).dblclick();
  await input().waitFor();
  await page.screenshot({ path: session.directory + '/mermaid-inline-editing.png' });
  await page.locator('.markdown-preview-view h1').click();
  check('Unchanged Mermaid editor closes on outside click', await input().count() === 0);
  await page.locator('.markdown-preview-view .crossnote-diagram button').filter({ hasText: '查看大图' }).click(); await page.locator('.crossnote-viewer-viewport').waitFor();
  await page.locator('.crossnote-viewer-stage').locator('svg text').filter({ hasText: /^hello$/ }).dblclick();
  await input().waitFor(); await input().fill('Viewer changed');
  await page.screenshot({ path: session.directory + '/mermaid-viewer-editing.png' });
  await input().press('Meta+Enter');
  await page.waitForFunction(() => document.querySelector('.crossnote-viewer-stage')?.shadowRoot?.querySelector('svg')?.textContent.includes('Viewer changed'));
  check('Viewer double click edits Mermaid without leaving the modal', (await current(file)).includes('Viewer changed') && await page.locator('.crossnote-viewer').count() === 1);
  check('Viewer minimap refreshes after its own edit', await page.locator('.crossnote-viewer-overview-image').locator('svg').evaluate(el => el.textContent.includes('Viewer changed')));
  const ids = await page.evaluate(() => [...document.querySelectorAll('.crossnote-viewer-stage,.crossnote-viewer-overview-image')].flatMap(el => [...el.shadowRoot.querySelectorAll('[id]')].map(e => e.id)));
  check('Viewer and minimap have independent SVG reference IDs', new Set(ids).size === ids.length);
  await page.keyboard.press('Escape');
  const html = await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; const v = app.workspace.getMostRecentLeaf().view; return p.snapshot(v); });
  check('Mermaid static export includes edited SVG without an editor or scripts', html.includes('Viewer changed') && html.includes('pele-flowchart') && !html.includes('<script') && !html.includes('crossnote-label-editor'));
  await open('injection', 'flowchart LR\nA[hello] --> B[Other]');
  const rejection = await page.evaluate(async () => {
    const p = app.plugins.plugins['diagram-ink'], b = [...p.diagrams.blocks].find(b => b.language === 'mermaid');
    const s = b.displayed, target = await p.engines.map(s, 0, p.absolute(s.source));
    try { const next = await p.engines.prepare(s, target, s.code, 'new] --> C[Injected', p.absolute(s.source)); return next.baseline.code.includes('#93;') && !next.baseline.code.includes('C[Injected'); } catch { return true; }
  });
  check('Valid-syntax injection cannot add a node through a text field', rejection);
  await open('collision', 'sankey-beta\nA,hello,3\nhello,C,2');
  const collision = await page.evaluate(async () => {
    const p = app.plugins.plugins['diagram-ink'], b = [...p.diagrams.blocks].find(b => b.language === 'mermaid'), s = b.displayed;
    const svg = new DOMParser().parseFromString(s.svg, 'image/svg+xml'); const index = [...svg.querySelectorAll('text')].findIndex(t => t.textContent.startsWith('hello'));
    const target = await p.engines.map(s, index, p.absolute(s.source));
    try { await p.engines.prepare(s, target, s.code, 'C', p.absolute(s.source)); return false; } catch { return true; }
  });
  check('Sankey rename rejects an existing destination node', collision);
  assert.ok(await current('mermaid-collision.md'));
  await canvas().locator('.pele-sankey-value').first().dblclick();
  check('Double clicking a generated Sankey value navigates without editing its node name', await input().count() === 0 && await page.evaluate(() => app.workspace.getMostRecentLeaf().view.getMode() === 'source'));
  await open('nested-icons', 'architecture-beta\nservice a(server)[hello]\nservice b(database)[Other]\na:R -- L:b');
  const nested = await canvas().evaluate(c => {
    const root = c.shadowRoot.querySelector('svg'), icons = [...root.querySelectorAll('svg')];
    return icons.length > 0 && icons.every(icon => icon.getBoundingClientRect().width < root.getBoundingClientRect().width / 2);
  });
  check('Architecture nested SVG icons retain their own size', nested);
  const lifecycle = await page.evaluate(async () => {
    const p = app.plugins.plugins['diagram-ink'], m = p.mermaid, source = p.absolute('caller-cancel.md');
    m.clear();
    const c = new AbortController(), code = 'flowchart LR\nA[caller cancel test] --> B[Other]';
    const a = m.render(code, source, c.signal), b = m.render(code, source); c.abort();
    const pair = await Promise.allSettled([a, b]);
    m.clear();
    const pending = m.render(code, source);
    await new Promise(resolve => setTimeout(resolve, 0)); m.clear();
    const stale = await Promise.allSettled([pending]);
    return { independent: pair[0].status === 'rejected' && pair[1].status === 'fulfilled', stale: stale[0].status === 'rejected' };
  });
  check('One Mermaid caller can cancel without cancelling a shared peer', lifecycle.independent);
  check('Clearing the renderer rejects an already queued stale Mermaid result', lifecycle.stale);
  const { runMermaidStateTests } = await import('./mermaid-state-tests.mjs');
  await runMermaidStateTests({ session, check, open, ready });
}
