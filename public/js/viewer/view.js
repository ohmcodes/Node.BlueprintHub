// Where an embed starts, as URL parameters: graph (a name), x and y (graph units at the middle of the
// frame, so the same spot shows at any frame size) and zoom (1 is the editor's 1:1). Shared with the server.

/** @typedef {{ graph?: string, x?: number, y?: number, zoom?: number }} StartView */

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2;
const MAX_AT = 1_000_000;

/** A plain number held inside the bounds, or nothing for anything else (empty, repeated, "1e999", words). */
function number(/** @type {unknown} */ value, /** @type {number} */ min, /** @type {number} */ max) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const found = Number(value);
  return Number.isFinite(found) ? Math.min(max, Math.max(min, found)) : undefined;
}

/** The parameters that make sense; the rest are left out. @returns {StartView} */
export function readView(/** @type {Record<string, unknown>} */ query) {
  /** @type {StartView} */
  const view = {};
  if (typeof query.graph === 'string' && query.graph) view.graph = query.graph.slice(0, 80);
  const x = number(query.x, -MAX_AT, MAX_AT);
  const y = number(query.y, -MAX_AT, MAX_AT);
  const zoom = number(query.zoom, MIN_ZOOM, MAX_ZOOM);
  if (x !== undefined) view.x = x;
  if (y !== undefined) view.y = y;
  if (zoom !== undefined) view.zoom = zoom;
  return view;
}

/** The query string of a view, with its "?", or empty. */
export function viewQuery(/** @type {StartView} */ view) {
  const params = new URLSearchParams();
  if (view.graph) params.set('graph', view.graph);
  for (const key of /** @type {const} */ (['x', 'y'])) {
    const value = view[key];
    if (value !== undefined) params.set(key, String(Math.round(value)));
  }
  if (view.zoom !== undefined) params.set('zoom', String(Math.round(view.zoom * 1000) / 1000));
  const text = params.toString();
  return text && `?${text}`;
}
