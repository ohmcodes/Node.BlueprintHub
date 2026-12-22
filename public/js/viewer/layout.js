// Where the widgets of a Designer paste sit on a screen, and how to move one. Our own, simplified take on
// Slate's layout: enough for panels, boxes, alignment and padding. Fonts and textures are not measured.

export const SCREEN = { width: 1920, height: 1080 };

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Edges */
/** @typedef {{ name: string, props: string[] }} Slot */
/** @typedef {{ name: string, cls: string, props: string[], slot: Slot | null, parent: Item | null, children: Item[] }} Item */
/** @typedef {{ item: Item, x: number, y: number, width: number, height: number, depth: number }} Box */

const objectName = (/** @type {string} */ value) => /([^'".:/]+)['"]*\s*$/.exec(value.slice(0, 500))?.[1] ?? '';

/** The widgets of a paste, each with its own properties and the slot its parent holds it in. */
export function readWidgets(/** @type {string} */ text) {
  /** @type {Map<string, Item>} */
  const all = new Map();
  /** @type {{ parent: Item, slot: Slot, content: string }[]} */
  const holds = [];
  let depth = 0;
  /** @type {Item | null} */
  let widget = null;
  /** @type {(Slot & { content: string }) | null} */
  let slot = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('Begin Object')) {
      depth++;
      const name = /\bName="([^"]*)"/.exec(line)?.[1] ?? '';
      if (depth === 1) {
        const cls = /\bClass=([^\s]+)/.exec(line)?.[1]?.replace(/['"]+$/, '').split('.').pop()?.replace(/_C$/, '') ?? '';
        widget = name && cls && !/WidgetSlotPair|Slot$/.test(cls) ? { name, cls, props: [], slot: null, parent: null, children: [] } : null;
        if (widget) all.set(name, widget);
      } else if (depth === 2 && !/\bClass=/.test(line)) slot = { name, props: [], content: '' };
    } else if (line === 'End Object') {
      if (depth === 2 && slot && widget) {
        if (slot.content) holds.push({ parent: widget, slot: { name: slot.name, props: slot.props }, content: slot.content });
        slot = null;
      }
      depth = Math.max(0, depth - 1);
    } else if (depth === 1) widget?.props.push(line);
    else if (depth === 2 && slot) {
      if (line.startsWith('Content=')) slot.content = objectName(line.slice(8));
      else slot.props.push(line);
    }
  }
  for (const { parent, slot: held, content } of holds) {
    const child = all.get(content);
    // Held once only, and never by itself or its own descendant.
    if (!child || child.parent) continue;
    let up = /** @type {Item | null} */ (parent);
    while (up && up !== child) up = up.parent;
    if (up) continue;
    child.parent = parent;
    child.slot = held;
    parent.children.push(child);
  }
  return [...all.values()].filter((w) => !w.parent);
}

const prop = (/** @type {string[]} */ props, /** @type {string} */ key) =>
  props.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1) ?? '';

/** One number out of `(Left=1.0,Top=2.0)`, or the fallback. */
const part = (/** @type {string} */ value, /** @type {string} */ key, fallback = 0) => {
  const found = new RegExp(`[(,]${key}=(-?[\\d.]+)`).exec(value);
  return found ? Number(found[1]) : fallback;
};

const edges = (/** @type {string} */ value, /** @type {Edges} */ fallback = { left: 0, top: 0, right: 0, bottom: 0 }) => (value ? {
  left: part(value, 'Left'), top: part(value, 'Top'), right: part(value, 'Right'), bottom: part(value, 'Bottom'),
} : fallback);

const vector = (/** @type {string} */ value) => (value ? { width: part(value, 'X'), height: part(value, 'Y') } : null);

