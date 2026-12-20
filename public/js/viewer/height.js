// The graph height the reader chose, and the bar under a graph that changes it.
const KEY = 'bh-graph-height';
const clamp = (/** @type {number} */ h) => Math.min(2000, Math.max(300, Math.round(h)));

/** The remembered height, or the page's own when none was chosen. */
export const savedHeight = (/** @type {number} */ fallback) => clamp(Number(localStorage.getItem(KEY)) || fallback);

/** Keeps a chosen height within bounds, remembers it and returns it. */
export function keepHeight(/** @type {number} */ value) {
  const height = clamp(value);
  localStorage.setItem(KEY, String(height));
  return height;
}

/**
 * Drag the bar, or focus it and use the arrow keys.
 * @param {HTMLElement} handle
 * @param {() => number} get
 * @param {(height: number) => void} set
 */
export function resizeBar(handle, get, set) {
  handle.addEventListener('pointerdown', (event) => {
    const startY = event.clientY;
    const startHeight = get();
    handle.setPointerCapture(event.pointerId);
    const move = (/** @type {PointerEvent} */ e) => set(startHeight + e.clientY - startY);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
  });
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -40, ArrowDown: 40 }[event.key];
    if (!step) return;
    event.preventDefault();
    set(get() + step);
  });
}
