// Changes to graph text. Every function takes clipboard text and returns new clipboard text,
// touching only the lines it has to, so the result still pastes into Unreal.
import { conversionBetween } from './catalog.js';
import { look, words } from './kinds.js';
import { parseNodes, readText, TEXT_VALUE } from './parse.js';

/** @typedef {import('./parse.js').GraphNode} GraphNode */
/** @typedef {import('./parse.js').Pin} Pin */
/** @typedef {{ node: string, pin: string }} End one pin of one node */

export const MAX_EDIT_NODES = 1000;

const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const join = (/** @type {string[]} */ blocks) => (blocks.length ? `${blocks.join('\n')}\n` : '');

/** Puts `Key=value,` into a pin line ahead of the first of `before`, else at its end. */
function insert(/** @type {string} */ line, /** @type {string} */ part, /** @type {RegExp} */ before) {
  const next = before.exec(line);
  return next ? line.slice(0, next.index) + part + line.slice(next.index) : line.replace(/,?\)\s*$/, () => `,${part})`);
}

/** The line of one pin in a node block. */
const pinLine = (/** @type {string} */ pin) => new RegExp(`^[ \\t]*CustomProperties Pin \\(PinId=${escape(pin)},.*$`, 'm');

/** Rewrites one pin's `LinkedTo` in a node block. */
function writeLinks(/** @type {string} */ block, /** @type {string} */ pin, /** @type {End[]} */ links) {
  return block.replace(pinLine(pin), (found) => {
    const bare = found.replace(/LinkedTo=\([^)]*\),?/, '');
    if (!links.length) return bare;
    const linked = `LinkedTo=(${links.map((l) => `${l.node} ${l.pin},`).join('')}),`;
    return insert(bare, linked, /SubPins=\(|ParentPin=|PersistentGuid=/);
  });
}

/** Replaces a `Key=value` line of a block, or adds it before the block ends. */
function writeValue(/** @type {string} */ block, /** @type {string} */ key, /** @type {string | number} */ value) {
  const line = new RegExp(`^([ \\t]*)${key}=.*$`, 'm');
  if (line.test(block)) return block.replace(line, (_, indent) => `${indent}${key}=${value}`);
  return block.replace(/\n([ \t]*End Object)$/, (_, end) => `\n   ${key}=${value}\n${end}`);
}

/**
 * Writes or removes one node's comment bubble, as the editor keeps it. A material node's comment also lives
 * on its expression, as `Desc`, which is what the material editor reads back.
 */
