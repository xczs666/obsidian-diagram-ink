import { createServer } from 'node:http';

/** Runs only inside the caller's owned desktop session and synthetic vault. */
export async function warningChecks(session, check, { open, ready }) {
  const { page } = session;
  const original = await page.evaluate(() => ({ ...app.plugins.plugins['diagram-ink'].settings }));
  try {
    await page.evaluate(() => { app.setting.open(); app.setting.openTabById('diagram-ink'); });
    await page.waitForFunction(() => app.setting.pluginTabs.find(tab => tab.id === 'diagram-ink')?.containerEl.querySelector('[data-crossnote-setting="debounceMs"] input'));
    check('Declarative settings render every existing configurable control', await page.evaluate(() => {
      const tab = app.setting.pluginTabs.find(tab => tab.id === 'diagram-ink');
      const keys = [...tab.containerEl.querySelectorAll('[data-crossnote-setting]')].map(el => el.dataset.crossnoteSetting);
      return ['livePreview', 'outline', 'syncScroll', 'textSubmitKey', 'textNewlineKey', 'overviewSize', 'diagramClickDelayMs', 'nativePath', 'dotPath', 'browserPath', 'debounceMs', 'renderTimeoutMs', 'exportTimeoutMs', 'resetOutline'].every(key => keys.includes(key)) && keys.length === 14;
    }));
    const enter = async (key, value, selector = 'input') => page.evaluate(({ key, value, selector }) => {
      const tab = app.setting.pluginTabs.find(tab => tab.id === 'diagram-ink');
      const input = tab.containerEl.querySelector(`[data-crossnote-setting="${key}"] ${selector}`);
      input.value = value;
      input.dispatchEvent(new input.ownerDocument.defaultView.Event(selector === 'select' ? 'change' : 'input', { bubbles: true }));
    }, { key, value, selector });
    const feedback = (key, state) => page.waitForFunction(({ key, state }) => app.setting.pluginTabs.find(tab => tab.id === 'diagram-ink').containerEl.querySelector(`[data-crossnote-setting="${key}"] [role="status"]`)?.dataset.state === state, { key, state });
    await enter('debounceMs', '-1'); await feedback('debounceMs', 'error');
    check('Settings reject invalid numeric input without changing the saved value', await page.evaluate(value => app.plugins.plugins['diagram-ink'].settings.debounceMs === value, original.debounceMs));
    await enter('debounceMs', '420'); await feedback('debounceMs', 'saved');
    check('Valid settings persist through the existing save queue', await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; return p.settings.debounceMs === 420 && (await p.loadData()).debounceMs === 420; }));
    await enter('textSubmitKey', 'Enter', 'select'); await feedback('textSubmitKey', 'error');
    check('Declarative settings preserve submit/newline shortcut conflict protection', await page.evaluate(() => app.plugins.plugins['diagram-ink'].settings.textSubmitKey === 'Mod-Enter'));
    await enter('nativePath', '/missing/synthetic-warning-tool'); await feedback('nativePath', 'error');
    check('An invalid executable path leaves the previous tool configuration intact', await page.evaluate(value => app.plugins.plugins['diagram-ink'].settings.nativePath === value, original.nativePath));
    await page.evaluate(() => {
      const p = app.plugins.plugins['diagram-ink']; window.__diagramInkOriginalPersist = p.persistSettings;
      p.persistSettings = async () => { throw new Error('Synthetic settings write failure'); };
    });
    try {
      await enter('debounceMs', '440'); await feedback('debounceMs', 'error');
      check('A settings write failure restores the previous effective value', await page.evaluate(() => app.plugins.plugins['diagram-ink'].settings.debounceMs === 420));
    } finally { await page.evaluate(() => { app.plugins.plugins['diagram-ink'].persistSettings = window.__diagramInkOriginalPersist; delete window.__diagramInkOriginalPersist; }); }
    await page.evaluate(() => {
      const input = app.setting.searchComponent.inputEl;
      input.value = 'Graphviz'; input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => app.setting.searchResultsEl.textContent.includes('Graphviz 路径'));
    check('Obsidian settings search finds the actual Graphviz configuration', await page.evaluate(() => app.setting.searchResultsEl.textContent.includes('Diagram Ink') && app.setting.searchResultsEl.textContent.includes('Graphviz 路径')));
  } finally {
    await page.evaluate(async original => { app.setting.close(); const p = app.plugins.plugins['diagram-ink']; Object.assign(p.settings, original); await p.saveSettings(); }, original);
    await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  }

  // Use an installed application font as test data, never a personal file.
  const font = await page.evaluate(async () => {
    for (const sheet of document.styleSheets) {
      let rules; try { rules = [...sheet.cssRules]; } catch { continue; }
      for (const rule of rules) if (rule.constructor.name === 'CSSFontFaceRule') {
        const source = rule.cssText.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
        if (!source) continue;
        const url = new URL(source, sheet.href ?? document.baseURI).href;
        if (!url.startsWith('app:')) continue;
        const response = await fetch(url); if (!response.ok) continue;
        return Array.from(new Uint8Array(await response.arrayBuffer()));
      }
    }
    throw new Error('The test application has no bundled font fixture');
  });
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="#abc"/></svg>';
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    // Deliberately omit Access-Control-Allow-Origin. Browser img tags work;
    // browser Fetch does not. Obsidian requestUrl must embed both resources.
    response.writeHead(200, { 'Content-Type': request.url === '/font.ttf' ? 'font/ttf' : 'image/svg+xml' });
    response.end(request.url === '/font.ttf' ? Buffer.from(font) : image);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await page.evaluate(base => {
      const style = document.head.createEl('style', { attr: { id: 'diagram-ink-synthetic-theme' } });
      style.textContent = `@font-face{font-family:DiagramInkExportTest;src:url('${base}/font.ttf')} .warning-font{font-family:DiagramInkExportTest}`;
    }, base);
    await open('warning-resources.md', `# Synthetic resource export\n\n![Remote image](${base}/image.svg)\n\n<div class="warning-font">Cross-origin font sample</div>\n`);
    const html = await page.evaluate(async () => {
      const view = app.workspace.getLeavesOfType('markdown').find(leaf => leaf.view.file?.path === 'warning-resources.md' && leaf.view.getMode() === 'preview').view;
      return app.plugins.plugins['diagram-ink'].snapshot(view);
    });
    check('Static export embeds cross-origin HTTP images without requiring CORS headers', html.includes(`data:image/svg+xml;base64,${Buffer.from(image).toString('base64')}`));
    check('Static export embeds cross-origin fonts and retains their intended family', html.includes(`data:font/ttf;base64,${Buffer.from(font).toString('base64')}`) && html.includes('DiagramInkExportTest'));
    check('Resource checks used only the controlled loopback fixture server', requests.includes('/image.svg') && requests.includes('/font.ttf') && requests.every(url => ['/image.svg', '/font.ttf'].includes(url)));
  } finally {
    await page.evaluate(() => document.getElementById('diagram-ink-synthetic-theme')?.remove());
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }

  await open('warning-mermaid.md', '# Host compatibility\n\n```mermaid\nflowchart LR\nA[hello] --> B[done]\n```\n'); await ready('mermaid');
  await page.evaluate(() => {
    window.__diagramInkOriginalEngine = window.pele;
    window.pele = { ...window.pele, parse() { return null; } };
    app.plugins.plugins['diagram-ink'].diagrams.refresh();
  });
  try {
    await ready('mermaid');
    check('An incompatible semantic parser preserves host display and disables unsafe editing', await page.evaluate(() => {
      const block = [...app.plugins.plugins['diagram-ink'].diagrams.blocks].find(block => block.source === 'warning-mermaid.md');
      return block.displayed?.editable === false && !!block.containerEl.querySelector('.crossnote-canvas').shadowRoot.querySelector('svg');
    }));
  } finally {
    await page.evaluate(() => { window.pele = window.__diagramInkOriginalEngine; delete window.__diagramInkOriginalEngine; app.plugins.plugins['diagram-ink'].diagrams.refresh(); });
  }
  await ready('mermaid');
  await page.locator('.markdown-preview-view .crossnote-canvas').locator('svg text').filter({ hasText: 'hello' }).last().dblclick();
  const input = page.locator('.crossnote-label-editor textarea'); await input.waitFor();
  check('Restoring a compatible semantic host restores inline editing after a rejected result', await input.inputValue() === 'hello');
  await page.keyboard.press('Escape');
}
