import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function runMermaidStateTests({ session, check, open, ready }) {
  let page = session.page;
  const canvas = () => page.locator('.markdown-preview-view .crossnote-canvas:visible').first();
  const input = () => canvas().locator('textarea');
  const current = file => page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text, file);
  const label = text => canvas().locator('svg text').filter({ hasText: text }).last();
  const edit = async text => { await label(text).dblclick(); await input().waitFor(); };
  const cancelDrafts = () => page.evaluate(() => { const e = app.plugins.plugins['diagram-ink'].editing; for (const d of e.drafts.all()) e.cancel(d.id); });

  const edgeCases = JSON.parse(await readFile(new URL('../tests/fixtures/mermaid-edge-cases.json', import.meta.url), 'utf8'));
  for (const f of edgeCases) {
    const result = await page.evaluate(async f => {
      const p = app.plugins.plugins['diagram-ink'], source = 'edge-case.md', absolute = p.absolute(source), rendered = await p.mermaid.render(f.code, absolute);
      const baseline = { ...rendered, code: f.code, source, document: '```mermaid\n' + f.code + '\n```', language: 'mermaid' };
      const svg = new DOMParser().parseFromString(rendered.svg, 'image/svg+xml'); svg.querySelectorAll('.pele-sankey-value').forEach(e => e.remove());
      const texts = [...svg.querySelectorAll('text')].map(e => e.textContent.trimEnd()), index = texts.findIndex(t => t.includes(f.label));
      if (index < 0) throw new Error('Missing label: ' + JSON.stringify(texts));
      let target;
      try { target = await p.engines.map(baseline, index, absolute); } catch (e) { if (f.rejectMap) return { rejected: e.message }; throw e; }
      if (f.rejectMap) throw new Error('Generated text unexpectedly mapped');
      let prepared;
      try { prepared = await p.engines.prepare(baseline, target, f.code, f.value, absolute); } catch (e) { if (f.reject) return { rejected: e.message }; throw e; }
      if (f.reject) throw new Error('Expected rejection');
      return { code: prepared.baseline.code, changed: prepared.changes.length };
    }, f);
    check(`Mermaid encoding guard: ${f.name}`, !!result.rejected || result.changed > 0 && (!f.sourceIncludes || result.code.includes(f.sourceIncludes)));
  }

  const { file } = await open('concurrency', 'flowchart LR\nA[hello] --> B[Other]');
  await edit(/^hello$/); await input().fill('独立合并');
  await page.evaluate(async file => { const p = app.plugins.plugins['diagram-ink']; const v = await p.editing.documents.writer(p.editing.drafts.all(file)[0].baseline); v.editor.setValue(v.editor.getValue().replace('B[Other]', 'B[External]')); }, file);
  await input().press('Meta+Enter');
  await page.waitForFunction(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text.includes('独立合并'), file);
  check('Mermaid commit merges an independent unsaved source edit', (await current(file)).includes('B[External]'));
  await label(/^独立合并$/).waitFor(); await edit(/^独立合并$/); await input().fill('conflicting draft');
  await page.evaluate(file => { const e = app.plugins.plugins['diagram-ink'].editing; const v = e.documents.current(file).view; v.editor.setValue(v.editor.getValue().replace('A[独立合并]', 'A[Incoming]')); }, file);
  await input().press('Meta+Enter');
  await page.waitForFunction(() => app.plugins.plugins['diagram-ink'].editing.commits.size === 0);
  check('Mermaid target conflict preserves incoming source and the draft', (await current(file)).includes('A[Incoming]') && !(await current(file)).includes('conflicting draft') && await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.drafts.all(file)[0]?.value === 'conflicting draft', file));
  await cancelDrafts();

  await open('race', 'flowchart LR\nA[hello] --> B[Other]'); await edit(/^hello$/); await input().fill('race draft');
  await page.evaluate(() => { const e = app.plugins.plugins['diagram-ink'].editing, original = e.documents.commit.bind(e.documents); e.documents.commit = (...args) => { e.documents.commit = original; args[4].editor.setValue(args[4].editor.getValue() + '\nIncoming paragraph.'); return original(...args); }; });
  await input().press('Meta+Enter'); await page.waitForFunction(() => app.plugins.plugins['diagram-ink'].editing.commits.size === 0);
  const raced = await current('mermaid-race.md');
  check('Mermaid final transaction rejects a check-to-commit race with zero text replacement', raced.includes('Incoming paragraph.') && !raced.includes('race draft') && await page.evaluate(() => app.plugins.plugins['diagram-ink'].editing.drafts.all('mermaid-race.md')[0]?.value === 'race draft'));
  await cancelDrafts();

  const live = 'mermaid-live.md', liveMd = '# Live\n\n```mermaid\nflowchart LR\nA[hello] --> B[Other]\n```\n\nEnd.\n';
  await page.evaluate(async ({ live, liveMd }) => { for (const l of app.workspace.getLeavesOfType('markdown')) { await l.view.save?.(); l.detach(); } const f = await app.vault.create(live, liveMd); await app.workspace.getLeaf(false).openFile(f, { state: { mode: 'source', source: false } }); app.workspace.getMostRecentLeaf().view.editor.setCursor({ line: 0, ch: 0 }); }, { live, liveMd });
  const liveCanvas = () => page.locator('.markdown-source-view .crossnote-canvas');
  await liveCanvas().waitFor();
  check('Mermaid Live Preview has exactly one diagram owner', await liveCanvas().count() === 1);
  await liveCanvas().locator('svg text').filter({ hasText: /^hello$/ }).dblclick();
  const liveInput = liveCanvas().locator('textarea'); await liveInput.waitFor(); await liveInput.fill('实时编辑'); await liveInput.press('Meta+Enter');
  await page.waitForFunction(live => app.plugins.plugins['diagram-ink'].editing.documents.current(live).text.includes('实时编辑'), live);
  check('Mermaid Live Preview edits source through the same transaction', (await current(live)).includes('A[实时编辑]'));
  await page.waitForTimeout(250);
  check('An asynchronous Live Preview refresh cannot resurrect a committed Mermaid draft', await page.evaluate(live => app.plugins.plugins['diagram-ink'].editing.drafts.all(live).length === 0, live));
  await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; p.settings.livePreview = false; await p.saveSettings(); });
  await liveCanvas().waitFor({ state: 'detached' });
  check('Turning off Live Preview releases Mermaid enhancement ownership', await liveCanvas().count() === 0 && (await current(live)).includes('A[实时编辑]'));
  await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; p.settings.livePreview = true; await p.saveSettings(); });
  await liveCanvas().waitFor();
  check('Turning on Live Preview restores one Mermaid owner', await liveCanvas().count() === 1);

  await open('duplicates', 'flowchart LR\nA[hello] --> B[hello]');
  await page.evaluate(async () => { const v = app.workspace.getMostRecentLeaf().view, f = v.file; await v.save(); const leaf = app.workspace.getLeaf('split'); await leaf.openFile(f, { state: { mode: 'preview' } }); });
  await page.waitForFunction(() => document.querySelectorAll('.markdown-preview-view .crossnote-diagram[data-crossnote-state="ready"]').length === 2);
  const instanceIds = await page.evaluate(() => [...document.querySelectorAll('.markdown-preview-view .crossnote-canvas')].flatMap(c => [...c.shadowRoot.querySelectorAll('[id]')].map(e => e.id)));
  check('Repeated Mermaid diagrams in separate panes have distinct SVG IDs', new Set(instanceIds).size === instanceIds.length);
  const theme = await page.evaluate(() => document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light');
  for (const name of ['theme-dark', 'theme-light']) {
    await page.evaluate(name => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(name); }, name);
    check(`Mermaid remains light while the host uses ${name}`, await canvas().evaluate(c => getComputedStyle(c).backgroundColor === 'rgb(255, 255, 255)' && c.shadowRoot.querySelector('svg').classList.contains('pele')));
  }
  await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);

  // A real popout uses a different document for hit testing and editor mounting.
  const popupPromise = page.context().waitForEvent('page');
  await page.evaluate(async () => { const l = app.workspace.openPopoutLeaf({ width: 720, height: 650 }); await l.openFile(app.vault.getFileByPath('mermaid-duplicates.md'), { state: { mode: 'preview' } }); });
  const popup = await popupPromise;
  const popupCanvas = popup.locator('.markdown-preview-view .crossnote-canvas:visible').first(); await popupCanvas.waitFor();
  await popup.bringToFront(); await popupCanvas.locator('svg text').filter({ hasText: /^hello$/ }).last().dblclick();
  const popupInput = popupCanvas.locator('textarea'); await popupInput.waitFor();
  check('A real second-window Mermaid editor mounts and focuses in its own document', await popupInput.evaluate(el => el.ownerDocument.activeElement === el));
  await popupInput.press('Escape');
  const popupClosed = popup.waitForEvent('close');
  await page.evaluate(() => { const p = app.plugins.plugins['diagram-ink']; for (const v of p.navigation.markdownViews()) if (v.contentEl.ownerDocument !== document) v.leaf.detach(); });
  await popupClosed; await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await open('restart', 'flowchart LR\nA[hello] --> B[Other]'); await edit(/^hello$/); await input().fill('restart draft 中文');
  const draftHtml = await page.evaluate(async () => app.plugins.plugins['diagram-ink'].snapshot(app.workspace.getMostRecentLeaf().view));
  check('Unsubmitted Mermaid drafts never enter static export', !draftHtml.includes('restart draft 中文') && draftHtml.includes('hello'));
  await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; p.settings.textSubmitKey = 'Shift-Enter'; p.settings.textNewlineKey = 'Mod-Enter'; await p.saveSettings(false); for (const l of app.workspace.getLeavesOfType('markdown')) await l.view.save?.(); });
  page = await session.restart();
  await page.waitForFunction(() => app.vault.getFileByPath('mermaid-restart.md'));
  await page.evaluate(async () => { const leaf = app.workspace.getLeaf('tab'); await leaf.openFile(app.vault.getFileByPath('mermaid-restart.md'), { state: { mode: 'preview' } }); app.workspace.setActiveLeaf(leaf, { focus: true }); });
  await input().waitFor();
  check('A real app restart restores the Mermaid draft and configurable keys', await input().inputValue() === 'restart draft 中文' && await page.evaluate(() => app.plugins.plugins['diagram-ink'].settings.textSubmitKey === 'Shift-Enter'));
  await page.locator('.markdown-preview-view h1').click();
  check('Restarted Mermaid draft survives outside click and never auto-submits', await input().inputValue() === 'restart draft 中文' && !(await current('mermaid-restart.md')).includes('restart draft 中文'));
  await input().press('Shift+Enter');
  await page.waitForFunction(() => app.plugins.plugins['diagram-ink'].editing.documents.current('mermaid-restart.md').text.includes('restart draft 中文'));
  check('A reverified Mermaid draft can commit after restart', (await current('mermaid-restart.md')).includes('A[restart draft 中文]'));
  assert.equal(await page.locator('.crossnote-export-host').count(), 0);
}
