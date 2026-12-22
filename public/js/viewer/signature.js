// The inputs and outputs of a function or custom event, after UK2Node_EditablePinBase. Each is a pin on the
// node plus a `UserDefinedPin` line, which is what Unreal rebuilds the pin from. A function's inputs are the
// output pins of its entry node; what it returns are the input pins of its Return nodes, which all hold the same.
import { connect, disconnect, pasteNodes, recombinePin } from './edit.js';
import { member, property, words } from './kinds.js';
import { parseNodes } from './parse.js';

/** @typedef {import('./parse.js').GraphNode} GraphNode */
/** @typedef {import('./parse.js').Pin} Pin */

export const MAX_PARAMS = 50;

const path = (/** @type {string} */ kind, /** @type {string} */ of) => `"/Script/CoreUObject.${kind}'${of}'"`;
const struct = (/** @type {string} */ name) => path('ScriptStruct', `/Script/CoreUObject.${name}`);

/** The types offered. `value` is what an unwired Return pin starts with. */
export const PARAM_TYPES = /** @type {{ id: string, title: string, category: string, sub?: string, object?: string, value?: string }[]} */ ([
  { id: 'bool', title: 'Boolean', category: 'bool', value: 'false' },
  { id: 'byte', title: 'Byte', category: 'byte', value: '0' },
  { id: 'int', title: 'Integer', category: 'int', value: '0' },
  { id: 'int64', title: 'Integer64', category: 'int64', value: '0' },
  { id: 'float', title: 'Float', category: 'real', sub: 'double', value: '0.0' },
  { id: 'name', title: 'Name', category: 'name', value: 'None' },
  { id: 'string', title: 'String', category: 'string' },
  { id: 'text', title: 'Text', category: 'text' },
  { id: 'vector', title: 'Vector', category: 'struct', object: struct('Vector'), value: '0, 0, 0' },
  { id: 'rotator', title: 'Rotator', category: 'struct', object: struct('Rotator'), value: '0, 0, 0' },
  { id: 'transform', title: 'Transform', category: 'struct', object: struct('Transform') },
  { id: 'object', title: 'Object', category: 'object', object: path('Class', '/Script/CoreUObject.Object') },
  { id: 'actor', title: 'Actor', category: 'object', object: path('Class', '/Script/Engine.Actor') },
]);

const KINDS = /** @type {Record<string, { side: 'inputs' | 'outputs', output: boolean }>} */ ({
  K2Node_FunctionEntry: { side: 'inputs', output: true },
  K2Node_CustomEvent: { side: 'inputs', output: true },
  K2Node_FunctionResult: { side: 'outputs', output: false },
});

/** A function or event whose signature comes from a parent class or interface cannot be changed. */
const inherited = (/** @type {GraphNode} */ node) => node.lines.some((l) => (
  l.startsWith('FunctionReference=(') && l.includes('MemberParent=')) || l === 'bOverrideFunction=True');

/** The pins of a node that are parameters: not the wires for execution, the event's delegate or hidden ones. */
const paramPins = (/** @type {GraphNode} */ node) => node.pins.filter((p) => p.output === KINDS[node.cls]?.output
  && p.category !== 'exec' && !p.parent && (!p.hidden || p.subPins.length > 0) && !(p.category === 'delegate' && p.name === 'OutputDelegate'));

/** Which of the types above a pin holds, or empty for one that is only kept as it is. */
function typeOf(/** @type {Pin} */ pin) {
  if (pin.container && pin.container !== 'Array') return '';
  const category = pin.category === 'float' || pin.category === 'double' ? 'real' : pin.category;
  return PARAM_TYPES.find((t) => t.category === category
    && (t.object ? t.object.includes(`.${pin.subObject}'`) : !pin.subObject))?.id ?? '';
}

/** @typedef {{ name: string, type: string, array: boolean, other: string }} Param `other` names a type not offered */

/** @returns {Param} */
const param = (/** @type {Pin} */ pin) => {
  const type = typeOf(pin);
  return { name: pin.name, type, array: pin.container === 'Array',
    other: type ? '' : `${pin.container ? `${pin.container} of ` : ''}${pin.subObject ? words(pin.subObject) : PARAM_TYPES.find((t) => t.category === pin.category)?.title ?? words(pin.category)}` };
};

