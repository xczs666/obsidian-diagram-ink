import test from 'node:test';
import assert from 'node:assert/strict';
import { DiagramClick, ClickTiming, interactivePath } from '../src/gestures';
import { ViewerGeometry } from '../src/viewer-geometry';
import { loadSettings } from '../src/settings';

test('Diagram gestures ignore editable ancestors outside their listener surface while preserving nested controls', () => {
  const plain = { matches: () => false }, canvas = { matches: () => false }, editor = { matches: () => true }, link = { matches: () => true };
  const event = (nodes: object[]) => ({ currentTarget: canvas, composedPath: () => nodes }) as unknown as Event;
  assert.equal(interactivePath(event([plain, canvas, editor])), false);
  assert.equal(interactivePath(event([plain, link, canvas, editor])), true);
});

test('Live diagram single click waits; second press cancels even when held past the timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let opened = 0, edited = 0;
  const click = new DiagramClick(() => 580, () => opened++, () => edited++);
  click.click(1); t.mock.timers.tick(579); assert.equal(opened, 0);
  click.press(); t.mock.timers.tick(1000); assert.equal(opened, 0);
  click.click(2); click.doubleClick(); assert.equal(edited, 1); assert.equal(opened, 0);
  click.press(); click.click(1); t.mock.timers.tick(580); assert.equal(opened, 1);
  click.click(1); click.cancel(); t.mock.timers.tick(1000); assert.equal(opened, 1);
});
test('Reading click waits for text double-click and cancellation prevents enlargement', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let opened = 0;
  const click = new DiagramClick(() => 600, () => opened++);
  click.click(1); assert.equal(opened, 0); t.mock.timers.tick(600); assert.equal(opened, 1);
  click.click(1); click.doubleClick(); t.mock.timers.tick(1000); assert.equal(opened, 1);
  click.click(1); click.cancel(); t.mock.timers.tick(1000); assert.equal(opened, 1);
});
test('System delay uses fallback, native margin and a validated explicit override', () => {
  let override = 0;
  const timing = new ClickTiming(() => override);
  assert.equal(timing.delayMs, 600); assert.match(timing.diagnostic(), /compatibility fallback/);
  timing.nativeMs = 850; assert.equal(timing.delayMs, 930);
  override = 1100; assert.equal(timing.delayMs, 1100); assert.match(timing.diagnostic(), /user override/);
  assert.equal(loadSettings({ diagramClickDelayMs: Infinity }).diagramClickDelayMs, 0);
  assert.equal(loadSettings({ diagramClickDelayMs: 99999 }).diagramClickDelayMs, 3000);
});
test('Opening uses natural dimensions for small diagrams and fits oversized tall or wide diagrams', () => {
  const small = new ViewerGeometry(100, 100, 1000, 700);
  assert.equal(small.scale, 1); assert.equal(small.x, 450); assert.equal(small.y, 300);
  const boundary = new ViewerGeometry(952, 652, 1000, 700);
  assert.equal(boundary.scale, 1); assert.equal(boundary.x, 24); assert.equal(boundary.y, 24);
  for (const [width, height] of [[4000, 400], [400, 4000]]) {
    const g = new ViewerGeometry(width, height, 1000, 700);
    assert.ok(width * g.scale <= 952 && height * g.scale <= 652);
    assert.equal(g.x, (1000 - width * g.scale) / 2);
    g.actual(); assert.equal(g.scale, 1);
    g.fit(); g.resize(600, 450); assert.ok(width * g.scale <= 552 && height * g.scale <= 402);
  }
});
test('Small diagrams stay at natural size after resize or edit and Space restores manual magnification', () => {
  const g = new ViewerGeometry(100, 80, 1000, 700);
  g.resize(1500, 1000); assert.equal(g.scale, 1);
  g.updateImage(2000, 1600); assert.ok(g.scale < 1);
  g.updateImage(200, 100); assert.equal(g.scale, 1);
  g.zoom(3, 500, 350); g.pan(40, -20);
  const manual = { scale: g.scale, x: g.x, y: g.y };
  g.toggleFit(); assert.equal(g.scale, 1);
  g.toggleFit(); assert.deepEqual({ scale: g.scale, x: g.x, y: g.y }, manual);
});
test('Pointer zoom preserves diagram coordinate; pan and extreme zoom remain recoverable', () => {
  const g = new ViewerGeometry(2000, 1600, 1000, 700);
  const before = [(510 - g.x) / g.scale, (320 - g.y) / g.scale];
  g.zoom(1.5, 510, 320);
  assert.ok(Math.abs((510 - g.x) / g.scale - before[0]) < 1e-8);
  assert.ok(Math.abs((320 - g.y) / g.scale - before[1]) < 1e-8);
  g.pan(1e8, -1e8); assert.ok(g.x <= 952 && g.y + g.imageHeight * g.scale >= 48);
  g.zoom(1e8, 400, 300); assert.equal(g.scale, 8);
  g.zoom(1e-20, 400, 300); assert.ok(g.scale > 0);
  const scale = g.scale; g.resize(500, 400); assert.equal(g.scale, scale);
  g.fit(); assert.equal(g.scale, g.fitScale); assert.equal(g.fitting, true);
});

