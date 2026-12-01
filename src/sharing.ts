/** Remove plugin/runtime provenance without changing user links or SVG IDs. */
export function cleanShareMetadata(root: Element): void {
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if (/^data-crossnote-/i.test(attribute.name) || /^data-source-(?:line|file|path|start|end)$/i.test(attribute.name)) element.removeAttribute(attribute.name);
    }
  }
  const walk = root.ownerDocument.createTreeWalker(root, 128 /* SHOW_COMMENT */);
  const remove: Node[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (/^\s*(?:SRC=|MD5=|@start)/.test(node.nodeValue ?? '')) remove.push(node);
  for (const node of remove) node.parentNode?.removeChild(node);
}
export function shareSvg(source: string): string {
  const document = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (document.querySelector('parsererror') || document.documentElement.localName !== 'svg') throw new Error('Invalid SVG');
  cleanShareMetadata(document.documentElement);
  return new XMLSerializer().serializeToString(document.documentElement);
}