/** One top level member of a struct such as `(A=1,B=(C=2))`, or empty. */
function member(/** @type {string} */ value, /** @type {string} */ key) {
  let depth = 0;
  let quoted = false;
  let from = -1;
  for (let i = 0, start = 1; i < value.length; i++) {
    const c = value[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '(') depth++;
    else if (depth === 1 && (c === ',' || c === ')')) {
      if (from >= 0) return value.slice(from, i);
      start = i + 1;
    } else if (c === ')') depth--;
    else if (depth === 1 && c === '=' && from < 0 && value.slice(start, i) === key) from = i + 1;
  }
  return '';
}

/** A linear colour. Unreal leaves out the parts that are still 1, the default of every colour read here. */
const colour = (/** @type {string} */ value) =>
  ['R', 'G', 'B', 'A'].map((k) => Math.min(1, Math.max(0, part(value, k, 1))));

/** Where a widget keeps the colour of its box, and the brush that colour tints. */
const PAINTED = /** @type {Record<string, { tint: string, brush: string[] }>} */ ({
  Image: { tint: 'ColorAndOpacity', brush: ['Brush'] },
  Border: { tint: 'BrushColor', brush: ['Background'] },
  Button: { tint: 'BackgroundColor', brush: ['WidgetStyle', 'Normal'] },
});

/** The CSS colour of a widget drawn without a texture, or empty when the paste gives it none. */
export function fill(/** @type {Item} */ item) {
  const where = Object.hasOwn(PAINTED, item.cls) ? PAINTED[item.cls] : null;
  if (!where) return '';
  const [first, ...rest] = where.brush;
  const brush = rest.reduce(member, prop(item.props, first));
  const texture = member(brush, 'ResourceObject');
  // A texture cannot be drawn here, and a flat block of its tint would not look like it.
  if ((texture && texture !== 'None') || member(brush, 'DrawAs') === 'NoDrawType') return '';
  const tint = member(brush, 'TintColor');
  const specified = member(tint, 'ColorUseRule').includes('Foreground') ? '' : member(tint, 'SpecifiedColor');
  const own = prop(item.props, where.tint);
  if (!own && !specified) return '';
  const a = colour(own);
  const b = colour(specified);
  const [r, g, bl, alpha] = a.map((v, i) => v * b[i]);
  // Unreal's colours are linear; the screen wants sRGB.
  const srgb = (/** @type {number} */ v) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
  return `rgb(${srgb(r)} ${srgb(g)} ${srgb(bl)} / ${Math.round(alpha * 1000) / 1000})`;
}

const STACKS = /** @type {Record<string, 'x' | 'y'>} */ ({
  HorizontalBox: 'x', VerticalBox: 'y', ScrollBox: 'y', StackBox: 'y', WrapBox: 'x',
});

/** What a panel's child does when its slot says nothing. */
function align(/** @type {Item} */ child, /** @type {'Horizontal' | 'Vertical'} */ way) {
  const said = /Align_(\w+)/.exec(prop(child.slot?.props ?? [], `${way}Alignment`))?.[1];
  if (said) return said;
  const parent = child.parent?.cls ?? '';
  if (parent === 'Overlay') return way === 'Horizontal' ? 'Left' : 'Top';
  return parent === 'Button' ? 'Center' : 'Fill';
}