test('Overview clips the visible image area and tracks actual size, pan, zoom and fit', () => {
  const g = new ViewerGeometry(2000, 1000, 1000, 500);
  assert.deepEqual(g.visibleRegion, { x: 0, y: 0, width: 1, height: 1 });
  g.actual(); assert.deepEqual(g.visibleRegion, { x: .25, y: .25, width: .5, height: .5 });
  g.pan(200, 100); assert.deepEqual(g.visibleRegion, { x: .15, y: .15, width: .5, height: .5 });
  g.zoom(2, 500, 250);
  assert.equal(g.visibleRegion.x, .275); assert.equal(g.visibleRegion.y, .275);
  assert.equal(g.visibleRegion.width, .25); assert.equal(g.visibleRegion.height, .25);
  for (const [dx, dy] of [[1e6, 1e6], [-2e6, -2e6], [2e6, 0], [0, 2e6]]) {
    g.pan(dx, dy); const r = g.visibleRegion;
    assert.ok(r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0);
    assert.ok(r.x + r.width <= 1 && r.y + r.height <= 1);
  }
  g.fit(); g.resize(450, 600);
  assert.deepEqual(g.visibleRegion, { x: 0, y: 0, width: 1, height: 1 });
});

test('Overview navigation centers the selected point without changing zoom and clips at image edges', () => {
  const g = new ViewerGeometry(4000, 2000, 1000, 700);
  g.actual(); g.zoom(1.5, 500, 350);
  const scale = g.scale;
  g.focus(.75, .6);
  assert.equal(g.scale, scale);
  assert.equal((500 - g.x) / (g.imageWidth * scale), .75);
  assert.equal((350 - g.y) / (g.imageHeight * scale), .6);
  assert.equal(g.fitting, false);
  g.focus(-1, -1); assert.equal(g.x, 0); assert.equal(g.y, 0);
  g.focus(2, 2); assert.equal(g.x + g.imageWidth * scale, 1000); assert.equal(g.y + g.imageHeight * scale, 700);
  const before = [g.x, g.y]; g.focus(NaN, Infinity); assert.deepEqual([g.x, g.y], before);
  g.fit(); g.focus(.9, .1);
  assert.deepEqual(g.visibleRegion, { x: 0, y: 0, width: 1, height: 1 });
  assert.equal(g.x, (1000 - g.imageWidth * g.scale) / 2);
});

test('Space fit toggle restores the last zoom and position, replacing it after new navigation', () => {
  const g = new ViewerGeometry(4000, 2400, 1000, 700);
  const state = () => ({ x: g.x, y: g.y, scale: g.scale });
  g.toggleFit(); assert.equal(g.scale, 1); assert.equal(g.fitting, false);
  g.zoom(2.5, 340, 210); g.pan(-200, 120); const zoomed = state();
  g.toggleFit(); assert.equal(g.fitting, true); assert.equal(g.scale, g.fitScale);
  g.toggleFit(); assert.deepEqual(state(), zoomed); assert.equal(g.fitting, false);
  g.focus(.7, .65); const navigated = state();
  for (let i = 0; i < 3; i++) { g.toggleFit(); g.toggleFit(); assert.deepEqual(state(), navigated); }
  g.pan(1e8, -1e8); const edge = state();
  g.toggleFit(); g.toggleFit(); assert.deepEqual(state(), edge);
});

test('Restoring a saved view after resizing preserves scale and the image point at screen center', () => {
  const g = new ViewerGeometry(4000, 2400, 1000, 700);
  g.actual(); g.zoom(1.8, 400, 300); g.focus(.7, .6);
  const scale = g.scale, center = [(g.width / 2 - g.x) / scale, (g.height / 2 - g.y) / scale];
  g.toggleFit(); g.resize(600, 450); assert.equal(g.scale, g.fitScale);
  g.toggleFit(); assert.equal(g.scale, scale);
  assert.deepEqual([(g.width / 2 - g.x) / scale, (g.height / 2 - g.y) / scale], center);
  const fresh = new ViewerGeometry(4000, 2400, 600, 450);
  fresh.toggleFit(); assert.equal(fresh.scale, 1);
});

test('An edited image updates fit and overview dimensions while retaining a manually navigated view', () => {
  const g = new ViewerGeometry(2000, 1000, 1000, 700);
  g.updateImage(3000, 1800);
  assert.equal(g.scale, g.fitScale);
  assert.deepEqual(g.visibleRegion, { x: 0, y: 0, width: 1, height: 1 });
  g.actual(); g.zoom(1.4, 430, 310); g.pan(-70, 25);
  const view = { x: g.x, y: g.y, scale: g.scale };
  g.updateImage(3400, 1900);
  assert.deepEqual({ x: g.x, y: g.y, scale: g.scale }, view);
  assert.ok(Math.abs(g.visibleRegion.width - 1000 / (3400 * view.scale)) < 1e-10);
  g.toggleFit(); g.updateImage(3600, 2100); g.toggleFit();
  assert.deepEqual({ x: g.x, y: g.y, scale: g.scale }, view);
});
