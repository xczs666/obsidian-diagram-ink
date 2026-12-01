import { Component, FileSystemAdapter, MarkdownRenderer, type App, type MarkdownView } from 'obsidian';
import { dataUrl, inlineCss, localPath } from './resources';
import { abortable, errorMessage } from './source';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { namespaceSvg } from './svg';
import { cleanShareMetadata } from './sharing';
import { mountNoteStyles, noteStyles } from './stylesheets';

const STYLE_PROPERTIES = ['color','background-color','font-family','font-size','font-style','font-weight','line-height','letter-spacing','text-align','text-decoration','text-transform','white-space','word-break','overflow-wrap','display','flex-direction','flex-wrap','align-items','justify-content','gap','grid-template-columns','list-style-type','list-style-position','vertical-align','border-collapse','border-spacing','border-top','border-right','border-bottom','border-left','border-radius','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left'];
export interface SnapshotOptions { app: App; view: MarkdownView; timeoutMs: number; signal?: AbortSignal }
export async function waitForSnapshot(host: HTMLElement, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '', stableSince = Date.now();
  const sleep = () => new Promise(r => setTimeout(r, 90));
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Export cancelled');
    const error = host.querySelector<HTMLElement>('[data-crossnote-state="error"],[data-crossnote-resource-error]');
    if (error) throw new Error(error.dataset.crossnoteError ?? error.dataset.crossnoteResourceError ?? 'Diagram rendering failed');
    const dvError = [...host.querySelectorAll('.dataview-error')].find(el => !/^Loading\s*$/i.test(el.textContent?.trim() ?? ''));
    if (dvError) throw new Error(`Dataview query failed: ${dvError.textContent}`);
    const unresolved = host.querySelector('code.language-tasks,code.language-dataview,code.language-dataviewjs');
    if (unresolved) throw new Error('A Tasks/Dataview processor is unavailable. Enable the corresponding plugin before exporting.');
    const tasks = [...host.querySelectorAll('.block-language-tasks')];
    const dv = [...host.querySelectorAll('.block-language-dataview')];
    for (const el of host.querySelectorAll('[class*="block-language-"]')) {
      const language = [...el.classList].find(c => c.startsWith('block-language-'))?.slice(15);
      if (language && !['tasks','dataview','mermaid','plantuml','puml','uml'].includes(language)) throw new Error(`Cannot confirm completion of dynamic block: ${language}. No partial snapshot was exported.`);
    }
    const taskError = tasks.flatMap(el => [...el.querySelectorAll('pre')]).find(el => /^Tasks query:/i.test(el.textContent ?? ''));
    if (taskError) throw new Error(taskError.textContent ?? 'Tasks query failed');
    const busy = host.querySelector('[data-crossnote-state="pending"],[data-crossnote-resource-state="pending"],[aria-busy="true"],.is-loading,.dataview-error') || tasks.some(el => {
      const count = el.querySelector('.task-count');
      const items = el.querySelectorAll('.plugin-tasks-list-item');
      // An empty UL can precede asynchronous item rendering. A completed zero-result
      // query has its task-count marker; a hidden-count empty result is unprovable.
      return !count && !items.length || !!count && /^\s*[1-9]/.test(count.textContent ?? '') && !items.length;
    }) || dv.some(el => !el.querySelector('.dataview')) || host.querySelector('.internal-embed:not(.is-loaded):not(.image-embed):not(.media-embed)');
    const state = host.innerHTML;
    if (state !== last) { last = state; stableSince = Date.now(); }
    if (!busy && Date.now() - stableSince >= 750) {
      await abortable(Promise.all([...host.querySelectorAll('img')].map(img => img.decode().catch(() => { throw new Error(`Image not ready: ${img.dataset.crossnoteResource ?? img.src.slice(0, 160)}`); }))), signal);
      await abortable(document.fonts.ready, signal);
      return;
    }
    await sleep();
  }
  const pending = [...host.querySelectorAll('[data-crossnote-state="pending"],.block-language-tasks,.block-language-dataview,.dataview-error,.internal-embed:not(.is-loaded)')].map(el => el.className).join(', ');
  throw new Error(`Static snapshot did not become ready within ${timeoutMs} ms${pending ? `: ${pending}` : ''}. No file was exported.`);
}