function writeComment(/** @type {string} */ block, /** @type {string} */ comment, /** @type {boolean} */ material) {
  const quoted = `"${comment.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\r\\n')}"`;
  /** @type {string[]} the `Begin Object` lines that are open: the node, then an object inside it */
  const open = [];
  const out = [];
  /** Which key holds the words in the innermost open object, or empty if it holds none. */
  const holds = () => {
    if (open.length === 1) return 'NodeComment';
    return material && open.length === 2 && /^Begin Object Name="MaterialExpression/.test(open[1]) ? 'Desc' : '';
  };
  for (const line of block.split('\n')) {
    const bare = line.trim();
    if (bare.startsWith('Begin Object')) open.push(bare);
    else if (bare === 'End Object') {
      const key = holds();
      const indent = '   '.repeat(open.length);
      if (key && comment) out.push(`${indent}${key}=${quoted}`, `${indent}bCommentBubbleVisible=True`);
      open.pop();
    } else if (holds()) {
      // Whether the bubble is pinned stays as it was, unless the comment goes.
      const drop = bare.startsWith(`${holds()}=`) || bare.startsWith('bCommentBubbleVisible=')
        || (!comment && bare.startsWith('bCommentBubblePinned='));
      if (drop) continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

export const MAX_COMMENT = 1000;

/** Gives a node a comment bubble, changes it, or with empty text removes it. */
export function setComment(/** @type {string} */ content, /** @type {string} */ name, /** @type {string} */ text) {
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B-\x1F]/g, '').slice(0, MAX_COMMENT).trimEnd();
  const comment = clean.trim() ? clean : '';
  return join(parseNodes(content).map((node) => (node.name === name && node.cls !== 'EdGraphNode_Comment'
    && node.cls !== 'MaterialGraphNode_Comment' ? writeComment(node.raw, comment, node.cls === 'MaterialGraphNode') : node.raw)));
}

/** The links of a graph, open for changes; `text()` writes them back. */
function wiring(/** @type {string} */ content) {
  const nodes = parseNodes(content);
  const byName = new Map(nodes.map((n) => [n.name, n]));
  /** @type {Map<string, End[]>} */
  const changed = new Map();
  const pinOf = (/** @type {End} */ end) => byName.get(end.node)?.pins.find((p) => p.id === end.pin);
  /** @returns {End[]} */
  const links = (/** @type {End} */ end) => {
    const now = changed.get(`${end.node} ${end.pin}`);
    if (now) return now;
    const pin = pinOf(end);
    return pin ? pin.links.map((node, i) => ({ node, pin: pin.linkIds[i] })) : [];
  };
  const set = (/** @type {End} */ end, /** @type {End[]} */ value) => changed.set(`${end.node} ${end.pin}`, value);
  const without = (/** @type {End} */ from, /** @type {End} */ to) => set(from, links(from).filter((l) => l.node !== to.node || l.pin !== to.pin));
  return {
    nodes,
    pinOf,
    links,
    add(/** @type {End} */ a, /** @type {End} */ b) { set(a, [...links(a), b]); set(b, [...links(b), a]); },
    cut(/** @type {End} */ a, /** @type {End} */ b) { without(a, b); without(b, a); },
    text(/** @type {(node: GraphNode) => boolean} */ keep = () => true) {
      return join(nodes.filter(keep).map((node) => node.pins.reduce((block, pin) => {
        const value = changed.get(`${node.name} ${pin.id}`);
        return value ? writeLinks(block, pin.id, value) : block;
      }, node.raw)));
    },
  };
}

const NUMBERS = ['real', 'float', 'double'];
/** Pin categories only material graphs use; which values fit there is left to the editor's compiler. */
const MATERIAL_PINS = ['', 'required', 'optional', 'mask', 'materialinput'];

/** Why two pins cannot be wired, or empty if they can. */
export function whyNot(/** @type {Pin} */ a, /** @type {Pin} */ b) {
  if (a.output === b.output) return 'Wire an output to an input.';
  const [from, to] = a.output ? [a, b] : [b, a];
  // A wildcard that is already a collection, as an array function's array pin is, takes no single value.
  // A reroute's wildcard is not one, so it takes either.
  const fixed = [[a, b], [b, a]].some(([wild, other]) => wild.category === 'wildcard' && wild.container
    && wild.container !== other.container && !(other.category === 'wildcard' && !other.container));
  if (fixed) return 'One pin is a single value and the other a collection.';
  if (a.category === 'wildcard' || b.category === 'wildcard') return '';
  if (MATERIAL_PINS.includes(a.category) && MATERIAL_PINS.includes(b.category)) return '';
  if ((a.category === 'exec') !== (b.category === 'exec')) return 'Execution pins only connect to execution pins.';
  const same = a.category === b.category || (NUMBERS.includes(a.category) && NUMBERS.includes(b.category));
  if (!same) return `A ${a.category} pin does not fit a ${b.category} pin.`;
  if (a.container !== b.container) return 'One pin is a single value and the other a collection.';
  if (a.category === 'struct' && a.subObject && b.subObject && a.subObject !== b.subObject) {
    return `A ${a.subObject} does not fit a ${b.subObject}.`;
  }
  // An enum gives a plain byte, but only its own values go into it.
  if (a.category === 'byte' && to.subObject && to.subObject !== from.subObject) {
    return `A ${from.subObject || 'byte'} does not fit a ${to.subObject}.`;
  }
  // Which other classes fit is for Unreal to say, but a plain Object never goes into a narrower one.
  if (from.subObject === 'Object' && to.subObject && to.subObject !== 'Object' && ['object', 'class', 'softobject', 'softclass'].includes(a.category)) {
    return `An Object must be cast to ${to.subObject} first.`;
  }
  return '';
}

/** Why a typed value does not suit a pin, or empty if it does. */
function badValue(/** @type {Pin} */ pin, /** @type {string} */ value) {
  if (['int', 'int64', 'byte'].includes(pin.category) && !pin.subObject) return /^-?\d+$/.test(value) ? '' : 'Type a whole number.';
  if (NUMBERS.includes(pin.category)) return /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(value) ? '' : 'Type a number.';
  return value.length > 4000 ? 'That is too long.' : '';
}

/**
 * Writes the value typed on one unwired input pin.
 * @returns {{ content: string, error: string }}
 */
export function setValue(/** @type {string} */ content, /** @type {End} */ end, /** @type {string} */ value) {
  const nodes = parseNodes(content);
  const pin = nodes.find((n) => n.name === end.node)?.pins.find((p) => p.id === end.pin);
  if (!pin || pin.output || pin.links.length) return { content, error: 'That pin takes no value.' };
  const error = badValue(pin, value);
  if (error) return { content, error };
  const quoted = `"${value.replace(/[\\"]/g, '\\$&').replace(/\r?\n/g, '\\r\\n')}"`;
  const line = new RegExp(`^[ \\t]*CustomProperties Pin \\(PinId=${escape(end.pin)},.*$`, 'm');
  const write = (/** @type {string} */ found) => {
    const text = pin.category === 'text';
    const old = (text ? TEXT_VALUE : /[(,]DefaultValue="(?:\\.|[^"\\])*"/).exec(found);
    // A localised text keeps its namespace and key.
    const kept = text && old?.[1].startsWith('NSLOCTEXT') ? old[1] : 'INVTEXT(';
    const set = text ? `DefaultTextValue=${kept}${quoted})` : `DefaultValue=${quoted}`;
    if (old) return found.slice(0, old.index + 1) + set + found.slice(old.index + old[0].length);
    // Unreal writes it just ahead of these.
    const next = /AutogeneratedDefaultValue=|LinkedTo=|PersistentGuid=/.exec(found)?.[0];
    return next ? found.replace(next, () => `${set},${next}`) : found.replace(/,?\)\s*$/, () => `,${set},)`);
  };
  return { content: join(nodes.map((n) => (n.name === end.node ? n.raw.replace(line, write) : n.raw))), error: '' };
}

