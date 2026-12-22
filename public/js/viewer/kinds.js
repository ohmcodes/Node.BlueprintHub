// How each node class looks: title, subtitle, header colour and shape.
import { CALL_CLASSES, COMPACT_TITLES, MACRO_ICONS, MATERIAL_CAPTIONS, MATERIAL_TINTS, NODE_ICONS, NODE_TINTS, OPERATORS, PIN_COLOURS, STRUCT_COLOURS, VARIABLE_CLASSES } from './engine-style.js';
import { CORNERS } from './engine-corners.js';
import { shortName } from './parse.js';

/** @typedef {import('./parse.js').GraphNode} GraphNode */
/**
 * @typedef {object} Look
 * @property {'node' | 'compact' | 'comment' | 'knot' | 'variable'} shape
 * @property {string} title
 * @property {string} [subtitle]
 * @property {'function' | 'pure' | 'event' | 'cast' | 'variable' | 'other'} [tone]
 * @property {string} [icon]
 * @property {string} [tint] header colour, for classes without a tone of their own
 */

/** `GetServerWorldTimeSeconds` to `Get Server World Time Seconds`. */
export const words = (/** @type {string} */ name) => name
  .replace(/^K2_/, '')
  .replace(/_C$/, '')
  .replace(/_/g, ' ')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  // As in the editor, small words in the middle of a name are not capitalised: "Print to Screen".
  .replace(/(?<=\S )(In|As|To|Or|At|On|If|Be|By|The|For|And|With|When|From)(?= )/g, (word) => word.toLowerCase())
  .trim();

export const property = (/** @type {GraphNode} */ node, /** @type {string} */ key) => {
  const line = node.lines.find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).replace(/^"|"$/g, '') : '';
};

/**
 * The pins a node draws. As in the editor, advanced pins fold away while the section is closed,
 * but never one that holds a wire.
 */
export const shownPins = (/** @type {GraphNode} */ node, open = property(node, 'AdvancedPinDisplay') === 'Shown') => {
  const folds = property(node, 'AdvancedPinDisplay') !== '' && !open;
  return node.pins.filter((p) => !p.hidden && !(folds && p.advanced && !p.links.length));
};

export const member = (/** @type {GraphNode} */ node, /** @type {string} */ key) =>
  /MemberName="([^"]+)"/.exec(property(node, key))?.[1] ?? '';