async function fontCss(usedFonts: Set<string>, signal: AbortSignal): Promise<string> {
  const fonts: string[] = [];
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList; try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of [...rules]) if (rule.type === CSSRule.FONT_FACE_RULE) {
      const family = (rule as CSSFontFaceRule).style.fontFamily.replace(/["']/g, '').toLowerCase();
      if (![...usedFonts].some(value => value.includes(family))) continue;
      let css = rule.cssText;
      for (const match of [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)]) {
        const url = new URL(match[1], sheet.href ?? document.baseURI).href;
        const response = await fetch(url, { signal }); if (!response.ok) throw new Error(`Font HTTP ${response.status}: ${url}`);
        const bytes = Buffer.from(await response.arrayBuffer()); css = css.replace(match[0], `url("data:${response.headers.get('content-type') ?? 'font/woff2'};base64,${bytes.toString('base64')}")`);
      }
      if (css) fonts.push(css);
    }
  }
  return fonts.join('\n');
}

export async function collectSnapshot(options: SnapshotOptions): Promise<string> {
  const { app, view, timeoutMs, signal } = options;
  const source = view.file?.path; if (!source) throw new Error('Open a Markdown note before exporting');
  const text = view.getViewData();
  const directory = path.dirname((app.vault.adapter as FileSystemAdapter).getFullPath(source));
  if (/^\s*`{3,}dataviewjs\b/m.test(text)) throw new Error('Static export cannot confirm completion of arbitrary dataviewjs. Use a declarative Dataview query for an exportable snapshot.');
  const component = new Component(); component.load();
  const host = document.body.createDiv({ cls: 'crossnote-export-host markdown-reading-view' });
  const content = host.createDiv({ cls: 'markdown-preview-view markdown-rendered' });
  const sizer = content.createDiv('markdown-preview-sizer markdown-preview-section');
  const bodyStyle = getComputedStyle(view.contentEl);
  host.style.background = bodyStyle.getPropertyValue('--background-primary');
  const controller = new AbortController();
  const releaseStyles: (() => void)[] = [];
  const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
  const deadline = setTimeout(abort, timeoutMs);
  if (signal?.aborted) abort();
  try {
    await abortable(MarkdownRenderer.render(app, text, sizer, source, component), controller.signal);
    for (const match of text.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
      const file = localPath(match[1], directory); if (!file) continue;
      releaseStyles.push(await mountNoteStyles(sizer, await inlineCss(await readFile(file, 'utf8'), path.dirname(file)), controller.signal));
    }
    await waitForSnapshot(sizer, timeoutMs, controller.signal);
    if (view.getViewData() !== text) throw new Error('The note changed while collecting the snapshot. Please export again.');
    const contentCss = noteStyles(sizer);
    const clone = sizer.cloneNode(true) as HTMLElement;
    const originalNodes = [sizer, ...sizer.querySelectorAll<HTMLElement>('*')];
    const clonedNodes = [clone, ...clone.querySelectorAll<HTMLElement>('*')];
    const usedFonts = new Set<string>();
    for (let i = 0; i < originalNodes.length; i++) {
      const original = originalNodes[i], copied = clonedNodes[i];
      if (original.namespaceURI === 'http://www.w3.org/2000/svg') continue;
      const computed = getComputedStyle(original);
      usedFonts.add(computed.fontFamily.toLowerCase());
      for (const name of STYLE_PROPERTIES) copied.style.setProperty(name, computed.getPropertyValue(name));
      const diagram = original.shadowRoot?.querySelector('svg');
      if (diagram) {
        for (const text of diagram.querySelectorAll('text,tspan')) usedFonts.add(getComputedStyle(text).fontFamily.toLowerCase());
        copied.append(namespaceSvg(diagram.cloneNode(true) as SVGSVGElement));
      }
      if (copied instanceof HTMLInputElement) { copied.disabled = true; if ((original as HTMLInputElement).checked) copied.setAttribute('checked', ''); }
      if (copied instanceof HTMLDetailsElement) copied.open = true;
    }
    clone.querySelectorAll('.crossnote-label-editor,.crossnote-tools,.crossnote-outline,.edit-block-button,.tasks-edit,.tasks-postpone,.plugin-tasks-toolbar,.metadata-container,script,iframe,object,embed').forEach(el => el.remove());
    for (const el of [clone, ...clone.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) if (/^on/i.test(attr.name) || attr.name === 'contenteditable' || (/^(?:href|xlink:href)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
    }
    for (const button of clone.querySelectorAll('button')) { const span = document.createElement('span'); span.textContent = button.textContent; button.replaceWith(span); }
    for (const heading of clone.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) heading.id ||= heading.dataset.heading ?? heading.textContent ?? '';
    for (const img of clone.querySelectorAll('img')) {
      img.removeAttribute('srcset'); img.loading = 'eager';
      const file = localPath(img.src, '/');
      if (file) img.src = await dataUrl(file);
      else if (/^https?:/.test(img.src)) { const response = await fetch(img.src, { signal: controller.signal }); if (!response.ok) throw new Error(`Image HTTP ${response.status}: ${img.src}`); img.src = `data:${response.headers.get('content-type') ?? 'application/octet-stream'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`; }
      else if (img.src.startsWith('blob:')) { const response = await fetch(img.src); img.src = `data:${response.headers.get('content-type') ?? 'application/octet-stream'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`; }
    }
    for (const image of clone.querySelectorAll('svg image')) {
      const value = image.getAttribute('href') ?? image.getAttribute('xlink:href') ?? '';
      const file = localPath(value, directory);
      let data: string | undefined;
      if (file) data = await dataUrl(file);
      else if (/^(?:https?:|blob:)/.test(value)) { const response = await fetch(value, { signal: controller.signal }); if (!response.ok) throw new Error(`SVG image HTTP ${response.status}: ${value}`); data = `data:${response.headers.get('content-type') ?? 'application/octet-stream'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`; }
      if (data) { image.removeAttribute('xlink:href'); image.setAttribute('href', data); }
    }
    for (const style of clone.querySelectorAll('style')) style.textContent = await inlineCss(style.textContent ?? '', directory);
    for (const link of clone.querySelectorAll('a.internal-link')) { const target = link.getAttribute('data-href') ?? link.getAttribute('href') ?? ''; link.setAttribute('href', target.startsWith('#') ? target : `obsidian://open?vault=${encodeURIComponent(app.vault.getName())}&file=${encodeURIComponent(target)}`); }
    const fonts = await fontCss(usedFonts, controller.signal);
    cleanShareMetadata(clone);
    if (controller.signal.aborted) throw new Error('Snapshot collection exceeded its timeout');
    const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const title = escape(view.file!.basename);
    return `<!doctype html><html lang="zh-CN" data-crossnote-snapshot="ready"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline';"><title>${title}</title><style>${`${fonts}\n${contentCss}`.replace(/<\/style/gi, '<\\/style')}\nhtml,body{margin:0;padding:0;background:${bodyStyle.getPropertyValue('--background-primary')};color:${bodyStyle.getPropertyValue('--text-normal')};font-family:${bodyStyle.fontFamily}}body{padding:32px;max-width:960px;margin:auto}.markdown-preview-sizer{max-width:none!important;min-height:0!important;padding:0!important;margin:0!important}.crossnote-canvas{background:#fff;color-scheme:light}.crossnote-canvas>svg,img{max-width:100%!important;height:auto!important}pre{overflow-wrap:anywhere;white-space:pre-wrap}table{max-width:100%}input{pointer-events:none}.crossnote-outline,.crossnote-tools{display:none!important}@page{size:A4;margin:12mm}@media print{body{padding:0;max-width:none}h1,h2,h3{break-after:avoid}svg,img,tr{break-inside:avoid}.crossnote-diagram{break-inside:auto}a{color:inherit;text-decoration:none}}</style></head><body class="${document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light'}"><main>${clone.outerHTML}</main></body></html>`;
  } catch (error) { throw new Error(`Export failed: ${errorMessage(error)}`); }
  finally { clearTimeout(deadline); signal?.removeEventListener('abort', abort); for (const release of releaseStyles) release(); component.unload(); host.remove(); }
}
