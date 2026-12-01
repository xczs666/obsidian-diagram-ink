import { abortable } from './source';

/** Shadow DOM uses the same packaged stylesheet as the host UI. */
const diagramSheets = new WeakMap<Document, { css: string; sheet: CSSStyleSheet }>();
export function mountDiagramStyles(root: ShadowRoot, css: string): void {
  const document = root.ownerDocument;
  let entry = diagramSheets.get(document);
  if (entry?.css !== css) {
    const owner = document.defaultView ?? window;
    const sheet = new owner.CSSStyleSheet(); sheet.replaceSync(css);
    entry = { css, sheet }; diagramSheets.set(document, entry);
  }
  root.adoptedStyleSheets.push(entry.sheet);
}

const contentSheets = new WeakMap<HTMLElement, Set<CSSStyleSheet>>();

/** Note-authored CSS is content, kept separate from packaged plugin styles. */
export async function mountNoteStyles(container: HTMLElement, css: string, signal?: AbortSignal): Promise<() => void> {
  if (signal?.aborted) throw new Error('Local stylesheet loading cancelled');
  const owner = container.ownerDocument.defaultView ?? window;
  const sheet = new owner.CSSStyleSheet();
  await abortable(sheet.replace(css), signal);
  if (signal?.aborted) throw new Error('Local stylesheet loading cancelled');
  const sheets = contentSheets.get(container) ?? new Set<CSSStyleSheet>();
  contentSheets.set(container, sheets); sheets.add(sheet);
  container.ownerDocument.adoptedStyleSheets.push(sheet);
  return () => {
    sheets.delete(sheet);
    const document = container.ownerDocument;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(current => current !== sheet);
    if (!sheets.size) contentSheets.delete(container);
  };
}

/** Preserve note CSS in standalone output without retaining temporary URLs. */
export function noteStyles(container: HTMLElement): string {
  return [container, ...container.querySelectorAll<HTMLElement>('*')]
    .flatMap(element => [...(contentSheets.get(element) ?? [])])
    .map(sheet => [...sheet.cssRules].map(rule => rule.cssText).join('\n')).join('\n');
}