/** Editor text with its backslash escapes undone. */
// One pass, so a typed backslash followed by an n stays two characters.
export const unescape = (/** @type {string} */ text) => text.replace(/\\([\\nr"'])/g, (_, c) => (c === 'n' ? '\n' : c === 'r' ? '' : c));

const TYPES = /** @type {Record<string, string>} */ ({
  exec: 'Exec', bool: 'Boolean', int: 'Integer', int64: 'Integer64', byte: 'Byte', float: 'Float (single-precision)',
  string: 'String', name: 'Name', text: 'Text', delegate: 'Delegate', wildcard: 'Wildcard',
});
const REFERENCES = /** @type {Record<string, string>} */ ({
  object: 'Object Reference', class: 'Class Reference', softobject: 'Soft Object Reference',
  softclass: 'Soft Class Reference', interface: 'Interface', struct: 'Structure',
});

const typeName = (/** @type {import('./parse.js').Pin} */ pin) => {
  if (pin.category === 'real') return `Float (${pin.sub === 'float' ? 'single' : 'double'}-precision)`;
  const of = words(pin.subObject);
  if (REFERENCES[pin.category]) return `${of} ${REFERENCES[pin.category]}`.trim();
  return of || (TYPES[pin.category] ?? words(pin.category));
};

/** What hovering a pin says: the editor's own tooltip when the paste has it, else name and type. */
export function pinTip(/** @type {import('./parse.js').Pin} */ pin) {
  if (pin.tip) return unescape(pin.tip).trim();
  const name = pin.label || words(pin.name);
  const value = pin.valueCategory ? ` to ${typeName({ ...pin, category: pin.valueCategory, sub: '', subObject: pin.valueObject })}` : '';
  return `${name}\n${pin.container ? `${pin.container} of ${typeName(pin)}${value}` : typeName(pin)}`;
}

/**
 * Where a custom event runs, from its function flags; empty when it is not replicated.
 * Replicated variables cannot be told from a paste: that setting stays in the Blueprint asset.
 */
export function replication(/** @type {GraphNode} */ node) {
  const flags = Number(property(node, 'FunctionFlags'));
  if (node.cls !== 'K2Node_CustomEvent' || !(flags & 0x40)) return '';
  if (flags & 0x4000) return 'Replicated From Server\nExecutes On All';
  if (flags & 0x200000) return 'Replicated From Client\nExecutes On Server';
  return flags & 0x1000000 ? 'Replicated From Server\nExecutes On Owning Client' : '';
}

const plain = (/** @type {string} */ name) => name.replace(/[ _]/g, '').toLowerCase();

/** Whether a Get or Set node uses one of the variables the author listed as replicated. */
export function usesReplicated(/** @type {GraphNode} */ node, /** @type {string} */ listed) {
  if (node.cls !== 'K2Node_VariableGet' && node.cls !== 'K2Node_VariableSet') return false;
  const name = plain(member(node, 'VariableReference'));
  return listed.split(',').some((entry) => plain(entry) === name && name !== '');
}

/** `Target is X`, from the named parent, else the Target pin; empty when the node hides that pin. */
function targetLine(/** @type {GraphNode} */ node, /** @type {string} */ reference) {
  const self = node.pins.find((p) => p.name === 'self' && !p.hidden);
  if (!self) return '';
  const parent = /MemberParent=("?)(.*?)\1,MemberName=/.exec(property(node, reference))?.[2] ?? '';
  // A call on this Blueprint names no parent; the pin carries the class.
  // Real copies of such a call often give the pin no class either, only the path of the Blueprint they came from.
  const own = onSelf(node) ? /ExportPath="[^"\n]{0,600}?\.([A-Za-z0-9_]+):/.exec(node.raw.slice(0, 1000))?.[1] ?? '' : '';
  const target = words((shortName(parent) || self.subObject || own).replace(/^SKEL_/, ''));
  return target ? `Target is ${target}` : '';
}

/** Whether a node calls or binds something of this same Blueprint, so a free Target pin means "self". */
export const onSelf = (/** @type {GraphNode} */ node) => node.lines.some((l) => (
  /^(Function|Delegate)Reference=\(/.test(l) && l.includes('bSelfContext=True')));

/** Event dispatcher nodes, worded as the editor words them. */
const DISPATCHERS = /** @type {Record<string, string>} */ ({
  K2Node_CallDelegate: 'Call', K2Node_AddDelegate: 'Bind Event to', K2Node_AssignDelegate: 'Assign',
  K2Node_RemoveDelegate: 'Unbind Event from', K2Node_ClearDelegate: 'Unbind all Events from',
});

/** The expression inside a material node: `MaterialExpressionLinearInterpolate` gives `LinearInterpolate`. */
const expressionOf = (/** @type {GraphNode} */ node) => node.lines
  .map((l) => /^Begin Object Class=\S*\.MaterialExpression(\w+)/.exec(l)?.[1]).find(Boolean) ?? '';

/** A number as the editor's `%.3g` and friends write it. */
const short = (/** @type {string} */ value, digits = 3) => String(Number((Number(value) || 0).toPrecision(digits)));

/** The channels of `(R=1.0,G=0.5,...)`, as the text holds them (linear). */
const channels = (/** @type {string} */ value) => ['R', 'G', 'B', 'A'].map((c) => Number(new RegExp(`\\b${c}=(-?[0-9.]+)`).exec(value)?.[1]) || 0);

/** A linear colour as the screen colour `#rrggbb`. */
const screen = (/** @type {number[]} */ linear) => `#${linear.slice(0, 3).map((v) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0');
}).join('')}`;

/** A material node is titled as the editor captions the expression inside it, a parameter by its name first. */
function materialLook(/** @type {GraphNode} */ node) {
  if (node.cls === 'MaterialGraphNode_Root') return /** @type {Look} */ ({ shape: 'node', title: 'Material', tone: 'other', tint: NODE_TINTS[node.cls] });
  const cls = expressionOf(node);
  const own = (/** @type {Record<string, string>} */ table) => (Object.hasOwn(table, cls) ? table[cls] : undefined);
  const value = channels(property(node, /Parameter$/.test(cls) ? 'DefaultValue' : 'Constant'));
  const list = (/** @type {number} */ count, digits = 3) => value.slice(0, count).map((v) => short(String(v), digits)).join(',');
  const flag = property(node, 'DefaultValue').toLowerCase() === 'true' ? 'True' : 'False';
  let caption = own(MATERIAL_CAPTIONS) ?? words(cls.replace(/^Substrate/, 'Substrate '));
  if (cls === 'Constant') caption = short(property(node, 'R'), 4);
  else if (cls === 'Constant2Vector') caption = `${short(property(node, 'R'))},${short(property(node, 'G'))}`;
  else if (cls === 'Constant3Vector') caption = list(3);
  else if (cls === 'Constant4Vector') caption = list(4, 2);
  else if (cls === 'TextureCoordinate') caption = `TexCoord[${Number(property(node, 'CoordinateIndex')) || 0}]`;
  else if (cls === 'ComponentMask') caption = `Mask ( ${['R', 'G', 'B', 'A'].filter((c) => property(node, c) === 'True').map((c) => `${c} `).join('')})`;
  else if (cls === 'ScalarParameter') caption = `Param (${short(property(node, 'DefaultValue'), 4)})`;
  else if (cls === 'VectorParameter') caption = `Param (${list(4)})`;
  else if (cls === 'StaticSwitchParameter') caption = `Switch Param (${flag})`;
  else if (cls === 'StaticBoolParameter') caption = `Static Bool Param (${flag})`;
  else if (cls === 'MaterialFunctionCall') caption = shortName(property(node, 'MaterialFunction')) || caption;

  const parameter = property(node, 'ParameterName');
  const reroute = cls === 'NamedRerouteDeclaration' ? screen(channels(property(node, 'NodeColor'))) : '';
  return /** @type {Look} */ ({
    shape: 'node', title: parameter ? `'${parameter}'` : reroute ? property(node, 'Name') || caption : caption || 'Material',
    subtitle: parameter ? caption : '', tone: 'other', tint: reroute || (own(MATERIAL_TINTS) ?? '#aaeda0'),
  });
}

/** The colour the editor previews under a constant colour or vector parameter node; empty for other nodes. */
export function preview(/** @type {GraphNode} */ node) {
  if (node.cls !== 'MaterialGraphNode') return '';
  const cls = expressionOf(node);
  if (!['Constant3Vector', 'Constant4Vector', 'VectorParameter'].includes(cls)) return '';
  return screen(channels(property(node, cls === 'VectorParameter' ? 'DefaultValue' : 'Constant')));
}

/** Pin categories only material graphs use; a material output has none at all. */
const MATERIAL_PINS = ['required', 'optional', 'mask', 'materialinput', ''];
export const materialPin = (/** @type {import('./parse.js').Pin} */ pin) => MATERIAL_PINS.includes(pin.category);
const MASKS = /** @type {Record<string, string>} */ ({ red: '#ff0000', green: '#00ff00', blue: '#0000ff', alpha: '#bcbcbc' });
/** The editor's grey for an input that is optional or switched off. */
const INACTIVE = '#3f3f3f';

/**
 * The result node's inputs that a new material leaves switched off. The text does not say how the
 * material is set, so one with a wire counts as on.
 */
export const inactive = (/** @type {GraphNode} */ node, /** @type {import('./parse.js').Pin} */ pin) => (
  node.cls === 'MaterialGraphNode_Root' && !pin.links.length && /^Opacity( ?Mask)?$/.test(pin.name));

/** A wire's colour and width. The editor draws a material's wires thin and white, whatever the pin. */
export const wire = (/** @type {GraphNode} */ node, /** @type {import('./parse.js').Pin} */ pin) => {
  if (pin.category === 'exec') return { colour: '#ffffff', width: 3 };
  return node.cls.startsWith('MaterialGraphNode') ? { colour: '#ffffff', width: 1.5 } : { colour: pinColour(pin), width: 2 };
};

/**
 * What the editor shows beside an unwired material input: its own value, as a number box, a tick box
 * or a colour. Undefined when the pin has none.
 * @returns {{ type: 'box' | 'check' | 'colour', text: string } | undefined}
 */
export function materialValue(/** @type {import('./parse.js').Pin} */ pin) {
  if (pin.category !== 'optional' || pin.value === '') return undefined;
  if (pin.sub === 'bool') return { type: 'check', text: pin.value === 'true' ? 'true' : '' };
  if (pin.sub === 'rgb' || pin.sub === 'rgba') {
    // Unreal writes a colour pin as `r,g,b` or as `(R=r,G=g,B=b,A=a)`.
    const values = pin.value.includes('=') ? channels(pin.value) : pin.value.split(',').map((v) => Number(v) || 0);
    return { type: 'colour', text: screen(values) };
  }
  const number = !pin.subObject && Number.isFinite(Number(pin.value));
  return { type: 'box', text: number ? String(Number(pin.value)) : pin.value };
}

/** The class whose event a node overrides. */
const eventOwner = (/** @type {GraphNode} */ node) =>
  /MemberParent=[^,]*?\.([A-Za-z0-9_]+)['"]+(?:,|\))/.exec(property(node, 'EventReference'))?.[1] ?? '';

/**
 * The editor's corner badge on a call: only on the server, only on a client, or takes time.
 * A call on this Blueprint names no class, so the function's name has to do.
 */
export function corner(/** @type {GraphNode} */ node) {
  if (node.cls === 'K2Node_AsyncAction' || node.cls === 'K2Node_LoadAsset') return 'latent';
  // An event that overrides one of the engine's, or answers an interface.
  const event = node.cls === 'K2Node_Event' && property(node, 'bOverrideFunction') === 'True';
  if (node.cls === 'K2Node_Message' || (!event && !CALL_CLASSES.includes(node.cls))) return undefined;
  const reference = event ? 'EventReference' : 'FunctionReference';
  const name = member(node, reference);
  const parent = /MemberParent=[^,]*?\.([A-Za-z0-9_]+)['"]+(?:,|\))/.exec(property(node, reference))?.[1];
  // The paste does not say a class is an interface; Unreal projects name them so.
  if (event && /^BPI|Interface(_C)?$/.test(parent ?? '')) return 'interface';
  const key = parent ? `${parent}.${name}` : name;
  return Object.hasOwn(CORNERS, key) ? CORNERS[key] : undefined;
}

const EVENT_CLASSES = ['K2Node_Event', 'K2Node_CustomEvent', 'K2Node_ComponentBoundEvent', 'K2Node_ActorBoundEvent'];

/** An event's delegate output, which the editor draws in the title bar rather than among the pin rows. */
export const titlePin = (/** @type {GraphNode} */ node) => (EVENT_CLASSES.includes(node.cls)
  ? node.pins.find((p) => p.output && !p.hidden && p.category === 'delegate' && p.name === 'OutputDelegate') : undefined);

/** @returns {Look} */
export function look(/** @type {GraphNode} */ node) {
  if (node.rig) {
    const { shape, title, subtitle, tint } = node.rig;
    return /** @type {Look} */ ({ shape, title, subtitle, tone: 'other', tint: shape === 'variable' ? undefined : tint });
  }
  if (node.cls === 'EdGraphNode_Comment' || node.cls === 'MaterialGraphNode_Comment') {
    return { shape: 'comment', title: unescape(property(node, 'NodeComment')) };
  }
  if (node.cls === 'K2Node_Knot' || node.cls === 'MaterialGraphNode_Knot') return { shape: 'knot', title: '' };
  if (node.cls.startsWith('MaterialGraphNode')) return materialLook(node);
  // A function's two ends: the editor titles the entry with the function's name.
  if (node.cls === 'K2Node_FunctionEntry' || node.cls === 'K2Node_FunctionResult') {
    const title = node.cls === 'K2Node_FunctionResult' ? 'Return Node' : words(member(node, 'FunctionReference')) || 'Function Entry';
    return { shape: 'node', title, tone: 'other', icon: NODE_ICONS[node.cls], tint: NODE_TINTS[node.cls] };
  }
  if (node.cls === 'K2Node_VariableGet') return { shape: 'variable', title: '' };
  if (node.cls === 'K2Node_VariableSet') return { shape: 'node', title: 'SET', tone: 'variable' };
  // Self and object references are drawn like a Get: a pill, tinted with the class's colour or else the pin's.
  if (VARIABLE_CLASSES.includes(node.cls)) return { shape: 'variable', title: '', tint: NODE_TINTS[node.cls] };
  if (node.cls === 'K2Node_ComponentBoundEvent') {
    return { shape: 'node', title: `${words(property(node, 'DelegatePropertyName'))} (${property(node, 'ComponentPropertyName')})`, tone: 'event', icon: 'Event' };
  }
  if (node.cls === 'K2Node_IfThenElse') return { shape: 'node', title: 'Branch', tone: 'other', icon: 'Branch' };
  if (node.cls === 'K2Node_Event' || node.cls === 'K2Node_CustomEvent') {
    const custom = property(node, 'CustomFunctionName');
    const name = custom || member(node, 'EventReference').replace(/^Receive/, '');
    return { shape: 'node', title: custom ? words(name) : `Event ${words(name)}`, subtitle: replication(node) || (custom ? 'Custom Event' : corner(node) === 'interface' ? `From ${words(eventOwner(node))}` : ''), tone: 'event', icon: 'Event' };
  }
  if (node.cls === 'K2Node_SpawnActorFromClass') {
    // The title says which class, unless a wire decides that while the game runs.
    const pin = node.lines.find((l) => l.startsWith('CustomProperties Pin') && l.includes('PinName="Class"'))?.slice(0, 2000) ?? '';
    const cls = shortName(/DefaultObject="?([^",)]+)/.exec(pin)?.[1] ?? '');
    const of = pin.includes('LinkedTo=(') ? '' : cls ? (cls.endsWith('_C') ? cls.slice(0, -2) : words(cls)) : 'NONE';
    return { shape: 'node', title: `SpawnActor ${of}`.trim(), tone: 'function', icon: NODE_ICONS[node.cls] };
  }
  if (node.cls === 'K2Node_ExecutionSequence') return { shape: 'node', title: 'Sequence', tone: 'other', icon: 'Sequence' };
  if (node.cls === 'K2Node_GetArrayItem') return { shape: 'compact', title: 'GET' };
  if (node.cls === 'K2Node_Select') return { shape: 'node', title: 'Select', tone: 'pure', icon: 'Select' };
  if (node.cls === 'K2Node_MacroInstance') {
    const macro = shortName(/MacroGraph="?([^,)]*)/.exec(property(node, 'MacroGraphReference'))?.[1] ?? '').split(':').pop() ?? '';
    return { shape: 'node', title: words(macro), tone: 'other', icon: MACRO_ICONS[macro] ?? 'Macro' };
  }
  if (node.cls === 'K2Node_DynamicCast') {
    // A Blueprint class keeps its asset name, underscores and all; an engine class is spaced out.
    const cls = shortName(property(node, 'TargetType'));
    return { shape: 'node', title: `Cast To ${cls.endsWith('_C') ? cls.slice(0, -2) : words(cls)}`, tone: 'cast', icon: 'Cast' };
  }
  if (node.cls === 'K2Node_PromotableOperator') {
    const name = property(node, 'OperationName');
    return OPERATORS[name] ? { shape: 'compact', title: OPERATORS[name] } : { shape: 'node', title: words(name), tone: 'pure', icon: 'Function' };
  }
  if (DISPATCHERS[node.cls]) {
    return {
      shape: 'node', title: `${DISPATCHERS[node.cls]} ${words(member(node, 'DelegateReference'))}`,
      subtitle: targetLine(node, 'DelegateReference'), tone: 'function',
    };
  }
  if (CALL_CLASSES.includes(node.cls) && member(node, 'FunctionReference')) {
    const parent = /MemberParent=("?)(.*?)\1,MemberName=/.exec(property(node, 'FunctionReference'))?.[2] ?? '';
    const compact = /(Kismet\w*|Blueprint(Map|Set))Library/.test(parent) && COMPACT_TITLES[member(node, 'FunctionReference')];
    if (compact) return { shape: 'compact', title: compact };
    const pure = property(node, 'bDefaultsToPureFunc') === 'True' || property(node, 'bIsPureFunc') === 'True';
    return {
      shape: 'node', title: `${node.cls === 'K2Node_CallParentFunction' ? 'Parent: ' : ''}${words(member(node, 'FunctionReference'))}`,
      subtitle: targetLine(node, 'FunctionReference'), tone: pure ? 'pure' : 'function',
      // An interface call that returns nothing can be answered by an event, and the editor marks it as one.
      icon: node.cls === 'K2Node_Message' && !node.pins.some((p) => p.output && p.category !== 'exec') ? 'Event' : 'Function',
    };
  }
  return {
    shape: 'node', title: words(node.cls.replace(/^(K2Node|MaterialGraphNode|AnimGraphNode)_/, '')), tone: 'other',
    icon: NODE_ICONS[node.cls], tint: NODE_TINTS[node.cls],
  };
}

/**
 * The pin that says what a Get or Set holds, of the side asked for. A split one is hidden,
 * and its parts (X, Y, Z) have types of their own.
 */
export const variablePin = (/** @type {GraphNode} */ node, /** @type {boolean | undefined} */ output = undefined) => node.pins.find((p) => (
  p.category !== 'exec' && !p.parent && (!p.hidden || p.subPins.length > 0) && (output === undefined || p.output === output)));

/** A Control Rig pin's name as its editor writes it: the execute pins are all "Execute", and "Scale 3D". */
const rigWords = (/** @type {import('./parse.js').Pin} */ pin) => (/^Execute(Pin|Context)$/.test(pin.name) ? 'Execute'
  : words(pin.category === 'bool' ? pin.name.replace(/^b(?=[A-Z])/, '') : pin.name).replace(/(\d) D\b/, (_, d) => `${d}D`).replace(/(?<=[a-z])(?=\dD\b)/, ' '));

/** The words beside a pin. The editor leaves the plain execution pins unnamed, and labels the Self node's output. */
export const pinLabel = (/** @type {import('./parse.js').Pin} */ pin) => (pin.mirror ? '' : pin.rig
  ? pin.label || rigWords(pin)
  : blueprintLabel(pin));

const blueprintLabel = (/** @type {import('./parse.js').Pin} */ pin) => pin.label || (pin.name === 'self' && pin.output ? 'Self'
  // The editor writes a material pin's name as it is: "UVs", "BaseColor".
  : materialPin(pin) ? pin.name
  : ['execute', 'then', 'self'].includes(pin.name) ? '' : words(pin.category === 'bool' ? pin.name.replace(/^b(?=[A-Z])/, '') : pin.name));

/** A comment box's colour as screen RGB; the paste holds linear values. */
export const commentColour = (/** @type {GraphNode} */ node) => node.rig?.colour ?? ['R', 'G', 'B'].map((c) => {
  const value = Number(new RegExp(`${c}=([0-9.]+)`).exec(property(node, 'CommentColor'))?.[1] ?? 1);
  return Math.round(Math.min(1, value) ** (1 / 2.2) * 255);
});

export const pinColour = (/** @type {import('./parse.js').Pin} */ pin) => {
  if (pin.category === 'mask') return Object.hasOwn(MASKS, pin.sub) ? MASKS[pin.sub] : '#ffffff';
  if (pin.category === 'optional') return INACTIVE;
  if (materialPin(pin)) return '#ffffff';
  return STRUCT_COLOURS[pin.subObject] ?? PIN_COLOURS[pin.category] ?? '#8a8a8a';
};

/** The second colour of a Map pin, for the type of its values. */
export const valueColour = (/** @type {import('./parse.js').Pin} */ pin) =>
  STRUCT_COLOURS[pin.valueObject] ?? PIN_COLOURS[pin.valueCategory] ?? '#8a8a8a';

/** The nodes the editor gives an "Add pin" button. */
export const addsPins = (/** @type {GraphNode} */ node) => /^K2Node_Make(Array|Set|Map)$/.test(node.cls);

/** Whether the wildcard pins of a node all take one type (a Map's: one for keys, one for values). */
const generic = (/** @type {GraphNode} */ node) => addsPins(node)
  || ['K2Node_Knot', 'K2Node_GetArrayItem', 'K2Node_CallArrayFunction'].includes(node.cls)
  || (node.cls === 'K2Node_CallFunction' && /Blueprint(Map|Set)Library/.test(property(node, 'FunctionReference')));

/**
 * As the editor does, gives still-wildcard pins of container nodes and reroutes the type wired to them.
 * It changes the parsed pins only, for drawing: the graph text stays as it was pasted.
 */
export function resolveWildcards(/** @type {GraphNode[]} */ nodes) {
  const pins = new Map(nodes.flatMap((n) => n.pins.map((p) => [`${n.name} ${p.id}`, p])));
  // Only the pins that share the type: exec, index and Target pins have types of their own.
  const open = nodes.filter(generic).map((node) => ({
    // Every pin of a Make node holds the type.
    node, shared: node.pins.filter((p) => addsPins(node) || p.category === 'wildcard' || p.valueCategory === 'wildcard' || p.container),
  })).filter((o) => o.shared.some((p) => p.category === 'wildcard' || p.valueCategory === 'wildcard'));
  // Which of a Map node's two types a pin holds.
  const holdsValue = (/** @type {GraphNode} */ node, /** @type {import('./parse.js').Pin} */ pin) =>
    node.cls !== 'K2Node_Knot' && !pin.container && /^Value/.test(pin.name) && node.pins.some((p) => p.container === 'Map');
  const type = (/** @type {string} */ category, /** @type {string} */ sub, /** @type {string} */ subObject) =>
    (category && category !== 'wildcard' ? { category, sub, subObject } : undefined);

  // Each pass carries a type one node further; a long chain of reroutes is rare.
  for (let pass = 0, changed = true; changed && pass < 20; pass++) {
    changed = false;
    for (const { node, shared } of open) {
      let key, value;
      for (const pin of shared) {
        const others = pin.links.slice(0, 8).map((name, i) => pins.get(`${name} ${pin.linkIds[i]}`));
        for (const from of [pin, ...others]) {
          if (!from) continue;
          const first = type(from.category, from.sub, from.subObject);
          const second = type(from.valueCategory, '', from.valueObject);
          if (holdsValue(node, pin)) value ??= first;
          else key ??= first;
          if (pin.container === 'Map') value ??= second;
        }
      }
      for (const pin of shared) {
        const mine = holdsValue(node, pin) ? value : key;
        if (mine && pin.category === 'wildcard') { Object.assign(pin, mine); changed = true; }
        if (value && pin.valueCategory === 'wildcard') {
          Object.assign(pin, { valueCategory: value.category, valueObject: value.subObject });
          changed = true;
        }
      }
    }
  }
  return nodes;
}

/**
 * The function, event or macro of this same Blueprint that a node calls; undefined when it calls something else.
 * @returns {{ name: string, kind: 'function' | 'macro' } | undefined}
 */
export function localCall(/** @type {GraphNode} */ node) {
  if (node.cls === 'K2Node_CallFunction') {
    const self = node.lines.some((l) => l.startsWith('FunctionReference=(') && l.includes('bSelfContext=True'));
    const name = self ? member(node, 'FunctionReference') : '';
    return name ? { name, kind: 'function' } : undefined;
  }
  if (node.cls !== 'K2Node_MacroInstance') return undefined;
  const line = node.lines.find((l) => l.startsWith('MacroGraphReference=('))?.slice(0, 1000) ?? '';
  const name = /MacroGraph=[^,]*?:([^'",)]+)/.exec(line)?.[1];
  // The engine's own macros are not in this Blueprint.
  return name && !line.includes('/Engine/') ? { name, kind: 'macro' } : undefined;
}

/** The node where a called event starts: a custom event, or an overridden one. */
export const eventNode = (/** @type {GraphNode[]} */ nodes, /** @type {string} */ name) => nodes.find((n) => (
  (n.cls === 'K2Node_CustomEvent' && property(n, 'CustomFunctionName') === name)
  || (n.cls === 'K2Node_Event' && member(n, 'EventReference') === name)));
