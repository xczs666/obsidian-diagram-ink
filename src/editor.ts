import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from '@codemirror/view';
import { editorInfoField, editorLivePreviewField } from 'obsidian';
import { diagramFences, type DiagramFence } from './source';
import { diagramLanguage } from './domain';
import type { DiagramBlock, DiagramService } from './diagrams';

export const refreshEditor = StateEffect.define<void>();
export interface EditorBridge { editors: Set<EditorView>; scrolled(view: EditorView): void }
class DiagramWidget extends WidgetType {
  private block?: DiagramBlock;
  constructor(readonly service: DiagramService, readonly source: string, readonly fence: DiagramFence) { super(); }
  eq(other: DiagramWidget): boolean { return other.source === this.source && other.fence.language === this.fence.language && other.fence.code === this.fence.code && other.fence.line === this.fence.line; }
  toDOM(view: EditorView): HTMLElement {
    const el = view.dom.ownerDocument.createElement('div');
    this.block = this.service.attach(this.fence.code, el, this.source, this.fence.line, view.dom, view.state.doc.toString(), diagramLanguage(this.fence.language));
    this.block.load();
    return el;
  }
  ignoreEvent(): boolean { return true; }
  destroy(): void { this.block?.unload(); }
}
class MermaidSourceWidget extends WidgetType {
  constructor(readonly fence: DiagramFence, readonly raw: string) { super(); }
  eq(other: MermaidSourceWidget): boolean { return this.raw === other.raw && this.fence.from === other.fence.from; }
  toDOM(view: EditorView): HTMLElement {
    const pre = view.dom.ownerDocument.createElement('pre'); pre.className = 'crossnote-mermaid-source'; pre.tabIndex = 0;
    const code = pre.appendChild(view.dom.ownerDocument.createElement('code')); code.textContent = this.raw;
    const enter = () => { view.dispatch({ selection: { anchor: this.fence.codeOffsets[0] ?? this.fence.from } }); view.focus(); };
    pre.addEventListener('mousedown', event => { if (event.button === 0) { event.preventDefault(); enter(); } });
    pre.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); enter(); } });
    return pre;
  }
  ignoreEvent(): boolean { return true; }
}
export function editorExtension(service: DiagramService, bridge: EditorBridge): Extension {
  const build = (state: EditorState): DecorationSet => {
    if (!state.field(editorLivePreviewField, false)) return Decoration.none;
    const source = state.field(editorInfoField, false)?.file?.path; if (!source) return Decoration.none;
    const enabled = service.settings().livePreview;
    const fences = diagramFences(state.doc.toString()).filter(f => enabled || f.language === 'mermaid');
    return Decoration.set(fences.filter(fence => !state.selection.ranges.some(r => r.from <= fence.to && r.to >= fence.from)).map(fence => Decoration.replace({ widget: enabled ? new DiagramWidget(service, source, fence) : new MermaidSourceWidget(fence, state.sliceDoc(fence.from, fence.to)), block: true }).range(fence.from, fence.to)), true);
  };
  return [Prec.highest(StateField.define<DecorationSet>({
    create: build,
    update(value, tr) { return tr.docChanged || tr.selection || tr.effects.some(e => e.is(refreshEditor)) || tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false) || tr.startState.field(editorInfoField, false)?.file !== tr.state.field(editorInfoField, false)?.file ? build(tr.state) : value; },
    provide: field => EditorView.decorations.from(field),
  })), ViewPlugin.fromClass(class {
    private scroll = () => bridge.scrolled(this.view);
    constructor(readonly view: EditorView) { bridge.editors.add(view); view.scrollDOM.addEventListener('scroll', this.scroll); }
    destroy() { this.view.scrollDOM.removeEventListener('scroll', this.scroll); bridge.editors.delete(this.view); }
  })];
}
