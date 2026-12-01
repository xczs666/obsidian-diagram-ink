#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`Test the customer installation in an isolated Obsidian profile and vault.
Usage: node scripts/customer-test.mjs [--app PATH] [--native PATH]
--app PATH     Obsidian executable; defaults to OBSIDIAN_APP or the macOS app.
--native PATH  Optionally verify a user-installed native PlantUML after setup.
Default        Test three-file installation, independent missing tools, Mermaid
               editing/display fallback, official installation guidance,
               settings search and validation, HTTP resource export,
               recovery and static export metadata. No tools are installed.
Requires npm ci, npm run build and an installed desktop Obsidian.
Writes synthetic notes and local reports only under .test-artifacts/customer-*.
Never copies personal notes/settings or contacts a remote rendering service.
Example: npm run test:desktop -- --native /absolute/path/to/native-plantuml`);
  process.exit(0);
}
let appPath, nativePath;
for (let i = 0; i < args.length; i++) {
  if (['--app', '--native'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--')) {
    const key = args[i++]; if (key === '--app') appPath = args[i]; else nativePath = args[i];
  } else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
}
const { desktopSession } = await import('./desktop-session.mjs');
const { default: assert } = await import('node:assert/strict');
const { readdir } = await import('node:fs/promises');
const { default: path } = await import('node:path');
if (nativePath && !path.isAbsolute(nativePath)) throw new Error('--native requires an absolute executable path');
const session = await desktopSession({ appPath, prefix: 'customer-', communityOnly: true });
const page = session.page, passed = [];
function check(name, value) { assert.ok(value, name); passed.push(name); console.error(`PASS ${name}`); }
const open = async (file, text, mode = 'preview') => {
  await page.evaluate(async ({ file, text, mode }) => {
    const existing = app.vault.getFileByPath(file);
    if (existing) await app.vault.modify(existing, text); else await app.vault.create(file, text);
    await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(file), { state: { mode } });
  }, { file, text, mode });
};
const ready = language => page.waitForFunction(language => [...document.querySelectorAll('.markdown-preview-view .crossnote-diagram')].some(el => el.dataset.crossnoteLanguage === language && el.dataset.crossnoteState === 'ready'), language, { timeout: 30000 });
try {
  check('three-file install enables without a bundled native renderer', (await readdir(session.plugin)).filter(n => !['data.json', 'drafts-v2.json'].includes(n)).sort().join(',') === 'main.js,manifest.json,styles.css');
  await page.evaluate(() => { const p = app.plugins.plugins['diagram-ink']; p.settings.outline = false; p.settings.nativePath = '/missing/diagram-ink-native'; p.settings.dotPath = '/missing/diagram-ink-dot'; p.settings.browserPath = '/missing/diagram-ink-browser'; p.applySettings(); });
  const text = '# Synthetic customer note\n\n```mermaid\nflowchart LR\nA[hello] --> B[done]\n```\n\n```plantuml\nA -> B: example\n```\n';
  await open('customer.md', text); await ready('mermaid');
  await page.waitForFunction(() => document.querySelector('[data-crossnote-language="plantuml"]')?.dataset.crossnoteState === 'error');
  check('diagram toolbars retain source, viewer and copy actions without environment setup', await page.locator('.markdown-preview-view .crossnote-tools').evaluateAll(toolbars => toolbars.length === 2 && toolbars.every(toolbar => [...toolbar.querySelectorAll('button')].map(button => button.textContent).join(',') === '定位源码,查看大图,复制 SVG')));
  const results = await page.evaluate(async () => app.plugins.plugins['diagram-ink'].capabilities.check());
  check('tool checks fail independently while Mermaid remains ready', results.find(r => r.id === 'mermaid')?.state === 'ready' && results.filter(r => r.id !== 'mermaid').every(r => r.state !== 'ready'));
  await page.evaluate(() => { app.setting.open(); app.setting.openTabById('diagram-ink'); });
  await page.waitForFunction(() => app.setting.pluginTabs.find(tab => tab.id === 'diagram-ink')?.containerEl.querySelector('[data-crossnote-setting="nativePath"]'));
  // Obsidian can host Settings in a separate window within this owned session.
  const settingsPage = page.context().pages().find(candidate => candidate !== page) ?? page;
  await settingsPage.locator('.crossnote-settings .setting-item').filter({ has: settingsPage.locator('.setting-item-name', { hasText: /^环境设置$/ }) }).getByRole('button', { name: '打开', exact: true }).click();
  await settingsPage.locator('[data-capability="mermaid"][data-state="ready"]').waitFor();
  check('plugin settings opens the environment page with independent capability states', await settingsPage.locator('[data-capability]').count() === 4);
  const guides = settingsPage.locator('.crossnote-install-guide');
  const installLinks = await guides.locator('a').evaluateAll(links => links.map(a => a.href));
  check('installation guidance links to official native, Graphviz and browser pages', installLinks.length === 4 && ['https://github.com/plantuml/plantuml/releases/tag/v1.2026.10', 'https://graphviz.org/download/', 'https://www.google.com/chrome/', 'https://www.microsoft.com/edge/download'].every(url => installLinks.includes(url)));
  check('installation guidance explains manual setup and reuse of an existing browser', await settingsPage.getByText('以下链接只打开官方安装页面，不会自动下载或执行安装。已有可用工具可以直接复用，无需重复安装。', { exact: true }).count() === 1 && (await settingsPage.locator('[data-install-guide="pdf"]').innerText()).includes('无需再装浏览器'));
  for (const id of ['plantuml', 'graphviz', 'pdf']) {
    await settingsPage.locator(`[data-capability="${id}"]`).getByRole('button', { name: '查看安装指引', exact: true }).click();
    check(`missing ${id} opens and focuses its own installation guidance`, await settingsPage.evaluate(id => document.activeElement?.dataset.installGuide === id, id));
  }
  const diagnostic = await page.evaluate(() => app.plugins.plugins['diagram-ink'].environmentDiagnostic());
  check('copied diagnostic excludes note text, paths and renderer output', !/hello|customer.md|\/missing|\/Users\/|<svg|flowchart/.test(diagnostic));
  await settingsPage.keyboard.press('Escape');
  await page.evaluate(() => app.setting.close());
  await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => app.plugins.plugins['diagram-ink'].diagnose('pdf'));
  check('tool-specific installation entry focuses the requested browser guide', await page.evaluate(() => document.activeElement?.dataset.installGuide === 'pdf'));
  await page.keyboard.press('Escape');
  await page.locator('.markdown-preview-view [data-crossnote-language="mermaid"] .crossnote-canvas').click();
  const viewer = page.locator('.crossnote-viewer-viewport'); await viewer.waitFor();
  check('single-clicking a small Mermaid diagram opens it at 100 percent', Number(await viewer.getAttribute('data-scale')) === 1 && await viewer.evaluate(el => {
    const image = el.querySelector('.crossnote-viewer-stage').getBoundingClientRect(), box = el.getBoundingClientRect();
    return image.width <= box.width && image.height <= box.height && Math.abs(image.x + image.width / 2 - box.x - box.width / 2) < 1 && Math.abs(image.y + image.height / 2 - box.y - box.height / 2) < 1;
  }));
  const viewerBox = await viewer.boundingBox();
  await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2); await page.mouse.wheel(0, -250);
  await page.waitForFunction(() => Number(document.querySelector('.crossnote-viewer-viewport')?.dataset.scale) > 1);
  const magnified = await viewer.locator('.crossnote-viewer-stage').evaluate(el => el.style.transform);
  await page.keyboard.press('Space');
  check('Space returns a manually magnified small diagram to its unscaled fit', Number(await viewer.getAttribute('data-scale')) === 1);
  await page.keyboard.press('Space');
  check('Space restores the previous small-diagram magnification and position', await viewer.locator('.crossnote-viewer-stage').evaluate(el => el.style.transform) === magnified);
  await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' });
  await page.evaluate(() => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 4000 2400');
    const rect = document.createElementNS(svg.namespaceURI, 'rect'); rect.setAttribute('width', '4000'); rect.setAttribute('height', '2400'); svg.append(rect);
    app.plugins.plugins['diagram-ink'].viewer.open(svg);
  });
  await viewer.waitFor();
  check('an oversized diagram opens reduced to fit the available window', await viewer.evaluate(el => {
    const image = el.querySelector('.crossnote-viewer-stage').getBoundingClientRect(), box = el.getBoundingClientRect(), scale = Number(el.dataset.scale);
    return scale > .01 && scale < 1 && image.width <= box.width && image.height <= box.height && image.left >= box.left && image.top >= box.top;
  }));
  await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' });
  await open('mermaid-only.md', '# Export example\n\n```mermaid\nflowchart LR\nA[hello] --> B[done]\n```\n'); await ready('mermaid');
  await page.locator('.markdown-preview-view .crossnote-canvas').locator('svg text').filter({ hasText: 'hello' }).last().dblclick();
  const input = page.locator('.crossnote-label-editor textarea'); await input.waitFor();
  check('existing inline editor is retained', await input.inputValue() === 'hello');
  await input.fill('changed'); await input.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
  await page.waitForFunction(() => app.plugins.plugins['diagram-ink'].editing.documents.current('mermaid-only.md').text.includes('changed'));
  await page.waitForFunction(() => document.querySelector('.markdown-preview-view .crossnote-canvas')?.shadowRoot?.textContent.includes('changed'));
  const html = await page.evaluate(async () => {
    const view = app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === 'mermaid-only.md' && l.view.getMode() === 'preview').view;
    return app.plugins.plugins['diagram-ink'].snapshot(view);
  });
  check('static HTML keeps text and SVG references without plugin source metadata', html.includes('changed') && html.includes('<svg') && !/data-crossnote-(?:source|code|resource|line)|data-source-line|<!--SRC=/.test(html));
  // Remove only the public semantic enhancement entry. The host display API
  // remains responsible for its own rendering and may still be usable.
  await page.evaluate(() => { window.__diagramInkSavedPele = window.pele; window.pele = { ...window.pele, parse: undefined }; app.plugins.plugins['diagram-ink'].diagrams.refresh(); });
  await page.waitForFunction(() => document.querySelector('.markdown-preview-view .crossnote-diagram')?.dataset.crossnoteState !== 'pending');
  const fallback = await page.evaluate(() => {
    const el = document.querySelector('.markdown-preview-view .crossnote-diagram');
    const svg = el.querySelector('.crossnote-canvas').shadowRoot.querySelector('svg');
    return { state: el.dataset.crossnoteState, svg: !!svg, status: el.querySelector('.crossnote-status').textContent };
  });
  check('semantic API loss keeps native Mermaid display', fallback.svg && fallback.state === 'ready');
  check('fallback disables new text bindings', await page.evaluate(() => [...app.plugins.plugins['diagram-ink'].diagrams.blocks].filter(b => b.language === 'mermaid').every(b => b.displayed?.editable === false || b.containerEl.dataset.crossnoteState === 'error')));
  await page.evaluate(() => { window.pele = window.__diagramInkSavedPele; delete window.__diagramInkSavedPele; app.plugins.plugins['diagram-ink'].diagrams.refresh(); }); await ready('mermaid');
  await page.locator('.markdown-preview-view .crossnote-canvas').locator('svg text').filter({ hasText: 'changed' }).last().dblclick(); await input.waitFor();
  check('restoring the host interface restores verified inline editing', await input.inputValue() === 'changed');
  await page.keyboard.press('Escape');
  await (await import('./warning-tests.mjs')).warningChecks(session, check, { open, ready });
  if (nativePath) {
    await page.evaluate(async nativePath => { const p = app.plugins.plugins['diagram-ink']; p.settings.nativePath = nativePath; p.settings.dotPath = ''; await p.saveSettings(); }, nativePath);
    await open('native-setup.md', '# Native setup\n\n```plantuml\nA -> B: 中文示例\n```\n'); await ready('plantuml');
    check('selecting an external native tool restores PlantUML without reinstalling the plugin', await page.locator('.markdown-preview-view .crossnote-canvas').locator('svg text').filter({ hasText: '中文示例' }).count() > 0);
    const svgMetadata = await page.evaluate(async () => {
      const view = app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === 'native-setup.md' && l.view.getMode() === 'preview').view;
      return app.plugins.plugins['diagram-ink'].snapshot(view);
    });
    check('PlantUML export removes embedded source comments and source positions', !/<!--SRC=|data-source-line|data-crossnote-source/.test(svgMetadata) && svgMetadata.includes('中文示例'));
  }
  await session.report('customer-results.json', { passed, platform: process.platform, arch: process.arch, noJavaEnforced: session.noJavaEnforced, nativeRequested: !!nativePath, fallback });
  console.log(JSON.stringify({ passed: passed.length, noJavaEnforced: session.noJavaEnforced, nativeRequested: !!nativePath, fallbackState: fallback.state }));
} catch (error) { await session.report('failure.json', { error: String(error), state: await page.evaluate(() => ({ diagrams: [...document.querySelectorAll('.crossnote-diagram')].map(el => ({ state: el.dataset.crossnoteState, language: el.dataset.crossnoteLanguage, buttons: [...el.querySelectorAll('button')].map(b => b.textContent) })) })) }); throw error; } finally { await session.close(); }
