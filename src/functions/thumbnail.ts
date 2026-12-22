// Draws the start of a graph as a PNG for link previews, close enough up to be read in a chat window.
// Node titles, colours, pin names and wire shapes come from the viewer's own modules.
import { readFileSync } from 'node:fs';
import { canvas, fit, mix, rgb, textWidth, type RGB } from '../libs/canvas.ts';
import { parseNodes, type GraphNode, type Pin } from '../../public/js/viewer/parse.js';
import { splitGraphs } from '../../public/js/viewer/graphs.js';
import { addsPins, commentColour, look, member, pinColour, pinLabel, property, resolveWildcards, titlePin, unescape, valueColour, shownPins, inactive, materialValue, preview, wire, variablePin } from '../../public/js/viewer/kinds.js';
import { curved } from '../../public/js/viewer/wires.js';

const W = 1200;
const H = 630;
/** Pixels per graph unit. Never below MIN: a big graph shows its beginning rather than shrinking. */
const MIN_ZOOM = 1.5;
const MAX_ZOOM = 2.2;
// Caps so that a crafted paste cannot stall the drawing.
const MAX_NODES = 80;
const MAX_PINS = 16;
const MAX_WIRES = 150;
const MAX_COMMENTS = 12;

// The header colours of the viewer.
const css = readFileSync(new URL('../../public/css/engine-style.css', import.meta.url), 'utf8');
const TINTS: Record<string, RGB> = { other: [255, 255, 255] };
for (const [, tone, hex] of css.matchAll(/--gv-tint-(\w+):\s*(#[0-9a-f]{6})/gi)) TINTS[tone] = rgb(hex);

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];
const short = (value: string) => value.slice(0, 80).replace(/\s+/g, ' ');
const coordinate = (value: number) => (Number.isFinite(value) ? Math.max(-1e6, Math.min(1e6, value)) : 0);

/** One node measured in graph units: the same parts, at about the same sizes, as the viewer draws. */
function measure(node: GraphNode) {
  const kind = look(node);
  const x = coordinate(node.x);
  const y = coordinate(node.y);
  if (kind.shape === 'comment') {
    const size = (key: string, fallback: number) => Math.abs(coordinate(Number(property(node, key)))) || fallback;
    return { node, kind, x, y, w: node.rig?.width ?? size('NodeWidth', 400), h: node.rig?.height ?? size('NodeHeight', 200), header: 0, pins: [] as Pin[], rows: 0 };
  }
  const pins = shownPins(node).slice(0, MAX_PINS);
  if (kind.shape === 'knot') return { node, kind, x, y, w: 42, h: 24, header: 0, pins, rows: 0 };
  const inputs = pins.filter((p) => !p.output);
  const inTitle = kind.shape === 'node' ? titlePin(node) : undefined;
  const outputs = pins.filter((p) => p.output && p !== inTitle);
  const rows = Math.max(1, inputs.length, outputs.length);
  const header = kind.shape !== 'node' ? 0 : kind.subtitle ? 42 : 26;
  const side = (list: Pin[]) => Math.max(0, ...list.map((p) => 24
    + (kind.shape === 'compact' && !p.parent ? 0 : textWidth(short(pinLabel(p)), 12))
    + (p.output || p.links.length ? 0 : textWidth(typedValue(node, p), 11) + 10)));
  const middle = kind.shape === 'compact' ? textWidth(short(kind.title), 22) + 16 : 20;
  const heading = header ? Math.max(textWidth(short(kind.title), 14) + 34, textWidth(short(kind.subtitle ?? ''), 11) + 34) : 0;
  const w = Math.min(520, Math.max(110, heading, side(inputs) + side(outputs) + middle));
  return { node, kind, x, y, w, h: header + rows * 24 + (addsPins(node) ? 30 : 10) + footer(node) + (preview(node) ? PREVIEW + 9 : 0), header, pins, rows };
}

/** The side of the colour preview under a material node, as in viewer.css. */
const PREVIEW = 90;

/** Room under the pins for the "Development Only" banner and the advanced arrow, as the viewer draws them. */
const footer = (node: GraphNode) => (property(node, 'EnabledState') === 'DevelopmentOnly' ? 20 : 0)
  + (property(node, 'AdvancedPinDisplay') && node.pins.some((p) => p.advanced && !p.hidden) ? 14 : 0);

/** What an unwired input holds, as the viewer shows it in its box. */
function typedValue(node: GraphNode, pin: Pin) {
  if (pin.category === 'exec' || pin.category === 'bool') return '';
  if (pin.rig) return short(pin.value).slice(0, 24);
  if (pin.name === 'self') return member(node, 'FunctionReference') && property(node, 'FunctionReference').includes('bSelfContext=True') ? 'self' : '';
  const value = short(pin.category === 'optional' ? materialValue(pin)?.text ?? '' : unescape(pin.value));
  return value.length > 24 ? `${value.slice(0, 22)}..` : value;
}

type Box = ReturnType<typeof measure>;

/** The first graph with something to draw: the others use the same coordinates and would draw on top of it. */
function firstNodes(content: string) {
  for (const graph of splitGraphs(content)) {
    if (graph.kind === 'widget' || graph.kind === 'cpp') continue;
    const nodes = resolveWildcards(parseNodes(graph.text));
    if (nodes.length) return nodes;
  }
  return [];
}

/**
 * Which part to show, as zoom and the graph position of the top left pixel. A graph that fits is centred;
 * a bigger one starts at its first event or function entry, where reading it starts.
 */
function view(boxes: Box[]) {
  const minX = Math.min(...boxes.map((b) => b.x)) - 24;
  const minY = Math.min(...boxes.map((b) => b.y)) - 24;
  const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + 24;
  const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + 24;
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, W / (maxX - minX), H / (maxY - minY)));
  const starts = boxes.filter((b) => b.node.rig?.event || /Event|FunctionEntry|Tunnel/.test(b.node.cls));
  const start = (starts.length ? starts : boxes.filter((b) => b.kind.shape !== 'comment'))
    .sort((a, b) => a.x - b.x || a.y - b.y)[0] ?? boxes[0];
  // Keep the comment around the start in sight: its title says what follows.
  const around = boxes.find((b) => b.kind.shape === 'comment' && b.x <= start.x && b.y <= start.y
    && start.x - b.x < 200 && start.y - b.y < 140 && b.x + b.w > start.x && b.y + b.h > start.y);
  const along = (min: number, max: number, size: number, first: number) =>
    (max - min <= size ? (min + max - size) / 2 : Math.max(min, Math.min(first - 24, max - size)));
  return {
    zoom,
    left: along(minX, maxX, W / zoom, around?.x ?? start.x),
    top: along(minY, maxY, H / zoom, around?.y ?? start.y),
  };
}