/**
 * What a node's parameter window shows, or null for a node without one.
 * @param {GraphNode[]} nodes the whole graph
 * @param {GraphNode} node
 */
export function signatureOf(nodes, node) {
  const kind = Object.hasOwn(KINDS, node.cls) ? KINDS[node.cls] : undefined;
  if (!kind || inherited(node)) return null;
  const custom = node.cls === 'K2Node_CustomEvent';
  return {
    side: kind.side,
    name: custom ? property(node, 'CustomFunctionName') : member(node, 'FunctionReference'),
    custom,
    params: paramPins(node).map(param),
    /** Whether "Add Return node" is wanted: a function's entry with nothing to return from. */
    noReturn: node.cls === 'K2Node_FunctionEntry' && !nodes.some((n) => n.cls === 'K2Node_FunctionResult'),
  };
}

const guid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pinLine = (/** @type {string} */ id) => new RegExp(`^[ \\t]*CustomProperties Pin \\(PinId=${escape(id)},.*$`, 'm');
const DECLARED = /^[ \t]*CustomProperties UserDefinedPin \(PinName="((?:\\.|[^"\\])*)",.*(?:\n|$)/gm;

/** One pin, with its settings in the engine's order. */
function writePin(/** @type {{ id: string, name: string, type: string, array: boolean, output: boolean, event: boolean }} */ p) {
  const of = PARAM_TYPES.find((t) => t.id === p.type) ?? PARAM_TYPES[0];
  // Only a value going into a Return node can be typed on the pin.
  const value = !p.output && !p.array && of.value !== undefined ? `DefaultValue="${of.value}",AutogeneratedDefaultValue="${of.value}",` : '';
  return `   CustomProperties Pin (PinId=${p.id},PinName="${p.name}",${p.output ? 'Direction="EGPD_Output",' : ''}`
    + `PinType.PinCategory="${of.category}",PinType.PinSubCategory="${of.sub ?? ''}",PinType.PinSubCategoryObject=${of.object ?? 'None'},`
    + 'PinType.PinSubCategoryMemberReference=(),PinType.PinValueType=(),'
    + `PinType.ContainerType=${p.array ? 'Array' : 'None'},PinType.bIsReference=False,`
    // As the editor: an event's array inputs are passed as constants.
    + `PinType.bIsConst=${p.event && p.array ? 'True' : 'False'},PinType.bIsWeakPointer=False,PinType.bIsUObjectWrapper=False,${value}`
    + 'PersistentGuid=00000000000000000000000000000000,bHidden=False,bNotConnectable=False,bDefaultValueIsReadOnly=False,'
    + 'bDefaultValueIsIgnored=False,bAdvancedView=False,bOrphanedPin=False,)';
}

/** The `UserDefinedPin` line that goes with a pin line. */
function declaration(/** @type {string} */ line, /** @type {Pin} */ pin) {
  const object = /PinType\.PinSubCategoryObject=("[^"]*"|[^,]*)/.exec(line)?.[1] ?? 'None';
  const type = [`PinCategory="${pin.category}"`, pin.sub ? `PinSubCategory="${pin.sub}"` : '',
    object === 'None' ? '' : `PinSubCategoryObject=${object.startsWith('"') ? object : `"${object.replace(/"/g, '')}"`}`,
    pin.container ? `ContainerType=${pin.container}` : '',
    line.includes('PinType.bIsReference=True') ? 'bIsReference=True' : '',
    line.includes('PinType.bIsConst=True') ? 'bIsConst=True' : ''].filter(Boolean).join(',');
  return `   CustomProperties UserDefinedPin (PinName="${pin.name}",PinType=(${type}),DesiredPinDirection=${pin.output ? 'EGPD_Output' : 'EGPD_Input'})`;
}

/**
 * Writes a node's `UserDefinedPin` lines again from its pins, in their order. A line that was there is kept,
 * with its default value, unless its pin's type was changed. `renamed` takes a new name to the old one.
 */
