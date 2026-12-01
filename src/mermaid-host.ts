/** The host's semantic API is not public. Keep unchecked data at this boundary. */
export interface SemanticModel { type: string; [key: string]: unknown }
export interface SemanticRenderer {
  parse(code: string, options: Readonly<Record<string, unknown>>): unknown;
  render(model: SemanticModel, options: Readonly<Record<string, unknown>>): unknown;
}
interface DisplayRenderer { render(id: string, code: string, container: HTMLElement): unknown }

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function semanticRenderer(value: unknown): SemanticRenderer | undefined {
  if (!record(value) || typeof value.parse !== 'function' || typeof value.render !== 'function') return;
  return value as unknown as SemanticRenderer;
}

export function semanticModel(value: unknown): SemanticModel {
  if (!record(value) || typeof value.type !== 'string' || !value.type) throw new Error('The host Mermaid parser returned an invalid semantic model');
  return value as SemanticModel;
}

export function semanticSvg(value: unknown): { svg: string; type: string } {
  if (!record(value) || typeof value.svg !== 'string' || !value.svg.includes('<svg') || typeof value.type !== 'string' || !value.type) throw new Error('The host Mermaid renderer returned an invalid diagram');
  return { svg: value.svg, type: value.type };
}

export function displayRenderer(value: unknown): DisplayRenderer {
  if (!record(value) || typeof value.render !== 'function') throw new Error('The host Mermaid display interface is unavailable; edit the source and recheck the environment');
  return value as unknown as DisplayRenderer;
}

export function displaySvg(value: unknown): string {
  const svg = typeof value === 'string' ? value : record(value) ? value.svg : undefined;
  if (typeof svg !== 'string' || !svg.includes('<svg')) throw new Error('The host Mermaid display returned no SVG');
  return svg;
}