/** The size a widget would like, without being told. */
export function desired(/** @type {Item} */ item, depth = 0) {
  if (depth > 30) return { width: 0, height: 0 };
  const inner = item.children.map((c) => {
    const size = desired(c, depth + 1);
    const pad = edges(prop(c.slot?.props ?? [], 'Padding'));
    return { width: size.width + pad.left + pad.right, height: size.height + pad.top + pad.bottom };
  });
  const most = (/** @type {'width' | 'height'} */ k) => Math.max(0, ...inner.map((s) => s[k]));
  const sum = (/** @type {'width' | 'height'} */ k) => inner.reduce((n, s) => n + s[k], 0);

  if (item.cls === 'SizeBox') {
    const width = prop(item.props, 'bOverride_WidthOverride') === 'True' ? Number(prop(item.props, 'WidthOverride')) : most('width');
    const height = prop(item.props, 'bOverride_HeightOverride') === 'True' ? Number(prop(item.props, 'HeightOverride')) : most('height');
    return { width: width || 100, height: height || 100 };
  }
  if (inner.length) {
    const way = STACKS[item.cls];
    if (way === 'x') return { width: sum('width'), height: most('height') };
    if (way === 'y') return { width: most('width'), height: sum('height') };
    return { width: most('width'), height: most('height') };
  }
  // A user widget's own size is in another asset; a property named like a size is the best there is.
  const named = vector(item.props.find((l) => /Size=\(X=/.test(l))?.replace(/^[^=]*=/, '') ?? '');
  if (named) return named;
  if (item.cls === 'TextBlock' || item.cls === 'RichTextBlock') {
    const size = part(prop(item.props, 'Font'), 'Size', 24);
    const words = /"((?:\\.|[^"\\])*)"\)*$/.exec(prop(item.props, 'Text'))?.[1] ?? 'Text Block';
    return { width: Math.round(words.length * size * 0.75), height: Math.round(size * 1.7) };
  }
  if (item.cls === 'Image') return vector(/ImageSize=(\([^)]*\))/.exec(prop(item.props, 'Brush'))?.[1] ?? '') ?? { width: 32, height: 32 };
  if (item.cls === 'ProgressBar' || item.cls === 'Slider') return { width: 200, height: 24 };
  if (item.cls === 'Button') return { width: 100, height: 40 };
  return STACKS[item.cls] || /Panel|Overlay|Border/.test(item.cls) ? { width: 200, height: 100 } : { width: 100, height: 100 };
}

/** One axis of an aligned child: where it starts and how long it is, inside its parent less the padding. */
function place(/** @type {string} */ how, /** @type {number} */ start, /** @type {number} */ room,
  /** @type {number} */ before, /** @type {number} */ after, /** @type {number} */ want) {
  const free = room - before - after;
  if (how === 'Fill') return [start + before, Math.max(0, free)];
  if (how === 'Center') return [start + before + (free - want) / 2, want];
  if (how === 'Right' || how === 'Bottom') return [start + room - after - want, want];
  return [start + before, want];
}

const LAYOUT = (/** @type {Item} */ item) => {
  const data = prop(item.slot?.props ?? [], 'LayoutData');
  const offsets = /Offsets=(\([^)]*\))/.exec(data)?.[1] ?? '';
  const min = /Minimum=(\([^)]*\))/.exec(data)?.[1] ?? '';
  const max = /Maximum=(\([^)]*\))/.exec(data)?.[1] ?? '';
  const pivot = /Alignment=(\([^)]*\))/.exec(data)?.[1] ?? '';
  return {
    // A new canvas slot is 100 by 30 at the top left.
    offsets: edges(offsets, { left: 0, top: 0, right: 100, bottom: 30 }),
    min: { x: part(min, 'X'), y: part(min, 'Y') }, max: { x: part(max, 'X'), y: part(max, 'Y') },
    pivot: { x: part(pivot, 'X'), y: part(pivot, 'Y') },
    auto: prop(item.slot?.props ?? [], 'bAutoSize') === 'True',
  };
};