/**
 * Wires two pins. As in the editor, an execution output and a data input hold one wire, so theirs is replaced.
 * @returns {{ content: string, error: string }}
 */
export function connect(/** @type {string} */ content, /** @type {End} */ a, /** @type {End} */ b) {
  const graph = wiring(content);
  const first = graph.pinOf(a);
  const second = graph.pinOf(b);
  if (!first || !second) return { content, error: 'That pin is not there.' };
  if (a.node === b.node) return { content, error: 'A node cannot be wired to itself.' };
  // An array node's element pins are wildcards that cannot become a collection themselves.
  const nested = [[a, first, second], [b, second, first]].some(([end, pin, other]) => pin.category === 'wildcard' && !pin.container
    && other.container && graph.nodes.find((n) => n.name === end.node)?.pins.some((p) => p.category === 'wildcard' && p.container));
  if (nested) return { content, error: 'A collection cannot hold another collection.' };
  const error = whyNot(first, second);
  if (error) return convert(content, { end: a, pin: first }, { end: b, pin: second }) ?? { content, error };
  for (const [end, pin] of /** @type {[End, Pin][]} */ ([[a, first], [b, second]])) {
    if (pin.output === (pin.category === 'exec')) for (const other of graph.links(end)) graph.cut(end, other);
  }
  if (!graph.links(a).some((l) => l.node === b.node && l.pin === b.pin)) graph.add(a, b);
  return { content: graph.text(), error: '' };
}

/**
 * As the editor does, puts a conversion node between two pins of different types, if there is one.
 * @returns {{ content: string, error: string } | null}
 */
