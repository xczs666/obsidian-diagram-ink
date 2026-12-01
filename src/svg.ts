/** Instance-local IDs also keep multiple diagrams independent in static HTML,
 * where their shadow roots no longer exist. External URLs stay untouched. */
export function namespaceSvg(svg: SVGSVGElement): SVGSVGElement {
  const prefix = `crossnote-instance-${crypto.randomUUID()}-`;
  const ids = new Map<string, string>();
  for (const element of [svg, ...svg.querySelectorAll('[id]')]) if (element.id) ids.set(element.id, prefix + element.id);
  const urls = (value: string) => value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (original, _quote, id) => ids.has(id) ? `url(#${ids.get(id)})` : original);
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      let value = attribute.value;
      if (attribute.name === 'id') value = ids.get(value) ?? value;
      else if (['href', 'xlink:href'].includes(attribute.name) && value.startsWith('#')) value = ids.has(value.slice(1)) ? '#' + ids.get(value.slice(1)) : value;
      else if (['aria-labelledby', 'aria-describedby'].includes(attribute.name)) value = value.split(/\s+/).map(id => ids.get(id) ?? id).join(' ');
      else value = urls(value);
      element.setAttribute(attribute.name, value);
    }
    if (element.localName === 'style') {
      let css = urls(element.textContent ?? '');
      // SVG selector IDs, without changing hexadecimal colour declarations.
      css = css.replace(/([^{}]+)\{/g, (all, selector: string) => selector.replace(/#([\w.-]+)/g, (old, id: string) => ids.has(id) ? '#' + ids.get(id) : old) + '{');
      element.textContent = css;
    }
  }
  return svg;
}
