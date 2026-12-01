import { MarkdownRenderChild, requestUrl, type MarkdownPostProcessorContext } from 'obsidian';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResourceWatcher } from './runtime';
import { errorMessage } from './source';
import { mountNoteStyles } from './stylesheets';

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.css': 'text/css' };
export function localPath(url: string, directory: string): string | undefined {
  if (!url || /^(?:data:|blob:|https?:|#)/i.test(url)) return;
  if (url.startsWith('file:')) return fileURLToPath(new URL(url));
  if (/^app:/.test(url)) return decodeURIComponent(new URL(url).pathname);
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return;
  return path.resolve(directory, decodeURIComponent(url.split(/[?#]/)[0]));
}
export async function dataUrl(filename: string): Promise<string> { return `data:${MIME[path.extname(filename).toLowerCase()] ?? 'application/octet-stream'};base64,${(await readFile(filename)).toString('base64')}`; }
export async function inlineCss(css: string, directory: string, dependencies = new Set<string>(), stack = new Set<string>()): Promise<string> {
  const imports = [...css.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*([^;]*);/gi)];
  for (const match of imports) {
    const remote = /^https?:/i.test(match[1]) ? match[1] : /^https?:/i.test(directory) ? new URL(match[1], directory).href : undefined;
    if (remote) {
      if (stack.has(remote)) throw new Error(`Circular CSS import: ${remote}`);
      const next = new Set(stack); next.add(remote);
      const content = await inlineCss((await requestUrl(remote)).text, remote, dependencies, next);
      css = css.replace(match[0], match[2].trim() ? `@media ${match[2]}{${content}}` : content);
      continue;
    }
    const file = localPath(match[1], directory); if (!file) continue;
    dependencies.add(file); if (stack.has(file)) throw new Error(`Circular CSS import: ${file}`);
    const next = new Set(stack); next.add(file);
    const content = await inlineCss(await readFile(file, 'utf8'), path.dirname(file), dependencies, next);
    css = css.replace(match[0], match[2].trim() ? `@media ${match[2]}{${content}}` : content);
  }
  for (const match of [...css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)]) {
    if (/^https?:/i.test(directory) && !/^(?:data:|blob:|#)/i.test(match[2])) { css = css.replace(match[0], `url("${new URL(match[2], directory).href}")`); continue; }
    const file = localPath(match[2], directory); if (!file) continue;
    dependencies.add(file); css = css.replace(match[0], `url("${await dataUrl(file)}")`);
  }
  return css;
}

export class NoteResources extends MarkdownRenderChild {
  private unwatch?: () => void;
  private generation = 0;
  private style?: () => void;
  private styleController?: AbortController;
  private originals = new Map<HTMLImageElement, string>();
  private disposed = false;
  constructor(el: HTMLElement, private source: string, private css: string[], private watcher: ResourceWatcher, private absolute: (source: string) => string) { super(el); }
  onload(): void { void this.refresh(); }
  private async refresh(): Promise<void> {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.styleController?.abort();
    const controller = this.styleController = new AbortController();
    this.containerEl.dataset.crossnoteResourceState = 'pending';
    const dependencies = new Set<string>();
    const directory = path.dirname(this.absolute(this.source));
    try {
      for (const embed of this.containerEl.querySelectorAll<HTMLElement>('.internal-embed[src]:not(:has(img))')) {
        const src = embed.getAttribute('src') ?? '';
        if (!/\.(?:svg|png|jpe?g|gif|webp|avif|bmp)(?:[?#].*)?$/i.test(src)) continue;
        if (!localPath(src, directory)) continue;
        const img = embed.createEl('img', { attr: { src, alt: embed.getAttribute('alt') ?? '' } });
        this.originals.set(img, src);
        embed.classList.remove('is-unresolved'); embed.classList.add('is-loaded');
      }
      for (const img of this.containerEl.querySelectorAll<HTMLImageElement>('img')) {
        // Embedded notes have their own source context.
        if (img.closest('.markdown-embed') && !this.containerEl.closest('.markdown-embed')) continue;
        const src = this.originals.get(img) ?? img.getAttribute('src') ?? '';
        const file = localPath(src, directory); if (!file) continue;
        this.originals.set(img, src); dependencies.add(file);
        const data = await dataUrl(file); if (generation !== this.generation) return;
        img.src = data; img.dataset.crossnoteResource = file;
      }
      const contents: string[] = [];
      for (const href of this.css) {
        const file = localPath(href, directory); if (!file) continue;
        dependencies.add(file); contents.push(await inlineCss(await readFile(file, 'utf8'), path.dirname(file), dependencies));
      }
      if (generation !== this.generation) return;
      const style = contents.length ? await mountNoteStyles(this.containerEl, contents.join('\n'), controller.signal) : undefined;
      if (generation !== this.generation) { style?.(); return; }
      this.style?.(); this.style = style;
      delete this.containerEl.dataset.crossnoteResourceError;
      this.containerEl.querySelector('.crossnote-resource-error')?.remove();
      this.containerEl.dataset.crossnoteResourceState = 'ready';
    } catch (error) {
      if (generation !== this.generation) return;
      this.containerEl.dataset.crossnoteResourceError = errorMessage(error);
      this.containerEl.dataset.crossnoteResourceState = 'error';
      const status = this.containerEl.querySelector<HTMLElement>('.crossnote-resource-error') ?? this.containerEl.createDiv('crossnote-resource-error');
      status.textContent = `Local resource failed: ${errorMessage(error)}`;
    } finally { if (generation === this.generation) { this.unwatch?.(); this.unwatch = this.watcher.watch([...dependencies], () => void this.refresh()); } }
  }
  onunload(): void { this.disposed = true; ++this.generation; this.styleController?.abort(); this.unwatch?.(); this.style?.(); }
}
export function processResources(el: HTMLElement, ctx: MarkdownPostProcessorContext, watcher: ResourceWatcher, absolute: (source: string) => string): void {
  const info = ctx.getSectionInfo(el);
  const css = [...(info?.text ?? '').matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)].map(m => m[1]);
  if (el.querySelector('img,.internal-embed[src]') || css.length) ctx.addChild(new NoteResources(el, ctx.sourcePath, css, watcher, absolute));
}