/** @returns {Box[]} every widget's place on the screen, parents before their children */
export function layout(/** @type {Item[]} */ roots) {
  /** @type {Box[]} */
  const boxes = [];
  const add = (/** @type {Item} */ item, /** @type {number} */ x, /** @type {number} */ y,
    /** @type {number} */ width, /** @type {number} */ height, /** @type {number} */ depth) => {
    boxes.push({ item, x, y, width, height, depth });
    if (depth > 30) return;
    const inside = (/** @type {Item} */ c, /** @type {number[]} */ area) => {
      const pad = edges(prop(c.slot?.props ?? [], 'Padding'),
        item.cls === 'Button' ? { left: 4, top: 2, right: 4, bottom: 2 } : undefined);
      const want = desired(c);
      const [cx, w] = place(align(c, 'Horizontal'), area[0], area[2], pad.left, pad.right, want.width);
      const [cy, h] = place(align(c, 'Vertical'), area[1], area[3], pad.top, pad.bottom, want.height);
      add(c, cx, cy, w, h, depth + 1);
    };
    const way = STACKS[item.cls];
    if (item.cls === 'CanvasPanel') {
      // Drawn in this order, so a higher ZOrder ends up on top.
      const z = (/** @type {Item} */ c) => Number(prop(c.slot?.props ?? [], 'ZOrder')) || 0;
      for (const c of [...item.children].sort((a, b) => z(a) - z(b))) {
        const at = LAYOUT(c);
        const want = desired(c);
        const axis = (/** @type {number} */ start, /** @type {number} */ room, /** @type {number} */ min, /** @type {number} */ max,
          /** @type {number} */ near, /** @type {number} */ far, /** @type {number} */ pivot, /** @type {number} */ content) => {
          if (min !== max) return [start + min * room + near, Math.max(0, (max - min) * room - near - far)];
          const size = at.auto ? content : far;
          return [start + min * room + near - pivot * size, size];
        };
        const [cx, w] = axis(x, width, at.min.x, at.max.x, at.offsets.left, at.offsets.right, at.pivot.x, want.width);
        const [cy, h] = axis(y, height, at.min.y, at.max.y, at.offsets.top, at.offsets.bottom, at.pivot.y, want.height);
        add(c, cx, cy, w, h, depth + 1);
      }
    } else if (way) {
      const long = way === 'x' ? width : height;
      const sized = item.children.map((c) => {
        const size = prop(c.slot?.props ?? [], 'Size');
        const pad = edges(prop(c.slot?.props ?? [], 'Padding'));
        const gap = way === 'x' ? pad.left + pad.right : pad.top + pad.bottom;
        const fill = size.includes('SizeRule=Fill') ? part(size, 'Value', 1) : 0;
        return { c, fill, length: fill ? gap : desired(c)[way === 'x' ? 'width' : 'height'] + gap };
      });
      const spare = Math.max(0, long - sized.reduce((n, s) => n + s.length, 0));
      const shares = sized.reduce((n, s) => n + s.fill, 0);
      let at = 0;
      for (const { c, fill, length } of sized) {
        const take = length + (fill ? (spare * fill) / shares : 0);
        inside(c, way === 'x' ? [x + at, y, take, height] : [x, y + at, width, take]);
        at += take;
      }
    } else for (const c of item.children) inside(c, [x, y, width, height]);
  };
  for (const root of roots) {
    // A panel at the top fills the screen; anything else copied on its own keeps its size.
    const fills = /Panel|Overlay|Border|Box|Switcher/.test(root.cls) && root.cls !== 'SizeBox';
    const size = fills ? SCREEN : desired(root);
    add(root, 0, 0, size.width, size.height, 0);
  }
  return boxes;
}

/** The widget that moves when this one is dragged: the nearest placed by a canvas or an overlay. */
export function movable(/** @type {Item} */ item) {
  for (let at = /** @type {Item | null} */ (item); at; at = at.parent) {
    if (at.parent?.cls === 'CanvasPanel' || at.parent?.cls === 'Overlay') return at;
  }
  return null;
}

const number = (/** @type {number} */ n) => n.toFixed(6);
const struct = (/** @type {Record<string, number>} */ values) =>
  `(${Object.entries(values).filter(([, v]) => v).map(([k, v]) => `${k}=${number(v)}`).join(',')})`;

/** Sets or adds one property line in the slot's block inside its parent's block. */
function writeSlot(/** @type {string} */ text, /** @type {string} */ parent, /** @type {string} */ slot,
  /** @type {string} */ key, /** @type {string} */ value) {
  const lines = text.split('\n');
  let depth = 0;
  let inParent = false;
  let inSlot = false;
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (line.startsWith('Begin Object')) {
      depth++;
      const name = /\bName="([^"]*)"/.exec(line)?.[1];
      if (depth === 1) inParent = name === parent;
      else if (depth === 2 && inParent && !/\bClass=/.test(line)) inSlot = name === slot;
    } else if (line === 'End Object') {
      if (depth === 2 && inSlot) {
        lines.splice(i, 0, `${/^\s*/.exec(raw)?.[0] ?? ''}   ${key}=${value}`);
        return lines.join('\n');
      }
      depth--;
    } else if (inSlot && depth === 2 && line.startsWith(`${key}=`)) {
      lines[i] = `${/^\s*/.exec(raw)?.[0] ?? ''}${key}=${value}`;
      return lines.join('\n');
    }
  }
  return text;
}

