import { Modal, type App } from 'obsidian';
import { interactivePath } from './gestures';
import { ViewerGeometry } from './viewer-geometry';
import type { Settings } from './settings';
import type { TextEditing } from './text-editing';
import type { RenderBaseline } from './text-mapping';
import { svgElement } from './diagrams';
import { namespaceSvg } from './svg';

export class DiagramViewer {
  private modal?: DiagramModal;
  constructor(private app: App, private settings: () => Settings, private editing?: TextEditing) {}
  open(svg: SVGSVGElement, baseline?: RenderBaseline): void {
    this.close();
    const cloned = svg.cloneNode(true) as SVGSVGElement;
    if (cloned.classList.contains('pele')) namespaceSvg(cloned);
    const modal = new DiagramModal(this.app, cloned, this.settings, () => { if (this.modal === modal) this.modal = undefined; }, this.editing, baseline);
    this.modal = modal; modal.open();
  }
  close(): void { this.modal?.close(); this.modal = undefined; }
  refresh(): void { this.modal?.refresh(); }
}

class DiagramModal extends Modal {
  private cleanup = new AbortController();
  private observer?: ResizeObserver;
  private paint?: () => void;
  private disconnectEditing?: () => void;
  constructor(app: App, private svg: SVGSVGElement, private settings: () => Settings, private onDismiss: () => void, private editing?: TextEditing, private baseline?: RenderBaseline) { super(app); }
  refresh(): void { this.paint?.(); }
  onOpen(): void {
    this.modalEl.addClass('crossnote-viewer');
    const label = `crossnote-viewer-${crypto.randomUUID()}`;
    this.titleEl.id = label;
    this.titleEl.setText('图表大图，双击文字原位编辑，空格切换适应屏幕与上次浏览状态，滚轮缩放，拖动查看，Esc关闭；右上角缩略图蓝框表示当前可见范围，单击或按住左键拖动缩略图可移动视图');
    this.modalEl.setAttribute('role', 'dialog');
    this.modalEl.setAttribute('aria-modal', 'true');
    this.modalEl.setAttribute('aria-labelledby', label);
    const viewport = this.contentEl.createDiv({ cls: 'crossnote-viewer-viewport', attr: { tabindex: '0', 'aria-labelledby': label } });
    const stage = viewport.createDiv('crossnote-viewer-stage');
    const shadow = stage.attachShadow({ mode: 'open' });
    const style = viewport.ownerDocument.createElement('style');
    style.textContent = ':host{display:block;color-scheme:light;color:#181818}:host>svg{display:block!important;width:100%!important;height:100%!important;max-width:none!important;margin:0!important;background:white!important}svg text{cursor:text;pointer-events:bounding-box}';
    const vb = this.svg.viewBox.baseVal;
    const width = vb.width || this.svg.width.baseVal.value || 800;
    const height = vb.height || this.svg.height.baseVal.value || 600;
    stage.style.width = `${width}px`; stage.style.height = `${height}px`;
    const overviewLabel = this.contentEl.createSpan({ text: '图表缩略图，单击跳转到对应位置，按住左键拖动实时移动视图，方向键移动视图，空格切换适应屏幕与上次浏览状态', attr: { id: `${label}-overview`, hidden: '' } });
    const overview = viewport.createDiv({ cls: 'crossnote-viewer-overview', attr: { role: 'group', tabindex: '0', 'aria-labelledby': overviewLabel.id } });
    const miniature = overview.createDiv('crossnote-viewer-overview-image').attachShadow({ mode: 'open' });
    const miniatureStyle = style.cloneNode(true) as HTMLStyleElement;
    miniatureStyle.textContent = style.textContent.replace('background:white!important', 'background:transparent!important');
    const miniatureSvg = this.svg.cloneNode(true) as SVGSVGElement;
    if (miniatureSvg.classList.contains('pele')) namespaceSvg(miniatureSvg);
    miniature.append(miniatureStyle, miniatureSvg);
    const range = overview.createDiv('crossnote-viewer-overview-range');
    const status = viewport.createSpan({ cls: 'crossnote-viewer-status', attr: { 'aria-live': 'polite' } });
    shadow.append(style, this.svg);
    const geometry = new ViewerGeometry(width, height, viewport.clientWidth, viewport.clientHeight);
    const paint = this.paint = () => {
      stage.style.transform = `translate(${geometry.x}px,${geometry.y}px) scale(${geometry.scale})`; viewport.dataset.scale = String(geometry.scale);
      const size = this.settings().overviewSize;
      const miniatureScale = Math.min(size / geometry.imageWidth, size * 1.5 / geometry.imageHeight, Math.max(1, geometry.width - 32) * .35 / geometry.imageWidth, Math.max(1, geometry.height - 32) * .55 / geometry.imageHeight);
      overview.style.width = `${geometry.imageWidth * miniatureScale}px`; overview.style.height = `${geometry.imageHeight * miniatureScale}px`;
      const visible = geometry.visibleRegion;
      range.style.left = `${visible.x * 100}%`; range.style.top = `${visible.y * 100}%`;
      range.style.width = `${visible.width * 100}%`; range.style.height = `${visible.height * 100}%`;
      this.editing?.reposition(viewport);
    };
    const connectEditing = () => {
      this.disconnectEditing?.();
      if (!this.baseline || this.baseline.editable === false || !this.editing) return;
      this.disconnectEditing = this.editing.connect({
        baseline: this.baseline, canvas: viewport, svg: () => this.svg, viewport: true,
        cancelClick: () => {}, status: message => status.setText(message), beforeSource: () => this.close(),
        committed: baseline => {
          if (this.cleanup.signal.aborted) return;
          const next = svgElement(baseline.svg, viewport.ownerDocument);
          this.svg.replaceWith(next); this.svg = next; this.baseline = baseline;
          const mini = next.cloneNode(true) as SVGSVGElement;
          if (mini.classList.contains('pele')) namespaceSvg(mini);
          miniature.querySelector('svg')?.replaceWith(mini);
          const vb = next.viewBox.baseVal;
          const width = vb.width || next.width.baseVal.value || 800, height = vb.height || next.height.baseVal.value || 600;
          stage.style.width = `${width}px`; stage.style.height = `${height}px`;
          geometry.updateImage(width, height); paint(); connectEditing(); viewport.focus({ preventScroll: true });
        }
      });
    };
    connectEditing();
    const options = { signal: this.cleanup.signal };
    viewport.addEventListener('dblclick', event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || interactivePath(event) || overview.contains(event.target as Node)) return;
      event.preventDefault(); event.stopPropagation();
      void this.editing?.begin(viewport, event);
    }, options);
    let overviewPointer: number | undefined;
    const navigateOverview = (event: PointerEvent) => {
      const box = overview.getBoundingClientRect();
      geometry.focus((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
      paint();
    };
    const endOverview = (event: PointerEvent) => {
      if (event.pointerId !== overviewPointer) return;
      event.stopPropagation(); overviewPointer = undefined; overview.removeClass('is-dragging');
      if (overview.hasPointerCapture(event.pointerId)) overview.releasePointerCapture(event.pointerId);
    };
    overview.addEventListener('pointerdown', event => {
      event.stopPropagation();
      if (event.button !== 0 || !event.isPrimary || overviewPointer !== undefined) return;
      event.preventDefault(); overviewPointer = event.pointerId; overview.setPointerCapture(event.pointerId);
      overview.addClass('is-dragging'); navigateOverview(event); viewport.focus({ preventScroll: true });
    }, options);
    overview.addEventListener('pointermove', event => {
      if (event.pointerId !== overviewPointer) return;
      event.preventDefault(); event.stopPropagation();
      if (!overview.hasPointerCapture(event.pointerId) || !(event.buttons & 1)) { endOverview(event); return; }
      navigateOverview(event);
    }, options);
    overview.addEventListener('pointerup', event => {
      if (event.pointerId !== overviewPointer || event.button !== 0) return;
      if (!overview.hasPointerCapture(event.pointerId)) { endOverview(event); return; }
      navigateOverview(event); endOverview(event);
    }, options);
    for (const name of ['pointercancel', 'lostpointercapture'] as const) overview.addEventListener(name, endOverview, options);
    overview.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); }, options);
    overview.addEventListener('keydown', event => {
      const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
      if (!step) return;
      event.preventDefault(); event.stopPropagation();
      geometry.pan(step[0] * geometry.width * .1, step[1] * geometry.height * .1); paint();
    }, options);
    this.modalEl.addEventListener('keydown', event => {
      if ((event.key !== ' ' && event.code !== 'Space') || event.isComposing || interactivePath(event)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      geometry.toggleFit();
      paint();
    }, options);
    viewport.addEventListener('wheel', event => {
      event.preventDefault(); event.stopPropagation();
      const box = viewport.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
      geometry.zoom(Math.exp(-Math.max(-1000, Math.min(1000, delta)) * .002), event.clientX - box.left, event.clientY - box.top); paint();
    }, { ...options, passive: false });
    let drag: { id: number; x: number; y: number; captured: boolean } | undefined;
    viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || interactivePath(event)) return;
      event.preventDefault(); viewport.focus({ preventScroll: true });
      // Capture only after movement: capturing a text click immediately would
      // retarget the subsequent double-click to the viewport instead of the SVG.
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, captured: false };
    }, options);
    viewport.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!(event.buttons & 1)) { end(); return; }
      if (!drag.captured) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        viewport.setPointerCapture(event.pointerId); drag.captured = true; viewport.addClass('is-dragging');
      }
      geometry.pan(event.clientX - drag.x, event.clientY - drag.y); drag.x = event.clientX; drag.y = event.clientY; paint();
    }, options);
    const end = () => { const id = drag?.id; drag = undefined; viewport.removeClass('is-dragging'); if (id !== undefined && viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id); };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) viewport.addEventListener(name, end, options);
    this.observer = new ResizeObserver(() => { geometry.resize(viewport.clientWidth, viewport.clientHeight); paint(); });
    this.observer.observe(viewport); paint(); viewport.focus({ preventScroll: true });
  }
  onClose(): void { this.cleanup.abort(); this.disconnectEditing?.(); this.observer?.disconnect(); this.paint = undefined; this.contentEl.empty(); this.onDismiss(); }
}
