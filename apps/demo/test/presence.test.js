import assert from 'node:assert/strict';
import test from 'node:test';
import { gripCorrection, mountDemoPresence, readPlacement } from '../src/presence.js';

test('Presence defaults to off, validates stored settings and bounds scale', () => {
  assert.deepEqual(readPlacement(null), { enabled: false, x: 0, y: 0, scale: 1 });
  assert.deepEqual(readPlacement({ enabled: 'true', x: NaN, y: Infinity, scale: -4 }),
    { enabled: false, x: 0, y: 0, scale: .7 });
  assert.deepEqual(readPlacement({ enabled: true, x: -20, y: 50, scale: 99 }),
    { enabled: true, x: -20, y: 50, scale: 2.6 });
});

test('drag bounds keep a grip reachable on both axes, including after a resize', () => {
  assert.equal(gripCorrection(-160, -20, 390), 60);
  assert.equal(gripCorrection(750, 920, 390), -400);
  assert.equal(gripCorrection(100, 140, 390), 0);
  assert.equal(gripCorrection(-100, 700, 390), 0);
  assert.equal(gripCorrection(388, 398, 390), -8);
});

function mountPortrait(t, { width = 393, height = 793, panelTop = 437, portrait = false, saved } = {}) {
  const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });
  const node = () => Object.assign(new EventTarget(), {
    style: {}, classList: { toggle() {} }, setAttribute() {}, append() {}, setPointerCapture() {},
  });
  const sheet = node(), panel = node(), stage = node(), toggle = node(), figure = node(), fallback = node();
  const image = Object.assign(node(), { naturalWidth: 600, naturalHeight: 730 });
  sheet.querySelector = selector => selector === '.presence-stage' ? stage : orb;
  sheet.getBoundingClientRect = () => rect(0, 0, width, height);
  const panelWidth = Math.min(width - 24, 430);
  panel.getBoundingClientRect = () => rect((width - panelWidth) / 2, panelTop, panelWidth, height - panelTop);
  const orb = { getBoundingClientRect: () => rect(width / 2 - 63, panelTop + 56, 126, 126) };
  stage.querySelector = () => figure;
  figure.querySelector = selector => selector === 'img' ? image : fallback;
  const landscape = width > height;
  Object.assign(figure, {
    offsetWidth: landscape ? 250 : width * .46, offsetHeight: height * (landscape ? .86 : .58),
    offsetTop: landscape ? 34 : height * .15, offsetLeft: landscape ? width / 2 + 190 : width * .8,
  });
  const transform = { x: 0, y: 0, scale: 1 };
  figure.style.setProperty = (name, value) => { transform[name.replace('--portrait-', '')] = parseFloat(value); };
  function bounds(isImage) {
    const { x, y, scale } = transform;
    const w = figure.offsetWidth * scale;
    const h = (isImage ? figure.offsetHeight : figure.offsetWidth) * scale;
    const bottom = figure.offsetTop + y + figure.offsetHeight * (.72 + .28 * scale) - (isImage ? 0 : 36 * scale);
    return rect(figure.offsetLeft + x - w / 2, bottom - h, w, h);
  }
  fallback.getBoundingClientRect = () => bounds(false);
  image.getBoundingClientRect = () => bounds(true);
  const globals = {
    location: { origin: 'http://localhost' },
    document: {
      getElementById: key => ({ 'voice-sheet': sheet, 'voice-panel': panel, 'voice-presence': toggle })[key],
      createElement: () => image, baseURI: 'http://localhost/',
    },
    getComputedStyle: () => ({ paddingTop: '12px', paddingRight: '12px' }),
    window: Object.assign(node(), { innerWidth: width, innerHeight: height }),
    localStorage: { getItem: () => JSON.stringify(saved ?? { enabled: true }), setItem() {} },
    ResizeObserver: class {
      constructor(fn) { this.resize = fn; }
      observe(element) { element.resized = this.resize; }
      disconnect() {}
    },
  };
  const originals = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    for (const [key, original] of Object.entries(originals)) {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    }
  });
  const control = mountDemoPresence({ imageUrl: portrait ? '/assets/test.webp' : undefined });
  t.after(() => control.destroy());
  if (portrait) image.dispatchEvent(new Event('load'));
  return {
    transform, figure, panel,
    artwork() {
      if (!portrait) return bounds(false);
      const box = bounds(true), h = box.width * 730 / 600;
      return rect(box.left, box.bottom - h, box.width, h);
    },
    resize(top) { panelTop = top; panel.resized(); },
    event(type, fields) { figure.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields)); },
  };
}

test('a neutral monogram opens at the reference phone width; pinch and Home survive card reflow', t => {
  const h = mountPortrait(t);
  assert.ok(Math.abs(h.artwork().width - 393 * .72) < 1);
  assert.ok(Math.abs(h.artwork().top - 16) < 1);
  assert.ok(Math.abs(h.artwork().left + h.artwork().width / 2 - 196.5) < 1);
  h.resize(240);
  assert.ok(h.artwork().bottom <= 232.1);
  h.event('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 80 });
  h.event('pointerdown', { button: 0, pointerId: 2, clientX: 200, clientY: 80 });
  h.event('pointermove', { pointerId: 2, clientX: 185, clientY: 80 });
  h.event('pointerup', { pointerId: 2 });
  h.event('pointerup', { pointerId: 1 });
  const adjusted = { ...h.transform };
  h.resize(437);
  assert.deepEqual(h.transform, adjusted);
  h.event('keydown', { key: 'Home' });
  assert.ok(Math.abs(h.artwork().width - 393 * .72) < 1);
  assert.ok(Math.abs(h.artwork().top - 16) < 1);
});

test('a portrait frames the letterboxed image content and fits the open microphone card', t => {
  const h = mountPortrait(t, { portrait: true });
  assert.ok(Math.abs(h.artwork().width - 393 * .72) < 1);
  assert.ok(Math.abs(h.artwork().top - 16) < 1);
  assert.ok(h.artwork().height > 340 && h.artwork().bottom < 437);
  h.resize(318);
  assert.ok(Math.abs(h.artwork().bottom - 310) < 1);
  assert.ok(Math.abs(h.artwork().top - 16) < 1);
});

test('a short landscape screen places Presence in the space beside the controls', t => {
  const h = mountPortrait(t, { width: 844, height: 390, panelTop: 32 });
  const art = h.artwork();
  assert.ok(art.left >= h.panel.getBoundingClientRect().right + 7.9);
  assert.ok(art.right <= 844 - 11.9);
  assert.ok(art.width > 170);
});

test('an existing manually resized portrait keeps its stored scale and prior offset origin', t => {
  const h = mountPortrait(t, { saved: { enabled: true, x: 15, y: -7, scale: 1.2 } });
  assert.equal(h.transform.scale, 1.2);
  assert.equal(h.transform.x, 15 + (196.5 - h.figure.offsetLeft));
  assert.equal(h.transform.y, -7 + (437 - 8 - h.figure.offsetTop - h.figure.offsetHeight));
  const saved = { ...h.transform };
  h.resize(318);
  assert.deepEqual(h.transform, saved);
});
