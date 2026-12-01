/** Canonical semantic data. No DOM or host imports. */
export type ModelValue = null | boolean | number | string | ModelValue[] | { [key: string]: ModelValue };
export function modelSnapshot(model: unknown): ModelValue {
  const ancestors = new Map<object, string>();
  const family = model !== null && typeof model === 'object' && 'type' in model ? model.type : undefined;
  function visit(value: unknown, path: string): ModelValue {
    if (value === undefined) return { $undefined: true };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) };
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'function') return null;
    if (typeof value !== 'object') throw new Error(`Unsupported Mermaid semantic value at ${path}`);
    const cycle = ancestors.get(value); if (cycle !== undefined) return { $cycle: cycle };
    if (Object.prototype.toString.call(value) === '[object Date]') return { $date: Date.prototype.toISOString.call(value) };
    ancestors.set(value, path);
    let result: ModelValue;
    const kind = Object.prototype.toString.call(value);
    if (kind === '[object Map]') result = { $map: [...(value as Map<unknown, unknown>).entries()].map(([k, v], i) => [visit(k, `${path}/$map/${i}/0`), visit(v, `${path}/$map/${i}/1`)]) };
    else if (kind === '[object Set]') result = { $set: [...(value as Set<unknown>)].map((v, i) => visit(v, `${path}/$set/${i}`)) };
    else if (Array.isArray(value)) result = value.map((v, i) => visit(v, `${path}/${i}`));
    else {
      result = {};
      const fields = value as Record<string, unknown>;
      for (const key of Object.keys(fields).sort()) {
        if (typeof fields[key] === 'function') continue;
        // Source provenance has semantic counterparts in nodes and edges.
        if (!path && family === 'usecase' && ['source', 'headerSpan', 'statements'].includes(key)) continue;
        if (!path && family === 'agentflow' && ['mappings', 'firstMapping', 'bareMappings'].includes(key)) continue;
        if (family === 'agentflow' && path === '/options' && key === 'source') continue;
        (result as Record<string, ModelValue>)[key] = visit(fields[key], `${path}/${key}`);
      }
    }
    ancestors.delete(value); return result;
  }
  return visit(model, '');
}
export interface ModelDifference { path: string; before: ModelValue | undefined; after: ModelValue | undefined }
export function semanticPath(model: ModelValue, path: string): string {
  const parts = path.split('/').slice(1); let value: ModelValue | undefined = model, result = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const map: ModelValue | undefined = value && typeof value === 'object' && !Array.isArray(value) ? value.$map : undefined;
    if (part === '$map' && Array.isArray(map) && /^\d+$/.test(parts[i + 1] ?? '')) {
      const index = Number(parts[++i]), entry: ModelValue | undefined = map[index], key = Array.isArray(entry) ? entry[0] : undefined;
      result += `/$map/@${encodeURIComponent(JSON.stringify(key) ?? 'undefined')}`; value = entry;
    } else { result += '/' + part; value = value && typeof value === 'object' ? (value as Record<string, ModelValue>)[part] : undefined; }
  }
  return result;
}
export function modelDifferences(before: ModelValue, after: ModelValue, path = ''): ModelDifference[] {
  if (Object.is(before, after)) return [];
  if (before === null || after === null || typeof before !== 'object' || typeof after !== 'object' || Array.isArray(before) !== Array.isArray(after)) return [{ path, before, after }];
  if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length) return [{ path, before, after }];
  const a = before as Record<string, ModelValue>, b = after as Record<string, ModelValue>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => !(key in a) || !(key in b) ? [{ path: `${path}/${key}`, before: a[key], after: b[key] }] : modelDifferences(a[key], b[key], `${path}/${key}`));
}

// Literal edits may change display fields only. All IDs, topology, values,
// dates, configuration and grammar enums remain exact.
const common = /\/(?:title|text|label|description|descr|message|task|relationTitle|relationTitle1|relationTitle2|roleA|comment|techn|iconText|xLabel|yLabel)$/;
const display: Record<string, RegExp> = {
  flowchart: common, swimlane: common, agentflow: common, sequence: /\/(?:description|message|name|text|title)$/,
  class: /\/(?:label|text|title|relationTitle1|relationTitle2)$|\/(?:members|methods)\/\d+\/id$|\/annotations\/\d+$/,
  state: /\/(?:description|text|label|title|relationTitle)$|\/(?:description|descriptions)\/\d+$/,
  er: /\/(?:label|alias|roleA|name|comment|title)$/,
  gantt: /\/(?:task|section|currentSection|title)$|\/sections\/\d+$/,
  gitGraph: /\/(?:message|title)$|\/tags\/\d+$/,
  pie: /\/title$|\/sections\/\$map\/\d+\/0$/,
  mindmap: /\/(?:descr|title|nodeId)$/,
  kanban: /\/(?:label|assigned|ticket|title)$/,
  timeline: /\/(?:text|section|currentSection|title)$|\/(?:events|sections)\/\d+$/,
  journey: /\/(?:task|section|currentSection|title)$|\/(?:people|sections)\/\d+$/,
  quadrantChart: common, xychart: /\/(?:title|text|label)$|\/categories\/\d+$|\/data\/\d+\/0$/,
  requirement: /\/(?:text|title|requirementId|docRef)$|\/elements\/\$map\/\d+\/1\/type$/,
  sankey: /\/title$/, architecture: common, c4: /\/(?:label|descr|techn|type|title)$|\/labelAttr\/value$/,
  block: common, railroad: /\/(?:value|text|title)$/,
  treeView: /\/(?:name|description|title)$/, cynefin: common, wardley: /\/(?:label|text|title|xLabel|yLabel)$|\/axes\/stages\/\d+$/,
  eventmodeling: /\/(?:name|entity|text|title|data)$|\/entities\/\d+$/,
  usecase: common, venn: common, ishikawa: common, packet: common, radar: /\/(?:label|title)$/,
  treemap: /\/(?:name|title)$/, info: /\/title$/,
};
export function displayPath(family: string, path: string): boolean { return !!display[family]?.test(path); }
export const MERMAID_FAMILIES = Object.freeze(Object.keys(display));

/** Inverse alpha-renaming proves all references, multiplicities and numeric
 * data survive a grammar-owned atomic identifier rename. */
export function inverseRename(model: ModelValue, from: string, to: string, family?: string, path = ''): ModelValue {
  if (typeof model === 'string') {
    if (model === from) return to;
    if (family === 'gitGraph' && /\/message$/.test(path) && /^merged branch /.test(model)) return model.split(from).join(to);
    return model;
  }
  if (!model || typeof model !== 'object') return model;
  if (Array.isArray(model)) return model.map((v, i) => inverseRename(v, from, to, family, `${path}/${i}`));
  return Object.fromEntries(Object.entries(model).map(([key, value]) => [key, inverseRename(value, from, to, family, `${path}/${key}`)]));
}