function declare(/** @type {string} */ block, /** @type {Map<string, string>} */ renamed = new Map(), retyped = '') {
  const old = new Map([...block.matchAll(DECLARED)].map((m) => [m[1], m[0].replace(/\r?\n$/, '')]));
  const bare = block.replace(DECLARED, '');
  const [node] = parseNodes(bare);
  const lines = paramPins(node).map((pin) => {
    const before = renamed.get(pin.name) ?? pin.name;
    const kept = pin.name === retyped ? undefined : old.get(before);
    if (kept) return kept.replace(`PinName="${before}"`, () => `PinName="${pin.name}"`);
    return declaration(pinLine(pin.id).exec(bare)?.[0] ?? '', pin);
  });
  return bare.replace(/\n([ \t]*End Object)$/, (_, end) => `\n${lines.map((l) => `${l}\n`).join('')}${end}`);
}

/** Adds a pin line after the node's other pins. */
const addLine = (/** @type {string} */ block, /** @type {string} */ line) => {
  const at = block.search(/^[ \t]*(CustomProperties UserDefinedPin |End Object$(?![\s\S]))/m);
  return `${block.slice(0, at)}${line}\n${block.slice(at)}`;
};

/** Puts `change`d blocks in place of the named nodes. */
const rewrite = (/** @type {string} */ content, /** @type {Set<string>} */ names, /** @type {(block: string, node: GraphNode) => string} */ change) => {
  const blocks = parseNodes(content).map((node) => (names.has(node.name) ? change(node.raw, node) : node.raw));
  return blocks.length ? `${blocks.join('\n')}\n` : '';
};