function convert(/** @type {string} */ content, /** @type {{ end: End, pin: Pin }} */ a, /** @type {{ end: End, pin: Pin }} */ b) {
  if (a.pin.output === b.pin.output) return null;
  const [from, to] = a.pin.output ? [a, b] : [b, a];
  const node = conversionBetween(from.pin, to.pin);
  if (!node) return null;
  const nodes = parseNodes(content);
  const at = [from, to].map(({ end }) => /** @type {GraphNode} */ (nodes.find((n) => n.name === end.node)));
  // Halfway along the wire.
  const half = (/** @type {number} */ p, /** @type {number} */ q) => Math.round((p + q) / 32) * 16;
  const added = pasteNodes(content, node, half(at[0].x, at[1].x), half(at[0].y, at[1].y));
  if (added.error) return { content, error: added.error };
  const made = /** @type {GraphNode} */ (parseNodes(added.content).find((n) => n.name === added.names[0]));
  const pin = (/** @type {boolean} */ output) => ({ node: made.name,
    id: /** @type {Pin} */ (made.pins.find((p) => p.output === output && !p.hidden)).id });
  const [into, out] = [pin(false), pin(true)];
  const half1 = connect(added.content, from.end, { node: into.node, pin: into.id });
  return connect(half1.content, { node: out.node, pin: out.id }, to.end);
}

/** Breaks every wire on one pin. */
export function disconnect(/** @type {string} */ content, /** @type {End} */ end) {
  const graph = wiring(content);
  for (const other of graph.links(end)) graph.cut(end, other);
  return graph.text();
}

export function removeNodes(/** @type {string} */ content, /** @type {Set<string>} */ names) {
  const graph = wiring(content);
  for (const node of graph.nodes) {
    if (!names.has(node.name)) continue;
    for (const pin of node.pins) {
      const end = { node: node.name, pin: pin.id };
      for (const other of graph.links(end)) graph.cut(end, other);
    }
  }
  return graph.text((node) => !names.has(node.name));
}

export function moveNodes(/** @type {string} */ content, /** @type {Set<string>} */ names, /** @type {number} */ dx, /** @type {number} */ dy) {
  return join(parseNodes(content).map((node) => (names.has(node.name)
    ? writeValue(writeValue(node.raw, 'NodePosX', Math.round(node.x + dx)), 'NodePosY', Math.round(node.y + dy))
    : node.raw)));
}

const guid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

/** One more element on a Make Array or Make Set, or one more pair on a Make Map, as its "Add pin" does. */
export function addPin(/** @type {string} */ content, /** @type {string} */ name) {
  return join(parseNodes(content).map((node) => {
    if (node.name !== name || !/^K2Node_Make(Array|Set|Map)$/.test(node.cls) || node.pins.length > 60) return node.raw;
    // Whole elements only: a split one is its hidden parent, not the parts.
    const inputs = node.pins.filter((p) => !p.output && !p.parent && (!p.hidden || p.subPins.length));
    const map = node.cls === 'K2Node_MakeMap';
    const last = inputs.slice(map ? -2 : -1);
    const index = Math.max(-1, ...inputs.map((p) => Number(/\d+/.exec(p.name)?.[0] ?? -1))) + 1;
    const lines = last.map((pin, i) => {
      const line = new RegExp(`^[ \\t]*CustomProperties Pin \\(PinId=${escape(pin.id)},.*$`, 'm').exec(node.raw)?.[0] ?? '';
      const called = map ? `${i ? 'Value' : 'Key'} ${index}` : `[${index}]`;
      return line.replace(/\r$/, '').replace(/LinkedTo=\([^)]*\),?/, '').replace(/SubPins=\([^)]*\),?/, '')
        .replace('bHidden=True', 'bHidden=False').replace(pin.id, guid())
        .replace(/PinName="[^"]*"/, () => `PinName="${called}"`);
    }).filter(Boolean);
    return lines.length ? node.raw.replace(/\n([ \t]*End Object)$/, (_, end) => `\n${lines.join('\n')}\n${end}`) : node.raw;
  }));
}

/**
 * Adds copied nodes with their top left corner at `x`, `y`. Names and ids that are taken get new ones,
 * and wires to nodes that were not copied are dropped.
 * @returns {{ content: string, names: string[], error: string }}
 */
