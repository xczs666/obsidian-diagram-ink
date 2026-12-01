import { modifierIsMac } from './platform';
export interface Settings {
  livePreview: boolean;
  outline: boolean;
  syncScroll: boolean;
  nativePath: string;
  javaPath: string;
  jarPath: string;
  dotPath: string;
  browserPath: string;
  debounceMs: number;
  diagramClickDelayMs: number;
  overviewSize: number;
  textSubmitKey: string;
  textNewlineKey: string;
  renderTimeoutMs: number;
  exportTimeoutMs: number;
  outlineX: number;
  outlineY: number;
  outlineWidth: number;
  outlineHeight: number;
  outlineOpen: boolean;
}

export const DEFAULTS: Settings = {
  livePreview: true, outline: true, syncScroll: true,
  nativePath: "", javaPath: "", jarPath: "", dotPath: "", browserPath: "",
  debounceMs: 300, diagramClickDelayMs: 0, overviewSize: 220, renderTimeoutMs: 20000, exportTimeoutMs: 45000,
  textSubmitKey: 'Mod-Enter', textNewlineKey: 'Enter',
  outlineX: -1, outlineY: 20, outlineWidth: 230, outlineHeight: 320, outlineOpen: true,
};

export function loadSettings(value: unknown): Settings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  // Preserve extension/future keys when saving a validated known setting.
  const result = { ...input, ...DEFAULTS } as Settings;
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (typeof input[key] === typeof DEFAULTS[key]) (result as unknown as Record<string, unknown>)[key] = input[key];
  }
  for (const [key, min, max] of [
    ["debounceMs", 0, 5000], ["diagramClickDelayMs", 0, 3000], ["overviewSize", 100, 400], ["renderTimeoutMs", 1000, 120000],
    ["exportTimeoutMs", 3000, 180000], ["outlineWidth", 160, 600], ["outlineHeight", 100, 800],
  ] as const) result[key] = Number.isFinite(result[key]) ? Math.max(min, Math.min(max, result[key])) : DEFAULTS[key];
  for (const key of ["outlineX", "outlineY"] as const) if (!Number.isFinite(result[key])) result[key] = DEFAULTS[key];
  if (result.diagramClickDelayMs > 0) result.diagramClickDelayMs = Math.max(150, result.diagramClickDelayMs);
  if (!validTextKey(result.textSubmitKey) || !validTextKey(result.textNewlineKey) || result.textSubmitKey === result.textNewlineKey) {
    result.textSubmitKey = DEFAULTS.textSubmitKey; result.textNewlineKey = DEFAULTS.textNewlineKey;
  }
  return result;
}

export const TEXT_KEYS = ['Enter', 'Mod-Enter', 'Shift-Enter', 'Alt-Enter', 'Mod-Shift-Enter'];
export function validTextKey(key: string): boolean { return TEXT_KEYS.includes(key); }
export function textKeyMatches(event: KeyboardEvent, key: string, mac = modifierIsMac()): boolean {
  if (event.key !== 'Enter') return false;
  return (mac ? event.metaKey : event.ctrlKey) === key.includes('Mod-') && !(mac ? event.ctrlKey : event.metaKey) && event.shiftKey === key.includes('Shift-') && event.altKey === key.includes('Alt-');
}
export function textKeyLabel(key: string, mac = modifierIsMac()): string { return mac ? key.replace('Mod-', '⌘').replace('Shift-', '⇧').replace('Alt-', '⌥') : key.replace('Mod-', 'Ctrl+').replace('Shift-', 'Shift+').replace('Alt-', 'Alt+'); }
