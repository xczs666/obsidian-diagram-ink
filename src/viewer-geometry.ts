export class ViewerGeometry {
  scale = 1;
  x = 0;
  y = 0;
  fitting = true;
  private savedView?: { x: number; y: number; scale: number; width: number; height: number };
  constructor(public imageWidth: number, public imageHeight: number, public width: number, public height: number) { this.fit(); }
  updateImage(width: number, height: number): void {
    this.imageWidth = width; this.imageHeight = height;
    if (this.fitting) this.fit(); else this.clamp();
  }
  get fitScale(): number { return Math.min(1, Math.max(1, this.width - 48) / this.imageWidth, Math.max(1, this.height - 48) / this.imageHeight); }
  get visibleRegion(): { x: number; y: number; width: number; height: number } {
    const horizontal = this.imageWidth * this.scale, vertical = this.imageHeight * this.scale;
    const clip = (value: number) => Math.max(0, Math.min(1, value));
    const x = clip(-this.x / horizontal), y = clip(-this.y / vertical);
    return { x, y, width: clip((this.width - this.x) / horizontal) - x, height: clip((this.height - this.y) / vertical) - y };
  }
  fit(): void { this.fitting = true; this.scale = this.fitScale; this.center(); }
  actual(): void { this.fitting = false; this.scale = 1; this.center(); }
  toggleFit(): void {
    if (!this.fitting) {
      this.savedView = { x: this.x, y: this.y, scale: this.scale, width: this.width, height: this.height };
      this.fit(); return;
    }
    const saved = this.savedView;
    if (!saved) { this.actual(); return; }
    this.scale = saved.scale;
    this.x = saved.x + (this.width - saved.width) / 2;
    this.y = saved.y + (this.height - saved.height) / 2;
    this.fitting = false; this.clamp();
  }
  private center(): void { this.x = (this.width - this.imageWidth * this.scale) / 2; this.y = (this.height - this.imageHeight * this.scale) / 2; }
  private clamp(): void {
    const axis = (position: number, size: number, extent: number) => Math.max(Math.min(48, extent / 2) - size, Math.min(extent - Math.min(48, extent / 2), position));
    this.x = axis(this.x, this.imageWidth * this.scale, this.width);
    this.y = axis(this.y, this.imageHeight * this.scale, this.height);
  }
  zoom(factor: number, pointerX: number, pointerY: number): void {
    const next = Math.max(Math.min(.1, this.fitScale), Math.min(8, this.scale * factor));
    this.x = pointerX - (pointerX - this.x) * next / this.scale;
    this.y = pointerY - (pointerY - this.y) * next / this.scale;
    this.scale = next; this.fitting = false; this.clamp();
  }
  pan(dx: number, dy: number): void { this.fitting = false; this.x += dx; this.y += dy; this.clamp(); }
  focus(normalizedX: number, normalizedY: number): void {
    if (!Number.isFinite(normalizedX) || !Number.isFinite(normalizedY)) return;
    const axis = (point: number, size: number, extent: number) => size <= extent ? (extent - size) / 2 : Math.max(extent - size, Math.min(0, extent / 2 - Math.max(0, Math.min(1, point)) * size));
    this.x = axis(normalizedX, this.imageWidth * this.scale, this.width);
    this.y = axis(normalizedY, this.imageHeight * this.scale, this.height);
    this.fitting = false;
  }
  resize(width: number, height: number): void {
    this.x += (width - this.width) / 2; this.y += (height - this.height) / 2;
    this.width = width; this.height = height;
    if (this.fitting) this.fit(); else this.clamp();
  }
}
