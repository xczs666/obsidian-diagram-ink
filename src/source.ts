import { parser } from "@lezer/markdown";

export interface DiagramFence {
  from: number;
  to: number;
  line: number;
  endLine: number;
  language: string;
  code: string;
  codeOffsets: number[];
  prefixes: string[];
}

export const LANGUAGES = ["plantuml", "puml", "uml", "mermaid"];

/** Parse Markdown fences, including list/quote containers and longer closing fences. */
export function diagramFences(text: string): DiagramFence[] {
  const result: DiagramFence[] = [];
  parser.parse(text).iterate({ enter(ref) {
    if (ref.name !== "FencedCode") return;
    const info = ref.node.getChild("CodeInfo");
    const language = info ? text.slice(info.from, info.to).trim().split(/\s/)[0].toLowerCase() : "";
    if (!LANGUAGES.includes(language)) return false;
    const block = text.slice(ref.from, ref.to);
    const rawLines = block.split("\n");
    const lineStart = text.lastIndexOf("\n", ref.from - 1) + 1;
    const prefix = text.slice(lineStart, ref.from);
    const quotes = (prefix.match(/>/g) ?? []).length;
    const indent = prefix.replace(/\s*>\s?/g, "").length;
    const last = rawLines[rawLines.length - 1].replace(/^(?:\s*>\s?)+/, "");
    const closed = /^\s*(?:`{3,}|~{3,})\s*$/.test(last);
    const codeOffsets: number[] = [], prefixes: string[] = [];
    let rawOffset = lineStart + prefix.length + rawLines[0].length + 1;
    const lines = rawLines.slice(1, closed ? -1 : undefined).map((original, index) => {
      let line = original;
      for (let i = 0; i < quotes; i++) line = line.replace(/^\s*> ?/, "");
      let n = 0; while (n < indent && line[n] === " ") n++;
      line = line.slice(n).replace(/\r$/, "");
      const removed = original.length - line.length - (original.endsWith('\r') ? 1 : 0);
      prefixes.push(original.slice(0, removed));
      if (index) codeOffsets.push(rawOffset - (rawLines[index].endsWith('\r') ? 2 : 1));
      for (let i = 0; i < line.length; i++) codeOffsets.push(rawOffset + removed + i);
      rawOffset += original.length + 1;
      return line;
    });
    const lastContent = rawLines[closed ? rawLines.length - 2 : rawLines.length - 1] ?? '';
    codeOffsets.push(rawOffset - 1 - (lastContent.endsWith('\r') ? 1 : 0));
    const line = text.slice(0, ref.from).split("\n").length - 1;
    result.push({ from: lineStart, to: ref.to, line, endLine: line + rawLines.length - 1, language, code: lines.join("\n"), codeOffsets, prefixes });
    return false;
  }});
  return result;
}

export function fieldPatch(document: string, fence: DiagramFence, from: number, to: number, raw: string): { from: number; to: number; insert: string } {
  if (from < 0 || to < from || to > fence.code.length) throw new Error('Invalid diagram field range');
  const firstLine = fence.code.slice(0, from).split('\n').length - 1;
  const eol = document.includes('\r\n') ? '\r\n' : '\n';
  let line = firstLine;
  const insert = raw.replace(/\n/g, () => eol + (fence.prefixes[++line] ?? fence.prefixes[firstLine] ?? ''));
  return { from: fence.codeOffsets[from], to: fence.codeOffsets[to], insert };
}

export function plantUmlDocument(code: string): string {
  return /^\s*@start\w+/m.test(code) ? code : `@startuml\n${code}\n@enduml`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function abortError(): Error { return new Error("Operation cancelled"); }

export async function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError();
  let cancelled!: () => void;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { cancelled = () => reject(abortError()); signal.addEventListener('abort', cancelled, { once: true }); })]); }
  finally { signal.removeEventListener('abort', cancelled); }
}

export function headingSlug(text: string): string { return text.replace(/\s+/g, " ").trim(); }
