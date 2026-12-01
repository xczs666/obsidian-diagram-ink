/** Shared actual-pointer checks for embedded and enlarged text inputs. */
export async function checkEditorResize(page, { input, check, label }) {
  const form = input.locator('..'), handle = form.getByRole('button', { name: '调整文字输入框大小', exact: true });
  const value = await input.inputValue();
  const before = await form.boundingBox(), field = await input.boundingBox(), point = await handle.boundingBox();
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2); await page.mouse.down();
  await page.mouse.move(point.x + point.width / 2 + 120, point.y + point.height / 2 + 36, { steps: 8 });
  const during = await form.boundingBox(), resized = await input.boundingBox();
  check(`${label}: dragging the resize handle changes width and height before release`, during.width > before.width + 80 && resized.height > field.height + 25);
  await page.mouse.up();
  check(`${label}: resizing keeps the draft unchanged and returns input focus`, await input.inputValue() === value && await input.evaluate(el => el.ownerDocument.activeElement === el));
  await handle.focus(); await page.keyboard.press('ArrowRight');
  const keyboard = await form.boundingBox();
  check(`${label}: the focused resize handle supports keyboard width adjustment`, keyboard.width > during.width + 5);
  await input.focus();
  return keyboard.width;
}

/** Real click ordering, persistent drafts and all three editing surfaces. */
export async function runEditorDismissalTests(page, { fresh, canvas, check }) {
  const file = 'fixtures/dismiss-editor.md';
  const md = '# Dismiss editor\n\n```plantuml\n@startuml\nA -> B: first\n||80||\nA -> B: second\n@enduml\n```\n\nOutside.\n';
  const drafts = () => page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.drafts.all(file).length, file);
  const current = () => page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text, file);
  for (const mode of ['Reading', 'Live Preview', 'Enlarged']) {
    await fresh(file, md);
    if (mode === 'Live Preview') await page.evaluate(async file => {
      const p = app.plugins.plugins['diagram-ink'], v = p.navigation.markdownViews().find(v => v.file?.path === file);
      await v.leaf.setViewState({ type: 'markdown', state: { file, mode: 'source', source: false } }); v.editor.setCursor({ line: 0, ch: 0 });
    }, file);
    if (mode === 'Enlarged') await canvas().locator('..').getByRole('button', { name: '查看大图', exact: true }).click();
    const surface = mode === 'Reading' ? canvas() : page.locator(mode === 'Live Preview' ? '.markdown-source-view .crossnote-canvas' : '.crossnote-viewer-viewport').first();
    const image = mode === 'Enlarged' ? surface.locator('.crossnote-viewer-stage') : surface;
    const text = value => image.locator('svg text').filter({ hasText: new RegExp(`^${value}$`) }).last();
    const input = surface.getByRole('textbox', { name: '图中文字', exact: true });
    const edit = async value => { await text(value).dblclick(); await input.waitFor({ timeout: 30000 }); };
    const outside = () => surface.click({ position: { x: 8, y: 8 } });
    await edit('second'); await outside(); await page.waitForTimeout(700);
    check(`${mode}: an unchanged editor closes on an outside click without opening another viewer or changing source`, await input.count() === 0 && await drafts() === 0 && await current() === md && await page.locator('.crossnote-viewer').count() === (mode === 'Enlarged' ? 1 : 0));
    if (mode !== 'Enlarged') {
      await edit('second');
      await page.locator(mode === 'Reading' ? '.markdown-preview-view h1' : '.markdown-source-view .cm-line').filter({ hasText: 'Dismiss editor' }).click();
      check(`${mode}: clicking note text outside the diagram closes the unchanged editor and removes its draft`, await input.count() === 0 && await drafts() === 0 && await current() === md);
    }
    await edit('second'); await text('first').dblclick();
    await page.waitForFunction(() => [...document.querySelectorAll('.crossnote-label-editor textarea')].some(el => el.value === 'first'));
    check(`${mode}: double-clicking another label replaces an unchanged input and its draft`, await input.inputValue() === 'first' && await drafts() === 1);
    await input.press('Escape'); await edit('second');
    // Direct double-clicks may be emitted by accessibility tools without clicks.
    await text('first').dispatchEvent('dblclick', { button: 0, bubbles: true, composed: true });
    await page.waitForFunction(() => [...document.querySelectorAll('.crossnote-label-editor textarea')].some(el => el.value === 'first'));
    check(`${mode}: direct double-click switches an unchanged editor without a preceding click`, await input.inputValue() === 'first');
    await surface.dblclick({ position: { x: 8, y: 8 } });
    check(`${mode}: double-clicking non-text closes an unchanged input without navigating to source`, await input.count() === 0 && await drafts() === 0 && await current() === md);
    await edit('second'); await input.fill('unfinished'); await outside();
    check(`${mode}: an outside click preserves modified input and its persistent draft`, await input.inputValue() === 'unfinished' && await drafts() === 1);
    await text('first').dblclick();
    check(`${mode}: double-clicking another label keeps a modified draft available for manual submission`, await input.inputValue() === 'unfinished' && await drafts() === 1);
    await input.fill('second'); await outside();
    check(`${mode}: restoring the original text makes the draft dismissible`, await input.count() === 0 && await drafts() === 0);
    await edit('second');
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '字' })));
    await outside();
    check(`${mode}: an active composition is not dismissed even before its value changes`, await input.count() === 1 && await drafts() === 1);
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
    await outside();
    check(`${mode}: a cancelled composition can be dismissed once the original value is restored`, await input.count() === 0 && await drafts() === 0);
    if (mode === 'Enlarged') await page.evaluate(() => app.plugins.plugins['diagram-ink'].viewer.close());
  }
  await fresh(file, md);
  const input = canvas().getByRole('textbox', { name: '图中文字', exact: true });
  await canvas().locator('svg text').filter({ hasText: /^second$/ }).dblclick(); await input.waitFor();
  await input.fill('persisted draft');
  await page.evaluate(async () => { await app.plugins.disablePlugin('diagram-ink'); await app.plugins.enablePlugin('diagram-ink'); });
  await input.waitFor({ timeout: 30000 }); await page.locator('.markdown-preview-view h1').click();
  check('Restored modified drafts stay open on outside clicks instead of treating the restored value as the original', await input.inputValue() === 'persisted draft' && await drafts() === 1);
  await canvas().locator('..').getByRole('button', { name: '查看大图', exact: true }).click();
  const viewer = page.locator('.crossnote-viewer-viewport'), peer = viewer.getByRole('textbox', { name: '图中文字', exact: true });
  await peer.waitFor({ timeout: 30000 }); await peer.fill('second'); await peer.click();
  check('Clicking a synchronized input does not discard its unchanged peer', await input.count() === 1 && await peer.count() === 1 && await drafts() === 1);
  await viewer.click({ position: { x: 8, y: 8 } });
  check('Dismissing an unchanged shared draft removes both inputs while keeping the enlarged view open', await input.count() === 0 && await peer.count() === 0 && await drafts() === 0 && await viewer.count() === 1);
  await page.evaluate(() => app.plugins.plugins['diagram-ink'].viewer.close());
  await fresh(file, md);
  await canvas().locator('svg text').filter({ hasText: /^second$/ }).dblclick(); await input.waitFor();
  await page.evaluate(() => {
    const documents = app.plugins.plugins['diagram-ink'].editing.documents, writer = documents.writer.bind(documents);
    documents.writer = async (...args) => {
      await new Promise(resolve => window.resumeUnchangedCommit = resolve);
      documents.writer = writer; delete window.resumeUnchangedCommit;
      return writer(...args);
    };
  });
  await input.press('Meta+Enter'); await page.waitForFunction(() => typeof window.resumeUnchangedCommit === 'function');
  await canvas().click({ position: { x: 8, y: 8 } });
  check('An unchanged input being submitted cannot be dismissed by an outside click', await input.count() === 1 && await drafts() === 1 && await current() === md);
  await page.evaluate(() => window.resumeUnchangedCommit()); await input.waitFor({ state: 'detached', timeout: 30000 });
  check('Finishing the protected submission cleans its draft without changing the original source', await drafts() === 0 && await current() === md);
}