/** Moves a widget by screen units, changing only its slot's padding or canvas offsets. */
export function moveWidget(/** @type {string} */ text, /** @type {string} */ name, /** @type {number} */ dx, /** @type {number} */ dy) {
  const find = (/** @type {Item[]} */ items) => {
    for (const item of items) {
      if (item.name === name) return item;
      const found = /** @type {Item | null} */ (find(item.children));
      if (found) return found;
    }
    return null;
  };
  const found = find(readWidgets(text));
  const item = found && movable(found);
  if (!item?.parent || !item.slot || (!dx && !dy)) return text;
  if (item.parent.cls === 'CanvasPanel') {
    const at = LAYOUT(item);
    const o = { ...at.offsets };
    o.left += dx;
    o.top += dy;
    // A stretched side is measured from the far anchor.
    if (at.min.x !== at.max.x) o.right -= dx;
    if (at.min.y !== at.max.y) o.bottom -= dy;
    const data = prop(item.slot.props, 'LayoutData');
    const offsets = `Offsets=${struct({ Left: o.left, Top: o.top, Right: o.right, Bottom: o.bottom })}`;
    // Offsets come first in the struct; anything else stays as it was.
    const next = !data ? `(${offsets})` : /Offsets=\([^)]*\)/.test(data) ? data.replace(/Offsets=\([^)]*\)/, offsets)
      : data.replace('(', `(${offsets},`);
    return writeSlot(text, item.parent.name, item.slot.name, 'LayoutData', next);
  }
  const p = edges(prop(item.slot.props, 'Padding'));
  const shift = (/** @type {string} */ how, /** @type {'left' | 'top'} */ near, /** @type {'right' | 'bottom'} */ far, /** @type {number} */ by) => {
    if (how === 'Right' || how === 'Bottom') p[far] -= by;
    else if (how === 'Left' || how === 'Top') p[near] += by;
    else { p[near] += by; p[far] -= by; }
  };
  shift(align(item, 'Horizontal'), 'left', 'right', dx);
  shift(align(item, 'Vertical'), 'top', 'bottom', dy);
  return writeSlot(text, item.parent.name, item.slot.name, 'Padding',
    struct({ Left: p.left, Top: p.top, Right: p.right, Bottom: p.bottom }));
}

/** The widgets that can be added from the Designer, with the size a new one gets on a canvas. */
export const NEW_WIDGETS = /** @type {const} */ ({
  Button: [200, 70], TextBlock: [240, 48], Image: [128, 128], ProgressBar: [300, 32], Slider: [300, 32], CheckBox: [40, 40],
});

// Unreal does not work out the parent from `Slots`: without the `Parent` line it pastes the child at the top.
const slotBlock = (/** @type {string} */ panel, /** @type {string} */ parent, /** @type {string} */ slot,
  /** @type {string} */ cls, /** @type {string} */ name, /** @type {string} */ place) => [
  `   Begin Object Class=/Script/UMG.${panel}Slot Name="${slot}"`, '   End Object',
  `   Begin Object Name="${slot}"`, ...(place ? [`      ${place}`] : []),
  `      Parent="/Script/UMG.${panel}'${parent}'"`,
  `      Content="/Script/UMG.${cls}'${name}'"`, '   End Object',
  `   Slots(__N__)="/Script/UMG.${panel}Slot'${slot}'"`,
];

/** A free name: Button_0, Button_1... */
const free = (/** @type {string} */ text, /** @type {string} */ base) => {
  let i = 0;
  while (text.includes(`Name="${base}_${i}"`)) i++;
  return `${base}_${i}`;
};

