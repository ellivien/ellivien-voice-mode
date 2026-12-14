const STORAGE_KEY = 'ellivien-demo-presence-v1';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function readPlacement(preferences) {
  return {
    enabled: preferences?.enabled === true,
    x: Number.isFinite(preferences?.x) ? clamp(preferences.x, -16384, 16384) : 0,
    y: Number.isFinite(preferences?.y) ? clamp(preferences.y, -16384, 16384) : 0,
    scale: Number.isFinite(preferences?.scale) ? clamp(preferences.scale, .7, 2.6) : 1,
  };
}

// Preserve at least one grip on the visible artwork when resizing or rotating
// the phone. The portrait button can extend beyond the image's painted bounds.
export function gripCorrection(start, end, viewportLength) {
  const visible = Math.min(40, Math.max(0, end - start), viewportLength);
  if (end < visible) return visible - end;
  if (start > viewportLength - visible) return viewportLength - visible - start;
  return 0;
}

function pointerDistance(points) {
  return points.length === 2 ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) : 0;
}

export function mountDemoPresence({ imageUrl } = {}) {
  const sheet = document.getElementById('voice-sheet');
  const panel = document.getElementById('voice-panel');
  const toggle = document.getElementById('voice-presence');
  const stage = sheet.querySelector('.presence-stage');
  const figure = stage.querySelector('.presence-figure');
  const fallback = figure.querySelector('.presence-fallback');
  const events = new AbortController();
  const options = { signal: events.signal };
  let saved;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { /* Optional storage. */ }
  const placement = readPlacement(saved);
  let legacyOffsets = saved?.manual === undefined && (placement.x !== 0 || placement.y !== 0 || placement.scale !== 1);
  let manual = saved?.manual === true || legacyOffsets;
  const pointers = new Map();
  let gesture;

  function save() {
    const preference = manual ? { ...placement, manual: true } : { enabled: placement.enabled };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(preference)); } catch { /* Remain usable in memory. */ }
  }
  function transform() {
    figure.style.setProperty('--portrait-x', placement.x + 'px');
    figure.style.setProperty('--portrait-y', placement.y + 'px');
    figure.style.setProperty('--portrait-scale', String(placement.scale));
  }
  function artworkBounds() {
    const artwork = fallback.hidden ? figure.querySelector('img') : fallback;
    const rect = artwork.getBoundingClientRect();
    if (!artwork.naturalWidth || !artwork.naturalHeight) return rect;
    // The portrait image fills the button using object-fit: contain, centre bottom.
    const fit = Math.min(rect.width / artwork.naturalWidth, rect.height / artwork.naturalHeight);
    const width = artwork.naturalWidth * fit;
    const height = artwork.naturalHeight * fit;
    const left = rect.left + (rect.width - width) / 2;
    return { left, right: left + width, top: rect.bottom - height, bottom: rect.bottom, width, height };
  }
  function applyManual() {
    placement.scale = clamp(placement.scale, .7, 2.6);
    transform();
    const rect = artworkBounds();
    const dx = gripCorrection(rect.left, rect.right, window.innerWidth);
    const dy = gripCorrection(rect.top, rect.bottom, window.innerHeight);
    if (dx || dy) {
      placement.x += dx;
      placement.y += dy;
      transform();
    }
  }
  function seatPortrait() {
    if (!placement.enabled || sheet.hidden || !figure.offsetWidth) return;
    const controls = panel.getBoundingClientRect();
    const orb = sheet.querySelector('.ellivien-orb-button').getBoundingClientRect();
    const orbCentre = orb.left + orb.width / 2;
    if (legacyOffsets) {
      // Earlier releases stored manual offsets relative to the bottom-aligned button.
      placement.x += orbCentre - figure.offsetLeft;
      placement.y += Math.max(8, controls.top - 8) - figure.offsetTop - figure.offsetHeight;
      legacyOffsets = false;
    }
    if (manual) return applyManual();
    const view = sheet.getBoundingClientRect();
    const insets = getComputedStyle(sheet);
    const top = view.top + Math.max(16, parseFloat(insets.paddingTop) || 0);
    const right = view.right - Math.max(8, parseFloat(insets.paddingRight) || 0);
    Object.assign(placement, { x: 0, y: 0, scale: 1 });
    transform();
    const unit = artworkBounds();
    if (!unit.width || !unit.height) return;
    const target = Math.min(2.6, view.width * 0.72 / unit.width);
    let centre = orbCentre;
    let scale = Math.min(target, (controls.top - top - 8) / unit.height);
    if (view.width > view.height && view.height <= 520) {
      const sideWidth = right - controls.right - 8;
      const sideScale = Math.min(target, sideWidth / unit.width, (view.bottom - top - 8) / unit.height);
      if (sideScale > scale) { centre = right - sideWidth / 2; scale = sideScale; }
    }
    placement.scale = Math.max(0.01, scale);
    transform();
    const rect = artworkBounds();
    placement.x = centre - (rect.left + rect.width / 2);
    placement.y = top - rect.top;
    transform();
  }

  if (imageUrl) {
    const portrait = new URL(imageUrl, document.baseURI);
    if (portrait.origin !== location.origin) throw new TypeError('Choose a same-origin portrait.');
    const image = document.createElement('img');
    image.alt = '';
    image.hidden = true;
    image.draggable = false;
    image.addEventListener('load', () => {
      image.hidden = false;
      fallback.hidden = true;
      seatPortrait();
    }, options);
    image.addEventListener('error', () => {
      image.hidden = true;
      fallback.hidden = false;
      seatPortrait();
    }, options);
    image.src = portrait.href;
    figure.append(image);
  }

  function renderEnabled() {
    stage.hidden = !placement.enabled;
    sheet.classList.toggle('has-presence', placement.enabled);
    toggle.setAttribute('aria-pressed', String(placement.enabled));
    toggle.textContent = placement.enabled ? 'Presence on' : 'Presence';
    seatPortrait();
  }
  toggle.addEventListener('click', () => {
    placement.enabled = !placement.enabled;
    pointers.clear();
    renderEnabled();
    save();
  }, options);

  function beginGesture() {
    const points = [...pointers.values()];
    gesture = { point: points[0], distance: pointerDistance(points), ...placement };
  }
  figure.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, resize: event.shiftKey });
    beginGesture();
    figure.setPointerCapture(event.pointerId);
    event.preventDefault();
  }, options);
  figure.addEventListener('pointermove', (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    pointers.set(event.pointerId, { ...previous, x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      if (!gesture.distance) return;
      placement.scale = gesture.scale * pointerDistance([...pointers.values()]) / gesture.distance;
    } else if (gesture.point.resize) {
      placement.scale = gesture.scale - (event.clientY - gesture.point.y) / 220;
    } else {
      placement.x = gesture.x + event.clientX - gesture.point.x;
      placement.y = gesture.y + event.clientY - gesture.point.y;
    }
    manual = true;
    applyManual();
  }, options);
  function endPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) beginGesture();
    else save();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) figure.addEventListener(type, endPointer, options);
  figure.addEventListener('wheel', (event) => {
    if (!event.deltaY) return;
    placement.scale *= Math.exp(-clamp(event.deltaY, -2000, 2000) * .0015);
    manual = true;
    applyManual();
    save();
    event.preventDefault();
  }, { ...options, passive: false });
  figure.addEventListener('keydown', (event) => {
    if (event.key === 'Home') {
      manual = false;
      seatPortrait();
      save();
      event.preventDefault();
      return;
    }
    if (event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      placement.scale += event.key === 'ArrowUp' ? .08 : -.08;
    } else if (event.key === 'ArrowLeft') placement.x -= 12;
    else if (event.key === 'ArrowRight') placement.x += 12;
    else if (event.key === 'ArrowUp') placement.y -= 12;
    else if (event.key === 'ArrowDown') placement.y += 12;
    else return;
    manual = true;
    applyManual();
    save();
    event.preventDefault();
  }, options);

  window.addEventListener('resize', seatPortrait, options);
  // Recompute the entry anchor if the modal was closed during a rotation.
  const observer = globalThis.MutationObserver && new MutationObserver(seatPortrait);
  observer?.observe(sheet, { attributes: true, attributeFilter: ['hidden'] });
  const panelObserver = globalThis.ResizeObserver && new ResizeObserver(seatPortrait);
  panelObserver?.observe(panel);
  renderEnabled();
  return { destroy() { observer?.disconnect(); panelObserver?.disconnect(); events.abort(); } };
}