export async function runSequenceFragmentEditingTests(page, { fresh, canvas, check }) {
  const file = 'fixtures/sequence-fragments.md';
  const md = '# Fragments\n\n```plantuml\n@startuml\nalt#Gold #LightBlue 可用额度\nloop 重试\nA -> B: 申请\nend\nelse #pink 额度不足\nA -> B: 拒绝\nend\ngroup 校验 [二次校验]\nA -> B: 完成\nend\n@enduml\n```\n';
  for (const mode of ['Reading', 'Live Preview', 'Enlarged']) {
    await fresh(file, md);
    if (mode === 'Live Preview') await page.evaluate(async file => {
      const p = app.plugins.plugins['diagram-ink'], v = p.navigation.markdownViews().find(v => v.file?.path === file);
      await v.leaf.setViewState({ type: 'markdown', state: { file, mode: 'source', source: false } }); v.editor.setCursor({ line: 0, ch: 0 });
    }, file);
    if (mode === 'Enlarged') await canvas().locator('..').getByRole('button', { name: '查看大图', exact: true }).click();
    const surface = mode === 'Reading' ? canvas() : page.locator(mode === 'Live Preview' ? '.markdown-source-view .crossnote-canvas' : '.crossnote-viewer-viewport').first();
    const image = mode === 'Enlarged' ? surface.locator('.crossnote-viewer-stage') : surface;
    const input = surface.getByRole('textbox', { name: '图中文字', exact: true });
    let expected = md;
    for (const [shown, original, next] of [['[二次校验]', '二次校验', '复核'], ['校验', '校验', '核对'], ['[额度不足]', '额度不足', '额度未达标'], ['[重试]', '重试', '重新尝试'], ['[可用额度]', '可用额度', '额度充足']]) {
      const label = image.locator('svg text').filter({ hasText: new RegExp(`^${shown.replace(/[\[\]]/g, '\\$&')}$`) }).last();
      await label.dblclick(); await input.waitFor({ timeout: 30000 });
      check(`${mode}: ${shown} opens its source text without generated brackets`, await input.inputValue() === original);
      await input.fill(next); await input.press('Meta+Enter'); expected = expected.replace(original, next);
      await input.waitFor({ state: 'detached', timeout: 30000 });
      await image.locator('svg text').filter({ hasText: next }).waitFor({ timeout: 30000 });
      check(`${mode}: editing ${shown} changes only its text and preserves fragment syntax, nested blocks and colors`, await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text, file) === expected);
    }
    if (mode === 'Enlarged') await page.evaluate(() => app.plugins.plugins['diagram-ink'].viewer.close());
  }
  await fresh(file, md);
  await canvas().locator('svg text').filter({ hasText: /^alt$/ }).dblclick();
  await page.waitForFunction(file => {
    const v = app.plugins.plugins['diagram-ink'].editing.documents.current(file).view;
    return v?.getMode() === 'source' && v.editor.getLine(v.editor.getCursor().line) === 'alt#Gold #LightBlue 可用额度'
      && [...document.querySelectorAll('.notice')].some(el => /结构关键字/.test(el.textContent));
  }, file, { timeout: 30000 });
  check('A fragment structure keyword explains the restriction and navigates to its source statement', await page.evaluate(file => app.plugins.plugins['diagram-ink'].editing.documents.current(file).text, file) === md);
}