/** Panels made for many children. One of these at the top is the author's layout, so it is left there. */
const PANELS = new Set(['CanvasPanel', 'Overlay', 'HorizontalBox', 'VerticalBox', 'ScrollBox', 'StackBox', 'WrapBox',
  'GridPanel', 'UniformGridPanel', 'WidgetSwitcher']);

const emptyCanvas = (/** @type {string} */ name) => `Begin Object Class=/Script/UMG.CanvasPanel Name="${name}"\nEnd Object\n`;

/** A widget copied on its own cannot take another, so it goes on a new canvas when one is to join it. */
function onCanvas(/** @type {string} */ text) {
  const roots = readWidgets(text);
  if (roots.some((w) => w.cls === 'CanvasPanel' || w.cls === 'Overlay') || (roots.length === 1 && PANELS.has(roots[0].cls))) return text;
  return roots.length ? pasteWidgets(emptyCanvas(free(text, 'CanvasPanel')), text).content : text;
}

/**
 * Puts a new widget on the root canvas or overlay, making a canvas first where there is none to take it.
 * @returns {{ content: string, name: string, error: string }}
 */
export function addWidget(/** @type {string} */ text, /** @type {keyof typeof NEW_WIDGETS} */ cls) {
  const start = text.trim() ? onCanvas(text.replace(/\r\n/g, '\n').replace(/\n*$/, '\n')) : emptyCanvas('CanvasPanel_0');
  const root = readWidgets(start).find((w) => w.cls === 'CanvasPanel' || w.cls === 'Overlay');
  if (!root) return { content: text, name: '', error: 'Widgets can be added to a canvas or overlay at the top.' };
  const name = free(start, cls);
  const slot = free(start, `${root.cls}Slot`);
  const [width, height] = NEW_WIDGETS[cls];
  // Each new one a little further down, so it does not hide the last.
  const at = 80 + (root.children.length % 8) * 90;
  const place = root.cls === 'CanvasPanel'
    ? `LayoutData=(Offsets=(Left=${number(at)},Top=${number(at)},Right=${number(width)},Bottom=${number(height)}))`
    : `Padding=(Left=${number(at)},Top=${number(at)})`;
  const lines = start.split('\n');
  const from = lines.findIndex((l) => l.startsWith('Begin Object') && l.includes(`Name="${root.name}"`));
  const end = lines.findIndex((l, i) => i > from && l.trimEnd() === 'End Object');
  const count = lines.slice(from, end).filter((l) => /^\s+Slots\(\d+\)=/.test(l)).length;
  lines.splice(end, 0, ...slotBlock(root.cls, root.name, slot, cls, name, place).map((l) => l.replace('__N__', String(count))));
  const size = cls === 'Image' ? [`   Brush=(ImageSize=(X=${number(width)},Y=${number(height)}))`] : [];
  lines.push(...[`Begin Object Class=/Script/UMG.${cls} Name="${name}"`, ...size, 'End Object'], '');
  return { content: lines.join('\n').replace(/\n{2,}/g, '\n'), name, error: '' };
}

/** Takes out a widget, everything it holds, and its parent's slot for it. */
export function removeWidget(/** @type {string} */ text, /** @type {string} */ name) {
  const all = /** @type {Item[]} */ ([]);
  const walk = (/** @type {Item} */ item) => { all.push(item); item.children.forEach(walk); };
  readWidgets(text).forEach(walk);
  const item = all.find((w) => w.name === name);
  if (!item) return text;
  const gone = new Set();
  const mark = (/** @type {Item} */ w) => { gone.add(w.name); w.children.forEach(mark); };
  mark(item);
  const out = [];
  let depth = 0;
  let skipping = false;
  let inParent = false;
  let inSlot = false;
  let slots = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('Begin Object')) {
      depth++;
      const own = /\bName="([^"]*)"/.exec(line)?.[1] ?? '';
      if (depth === 1) {
        skipping = gone.has(own);
        inParent = own === item.parent?.name;
        slots = 0;
      } else if (depth === 2 && inParent) inSlot = own === item.slot?.name;
    }
    const slotLine = inParent && depth === 1 ? /^(\s*)Slots\(\d+\)=(.*)$/.exec(raw) : null;
    if (slotLine) {
      // The remaining slots are numbered again.
      if (!slotLine[2].includes(`'${item.slot?.name}'`)) out.push(`${slotLine[1]}Slots(${slots++})=${slotLine[2]}`);
    } else if (!skipping && !inSlot) out.push(raw);
    if (line === 'End Object') {
      if (depth === 2) inSlot = false;
      if (depth === 1) skipping = inParent = false;
      depth = Math.max(0, depth - 1);
    }
  }
  return out.join('\n');
}

