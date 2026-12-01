import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkEditorResize, runSourceFallbackTests, runEditorDismissalTests, runSequenceFragmentEditingTests } from './text-editor-tests.mjs';

/** Runs against the owned, isolated desktop instance created by obsidian-test. */
export async function runInlineEditingTests(page, { directory, check, restart, results }) {
  const source = 'fixtures/inline.md';
  const original = '# Inline editing\n\n```plantuml\n@startuml\nparticipant "Customer" as A\nparticipant "Core" as B\nA -> B: hello\nA -> B: hello\n@enduml\n```\n\nIndependent paragraph.\n';
  const open = async (file = source, mode = 'preview') => {
    await page.evaluate(async ({ file, mode }) => {
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getFileByPath(file), { state: { mode } });
    }, { file, mode });
  };
  const canvas = () => page.locator('.markdown-preview-view .crossnote-canvas').first();
  const input = () => canvas().getByRole('textbox', { name: '图中文字', exact: true });
  const current = () => page.evaluate(source => app.plugins.plugins['diagram-ink'].editing.documents.current(source).text, source);
  const singleReading = async () => {
    await page.evaluate(source => { for (const leaf of app.workspace.getLeavesOfType('markdown')) if (leaf.view.getMode() === 'source' && leaf.view.file?.path === source) leaf.detach(); }, source);
    await open(); await ready();
  };
  const ready = async () => {
    await canvas().locator('svg').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.markdown-preview-view .crossnote-diagram')].some(e => e.dataset.crossnoteState === 'ready'), null, { timeout: 20000 });
  };
  const edit = async (label = 'hello', occurrence = 1) => {
    await ready();
    await canvas().locator('svg text').filter({ hasText: new RegExp(`^${label}$`) }).nth(occurrence).dblclick();
    await input().waitFor({ timeout: 30000 });
  };
  const fresh = async (file, md) => {
    await page.evaluate(async({file,md})=>{
      const p=app.plugins.plugins['diagram-ink'];
      // Flush the fixture's previous source revision before closing its tabs;
      // a deferred close-save must not overwrite the next test's reset file.
      await Promise.all(p.navigation.markdownViews().filter(v=>v.getMode()==='source').map(v=>v.save()));
      for(const v of p.navigation.markdownViews())v.leaf.detach();
      if(app.vault.getFileByPath(file))await app.vault.modify(app.vault.getFileByPath(file),md);else await app.vault.create(file,md);
      await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(file),{state:{mode:'preview'}});
    },{file,md});
    await page.waitForFunction(({file,md})=>app.plugins.plugins['diagram-ink'].editing.documents.current(file).text===md,{file,md},{timeout:20000});
    await ready();
  };
  await page.evaluate(async ({ source, original }) => {
    for (const leaf of app.workspace.getLeavesOfType('markdown')) leaf.detach();
    const p = app.plugins.plugins['diagram-ink'];
    p.settings.livePreview = true; p.settings.outline = false; p.settings.textSubmitKey = 'Mod-Enter'; p.settings.textNewlineKey = 'Enter';
    await p.saveSettings(false);
    if (app.vault.getFileByPath(source)) await app.vault.modify(app.vault.getFileByPath(source), original);
    else await app.vault.create(source, original);
  }, { source, original });
  await open();
  await ready();
  const openStarted = performance.now();
  await edit();
  const openMs = performance.now() - openStarted;
  check('Displayed sequence text opens within one second including the actual double-click gesture', openMs < 1000);
  check('Reading double-click text opens an in-place editor without enlargement', await input().inputValue() === 'hello' && await page.locator('.crossnote-viewer').count() === 0);
  const initialCaret = await input().evaluate(el => ({ focused: el.ownerDocument.activeElement === el, start: el.selectionStart, end: el.selectionEnd, length: el.value.length }));
  check('Opening the editor focuses a collapsed caret at the end of the complete label', initialCaret.focused && initialCaret.start === initialCaret.length && initialCaret.end === initialCaret.length);
  const resizedWidth = await checkEditorResize(page, { input: input(), check, label: 'Embedded editor' });
  await page.evaluate(() => app.plugins.plugins['diagram-ink'].editing.reposition(document.querySelector('.markdown-preview-view .crossnote-canvas')));
  check('Embedded editor retains its adjusted width during layout updates', Math.abs((await input().locator('..').boundingBox()).width - resizedWidth) < 1);
  const initialTheme = await page.evaluate(() => document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light');
  for (const theme of ['theme-dark', 'theme-light']) {
    await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    const caret = await input().evaluate(el => { const style = getComputedStyle(el); return { caret: style.caretColor, text: style.color, background: style.backgroundColor, cursor: style.cursor, focused: el.ownerDocument.activeElement === el }; });
    results.push({ editorCaret: { theme, ...caret } });
    check(`Inline text caret stays dark and visible on white with a text pointer in ${theme}`, caret.caret === 'rgb(32, 39, 53)' && caret.background === 'rgb(255, 255, 255)' && caret.cursor === 'text' && caret.focused);
  }
  await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, initialTheme);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.insertText('!');
  check('Arrow keys move the visible insertion point before typing without refocusing', await input().inputValue() === 'hell!o');
  await input().fill('hello'); await input().click({position:{x:3,y:10}}); await page.keyboard.insertText('^');
  check('Clicking text sets the insertion point instead of triggering a diagram gesture', await input().inputValue() === '^hello' && await page.locator('.crossnote-viewer').count() === 0);
  await input().fill('first\nsecond'); await page.keyboard.press('ArrowLeft'); await page.keyboard.insertText('!');
  check('Multiline labels type at the selected insertion point without changing source', await input().inputValue() === 'first\nsecon!d' && await current() === original);
  await input().fill('edited second');
  await page.locator('.markdown-preview-view h1').click();
  check('Outside click retains the inline draft and input', await input().inputValue() === 'edited second');
  await canvas().click({position:{x:8,y:8}});await page.waitForTimeout(1000);
  check('A canvas click during editing keeps the draft and never enlarges',await input().inputValue()==='edited second'&&await page.locator('.crossnote-viewer').count()===0);
  const submitStarted = performance.now();
  await input().press('Meta+Enter');
  await page.waitForFunction(source => app.plugins.plugins['diagram-ink'].editing.documents.current(source).text.includes('A -> B: edited second'), source, { timeout: 30000 });
  const submitMs = performance.now() - submitStarted;
  results.push({ textEditingPerformance: { openMs, submitMs, scope:'actual desktop gesture through editor mount / source commit; initial diagram display excluded' } });
  check('Sequence text submission commits within one second', submitMs < 1000);
  check('Submission changes only the selected duplicate and preserves participant aliases', (await current()) === original.replace('A -> B: hello\n@enduml', 'A -> B: edited second\n@enduml'));
  check('Submission clears only the completed draft', await page.evaluate(() => app.plugins.plugins['diagram-ink'].editing.drafts.all().length === 0));
  results.push({ postSubmitFocus: await page.evaluate(() => ({ active: app.workspace.activeLeaf?.view?.getMode(), recent: app.workspace.getMostRecentLeaf()?.view?.getViewType(), panes: app.plugins.plugins['diagram-ink'].navigation.markdownViews().map(v => ({ mode: v.getMode(), shown: v.containerEl.getClientRects().length > 0 })) })) });
  check('Successful embedded submission keeps the reading tab active and its editor visible', await canvas().isVisible() && await page.evaluate(() => app.workspace.activeLeaf?.view?.getMode() === 'preview'));
  await page.evaluate(() => app.workspace.getLeavesOfType('markdown').find(l=>l.view.getMode()==='source').view.editor.undo());
  check('One native undo restores the entire original text', await current() === original);
  await page.evaluate(() => app.workspace.getLeavesOfType('markdown').find(l=>l.view.getMode()==='source').view.editor.redo());
  check('One native redo restores the submitted edit', (await current()).includes('edited second'));
  // Return to one reading pane so the remaining checks use actual DOM gestures.
  await page.evaluate(source => { for (const leaf of app.workspace.getLeavesOfType('markdown')) if (leaf.view.getMode() === 'source' && leaf.view.file?.path === source) leaf.detach(); }, source);
  await open(); await edit('hello', 0);
  await input().fill('survive restart');
  await page.evaluate(async()=>{const p=app.plugins.plugins['diagram-ink'];p.settings.outline=true;p.settings.outlineOpen=true;await p.saveSettings(false);});
  check('The in-place editor stays visible above the floating outline and within its diagram',await input().evaluate(el=>{const b=el.getBoundingClientRect(),block=el.closest('.crossnote-diagram').getBoundingClientRect();return document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)===el&&b.bottom<=block.bottom;}));
  await page.screenshot({ path: path.join(directory, 'inline-editing.png') });
  await page.evaluate(async()=>{const p=app.plugins.plugins['diagram-ink'];p.settings.outline=false;await p.saveSettings(false);});
  await page.evaluate(async () => { const p = app.plugins.plugins['diagram-ink']; p.settings.textSubmitKey = 'Shift-Enter'; p.settings.textNewlineKey = 'Mod-Enter'; await p.saveSettings(false); });
  page = await restart();
  await open(); await ready(); await input().waitFor({ timeout: 30000 });
  check('Actual Obsidian process exit and restart restores draft and custom keys', await input().inputValue() === 'survive restart' && await page.evaluate(() => { const s=app.plugins.plugins['diagram-ink'].settings; return s.textSubmitKey==='Shift-Enter' && s.textNewlineKey==='Mod-Enter'; }));
  await page.locator('.markdown-preview-view h1').click();
  check('A draft restored after a full app restart remains modified and survives an outside click', await input().inputValue() === 'survive restart');
  check('Restart never automatically submits an unfinished draft', !(await current()).includes('survive restart'));
  await input().press('Escape');
  check('Explicit cancel removes the restored draft', await page.evaluate(() => app.plugins.plugins['diagram-ink'].editing.drafts.all().length === 0));

  await edit('hello',0); await input().fill('custom');
  await input().press('Enter');
  check('Unassigned Enter does not submit or insert a newline', await input().inputValue()==='custom');
  await input().press('Meta+Enter');
  check('Custom newline key inserts a newline', await input().inputValue()==='custom\n');
  await input().fill('composition draft');
  await input().evaluate(el=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'字'}));el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',shiftKey:true,isComposing:true}));el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'字'}));});
  check('IME composition never submits the custom submit key',!(await current()).includes('composition draft') && await input().count()===1);
  await input().fill('custom submitted'); await input().press('Shift+Enter');
  await page.waitForFunction(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).text.includes('A -> B: custom submitted'),source,{timeout:30000});
  check('Custom submit key commits the draft',true);
  await singleReading();
  await page.evaluate(async()=>{const p=app.plugins.plugins['diagram-ink'];p.settings.textSubmitKey='Mod-Enter';p.settings.textNewlineKey='Enter';await p.saveSettings(false);});

  // Current unsaved contents remain authoritative when another pane edits them.
  await edit('edited second',0); await input().fill('merged draft');
  await page.evaluate(async source=>{const p=app.plugins.plugins['diagram-ink'];const d=p.editing.drafts.all(source)[0];const v=await p.editing.documents.writer(d.baseline);v.editor.setValue(v.editor.getValue().replace('Independent paragraph.','UNSAVED independent paragraph.'));},source);
  await input().press('Meta+Enter');
  await page.waitForFunction(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).text.includes('A -> B: merged draft'),source,{timeout:30000});
  check('Submission merges independent unsaved changes from a source pane',(await current()).includes('UNSAVED independent paragraph.'));
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.undo(),source);
  check('Undo isolates the diagram submission from the independent unsaved edit',(await current()).includes('A -> B: edited second')&&(await current()).includes('UNSAVED independent paragraph.'));
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.redo(),source);
  await singleReading();
  await edit('merged draft',0); await input().fill('conflicting draft');
  await page.evaluate(async source=>{const p=app.plugins.plugins['diagram-ink'];const d=p.editing.drafts.all(source)[0];const v=await p.editing.documents.writer(d.baseline);v.editor.setValue(v.editor.getValue().replace('A -> B: merged draft','A -> B: someone else'));},source);
  // Rerender may remove the now-conflicting overlay; submission still uses the
  // persisted draft and must fail closed against the new unsaved document.
  await page.evaluate(async source=>{const e=app.plugins.plugins['diagram-ink'].editing;const d=e.drafts.all(source)[0];const state=[...e.surfaces].find(s=>s.surface.baseline.source===source);await e.submit(d.id,state);},source);
  check('A target conflict preserves the current source and unfinished draft',(await current()).includes('someone else') && !(await current()).includes('conflicting draft') && await page.evaluate(()=>app.plugins.plugins['diagram-ink'].editing.drafts.all().some(d=>d.value==='conflicting draft')));
  check('Conflict explains the reason and jumps to the likely changed statement',await page.evaluate(source=>{const v=app.plugins.plugins['diagram-ink'].editing.documents.current(source).view;return [...document.querySelectorAll('.notice')].some(e=>/草稿已保留/.test(e.textContent)&&/可能的源码位置/.test(e.textContent)) && v.editor.getLine(v.editor.getCursor().line)==='A -> B: someone else';},source));
  await page.evaluate(()=>{const e=app.plugins.plugins['diagram-ink'].editing;for(const d of e.drafts.all())e.cancel(d.id);});
  await singleReading();

  await edit('someone else',0); await input().fill('do not export draft');
  const staticState = await page.evaluate(async source=>{const p=app.plugins.plugins['diagram-ink'],v=p.navigation.markdownViews().find(v=>v.file?.path===source && v.getMode()==='preview');const html=await p.snapshot(v);const svg=v.contentEl.querySelector('.crossnote-canvas').shadowRoot.querySelector('svg').outerHTML;return {clean:!html.includes('do not export draft')&&!html.includes('crossnote-label-editor')&&!html.includes('<textarea'),source:html.includes('someone else'),svgClean:!svg.includes('do not export draft')};},source);
  check('Static export and copied SVG exclude inputs and unfinished text',staticState.clean&&staticState.source&&staticState.svgClean);
  const pdf=await page.evaluate(async source=>{const p=app.plugins.plugins['diagram-ink'],v=p.navigation.markdownViews().find(v=>v.file?.path===source&&v.getMode()==='preview');return p.exportNote(v,'pdf',p.absolute('.obsidian/inline-draft.pdf'));},source);
  const pdfText=(await promisify(execFile)('pdftotext',[pdf,'-'])).stdout;
  check('Actual PDF includes committed diagram text and excludes the open draft',pdfText.includes('someone else')&&!pdfText.includes('do not export draft')&&!pdfText.includes('提交'));
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.previewMode.rerender(true),source);
  await input().waitFor({timeout:30000});
  check('Rerender restores the draft without submitting it',await input().inputValue()==='do not export draft');
  await open('fixtures/linked.md'); await open(); await input().waitFor({timeout:30000});
  check('Switching notes restores the unfinished in-place draft',await input().inputValue()==='do not export draft');
  await page.evaluate(async()=>{await app.plugins.disablePlugin('diagram-ink');await app.plugins.enablePlugin('diagram-ink');});
  await input().waitFor({timeout:30000});
  check('Plugin reload restores the independent draft store',await input().inputValue()==='do not export draft');
  await input().press('Escape');

  // Validate gestures and editing inside the real Live Preview widget.
  await open(source,'source');
  await page.evaluate(source=>{const v=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===source).view;v.editor.setCursor({line:0,ch:0});},source);
  const live=page.locator('.markdown-source-view .crossnote-canvas').first();
  await live.locator('svg').waitFor({timeout:20000});
  const selection=await page.evaluate(source=>JSON.stringify(app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.listSelections()),source);
  await live.dblclick({position:{x:8,y:8}}); await page.waitForTimeout(700);
  check('Live Preview non-text double-click preserves selection and opens nothing',await page.locator('.crossnote-viewer').count()===0&&await live.count()===1&&selection===await page.evaluate(source=>JSON.stringify(app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.listSelections()),source));
  await live.locator('svg text').filter({hasText:/^someone else$/}).dblclick();
  const liveInput=live.getByRole('textbox',{name:'图中文字',exact:true});await liveInput.waitFor({timeout:30000});
  check('Live Preview focuses a visible dark caret at the label end', await liveInput.evaluate(el => el.ownerDocument.activeElement === el && getComputedStyle(el).caretColor === 'rgb(32, 39, 53)' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length));
  await liveInput.fill('live edited');await liveInput.press('Meta+Enter');
  await page.waitForFunction(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).text.includes('A -> B: live edited'),source,{timeout:30000});
  check('Live Preview edits text in place and commits to its current editor',true);
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.setCursor({line:0,ch:0}),source);
  await live.locator('svg text').filter({hasText:/^live edited$/}).waitFor({timeout:20000});
  await page.waitForFunction(()=>document.querySelector('.markdown-source-view .crossnote-diagram')?.dataset.crossnoteState==='ready',null,{timeout:20000});
  await live.locator('svg text').filter({hasText:/^live edited$/}).dblclick();await liveInput.waitFor({timeout:30000});await liveInput.fill('selection draft');
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.setCursor({line:4,ch:0}),source);
  await live.waitFor({state:'detached'});
  await page.evaluate(source=>app.plugins.plugins['diagram-ink'].editing.documents.current(source).view.editor.setCursor({line:0,ch:0}),source);
  await liveInput.waitFor({timeout:30000});
  check('Selection-driven Live Preview widget destruction restores its draft',await liveInput.inputValue()==='selection draft');
  await liveInput.press('Escape');
  await page.waitForFunction(()=>document.querySelector('.markdown-source-view .crossnote-diagram')?.dataset.crossnoteState==='ready',null,{timeout:20000});
  await live.click({position:{x:8,y:8}});await page.locator('.crossnote-viewer').waitFor({timeout:5000});await page.keyboard.press('Escape');
  check('Single-click enlargement remains available after text editing',true);

  const macro='fixtures/edit-macro.md';
  await fresh(macro,'```plantuml\n@startuml\n!define MSG hello\nA -> B: MSG\n@enduml\n```\n');
  await canvas().locator('svg text').filter({hasText:/^hello$/}).dblclick();
  await page.waitForFunction(()=>[...document.querySelectorAll('.notice')].some(e=>/独立来源/.test(e.textContent)),null,{timeout:30000});
  check('Macro-produced text explains the source limitation and navigates to its candidate statement',await input().count()===0 && await page.evaluate(file=>{const v=app.plugins.plugins['diagram-ink'].editing.documents.current(file).view;return v.getMode()==='source'&&v.editor.getLine(v.editor.getCursor().line)==='A -> B: MSG'&&[...document.querySelectorAll('.notice')].some(e=>/可能的源码位置/.test(e.textContent));},macro));

  const edge='fixtures/edit-window.md',edgeMd='# Window\n\n```plantuml\n@startuml\nA -> B: hello\n@enduml\n```\n\nOutside.\n';
  await fresh(edge,edgeMd); await edit('hello',0);await input().fill('race draft');
  await page.evaluate(async file=>{
    const p=app.plugins.plugins['diagram-ink'],d=p.editing.drafts.all(file)[0];await p.editing.documents.writer(d.baseline);
    const original=p.editing.documents.commit.bind(p.editing.documents);
    p.editing.documents.commit=(...args)=>{p.editing.documents.commit=original;args[4].editor.setValue(args[4].editor.getValue()+'\nConcurrent arrival.');return original(...args);};
  },edge);
  await input().press('Meta+Enter');
  await page.waitForFunction(()=>[...document.querySelectorAll('.notice')].some(e=>/检查后源码又发生变化/.test(e.textContent)),null,{timeout:30000});
  check('A check-to-commit race refuses the stale write and preserves both incoming text and draft',await page.evaluate(file=>{const e=app.plugins.plugins['diagram-ink'].editing,t=e.documents.current(file).text;return t.includes('Concurrent arrival.')&&!t.includes('race draft')&&e.drafts.all(file)[0]?.value==='race draft';},edge));
  await page.waitForFunction(()=>app.plugins.plugins['diagram-ink'].editing.commits.size===0);
  await page.evaluate(()=>{const e=app.plugins.plugins['diagram-ink'].editing;for(const d of e.drafts.all())e.cancel(d.id);});

  await fresh(edge,edgeMd);
  const popupPromise=page.context().waitForEvent('page',{timeout:15000});
  await page.evaluate(async file=>{const leaf=app.workspace.openPopoutLeaf({width:720,height:600});await leaf.openFile(app.vault.getFileByPath(file),{state:{mode:'source',source:true}});},edge);
  const popup=await popupPromise;popup.on('pageerror',error=>results.push({pageError:error.message}));
  await page.waitForFunction(file=>app.plugins.plugins['diagram-ink'].navigation.markdownViews().some(v=>v.file?.path===file&&v.getMode()==='source'&&v.contentEl.ownerDocument!==document),edge,{timeout:15000});
  await page.evaluate(file=>{const e=app.plugins.plugins['diagram-ink'].editing;const v=e.documents.current(file).view;v.editor.setValue(v.editor.getValue().replace('Outside.','Floating unsaved.'));},edge);
  await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await edit('hello',0);await input().fill('floating edited');await input().press('Meta+Enter');
  await page.waitForFunction(file=>app.plugins.plugins['diagram-ink'].editing.documents.current(file).text.includes('A -> B: floating edited'),edge,{timeout:30000});
  check('A real floating-window source editor receives the text change and retains its unsaved independent change',await page.evaluate(file=>app.plugins.plugins['diagram-ink'].editing.documents.current(file).text.includes('Floating unsaved.'),edge));
  await page.evaluate(async file=>{
    const leaf=app.workspace.getLeaf('split');await leaf.openFile(app.vault.getFileByPath(file),{state:{mode:'source',source:true}});
    const p=app.plugins.plugins['diagram-ink'],views=p.navigation.markdownViews().filter(v=>v.file?.path===file&&v.getMode()==='source'),v=views[0],read=v.getViewData;
    v.getViewData=()=>read.call(v)+'\nSIMULATED DIVERGENT SNAPSHOT';
    try {p.editing.documents.current(file);window.divergenceRejected=false;} catch(e){window.divergenceRejected=/内容不一致/.test(e.message);} finally {v.getViewData=read;}
  },edge);
  check('Divergent same-file view snapshots are rejected instead of choosing a writer',await page.evaluate(()=>window.divergenceRejected));
  const popupClosed=popup.waitForEvent('close',{timeout:15000});
  await page.evaluate(()=>{const p=app.plugins.plugins['diagram-ink'],views=p.navigation.markdownViews(),main=views.find(v=>v.contentEl.ownerDocument===document);if(main)app.workspace.setActiveLeaf(main.leaf,{focus:true});for(const v of views)if(v.contentEl.ownerDocument!==document)v.leaf.detach();});
  await popupClosed;
  await page.waitForFunction(()=>!app.plugins.plugins['diagram-ink'].navigation.markdownViews().some(v=>v.contentEl.ownerDocument!==document));

  await fresh(edge,edgeMd);await edit('hello',0);
  await input().fill('');
  await Promise.all([
    input().pressSequentially('rapid draft 0123456789',{delay:3}),
    page.evaluate(async()=>{const p=app.plugins.plugins['diagram-ink'];for(let i=0;i<5;i++){p.settings.overviewSize=220+i;await p.saveSettings(false);}}),
  ]);
  check('Rapid input interleaved with settings writes preserves the final independent draft',await input().inputValue()==='rapid draft 0123456789'&&await page.evaluate(file=>app.plugins.plugins['diagram-ink'].editing.drafts.all(file)[0].value==='rapid draft 0123456789',edge));
  await input().press('Escape');

  const rich='fixtures/edit-rich.md';
  await fresh(rich,'> ```plantuml\n> @startuml\n> participant "**hello**\\nworld" as A\n> A -> B: message\n> @enduml\n> ```\n');
  await edit('hello',0);
  check('A rich text fragment opens the complete multiline display field',await input().inputValue()==='hello\nworld');
  await input().fill('HELLO\nworld');await input().press('Meta+Enter');
  await page.waitForFunction(file=>app.plugins.plugins['diagram-ink'].editing.documents.current(file).text.includes('**HELLO**'),rich,{timeout:30000});
  check('Rich multiline edit retains formatting, aliases and Markdown quote prefixes',await page.evaluate(file=>app.plugins.plugins['diagram-ink'].editing.documents.current(file).text==='> ```plantuml\n> @startuml\n> participant "**HELLO**\\nworld" as A\n> A -> B: message\n> @enduml\n> ```\n',rich));

  const { runViewerEditingTests } = await import('./viewer-editing-tests.mjs');
  await runViewerEditingTests(page, { fresh, canvas, check, directory });
  await runSourceFallbackTests(page, { fresh, canvas, check });
  await runEditorDismissalTests(page, { fresh, canvas, check });
  await runSequenceFragmentEditingTests(page, { fresh, canvas, check });

  // Every family uses real double-click/input/submit in both desktop surfaces.
  const fixtures=JSON.parse(await readFile(new URL('../tests/fixtures/diagram-text.json',import.meta.url),'utf8'));
  for (const [name,code] of Object.entries(fixtures)) {
    const filename=`fixtures/edit-${name}.md`,md='```plantuml\n'+code+'\n```\n';
    await page.evaluate(async({filename,md})=>{for(const leaf of app.workspace.getLeavesOfType('markdown'))leaf.detach();await app.vault.create(filename,md);await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(filename),{state:{mode:'preview'}});},{filename,md});
    await ready();const labels=canvas().locator('svg text').filter({hasText:/^hello$/});await labels.last().dblclick();
    if (name === 'flow') {
      await page.waitForFunction(filename => app.workspace.getLeavesOfType('markdown').some(l => l.view.file?.path === filename && l.view.getMode() === 'source'), filename);
      check('Native special @startflow keeps the rendered diagram and navigates safely without an unverified editor', await input().count() === 0 && await page.evaluate(({ filename, md }) => app.plugins.plugins['diagram-ink'].editing.documents.current(filename).text === md, { filename, md }));
      continue;
    }
    await input().waitFor({timeout:30000});
    const range=await page.evaluate(filename=>{const d=app.plugins.plugins['diagram-ink'].editing.drafts.all(filename)[0];return {from:d.target.from,to:d.target.to};},filename);
    const expected='```plantuml\n'+code.slice(0,range.from)+'changed'+code.slice(range.to)+'\n```\n';
    await input().fill('changed');await input().press('Meta+Enter');
    await page.waitForFunction(filename=>app.plugins.plugins['diagram-ink'].editing.documents.current(filename).text.includes('changed'),filename,{timeout:30000});
    check(`Diagram family ${name}: in-place input commits an isolated text change`,await page.evaluate(({filename,expected})=>{const e=app.plugins.plugins['diagram-ink'].editing;return e.drafts.all(filename).length===0&&e.documents.current(filename).text===expected;},{filename,expected}));
    await canvas().locator('svg text').filter({hasText:/^changed$/}).last().waitFor({timeout:20000});
    await canvas().locator('..').getByRole('button',{name:'查看大图',exact:true}).click();
    const viewport=page.locator('.crossnote-viewer-viewport'),stage=viewport.locator('.crossnote-viewer-stage'),enlargedInput=viewport.getByRole('textbox',{name:'图中文字',exact:true});
    await stage.locator('svg text').filter({hasText:/^changed$/}).last().dblclick();await enlargedInput.waitFor({timeout:30000});
    await enlargedInput.fill('enlarged');await enlargedInput.press('Meta+Enter');
    await stage.locator('svg text').filter({hasText:/^enlarged$/}).last().waitFor({timeout:30000});
    check(`Diagram family ${name}: enlarged input commits an isolated change and refreshes its snapshot`,await page.evaluate(({filename,expected})=>{const e=app.plugins.plugins['diagram-ink'].editing;return e.drafts.all(filename).length===0&&e.documents.current(filename).text===expected.replace('changed','enlarged');},{filename,expected}));
    await page.keyboard.press('Escape');await viewport.waitFor({state:'detached'});
  }
  return page;
}
