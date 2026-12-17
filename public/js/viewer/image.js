// Saves the whole graph as a PNG. The nodes are HTML, so they are copied into an SVG with their styles
// and pictures inlined (an SVG used as an image may not load anything), then drawn on a canvas.

const PAD = 48;
const MAX_SIDE = 8192;
const MAX_AREA = 32e6;
const URLS = /url\(\s*(["']?)(.*?)\1\s*\)/g;

/** Each file is fetched once per page. */
/** @type {Map<string, Promise<string>>} */
const files = new Map();
function dataUrl(/** @type {string} */ url) {
  let found = files.get(url);
  if (!found) {
    files.set(url, found = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(url);
      const blob = await response.blob();
      return new Promise((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.onerror = fail;
        reader.readAsDataURL(blob);
      });
    }));
  }
  return found;
}

/** Replaces every file address in a piece of CSS with the file itself. */
async function inline(/** @type {string} */ css, /** @type {string} */ base) {
  const wanted = [...new Set([...css.matchAll(URLS)].map((m) => m[2]).filter((u) => !u.startsWith('data:')))];
  const found = new Map(await Promise.all(wanted.map(async (u) => /** @type {[string, string]} */ ([u, await dataUrl(new URL(u, base).href)]))));
  return css.replace(URLS, (all, _quote, u) => (found.has(u) ? `url("${found.get(u)}")` : all));
}

/**
 * The page's own style rules, imported sheets included.
 * @returns {Promise<string>}
 */
async function styles(/** @type {CSSStyleSheet} */ sheet) {
  const base = sheet.href ?? location.href;
  const parts = await Promise.all([...sheet.cssRules].map((rule) => (rule instanceof CSSImportRule
    ? (rule.styleSheet ? styles(rule.styleSheet) : '')
    : inline(rule.cssText, base))));
  return parts.join('\n');
}

/** The area covered by the nodes, their comment bubbles included, in graph units. */
function bounds(/** @type {HTMLElement[]} */ boxes) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of boxes) {
    const bubble = /** @type {HTMLElement | null} */ (box.querySelector('.gv-bubble'));
    left = Math.min(left, box.offsetLeft);
    top = Math.min(top, box.offsetTop + Math.min(0, bubble?.offsetTop ?? 0));
    right = Math.max(right, box.offsetLeft + Math.max(box.offsetWidth, bubble?.offsetWidth ?? 0));
    bottom = Math.max(bottom, box.offsetTop + box.offsetHeight);
  }
  return { left: left - PAD, top: top - PAD, width: Math.ceil(right - left + PAD * 2), height: Math.ceil(bottom - top + PAD * 2) };
}

export async function saveImage(/** @type {HTMLElement} */ world, /** @type {HTMLElement[]} */ boxes, /** @type {string} */ name) {
  if (!boxes.length) throw new Error('Nothing to draw.');
  const { left, top, width, height } = bounds(boxes);

  const copy = /** @type {HTMLElement} */ (world.cloneNode(true));
  copy.style.transform = `translate(${-left}px, ${-top}px)`;
  for (const mark of ['gv-selected', 'gv-from', 'gv-found']) {
    for (const node of copy.querySelectorAll(`.${mark}`)) node.classList.remove(mark);
  }
  for (const extra of copy.querySelectorAll('.gv-pending')) extra.remove();
  for (const node of copy.querySelectorAll('[style*="url("]')) {
    node.setAttribute('style', await inline(node.getAttribute('style') ?? '', location.href));
  }

  const stage = document.createElement('div');
  stage.className = 'gv';
  stage.style.cssText = `position:relative;width:${width}px;height:${height}px;background-position:${-left}px ${-top}px;`
    + 'background-size:128px 128px,128px 128px,16px 16px,16px 16px';
  const style = document.createElement('style');
  style.textContent = (await Promise.all([...document.styleSheets].map(styles))).join('\n');
  stage.append(style, copy);

  // Pasted text may hold control characters, which XML does not allow.
  const markup = new XMLSerializer().serializeToString(stage).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
    + `<foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const picture = new Image();
  // A data: address keeps the canvas readable; a blob: address would taint it.
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await picture.decode();

  // Twice the size for sharp text, less for very large graphs.
  const scale = Math.min(2, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  context.scale(scale, scale);
  context.drawImage(picture, 0, 0);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('No image.');

  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'graph'}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