export function pasteNodes(/** @type {string} */ content, /** @type {string} */ text, /** @type {number} */ x, /** @type {number} */ y) {
  const incoming = parseNodes(text.replace(/\r\n/g, '\n')).filter((n) => n.raw);
  const present = parseNodes(content);
  if (!incoming.length) return { content, names: [], error: 'That is not copied Unreal nodes.' };
  if (present.length + incoming.length > MAX_EDIT_NODES) return { content, names: [], error: `A graph holds ${MAX_EDIT_NODES} nodes at most.` };

  const taken = new Set(present.map((n) => n.name));
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const node of incoming) {
    let name = node.name;
    for (let i = 0; taken.has(name); i++) name = `${node.name.replace(/_\d+$/, '')}_${i}`;
    taken.add(name);
    names.set(node.name, name);
  }
  const left = Math.min(...incoming.map((n) => n.x));
  const top = Math.min(...incoming.map((n) => n.y));
  const blocks = incoming.map((node) => {
    const name = /** @type {string} */ (names.get(node.name));
    let block = node.raw.replace(/\bName="[^"]*"/, () => `Name="${name}"`)
      .replace(new RegExp(`([.:])${escape(node.name)}(['"])`, 'g'), (_, before, after) => `${before}${name}${after}`);
    for (const pin of node.pins) {
      const links = pin.links.flatMap((target, i) => (names.has(target)
        ? [{ node: /** @type {string} */ (names.get(target)), pin: pin.linkIds[i] }] : []));
      block = writeLinks(block, pin.id, links);
    }
    if (name !== node.name) {
      // A split pin and its parts name their own node.
      const own = new RegExp(`([(,=])${escape(node.name)} (?=[0-9A-Fa-f]+[,)])`, 'g');
      block = block.replace(/SubPins=\([^)]*\)|ParentPin=[^,)]*[,)]/g, (found) => found.replace(own, (_, before) => `${before}${name} `));
    }
    if (/^[ \t]*NodeGuid=/m.test(block)) block = writeValue(block, 'NodeGuid', guid());
    return writeValue(writeValue(block, 'NodePosX', Math.round(node.x - left + x)), 'NodePosY', Math.round(node.y - top + y));
  });
  return { content: join([...present.map((n) => n.raw), ...blocks]), names: [...names.values()], error: '' };
}

// The editor's right-click menu on an operator node, after K2Node_PromotableOperator.
const COMPARISONS = [['Greater', 'Greater ( > )'], ['GreaterEqual', 'Greater Equal ( >= )'], ['Less', 'Less ( < )'],
  ['LessEqual', 'Less Equal ( <= )'], ['NotEqual', 'Not Equal ( != )'], ['EqualEqual', 'Equal ( == )']];
const ARITHMETIC = ['Add', 'Subtract', 'Multiply', 'Divide'];
const TYPES = [
  { id: 'int', label: 'Integer', category: 'int', sub: '', suffix: 'Int', value: '0' },
  { id: 'int64', label: 'Integer64', category: 'int64', sub: '', suffix: 'Int64', value: '0' },
  { id: 'double', label: 'Float (double-precision)', category: 'real', sub: 'double', suffix: 'Double', value: '0.0' },
  { id: 'byte', label: 'Byte', category: 'byte', sub: '', suffix: 'Byte', value: '0' },
];

const operation = (/** @type {GraphNode} */ node) => /^[ \t]*OperationName="(\w+)"/m.exec(node.raw)?.[1] ?? '';
const isComparison = (/** @type {string} */ op) => COMPARISONS.some(([id]) => id === op);
/** The pins whose type the operator decides: a comparison's answer is always a boolean. */
const typed = (/** @type {GraphNode} */ node) => node.pins.filter((p) => !p.hidden && p.category !== 'exec'
  && !(p.output && isComparison(operation(node))));

/**
 * What the menu offers for a node: other comparisons, and other number types.
 * Null for nodes that have no menu.
 * @param {GraphNode} node
 */
