// A LinearColor pin value as a colour swatch. The value stays Unreal's text, (R=..,G=..,B=..,A=..); only the drawing changes.

const KEYS = /** @type {const} */ (['R', 'G', 'B', 'A']);
const clamp = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));
const toSrgb = (/** @type {number} */ v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const toLinear = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** The four linear parts of a colour value. A part the text leaves out is 0, and alpha 1. */
export function parseColour(/** @type {string} */ text) {
  return KEYS.map((key) => {
    const found = new RegExp(`(?:^|[(,\\s])${key}=(-?[\\d.]+(?:[eE][+-]?\\d+)?)`).exec(text);
    const number = found ? Number(found[1]) : NaN;
    return Number.isFinite(number) ? clamp(number) : key === 'A' ? 1 : 0;
  });
}

/** The CSS colour the value shows as; Unreal's linear values are sRGB on screen. */
export function cssColour(/** @type {string} */ text) {
  const [r, g, b, a] = parseColour(text);
  return `rgb(${[r, g, b].map((v) => Math.round(toSrgb(v) * 255)).join(' ')} / ${Math.round(a * 1000) / 1000})`;
}

/** The #rrggbb a colour picker starts at. */
export function hexOf(/** @type {string} */ text) {
  return `#${parseColour(text).slice(0, 3).map((v) => Math.round(toSrgb(v) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A picked #rrggbb as Unreal's text, keeping the alpha of the value it replaces. */
export function colourText(/** @type {string} */ hex, /** @type {string} */ before) {
  const [r, g, b] = [1, 3, 5].map((i) => toLinear((parseInt(hex.slice(i, i + 2), 16) || 0) / 255));
  return `(R=${r.toFixed(6)},G=${g.toFixed(6)},B=${b.toFixed(6)},A=${parseColour(before)[3].toFixed(6)})`;
}

/** Whether a pin holds one of these. */
export const isColour = (/** @type {{ category: string, subObject: string, container?: string }} */ pin) =>
  pin.category === 'struct' && pin.subObject === 'LinearColor' && !pin.container;
