/** Pure SVG text decoding shared by diagram language adapters. */
export function xmlText(text: string): string {
  return text.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity: string) => {
    if (entity[0] === '#') return String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' } as Record<string, string>)[entity.toLowerCase()];
  });
}
export function svgText(svg: string): { topology: string; texts: string[] } {
  const clean = svg.replace(/<!--[\s\S]*?-->/g, '');
  return {
    topology: [...clean.matchAll(/<\/?([\w:-]+)\b[^>]*>/g)].map(m => `${m[0][1] === '/' ? '/' : ''}${m[1]}${m[0].endsWith('/>') ? '/' : ''}`).join(','),
    texts: [...clean.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m => xmlText(m[1])),
  };
}