export function thumbnail(content: string) {
  const draw = canvas(W, H);
  const boxes = firstNodes(content).slice(0, 1000).map(measure);
  const { zoom, left, top } = boxes.length ? view(boxes) : { zoom: MIN_ZOOM, left: 0, top: 0 };
  const X = (x: number) => (x - left) * zoom;
  const Y = (y: number) => (y - top) * zoom;
  const S = (size: number) => size * zoom;

  // The viewer's background and grid.
  draw.box(0, 0, W, H, 0, [38, 38, 38]);
  for (const [step, colour] of [[16, [43, 43, 43]], [128, [25, 25, 25]]] as [number, RGB][]) {
    for (let x = Math.ceil(left / step) * step; X(x) < W; x += step) draw.box(Math.round(X(x)), 0, 2, H, 0, colour);
    for (let y = Math.ceil(top / step) * step; Y(y) < H; y += step) draw.box(0, Math.round(Y(y)), W, 2, 0, colour);
  }

  const seen = (b: Box) => X(b.x) < W && Y(b.y - 40) < H && X(b.x + b.w) > 0 && Y(b.y + b.h) > 0;

  for (const b of boxes.filter((c) => c.kind.shape === 'comment' && seen(c)).slice(0, MAX_COMMENTS)) {
    const colour = commentColour(b.node) as RGB;
    draw.box(X(b.x), Y(b.y), S(b.w), S(b.h), S(5), colour, 0.75);
    draw.box(X(b.x) + 2, Y(b.y) + 2, S(b.w) - 4, S(b.h) - 4, S(5) - 2, mix(colour, [38, 38, 38], 0.82));
    draw.box(X(b.x) + 2, Y(b.y) + 2, S(b.w) - 4, S(34), S(4), mix(colour, [38, 38, 38], 0.4));
    // A title whose box starts left of the picture stays readable.
    const x = Math.max(X(b.x), 0) + S(10);
    draw.text(fit(short(b.kind.title), S(18), X(b.x + b.w) - x - S(8)), x, Y(b.y) + S(10), S(18), WHITE, true);
  }

  // Where each pin's dot is, by node and pin id.
  const spots = new Map<string, [number, number]>();
  const spot = (b: Box, pin: Pin): [number, number] => {
    if (b.kind.shape === 'knot') return [b.x + 21, b.y + 12];
    const inTitle = b.header ? titlePin(b.node) : undefined;
    if (pin === inTitle) return [b.x + b.w - 11.5, b.y + b.header / 2];
    const row = b.pins.filter((p) => p.output === pin.output && p !== inTitle).indexOf(pin);
    // A value node without a header centres its single row, like the rest.
    return [pin.output ? b.x + b.w - 14 : b.x + 14, b.y + b.header + 5 + row * 24 + 12];
  };
  for (const b of boxes) for (const pin of b.pins) spots.set(`${b.node.name} ${pin.id}`, spot(b, pin));

  let wires = 0;
  for (const b of boxes) {
    for (const pin of b.pins) {
      if (!pin.output) continue;
      for (let i = 0; i < Math.min(pin.links.length, 20) && wires < MAX_WIRES; i++) {
        const from = spots.get(`${b.node.name} ${pin.id}`)!;
        const to = spots.get(`${pin.links[i]} ${pin.linkIds[i]}`);
        if (!to) continue;
        const [ax, ay, c1x, c1y, c2x, c2y, bx, by] = curved({ x: from[0], y: from[1] }, { x: to[0], y: to[1] })
          .match(/-?[\d.]+(e[+-]?\d+)?/g)!.map(Number);
        const screen = [X(ax), Y(ay), X(c1x), Y(c1y), X(c2x), Y(c2y), X(bx), Y(by)];
        // The curve stays inside its control points: skip it when they are all off one side.
        const xs = screen.filter((_, n) => n % 2 === 0);
        const ys = screen.filter((_, n) => n % 2 === 1);
        if (Math.max(...xs) < 0 || Math.min(...xs) > W || Math.max(...ys) < 0 || Math.min(...ys) > H) continue;
        const drawn = wire(b.node, pin);
        draw.curve(screen, S(drawn.width), rgb(drawn.colour));
        wires++;
      }
    }
  }

  const dot = (pin: Pin, at: [number, number]) => {
    const [x, y] = [X(at[0]), Y(at[1])];
    const linked = pin.links.length > 0;
    if (pin.category === 'exec') {
      const shape = (r: number): [number, number][] => [[x - r, y - r], [x + r * 0.1, y - r], [x + r, y], [x + r * 0.1, y + r], [x - r, y + r]];
      draw.polygon(shape(S(6.5)), WHITE);
      if (!linked) draw.polygon(shape(S(4)), [20, 20, 20]);
      return;
    }
    const colour = rgb(pinColour(pin));
    if (pin.container === 'Array') {
      // A grid of nine squares; a free one has no middle.
      for (let i = 0; i < 9; i++) {
        if (i === 4 && !linked) continue;
        draw.box(x + S((i % 3) * 4 - 5.5), y + S(Math.floor(i / 3) * 4 - 5.5), S(3), S(3), 0, colour);
      }
      return;
    }
    if (pin.container === 'Map') {
      // Three rows: a square in the key's colour, then a bar in the value's.
      for (const up of [-6, -1.5, 3]) {
        draw.box(x - S(5.5), y + S(up), S(3), S(3), 0, colour);
        draw.box(x - S(1.5), y + S(up), S(7), S(3), 0, rgb(valueColour(pin)));
      }
      return;
    }
    if (pin.container) {
      // Braces, for a Set.
      for (const side of [-1, 1]) {
        const bar = (from: number, up: number, w: number, h: number) =>
          draw.box(x + S(side < 0 ? -from - w : from), y + S(up), S(w), S(h), 0, colour);
        bar(3, -7, 2, 14);
        bar(1, -7, 2, 2);
        bar(1, 5, 2, 2);
        bar(5, -1, 2, 2);
      }
      return;
    }
    const round = pin.category === 'delegate' ? S(1) : S(6);
    draw.box(x - S(5.5), y - S(5.5), S(11), S(11), round, colour);
    if (!linked) draw.box(x - S(3), y - S(3), S(6), S(6), round, [20, 20, 20]);
  };

  for (const b of boxes.filter((c) => c.kind.shape !== 'comment' && seen(c)).slice(0, MAX_NODES)) {
    const { node, kind } = b;
    const [x, y, w, h] = [X(b.x), Y(b.y), S(b.w), S(b.h)];
    if (kind.shape === 'knot') {
      if (b.pins[0]) draw.box(X(b.x + 21) - S(6), Y(b.y + 12) - S(6), S(12), S(12), S(6), rgb(pinColour(b.pins[0])));
      continue;
    }
    const radius = S(kind.shape === 'node' ? 9 : 15);
    draw.box(x - 1, y - 1, w + 2, h + 2, radius, [8, 8, 8]);
    const value = variablePin(node, true) ?? b.pins[0];
    if (kind.shape === 'variable') {
      const colour = rgb(kind.tint ?? (value ? pinColour(value) : '#888888'));
      draw.box(x, y, w, h, radius, (t) => mix(mix([17, 17, 17], colour, 0.45), [16, 16, 16], Math.min(1, t / 0.75)));
    } else draw.box(x, y, w, h, radius, [20, 22, 21]);

    if (b.header) {
      const variable = variablePin(node);
      const tint = kind.tone === 'variable' && variable ? rgb(pinColour(variable))
        : kind.tint ? rgb(kind.tint) : TINTS[kind.tone ?? 'other'] ?? TINTS.other;
      const shade = (t: number) => mix(BLACK, tint, 0.68 - 0.48 * t);
      draw.box(x, y, w, S(b.header), radius, shade);
      // Square off the bottom of the rounded header.
      draw.box(x, y + S(b.header) - radius, w, radius, 0, shade);
      draw.text(fit(short(kind.title), S(14), w - S(titlePin(node) ? 30 : 20)), x + S(10), y + S(8), S(14), WHITE, true);
      if (kind.subtitle) draw.text(fit(short(kind.subtitle), S(11), w - S(20)), x + S(10), y + S(27), S(11), [190, 190, 140]);
    }
    if (kind.shape === 'compact') {
      const size = S(22);
      draw.text(short(kind.title), x + (w - textWidth(short(kind.title), size)) / 2, y + h / 2 - size * 0.36, size, [150, 150, 150], true);
    }

    for (const pin of b.pins) {
      const at = spots.get(`${node.name} ${pin.id}`)!;
      const off = inactive(node, pin);
      if (!pin.unwirable) dot(off ? { ...pin, category: 'optional' } : pin, at);
      const size = S(12);
      const label = (kind.shape === 'compact' && !pin.parent) || (b.header && pin === titlePin(node)) ? '' : short(pinLabel(pin));
      const middle = Y(at[1]) - size * 0.36;
      const room = Math.max(0, w - S(34));
      const name = label ? fit(label, size, room) : '';
      const ink: RGB = off ? [110, 110, 110] : [218, 218, 218];
      if (pin.output) draw.text(name, X(at[0]) - S(12) - textWidth(name, size), middle, size, ink);
      else {
        draw.text(name, X(at[0]) + S(11), middle, size, ink);
        if (pin.links.length || kind.shape === 'compact') continue;
        const after = X(at[0]) + S(11) + (name ? textWidth(name, size) + S(8) : 0);
        const text = typedValue(node, pin);
        const own = materialValue(pin);
        if (own?.type === 'colour') draw.box(after, Y(at[1]) - S(7), S(28), S(14), S(2), rgb(own.text));
        else if ((pin.category === 'bool' && !pin.container) || own?.type === 'check') {
          draw.box(after, Y(at[1]) - S(6), S(12), S(12), S(2), [120, 120, 120]);
          draw.box(after + S(1), Y(at[1]) - S(5), S(10), S(10), S(2), [17, 17, 17]);
          if (pin.value === 'true') draw.box(after + S(3), Y(at[1]) - S(3), S(6), S(6), 0, [225, 225, 225]);
        } else if (text) {
          const cut = fit(text, S(11), x + w - after - S(14));
          draw.box(after, Y(at[1]) - S(9), textWidth(cut, S(11)) + S(10), S(18), S(4), [100, 100, 100]);
          draw.box(after + 2, Y(at[1]) - S(9) + 2, textWidth(cut, S(11)) + S(10) - 4, S(18) - 4, S(4) - 2, [17, 17, 17]);
          draw.text(cut, after + S(5), Y(at[1]) - S(11) * 0.36, S(11), [204, 204, 204]);
        }
      }
    }

    const sample = preview(node);
    if (sample) {
      const [px, py] = [x + (w - S(PREVIEW)) / 2, y + h - S(PREVIEW + 7)];
      draw.box(px - 1, py - 1, S(PREVIEW) + 2, S(PREVIEW) + 2, 0, BLACK);
      draw.box(px, py, S(PREVIEW), S(PREVIEW), 0, rgb(sample));
    }

    if (addsPins(node)) draw.text('Add pin +', x + w - textWidth('Add pin +', S(12)) - S(12), y + h - S(19), S(12), [218, 218, 218]);

    if (property(node, 'bCommentBubbleVisible') === 'True') {
      const note = short(unescape(property(node, 'NodeComment')));
      if (!note) continue;
      const cut = fit(note, S(13), S(320));
      draw.box(x, y - S(32), textWidth(cut, S(13)) + S(20), S(24), S(4), [70, 70, 70]);
      draw.text(cut, x + S(10), y - S(25), S(13), [235, 235, 235]);
    }
  }
  return draw.png();
}