export function conversions(node) {
  if (node.cls !== 'K2Node_PromotableOperator' || node.pins.some((p) => p.parent)) return null;
  const op = operation(node);
  const first = typed(node).find((p) => !p.output);
  if (!first || !(isComparison(op) || ARITHMETIC.includes(op))) return null;
  const current = first.category === 'wildcard' ? 'wildcard'
    : TYPES.find((t) => t.category === (first.category === 'float' || first.category === 'double' ? 'real' : first.category))?.id;
  if (!current) return null;
  return {
    operators: isComparison(op) ? COMPARISONS.filter(([id]) => id !== op).map(([id, label]) => ({ id, label })) : [],
    types: [{ id: 'wildcard', label: 'Wildcard' }, ...TYPES].filter((t) => t.id !== current).map(({ id, label }) => ({ id, label })),
  };
}

/** Old pin tooltips name the old types; the viewer and the editor make new ones. */
const bare = (/** @type {string} */ block) => block.replace(/PinToolTip="(?:[^"\\\n]|\\.)*",/g, '');

/** Changes which comparison a node does, keeping its types and wires. */
export function convertOperator(/** @type {string} */ content, /** @type {string} */ name, /** @type {string} */ to) {
  if (!isComparison(to)) return content;
  return join(parseNodes(content).map((node) => {
    if (node.name !== name || !isComparison(operation(node))) return node.raw;
    return bare(writeValue(node.raw, 'OperationName', `"${to}"`))
      .replace(/^([ \t]*FunctionReference=.*MemberName=")[A-Za-z]+_/m, (_, start) => `${start}${to}_`);
  }));
}

/** Gives a node's pins another type. Pins that change lose their wires and values, as in the editor. */
export function convertType(/** @type {string} */ content, /** @type {string} */ name, /** @type {string} */ to) {
  const type = TYPES.find((t) => t.id === to);
  const graph = wiring(content);
  const target = graph.nodes.find((n) => n.name === name);
  if (!target || !conversions(target) || (!type && to !== 'wildcard')) return content;
  const category = type?.category ?? 'wildcard';
  const subCategory = type?.sub ?? '';
  const changing = typed(target).filter((p) => p.category !== category || p.sub !== subCategory);
  if (!changing.length) return content;
  for (const pin of changing) {
    const end = { node: name, pin: pin.id };
    for (const other of graph.links(end)) graph.cut(end, other);
  }
  return join(parseNodes(graph.text()).map((node) => {
    if (node.name !== name) return node.raw;
    let block = node.raw;
    for (const pin of changing) {
      const line = new RegExp(`^[ \\t]*CustomProperties Pin \\(PinId=${escape(pin.id)},.*$`, 'm');
      block = block.replace(line, (found) => bare(found)
        .replace(/PinType\.PinCategory="[^"]*"/, () => `PinType.PinCategory="${category}"`)
        .replace(/PinType\.PinSubCategory="[^"]*"/, () => `PinType.PinSubCategory="${subCategory}"`)
        .replace(/PinType\.PinSubCategoryObject=[^,]*,/, 'PinType.PinSubCategoryObject=None,')
        .replace(/([,(](?:Autogenerated)?DefaultValue=")[^"]*"/g, (_, start) => `${start}${type?.value ?? ''}"`));
    }
    if (!type) return block.replace(/^[ \t]*FunctionReference=.*\n/m, '');
    const op = operation(node);
    const suffix = `${type.suffix}${type.suffix}`;
    return block.replace(/^([ \t]*FunctionReference=.*MemberName=")[^"]*"/m, (_, start) => `${start}${op}_${suffix}"`);
  }));
}

/**
 * Puts hand-edited text in place of one node. It must still be one node of the same name,
 * since other nodes' wires point at that name.
 * @returns {{ content: string, error: string }}
 */
export function replaceNode(/** @type {string} */ content, /** @type {string} */ name, /** @type {string} */ text) {
  const edited = text.replace(/\r\n/g, '\n').trim();
  const found = parseNodes(edited);
  if (found.length !== 1 || found[0].raw.trim() !== edited) {
    return { content, error: 'Keep it to one node, from "Begin Object" to "End Object".' };
  }
  if (found[0].name !== name) return { content, error: `Keep the node's name, ${name}: its wires point to it.` };
  return { content: join(parseNodes(content).map((node) => (node.name === name ? found[0].raw : node.raw))), error: '' };
}

// "Split Struct Pin" and "Recombine Struct Pin", after UEdGraphSchema_K2. The split pin stays, hidden, and
// lists its parts in `SubPins`; they follow it, each naming it in `ParentPin`.

/** @typedef {{ name: string, label: string, category: 'real' | 'struct', sub: string, object: string, value: string }} Part */

/** The parts of each struct, as the pins of its Make and Break functions in KismetMathLibrary. */
const axes = (/** @type {string} */ sub, /** @type {string[][]} */ names) => names.map(([name, label]) => (
  /** @type {Part} */ ({ name, label, category: 'real', sub, object: '', value: '0.0' })));
const part = (/** @type {string} */ name, /** @type {string} */ object, /** @type {string} */ value) => (
  /** @type {Part} */ ({ name, label: name, category: 'struct', sub: '', object, value }));
const PARTS = /** @type {Record<string, Part[]>} */ ({
  Vector: axes('double', [['X', 'X'], ['Y', 'Y'], ['Z', 'Z']]),
  Rotator: axes('float', [['Roll', 'X (Roll)'], ['Pitch', 'Y (Pitch)'], ['Yaw', 'Z (Yaw)']]),
  Transform: [part('Location', 'Vector', '0, 0, 0'), part('Rotation', 'Rotator', '0, 0, 0'), part('Scale', 'Vector', '1.000000,1.000000,1.000000')],
});

/** Whether "Split Struct Pin" is offered: an unwired Vector, Rotator or Transform pin of a Blueprint node. */
export function canSplit(/** @type {GraphNode} */ node, /** @type {Pin} */ pin) {
  return node.cls.startsWith('K2Node_') && !['K2Node_Knot', 'K2Node_Copy', 'K2Node_SetFieldsInStruct'].includes(node.cls)
    && pin.category === 'struct' && Object.hasOwn(PARTS, pin.subObject) && !pin.container
    && !pin.hidden && !pin.unwirable && !pin.links.length && !pin.subPins.length;
}

/** As the engine writes a number in a split pin: `0.0`, `12.5`. */
const decimal = (/** @type {string} */ text) => (Number.parseFloat(text) || 0).toFixed(6).replace(/0{1,5}$/, '');

/** What each part of a pin starts with. A Rotator's value is written Pitch, Yaw, Roll. */
function partValues(/** @type {string} */ type, /** @type {string} */ value) {
  if (type === 'Transform') {
    const found = value.split('|');
    return PARTS.Transform.map((p, i) => (found.length === 3 ? found[i] : p.value));
  }
  const [a = '', b = '', c = ''] = value.split(',');
  return (type === 'Rotator' ? [c, a, b] : [a, b, c]).map(decimal);
}

const setHidden = (/** @type {string} */ line, /** @type {boolean} */ hidden) => {
  const set = `bHidden=${hidden ? 'True' : 'False'}`;
  return /bHidden=(True|False)/.test(line) ? line.replace(/bHidden=(True|False)/, set) : insert(line, `${set},`, /bNotConnectable=/);
};

/** @returns {string} */
export function splitPin(/** @type {string} */ content, /** @type {End} */ end) {
  return join(parseNodes(content).map((node) => {
    const pin = node.name === end.node ? node.pins.find((p) => p.id === end.pin) : undefined;
    if (!pin || !canSplit(node, pin)) return node.raw;
    return node.raw.replace(pinLine(pin.id), (found) => {
      const indent = /^[ \t]*/.exec(found)?.[0] ?? '';
      const parent = found.replace(/\r$/, '');
      // The pin's own display name, kept as written; without one, the editor makes it from the name.
      const at = parent.indexOf('PinFriendlyName=') + 'PinFriendlyName='.length;
      const written = at >= 'PinFriendlyName='.length ? readText(parent, at) : undefined;
      const display = written ? parent.slice(at, written.end) : JSON.stringify(pin.name === 'self' ? 'Target' : words(pin.name));
      const path = /PinType\.PinSubCategoryObject=([^,]*)/.exec(parent)?.[1] ?? '';
      const values = partValues(pin.subObject, pin.value);
      const parts = PARTS[pin.subObject].map((p, i) => {
        // Compact nodes name a part by itself.
        const friendly = look(node).shape === 'compact' && !pin.parent ? `"${p.label}"`
          : 'LOCGEN_FORMAT_NAMED(NSLOCTEXT("KismetSchema", "SplitPinFriendlyNameFormat", "{PinDisplayName} {ProtoPinDisplayName}"), '
            + `"PinDisplayName", ${display}, "ProtoPinDisplayName", "${p.label}")`;
        const object = p.object ? path.replace(`.${pin.subObject}`, () => `.${p.object}`) : 'None';
        const id = guid();
        const line = `CustomProperties Pin (PinId=${id},PinName="${pin.name}_${p.name}",PinFriendlyName=${friendly},`
          + `${pin.output ? 'Direction="EGPD_Output",' : ''}PinType.PinCategory="${p.category}",PinType.PinSubCategory="${p.sub}",`
          + `PinType.PinSubCategoryObject=${object},PinType.PinSubCategoryMemberReference=(),PinType.PinValueType=(),`
          + 'PinType.ContainerType=None,PinType.bIsReference=False,PinType.bIsConst=False,PinType.bIsWeakPointer=False,'
          + `PinType.bIsUObjectWrapper=False,DefaultValue="${values[i]}",AutogeneratedDefaultValue="${p.value}",`
          + `ParentPin=${node.name} ${pin.id},PersistentGuid=00000000000000000000000000000000,bHidden=False,`
          + 'bNotConnectable=False,bDefaultValueIsReadOnly=False,bDefaultValueIsIgnored=False,bAdvancedView=False,bOrphanedPin=False,)';
        return { id, line: indent + line };
      });
      const listed = `SubPins=(${parts.map((p) => `${node.name} ${p.id},`).join('')}),`;
      const hidden = setHidden(insert(parent, listed, /ParentPin=|PersistentGuid=/), true);
      return [hidden, ...parts.map((p) => p.line)].join('\n');
    });
  }));
}

/**
 * Puts a split pin back together, given one of its parts. Parts that were split further go too,
 * and so do the wires on all of them.
 * @returns {string}
 */
export function recombinePin(/** @type {string} */ content, /** @type {End} */ end) {
  const graph = wiring(content);
  const node = graph.nodes.find((n) => n.name === end.node);
  const byId = new Map(node?.pins.map((p) => [p.id, p]));
  const parent = byId.get(byId.get(end.pin)?.parent ?? '');
  if (!node || !parent) return content;
  /** @type {Set<string>} every part, however deep */
  const gone = new Set();
  /** A pin's value once its own parts are back in it. A Transform keeps the one it had. */
  const whole = (/** @type {Pin} */ pin) => {
    const children = node.pins.filter((p) => p.parent === pin.id);
    /** @type {string[]} */
    const values = children.map((child) => {
      gone.add(child.id);
      return whole(child);
    });
    if (values.length !== 3 || pin.output) return pin.value;
    if (pin.subObject === 'Rotator') return [values[1], values[2], values[0]].join(',');
    return pin.subObject === 'Vector' ? values.join(',') : pin.value;
  };
  const value = whole(parent);
  for (const id of gone) {
    const from = { node: node.name, pin: id };
    for (const other of graph.links(from)) graph.cut(from, other);
  }
  return join(parseNodes(graph.text()).map((found) => {
    if (found.name !== node.name) return found.raw;
    let block = found.raw;
    for (const id of gone) block = block.replace(new RegExp(`${pinLine(id).source}\\n?`, 'm'), '');
    return block.replace(pinLine(parent.id), (line) => {
      let back = setHidden(line.replace(/SubPins=\([^)]*\),?/, ''), false);
      if (value !== parent.value) {
        const set = `DefaultValue="${value}"`;
        back = /[(,]DefaultValue="(?:\\.|[^"\\])*"/.test(back)
          ? back.replace(/([(,])DefaultValue="(?:\\.|[^"\\])*"/, (_, before) => before + set)
          : insert(back, `${set},`, /AutogeneratedDefaultValue=|LinkedTo=|PersistentGuid=/);
      }
      return back;
    });
  }));
}
