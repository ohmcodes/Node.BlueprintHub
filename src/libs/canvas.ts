// A small RGB pixel buffer with anti-aliased shapes and text, saved as PNG. No native modules.
// Everything is clipped, so the cost of a shape is bounded by the canvas however large its numbers are.
import { crc32, deflateSync } from 'node:zlib';
import { GLYPHS } from './font.ts';

export type RGB = [number, number, number];
type Point = [number, number];

export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const rgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** Advance per grid unit across and down, as a share of the text size. */
const UX = 0.105;
const UY = 0.12;
const glyph = (char: string) => GLYPHS[char] ?? GLYPHS['?'];

export const textWidth = (text: string, size: number) =>
  [...text].reduce((sum, char) => sum + (Number(glyph(char)[0]) + 1.6) * UX * size, 0);

/** `text` cut to fit `width`, with ".." where it was cut. */
export function fit(text: string, size: number, width: number) {
  if (textWidth(text, size) <= width) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join('')}..`, size) > width) chars.pop();
  return `${chars.join('')}..`;
}

export function canvas(width: number, height: number) {
  const pixels = Buffer.alloc(width * height * 3);

  const blend = (x: number, y: number, [r, g, b]: RGB, alpha: number) => {
    const i = (y * width + x) * 3;
    pixels[i] += (r - pixels[i]) * alpha;
    pixels[i + 1] += (g - pixels[i + 1]) * alpha;
    pixels[i + 2] += (b - pixels[i + 2]) * alpha;
  };

  /** A rectangle with rounded corners. `colour` may change along it, `t` going from 0 to 1. */
  function box(x: number, y: number, w: number, h: number, radius: number, colour: RGB | ((t: number) => RGB), alpha = 1) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    const [left, right] = [Math.max(0, Math.floor(x)), Math.min(width, Math.ceil(x + w))];
    // The solid middle of a row is filled in one go: most of a picture is large plain shapes.
    const plain = typeof colour !== 'function' && alpha === 1 ? Buffer.from(colour) : undefined;
    const from = Math.max(left, Math.ceil(x + r));
    const to = Math.min(right, Math.floor(x + w - r));
    for (let row = Math.max(0, Math.floor(y)); row < Math.min(height, Math.ceil(y + h)); row++) {
      const dy = Math.max(y + r - (row + 0.5), row + 0.5 - (y + h - r), 0);
      const solid = plain && !dy && row >= y && row + 1 <= y + h && to > from;
      if (solid) pixels.fill(plain, (row * width + from) * 3, (row * width + to) * 3);
      for (let col = left; col < right; col++) {
        if (solid && col === from) col = to;
        if (col >= right) break;
        const dx = Math.max(x + r - (col + 0.5), col + 0.5 - (x + w - r), 0);
        // Only the corners need a distance; along the edges the pixel's own overlap is its coverage.
        const cover = dx && dy ? Math.min(1, r - Math.hypot(dx, dy) + 0.5)
          : Math.min(1, col + 1 - x, x + w - col) * Math.min(1, row + 1 - y, y + h - row);
        if (cover > 0) blend(col, row, typeof colour === 'function' ? colour((col - x) / w) : colour, cover * alpha);
      }
    }
  }

  /** Calls `paint` for every pixel within `thick / 2` of the line, with how much of it is covered. */
  function stroke([x1, y1]: Point, [x2, y2]: Point, thick: number, paint: (x: number, y: number, cover: number) => void, w: number, h: number) {
    const reach = thick / 2 + 0.5;
    const [dx, dy] = [x2 - x1, y2 - y1];
    const length = dx * dx + dy * dy;
    const [left, right] = [Math.max(0, Math.floor(Math.min(x1, x2) - reach)), Math.min(w - 1, Math.ceil(Math.max(x1, x2) + reach))];
    const [top, bottom] = [Math.max(0, Math.floor(Math.min(y1, y2) - reach)), Math.min(h - 1, Math.ceil(Math.max(y1, y2) + reach))];
    for (let row = top; row <= bottom; row++) {
      // Only the stretch of this row near the line, so a long diagonal does not cost its whole bounding box.
      let [from, to] = [left, right];
      if (Math.abs(dy) > 1e-6) {
        const at = x1 + ((row + 0.5 - y1) / dy) * dx;
        const half = reach * Math.sqrt(length) / Math.abs(dy) + 1;
        from = Math.max(left, Math.floor(at - half));
        to = Math.min(right, Math.ceil(at + half));
      }
      for (let col = from; col <= to; col++) {
        const t = length ? Math.max(0, Math.min(1, ((col + 0.5 - x1) * dx + (row + 0.5 - y1) * dy) / length)) : 0;
        const cover = reach - Math.hypot(col + 0.5 - x1 - t * dx, row + 0.5 - y1 - t * dy);
        if (cover > 0) paint(col, row, Math.min(1, cover));
      }
    }
  }

  const line = (a: Point, b: Point, thick: number, colour: RGB, alpha = 1) =>
    stroke(a, b, thick, (x, y, cover) => blend(x, y, colour, cover * alpha), width, height);

  /** A cubic curve, drawn as short straight pieces. One mask for all of them, so the joints are not drawn twice. */
  const mask = new Float32Array(width * height);
  function curve([x1, y1, ax, ay, bx, by, x2, y2]: number[], thick: number, colour: RGB) {
    const touched: number[] = [];
    let last: Point = [x1, y1];
    for (let step = 1; step <= 48; step++) {
      const t = step / 48;
      const u = 1 - t;
      const next: Point = [
        u * u * u * x1 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x2,
        u * u * u * y1 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y2,
      ];
      stroke(last, next, thick, (x, y, cover) => {
        const i = y * width + x;
        if (!mask[i]) touched.push(i);
        mask[i] = Math.max(mask[i], cover);
      }, width, height);
      last = next;
    }
    for (const i of touched) {
      blend(i % width, Math.floor(i / width), colour, mask[i]);
      mask[i] = 0;
    }
  }

  /** Fills a polygon, four samples down and across each pixel. Meant for small shapes such as pins. */
  function polygon(points: Point[], colour: RGB) {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    for (let row = Math.max(0, Math.floor(Math.min(...ys))); row < Math.min(height, Math.ceil(Math.max(...ys))); row++) {
      for (let col = Math.max(0, Math.floor(Math.min(...xs))); col < Math.min(width, Math.ceil(Math.max(...xs))); col++) {
        let inside = 0;
        for (let sample = 0; sample < 16; sample++) {
          const x = col + ((sample % 4) + 0.5) / 4;
          const y = row + (Math.floor(sample / 4) + 0.5) / 4;
          let odd = false;
          for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [[px, py], [qx, qy]] = [points[i], points[j]];
            if (py > y !== qy > y && x < px + ((y - py) / (qy - py)) * (qx - px)) odd = !odd;
          }
          if (odd) inside++;
        }
        if (inside) blend(col, row, colour, inside / 16);
      }
    }
  }

  // Each letter is worked out once per size and weight, then copied wherever it is used.
  const letters = new Map<string, { alpha: Float32Array, w: number, h: number }>();
  function letter(char: string, size: number, thick: number) {
    const key = `${char}${size}:${thick}`;
    let found = letters.get(key);
    if (found) return found;
    const [columns, ...strokes] = glyph(char).split(' ');
    const pad = Math.ceil(thick);
    const w = Math.ceil(Number(columns) * UX * size) + pad * 2 + 1;
    const h = Math.ceil(8 * UY * size) + pad * 2 + 1;
    const alpha = new Float32Array(w * h);
    const at = (s: string, i: number): Point => [pad + Number(s[i]) * UX * size, pad + Number(s[i + 1]) * UY * size];
    for (const s of strokes) {
      for (let i = 0; i < Math.max(1, s.length / 2 - 1); i++) {
        stroke(at(s, i * 2), at(s, Math.min(s.length - 2, i * 2 + 2)), thick, (x, y, cover) => {
          alpha[y * w + x] = Math.max(alpha[y * w + x], cover);
        }, w, h);
      }
    }
    found = { alpha, w, h };
    letters.set(key, found);
    return found;
  }

  /** Writes `value` with the top of its capitals at `y`. */
  function text(value: string, x: number, y: number, size: number, colour: RGB, bold = false) {
    const px = Math.round(size);
    const thick = Math.max(1, px * (bold ? 0.14 : 0.095));
    const pad = Math.ceil(thick);
    let cursor = x;
    for (const char of value) {
      const advance = (Number(glyph(char)[0]) + 1.6) * UX * px;
      if (cursor > width) break;
      if (cursor + advance > 0 && y < height && y + px > 0) {
        const { alpha, w, h } = letter(char, px, thick);
        const [left, top] = [Math.round(cursor) - pad, Math.round(y) - pad];
        for (let row = Math.max(0, -top); row < Math.min(h, height - top); row++) {
          for (let col = Math.max(0, -left); col < Math.min(w, width - left); col++) {
            if (alpha[row * w + col]) blend(left + col, top + row, colour, alpha[row * w + col]);
          }
        }
      }
      cursor += advance;
    }
  }

  function png() {
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(data.length + 12);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 'latin1');
      data.copy(out, 8);
      out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
      return out;
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
    const raw = Buffer.alloc(height * (width * 3 + 1));
    for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  return { box, line, curve, polygon, text, png };
}