/** Whether clipboard text is widgets from the Designer, not graph nodes. */
export const isWidgetText = (/** @type {string} */ text) => /^Begin Object Class=\/Script\/UMG(Editor)?\./m.test(text);

/**
 * Widgets copied in Unreal, added to the Designer. An empty one takes the text as copied; otherwise what is
 * at the top of the paste goes on the root canvas or overlay (made if need be), with new names where they are taken.
 * @returns {{ content: string, name: string, error: string }}
 */
export function pasteWidgets(/** @type {string} */ text, /** @type {string} */ pasted) {
  let incoming = pasted.replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
  if (!readWidgets(incoming).length) return { content: text, name: '', error: 'That is not copied Designer widgets.' };
  if (!readWidgets(text).length) return { content: incoming, name: readWidgets(incoming)[0].name, error: '' };
  const host = onCanvas(text);
  const root = readWidgets(host).find((w) => w.cls === 'CanvasPanel' || w.cls === 'Overlay');
  if (!root) return { content: text, name: '', error: 'Widgets can be added to a canvas or overlay at the top.' };

  for (const [, name] of [...incoming.matchAll(/^Begin Object Class=\S+ Name="([^"]+)"/gm)]) {
    if (!host.includes(`Name="${name}"`)) continue;
    const base = name.replace(/_\d+$/, '');
    let i = 0;
    while (host.includes(`Name="${base}_${i}"`) || incoming.includes(`Name="${base}_${i}"`)) i++;
    const next = `${base}_${i}`;
    const exact = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // The block's own name, and every place that points at it.
    incoming = incoming.replace(new RegExp(`(Name="|WidgetName="|')${exact}(?=["'])`, 'g'), (_, before) => `${before}${next}`);
  }

  const lines = host.replace(/\n*$/, '').split('\n');
  const from = lines.findIndex((l) => l.startsWith('Begin Object') && l.includes(`Name="${root.name}"`));
  const end = lines.findIndex((l, i) => i > from && l.trimEnd() === 'End Object');
  let count = lines.slice(from, end).filter((l) => /^\s+Slots\(\d+\)=/.test(l)).length;
  const slots = [];
  const added = readWidgets(incoming);
  let held = host;
  for (const [i, widget] of added.entries()) {
    const slot = free(held, `${root.cls}Slot`);
    held += `Name="${slot}"`;
    const path = new RegExp(`^Begin Object Class=(\\S+) Name="${widget.name}"`, 'm').exec(incoming)?.[1] ?? '';
    const at = 80 + ((root.children.length + i) % 8) * 90;
    const place = root.cls === 'CanvasPanel'
      ? `LayoutData=(Offsets=(Left=${number(at)},Top=${number(at)},Right=${number(desired(widget).width)},Bottom=${number(desired(widget).height)}))`
      : `Padding=(Left=${number(at)},Top=${number(at)})`;
    slots.push(...slotBlock(root.cls, root.name, slot, '', '', place).map((l) => l
      .replace('__N__', String(count))
      .replace(/Content=.*$/, `Content="${path}'${widget.name}'"`)));
    count++;
  }
  lines.splice(end, 0, ...slots);
  return { content: `${lines.join('\n')}\n${incoming}`, name: added[0].name, error: '' };
}