/** Runs only in the owned desktop fixture vault. */
export async function runSourceFallbackTests(page, { fresh, canvas, check }) {
  const inspect = () => page.evaluate(() => {
    const v = app.workspace.activeLeaf?.view, pos = v?.editor.getCursor();
    return { file: v?.file?.path, mode: v?.getMode(), pos, line: pos ? v.editor.getLine(pos.line) : '', notice: [...document.querySelectorAll('.notice')].map(e => e.textContent).join('\n') };
  });
  const doubleClick = async (text, file) => {
    await canvas().locator('svg text').filter({ hasText: new RegExp(`^${text}$`) }).last().dblclick();
    await page.waitForFunction(file => { const v = app.workspace.activeLeaf?.view; return v?.file?.path === file && v.getMode() === 'source' && v.editor.getCursor().line > 0; }, file, { timeout: 30000 });
  };
  // Hints come from the actual SVG, and the clicked duplicate must survive
  // reading/Live Preview navigation even when direct editing is unavailable.
  await fresh('fixtures/fallback-number.md', '# Number\n\n```plantuml\n@startuml\nautonumber\nA -> B: first\nA -> B: second\n@enduml\n```\n');
  await doubleClick('2', 'fixtures/fallback-number.md');
  let state = await inspect();
  check('Generated numbering jumps to its associated second message and labels the line as approximate', state.file === 'fixtures/fallback-number.md' && state.line === 'A -> B: second' && /可能的源码位置/.test(state.notice));

  // A macro expansion in an implicit wrapper supplies no literal source field.
  await fresh('fixtures/fallback-live.md', '# Live\n\n```plantuml\n!define MSG hello\nA -> B: MSG\n```\n');
  await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink'], v = p.navigation.markdownViews()[0]; await v.leaf.setViewState({ type: 'markdown', state: { file: v.file.path, mode: 'source', source: false } }); v.editor.setCursor({ line: 0, ch: 0 }); });
  const live = page.locator('.markdown-source-view .crossnote-canvas').first();
  await live.locator('svg text').filter({ hasText: /^hello$/ }).last().dblclick();
  await page.waitForFunction(() => app.workspace.activeLeaf?.view?.editor.getCursor().line === 4, null, { timeout: 30000 });
  state = await inspect();
  check('Live Preview macro fallback places the cursor inside the implicit diagram at its candidate statement', state.file === 'fixtures/fallback-live.md' && state.line === 'A -> B: MSG' && /可能的源码位置/.test(state.notice));

  const file = 'fixtures/stay-reading.md', md = '# Stay reading\n\n' + Array.from({ length: 20 }, (_, i) => `Paragraph ${i}.\n\n`).join('') + '```plantuml\n@startuml\nA -> B: hello\n@enduml\n```\n';
  await fresh(file, md);
  const label = canvas().locator('svg text').filter({ hasText: /^hello$/ });
  await label.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => ({ leaf: app.workspace.getMostRecentLeaf().id, scroll: document.querySelector('.markdown-preview-view').scrollTop }));
  await label.dblclick();
  const input = canvas().getByRole('textbox', { name: '图中文字', exact: true }); await input.waitFor({ timeout: 30000 });
  await input.fill('remain here'); await input.press('Meta+Enter');
  await canvas().locator('svg text').filter({ hasText: /^remain here$/ }).waitFor({ timeout: 30000 });
  const after = await page.evaluate(() => ({ leaf: app.workspace.getMostRecentLeaf().id, scroll: document.querySelector('.markdown-preview-view').scrollTop, mode: app.workspace.activeLeaf?.view?.getMode(), visibleSources: [...document.querySelectorAll('.markdown-source-view')].filter(e => e.getClientRects().length > 0).length }));
  check('Submitting below the fold keeps reading active at its scroll position without revealing a source pane', before.scroll > 100 && before.leaf === after.leaf && after.mode === 'preview' && Math.abs(before.scroll - after.scroll) < 10 && after.visibleSources === 0);
}