/** Why a name cannot be used, or empty. Names are compared as Unreal does, without case. */
function badName(/** @type {string} */ name, /** @type {Set<string>} */ taken) {
  if (!name) return 'Type a name.';
  // A name sits inside pin lines, where these would be read as more settings.
  if (name.length > 100 || /[\\"(),=\x00-\x1F]/.test(name)) return 'A name is up to 100 characters, without quotes, brackets, commas or "=".';
  if (['then', 'execute', 'self', 'none', 'outputdelegate', '__worldcontext'].includes(name.toLowerCase())) return `"${name}" is a name Unreal keeps for itself.`;
  return taken.has(name.toLowerCase()) ? `There is already an input or output called "${name}".` : '';
}

/**
 * @typedef {{ add: true } | { remove: string } | { rename: string, to: string }
 *   | { retype: string, type: string, array: boolean }} ParamChange
 */

/**
 * Changes the inputs of an entry or custom event node, or the outputs of a function: then every Return node
 * changes with the one asked for.
 * @returns {{ content: string, error: string, name?: string }} `name` is that of an added parameter
 */
export function editParam(/** @type {string} */ content, /** @type {string} */ nodeName, /** @type {ParamChange} */ change) {
  const nodes = parseNodes(content);
  const node = nodes.find((n) => n.name === nodeName);
  if (!node || !signatureOf(nodes, node)) return { content, error: 'That node takes no inputs or outputs.' };
  const result = node.cls === 'K2Node_FunctionResult';
  const targets = new Set((result ? nodes.filter((n) => n.cls === 'K2Node_FunctionResult' && !inherited(n)) : [node]).map((n) => n.name));

  // A function's inputs and outputs share one set of names; a custom event has its own.
  const sharing = node.cls === 'K2Node_CustomEvent' ? [node]
    : nodes.filter((n) => n.cls === 'K2Node_FunctionEntry' || n.cls === 'K2Node_FunctionResult');
  const taken = new Set(sharing.flatMap((n) => paramPins(n).map((p) => p.name.toLowerCase())));
  const before = 'remove' in change ? change.remove : 'rename' in change ? change.rename : 'retype' in change ? change.retype : '';
  if (before && !paramPins(node).some((p) => p.name === before)) return { content, error: 'That parameter is not there.' };

  if ('add' in change) {
    if (paramPins(node).length >= MAX_PARAMS) return { content, error: `${MAX_PARAMS} at most.` };
    let name = 'NewParam';
    for (let i = 1; taken.has(name.toLowerCase()); i++) name = `NewParam_${i}`;
    const output = KINDS[node.cls].output;
    // Return nodes that were out of step get what the chosen one has, too.
    const wanted = [...paramPins(node).map((p) => ({ ...param(p) })), { name, type: 'bool', array: false, other: '' }];
    return { error: '', name, content: rewrite(content, targets, (block, target) => {
      const has = new Set(paramPins(target).map((p) => p.name.toLowerCase()));
      const missing = wanted.filter((p) => p.type && !has.has(p.name.toLowerCase()));
      return declare(missing.reduce((out, p) => addLine(out,
        writePin({ ...p, id: guid(), output, event: target.cls === 'K2Node_CustomEvent' })), block));
    }) };
  }

  if ('rename' in change) {
    const to = change.to.trim();
    if (to === before) return { content, error: '' };
    const others = new Set(taken);
    others.delete(before.toLowerCase());
    const error = badName(to, others);
    if (error) return { content, error };
    return { error: '', content: rewrite(content, targets, (block, target) => {
      const pin = paramPins(target).find((p) => p.name === before);
      if (!pin) return block;
      // The parts of a split pin carry its name in theirs and in what they show.
      let out = block.replace(pinLine(pin.id), (line) => line.replace(`PinName="${before}"`, () => `PinName="${to}"`));
      if (pin.subPins.length) {
        out = out.replace(/^[ \t]*CustomProperties Pin \(.*ParentPin=.*$/gm, (line) => (line.includes(`PinName="${before}_`)
          ? line.replace(`PinName="${before}_`, () => `PinName="${to}_`)
            .replaceAll(`"PinDisplayName", "${words(before)}"`, () => `"PinDisplayName", "${words(to)}"`) : line));
      }
      return declare(out, new Map([[to, before]]));
    }) };
  }

  if ('retype' in change && !PARAM_TYPES.some((t) => t.id === change.type)) return { content, error: 'That type is not offered.' };

  // A split pin is put together first, and its wires go, as when its type changes in the editor.
  let next = content;
  for (const name of targets) {
    const found = parseNodes(next).find((n) => n.name === name);
    const pin = found && paramPins(found).find((p) => p.name === before);
    if (!pin) continue;
    if (pin.subPins.length) next = recombinePin(next, { node: name, pin: pin.subPins[0] });
    next = disconnect(next, { node: name, pin: pin.id });
  }
  return { error: '', content: rewrite(next, targets, (block, target) => {
    const pin = paramPins(target).find((p) => p.name === before);
    if (!pin) return block;
    if ('remove' in change) return declare(block.replace(new RegExp(`${pinLine(pin.id).source}\\n?`, 'm'), ''));
    const { type, array } = /** @type {{ type: string, array: boolean }} */ (change);
    const line = writePin({ id: pin.id, name: pin.name, type, array, output: pin.output, event: target.cls === 'K2Node_CustomEvent' });
    return declare(block.replace(pinLine(pin.id), () => line), new Map(), pin.name);
  }) };
}

/**
 * Gives a function a Return node with its outputs, to the right of its entry, and wires the entry to it
 * if the entry leads nowhere yet.
 * @returns {{ content: string, names: string[], error: string }}
 */
export function addReturn(/** @type {string} */ content) {
  const nodes = parseNodes(content);
  const entry = nodes.find((n) => n.cls === 'K2Node_FunctionEntry');
  const reference = entry?.lines.find((l) => l.startsWith('FunctionReference='));
  if (!entry || !reference || inherited(entry)) return { content, names: [], error: 'This graph has no function entry to return from.' };
  const block = ['Begin Object Class=/Script/BlueprintGraph.K2Node_FunctionResult Name="K2Node_FunctionResult_0"',
    `   ${reference}`, `   NodeGuid=${guid()}`,
    `   CustomProperties Pin (PinId=${guid()},PinName="execute",PinType.PinCategory="exec",PinType.PinSubCategory="",PinType.PinSubCategoryObject=None,)`,
    'End Object'].join('\n');
  // Past whatever is in that row already.
  const row = nodes.filter((n) => Math.abs(n.y - entry.y) < 160);
  const added = pasteNodes(content, block, Math.max(...row.map((n) => n.x)) + 400, entry.y);
  if (added.error) return added;
  const from = entry.pins.find((p) => p.output && p.category === 'exec' && !p.links.length);
  const made = parseNodes(added.content).find((n) => n.name === added.names[0]);
  const to = made?.pins[0];
  if (!from || !made || !to) return added;
  return { ...added, content: connect(added.content, { node: entry.name, pin: from.id }, { node: made.name, pin: to.id }).content };
}
