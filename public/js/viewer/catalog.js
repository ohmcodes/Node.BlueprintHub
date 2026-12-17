// The nodes that can be added from the graph itself. Each is written as Unreal clipboard text, so it
// pastes into the editor, which fills in any pin left out here from the function or class it names.

import { words } from './kinds.js';

/**
 * @typedef {object} NewNode
 * @property {string} id
 * @property {string} group
 * @property {string} label
 * @property {'name' | 'variable' | 'text' | 'parameter' | 'number' | 'colour'} [asks] what the author is asked for before it is added
 * @property {boolean} [event] only an event graph holds it
 * @property {boolean} [latent] not allowed in a function
 * @property {boolean} [material] a material graph node, which a Blueprint graph cannot hold
 * @property {(value: string, type: string) => string} build
 */

/** Graph kinds that take these nodes; materials and the like have their own. */
export const takesNodes = (/** @type {string} */ type) => ['material', 'blueprint', 'function', 'function-library', 'macro', 'macro-library', 'widget-blueprint', 'graph'].includes(type);

const guid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const library = (/** @type {string} */ name) => `/Script/CoreUObject.Class'"/Script/Engine.${name}"'`;
const struct = (/** @type {string} */ name) => `/Script/CoreUObject.ScriptStruct'"/Script/CoreUObject.${name}"'`;

/** @typedef {{ category: string, sub?: string, object?: string }} Type */

export const VARIABLE_TYPES = /** @type {Record<string, Type & { title: string }>} */ ({
  bool: { title: 'Boolean', category: 'bool' },
  int: { title: 'Integer', category: 'int' },
  float: { title: 'Float', category: 'real', sub: 'double' },
  string: { title: 'String', category: 'string' },
  name: { title: 'Name', category: 'name' },
  text: { title: 'Text', category: 'text' },
  vector: { title: 'Vector', category: 'struct', object: struct('Vector') },
  rotator: { title: 'Rotator', category: 'struct', object: struct('Rotator') },
  actor: { title: 'Actor', category: 'object', object: library('Actor') },
});

const EXEC = { category: 'exec' };
const WILD = { category: 'wildcard' };
const BOOL = VARIABLE_TYPES.bool;
const INT = VARIABLE_TYPES.int;
const FLOAT = VARIABLE_TYPES.float;
const STRING = VARIABLE_TYPES.string;
const VECTOR = VARIABLE_TYPES.vector;
const ROTATOR = VARIABLE_TYPES.rotator;
const ACTOR = VARIABLE_TYPES.actor;

/** @typedef {Type & { name: string, out?: boolean, value?: string, label?: string, hidden?: boolean }} Spec */

const pin = (/** @type {Spec} */ p) => `   CustomProperties Pin (PinId=${guid()},PinName="${p.name}",`
  + `${p.label ? `PinFriendlyName="${p.label}",` : ''}${p.out ? 'Direction="EGPD_Output",' : ''}`
  + `PinType.PinCategory="${p.category}",PinType.PinSubCategory="${p.sub ?? ''}",`
  + `PinType.PinSubCategoryObject=${p.object ?? 'None'},PinType.ContainerType=None,`
  + `${p.value === undefined ? '' : `DefaultValue="${p.value}",`}${p.hidden ? 'bHidden=True,' : ''})`;

const node = (/** @type {string} */ cls, /** @type {string} */ name, /** @type {string[]} */ lines, /** @type {Spec[]} */ pins) => [
  `Begin Object Class=${cls} Name="${name}"`, ...lines.map((l) => `   ${l}`), `   NodeGuid=${guid()}`, ...pins.map(pin), 'End Object', '',
].join('\n');

const k2 = (/** @type {string} */ cls, /** @type {string[]} */ lines, /** @type {Spec[]} */ pins) =>
  node(`/Script/BlueprintGraph.${cls}`, `${cls}_0`, lines, pins);

const execIn = { ...EXEC, name: 'execute' };
const execOut = { ...EXEC, name: 'then', out: true };

/** A call to an engine function. A library's own target pin is hidden, as the editor hides it. */
function call(/** @type {string} */ owner, /** @type {string} */ fn, /** @type {Spec[]} */ pins, { pure = false, self = false } = {}) {
  const target = { category: 'object', object: library(owner), name: 'self', label: 'Target', hidden: !self };
  return k2('K2Node_CallFunction', [...(pure ? ['bDefaultsToPureFunc=True'] : []),
    `FunctionReference=(MemberParent=${library(owner)},MemberName="${fn}")`],
  [...(pure ? [] : [execIn, execOut]), target, ...pins]);
}

const event = (/** @type {string} */ member, /** @type {Spec[]} */ pins = []) => k2('K2Node_Event',
  [`EventReference=(MemberParent=${library('Actor')},MemberName="${member}")`, 'bOverrideFunction=True'],
  [{ ...execOut }, ...pins]);

/** An operator on two doubles; right-click it to change the type. */
function operator(/** @type {string} */ op, /** @type {Type} */ result) {
  return k2('K2Node_PromotableOperator', ['bDefaultsToPureFunc=True', `OperationName="${op}"`,
    `FunctionReference=(MemberParent=${library('KismetMathLibrary')},MemberName="${op}_DoubleDouble")`], [
    { ...FLOAT, name: 'A', value: '0.0' }, { ...FLOAT, name: 'B', value: '0.0' }, { ...result, name: 'ReturnValue', out: true },
  ]);
}

/** What the author typed, made safe to sit inside a quoted value. */
const quoted = (/** @type {string} */ text) => text.replace(/[\\"]/g, '\\$&').replace(/\r?\n/g, '\\r\\n').slice(0, 200);

function variable(/** @type {'Get' | 'Set'} */ way, /** @type {string} */ name, /** @type {string} */ type) {
  const of = VARIABLE_TYPES[type] ?? BOOL;
  // A name sits inside pin lines, where these would be read as more settings.
  const safe = name.replace(/[\\"(),=\r\n]/g, '').slice(0, 100) || 'NewVar';
  const lines = [`VariableReference=(MemberName="${safe}",bSelfContext=True)`];
  if (way === 'Get') return k2('K2Node_VariableGet', lines, [{ ...of, name: safe, out: true }]);
  return k2('K2Node_VariableSet', lines, [execIn, execOut, { ...of, name: safe }, { ...of, name: 'Output_Get', out: true }]);
}

/** A colour picked on screen (#rrggbb) as the linear values a material holds. */
function linear(/** @type {string} */ hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = (parseInt(hex.slice(i, i + 2), 16) || 0) / 255;
    return (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).toFixed(6);
  });
  return `(R=${r},G=${g},B=${b},A=1.000000)`;
}

const number = (/** @type {string} */ text) => (Number.isFinite(Number(text)) ? Number(text) : 0).toFixed(6);

const output = { category: '', name: 'Output', out: true };
const input = (/** @type {string} */ name) => ({ category: 'required', name });

/** A material node wraps the expression it stands for. */
function expression(/** @type {string} */ cls, /** @type {string[]} */ properties, /** @type {Spec[]} */ pins) {
  const name = `MaterialExpression${cls}_0`;
  return node('/Script/UnrealEd.MaterialGraphNode', 'MaterialGraphNode_0', [
    `Begin Object Class=/Script/Engine.MaterialExpression${cls} Name="${name}"`, 'End Object',
    `Begin Object Name="${name}"`, ...properties.map((p) => `   ${p}`), 'End Object',
    `MaterialExpression=/Script/Engine.MaterialExpression${cls}'"${name}"'`,
  ], pins);
}

/** @type {NewNode[]} */
const MATERIAL = [
  { id: 'result', label: 'Material result', build: () => node('/Script/UnrealEd.MaterialGraphNode_Root', 'MaterialGraphNode_Root_0', [],
    ['Base Color', 'Metallic', 'Specular', 'Roughness', 'Emissive Color', 'Opacity', 'Normal'].map((name) => ({ category: 'materialinput', name }))) },
  { id: 'constant', label: 'Constant', asks: 'number', build: (/** @type {string} */ value) => expression('Constant', [`R=${number(value)}`], [output]) },
  { id: 'colour', label: 'Constant colour', asks: 'colour',
    build: (/** @type {string} */ value) => expression('Constant3Vector', [`Constant=${linear(value)}`], [output]) },
  { id: 'scalar', label: 'Scalar parameter', asks: 'parameter',
    build: (/** @type {string} */ name) => expression('ScalarParameter', [`ParameterName="${quoted(name)}"`], [output]) },
  { id: 'vector', label: 'Vector parameter', asks: 'parameter',
    build: (/** @type {string} */ name) => expression('VectorParameter', [`ParameterName="${quoted(name)}"`], [output]) },
  { id: 'texture', label: 'Texture Sample', build: () => expression('TextureSample', [], [input('UVs'),
    ...['RGB', 'R', 'G', 'B', 'A'].map((name) => ({ category: 'mask', name, out: true }))]) },
  { id: 'coordinate', label: 'Texture Coordinate', build: () => expression('TextureCoordinate', [], [output]) },
  { id: 'time', label: 'Time', build: () => expression('Time', [], [output]) },
  ...['Add', 'Subtract', 'Multiply', 'Divide'].map((op) => (
    { id: `material-${op.toLowerCase()}`, label: op, build: () => expression(op, [], [input('A'), input('B'), output]) })),
  { id: 'lerp', label: 'Lerp (Linear Interpolate)', build: () => expression('LinearInterpolate', [], [input('A'), input('B'), input('Alpha'), output]) },
  { id: 'power', label: 'Power', build: () => expression('Power', [], [input('Base'), input('Exp'), output]) },
  { id: 'one-minus', label: 'One Minus (1-x)', build: () => expression('OneMinus', [], [input('Input'), output]) },
].map((entry) => /** @type {NewNode} */ ({ ...entry, group: 'Material', material: true }));

// The conversions Unreal inserts when a wire joins two types: from, to, library, function, its input pin.
const SHAPES = /** @type {Record<string, Type & { title: string }>} */ ({ ...VARIABLE_TYPES,
  int64: { title: 'Integer64', category: 'int64' }, byte: { title: 'Byte', category: 'byte' },
  object: { title: 'Object', category: 'object', object: library('Object') } });
const CONVERSIONS = /** @type {const} */ ([
  ...[['int', 'Int'], ['float', 'Double'], ['bool', 'Bool'], ['name', 'Name'], ['int64', 'Int64'], ['byte', 'Byte'],
    ['vector', 'Vector'], ['rotator', 'Rotator'], ['object', 'Object'], ['text', 'Text']].map(([from, word]) => (
    [from, 'string', from === 'text' ? 'KismetTextLibrary' : 'KismetStringLibrary', `Conv_${word}ToString`,
      { vector: 'InVec', rotator: 'InRot', object: 'InObj' }[from] ?? `In${word}`])),
  ['string', 'name', 'KismetStringLibrary', 'Conv_StringToName', 'InString'],
  ['string', 'text', 'KismetTextLibrary', 'Conv_StringToText', 'InString'],
  ['string', 'int', 'KismetStringLibrary', 'Conv_StringToInt', 'InString'],
  ['string', 'float', 'KismetStringLibrary', 'Conv_StringToDouble', 'InString'],
  ['int', 'float', 'KismetMathLibrary', 'Conv_IntToDouble', 'InInt'],
  ['float', 'int', 'KismetMathLibrary', 'FTrunc', 'A'],
  ['int', 'bool', 'KismetMathLibrary', 'Conv_IntToBool', 'InInt'],
  ['bool', 'int', 'KismetMathLibrary', 'Conv_BoolToInt', 'InBool'],
  ['bool', 'float', 'KismetMathLibrary', 'Conv_BoolToDouble', 'InBool'],
  ['byte', 'int', 'KismetMathLibrary', 'Conv_ByteToInt', 'InByte'],
  ['int', 'byte', 'KismetMathLibrary', 'Conv_IntToByte', 'InInt'],
  ['byte', 'float', 'KismetMathLibrary', 'Conv_ByteToDouble', 'InByte'],
  ['int', 'int64', 'KismetMathLibrary', 'Conv_IntToInt64', 'InInt'],
  ['int64', 'int', 'KismetMathLibrary', 'Conv_Int64ToInt', 'InInt'],
  ['vector', 'rotator', 'KismetMathLibrary', 'Conv_VectorToRotator', 'InVec'],
]);

const conversionNode = (/** @type {(typeof CONVERSIONS)[number]} */ [from, to, owner, fn, param]) => call(owner, fn,
  [{ ...SHAPES[from], name: param }, { ...SHAPES[to], name: 'ReturnValue', out: true }], { pure: true });

/** Which of the types above a pin holds. */
function shapeOf(/** @type {import('./parse.js').Pin} */ pin) {
  if (pin.container) return '';
  if (pin.category === 'real' || pin.category === 'float' || pin.category === 'double') return 'float';
  if (pin.category === 'struct') return ['Vector', 'Rotator'].includes(pin.subObject) ? pin.subObject.toLowerCase() : '';
  // An enum is a byte too, with its own conversions.
  if (pin.category === 'byte' && pin.subObject) return '';
  return pin.category in SHAPES ? pin.category : '';
}

/** The node that turns what one pin gives into what another takes, as clipboard text, or empty. */
export function conversionBetween(/** @type {import('./parse.js').Pin} */ from, /** @type {import('./parse.js').Pin} */ to) {
  const [a, b] = [shapeOf(from), shapeOf(to)];
  const found = CONVERSIONS.find(([x, y]) => x === a && y === b);
  return found ? conversionNode(found) : '';
}

/** @type {NewNode[]} */
export const NODES = [
  { id: 'begin', group: 'Events', label: 'Event BeginPlay', event: true, build: () => event('ReceiveBeginPlay') },
  { id: 'tick', group: 'Events', label: 'Event Tick', event: true,
    build: () => event('ReceiveTick', [{ ...FLOAT, name: 'DeltaSeconds', out: true }]) },
  { id: 'custom', group: 'Events', label: 'Custom Event', event: true, asks: 'name',
    build: (name) => k2('K2Node_CustomEvent', [`CustomFunctionName="${quoted(name)}"`], [execOut]) },

  { id: 'branch', group: 'Flow', label: 'Branch', build: () => k2('K2Node_IfThenElse', [], [execIn,
    { ...BOOL, name: 'Condition', value: 'true' }, { ...execOut, label: 'true' }, { ...EXEC, name: 'else', label: 'false', out: true }]) },
  { id: 'sequence', group: 'Flow', label: 'Sequence', build: () => k2('K2Node_ExecutionSequence', [],
    [execIn, { ...EXEC, name: 'then_0', out: true }, { ...EXEC, name: 'then_1', out: true }]) },
  { id: 'delay', group: 'Flow', label: 'Delay', latent: true, build: () => call('KismetSystemLibrary', 'Delay',
    [{ ...FLOAT, sub: 'float', name: 'Duration', value: '0.2' }]) },
  { id: 'reroute', group: 'Flow', label: 'Reroute', build: () => k2('K2Node_Knot', [],
    [{ ...WILD, name: 'InputPin' }, { ...WILD, name: 'OutputPin', out: true }]) },

  { id: 'print', group: 'Utility', label: 'Print String', build: () => call('KismetSystemLibrary', 'PrintString',
    [{ ...STRING, name: 'InString', value: 'Hello' }]) },
  { id: 'valid', group: 'Utility', label: 'Is Valid', build: () => call('KismetSystemLibrary', 'IsValid',
    [{ ...VARIABLE_TYPES.actor, object: library('Object'), name: 'Object' }, { ...BOOL, name: 'ReturnValue', out: true }], { pure: true }) },
  { id: 'location', group: 'Actor', label: 'Get Actor Location', build: () => call('Actor', 'K2_GetActorLocation',
    [{ ...VECTOR, name: 'ReturnValue', out: true }], { pure: true, self: true }) },
  { id: 'move', group: 'Actor', label: 'Set Actor Location', build: () => call('Actor', 'K2_SetActorLocation',
    [{ ...VECTOR, name: 'NewLocation' }, { ...BOOL, name: 'ReturnValue', out: true }], { self: true }) },
  { id: 'rotation', group: 'Actor', label: 'Get Actor Rotation', build: () => call('Actor', 'K2_GetActorRotation',
    [{ ...ROTATOR, name: 'ReturnValue', out: true }], { pure: true, self: true }) },
  { id: 'destroy', group: 'Actor', label: 'Destroy Actor', build: () => call('Actor', 'K2_DestroyActor', [], { self: true }) },
  { id: 'player', group: 'Game', label: 'Get Player Character', build: () => call('GameplayStatics', 'GetPlayerCharacter',
    [{ ...INT, name: 'PlayerIndex', value: '0' }, { ...ACTOR, object: library('Character'), name: 'ReturnValue', out: true }], { pure: true }) },
  { id: 'controller', group: 'Game', label: 'Get Player Controller', build: () => call('GameplayStatics', 'GetPlayerController',
    [{ ...INT, name: 'PlayerIndex', value: '0' }, { ...ACTOR, object: library('PlayerController'), name: 'ReturnValue', out: true }], { pure: true }) },

  ...[['Add', '+'], ['Subtract', '-'], ['Multiply', '*'], ['Divide', '/']].map(([op, sign]) => (
    { id: op.toLowerCase(), group: 'Math', label: `${op} ( ${sign} )`, build: () => operator(op, FLOAT) })),
  ...[['Greater', '>'], ['Less', '<'], ['EqualEqual', '==']].map(([op, sign]) => (
    { id: op.toLowerCase(), group: 'Math', label: `${op === 'EqualEqual' ? 'Equal' : op} ( ${sign} )`, build: () => operator(op, BOOL) })),

  { id: 'get', group: 'Variables', label: 'Get variable', asks: 'variable', build: (name, type) => variable('Get', name, type) },
  { id: 'set', group: 'Variables', label: 'Set variable', asks: 'variable', build: (name, type) => variable('Set', name, type) },

  { id: 'comment', group: 'Other', label: 'Comment', asks: 'text', build: (text) => node('/Script/UnrealEd.EdGraphNode_Comment',
    'EdGraphNode_Comment_0', ['NodeWidth=400', 'NodeHeight=200', `NodeComment="${quoted(text)}"`], []) },
  ...CONVERSIONS.map((entry) => ({ id: `${entry[0]}-to-${entry[1]}`, group: 'Conversions',
    label: `${SHAPES[entry[0]].title} to ${SHAPES[entry[1]].title}`, build: () => conversionNode(entry) })),
  ...MATERIAL,
];

/** @typedef {{ name: string, path: string }} DesignerWidget a widget of the Designer, with its class path */

/** The widgets a Designer paste holds. In Unreal each can be a variable of the Blueprint. */
export function designerWidgets(/** @type {string} */ text) {
  return [...text.matchAll(/^Begin Object Class=(\S+) Name="([^"]+)"/gm)]
    .filter(([, cls]) => !/WidgetSlotPair|Slot$/.test(cls))
    .map(([, cls, name]) => /** @type {DesignerWidget} */ ({ name: name.replace(/[\\"(),=]/g, ''), path: cls }));
}

const BUTTON_EVENTS = [['OnClicked', 'OnButtonClickedEvent'], ['OnPressed', 'OnButtonPressedEvent'], ['OnReleased', 'OnButtonReleasedEvent']];

/** A Get for every Designer widget, and the events of its buttons. */
export function widgetNodes(/** @type {DesignerWidget[]} */ widgets, /** @type {string} */ type) {
  const events = !/^(function|macro)/.test(type);
  return widgets.flatMap(({ name, path }) => {
    const own = `/Script/CoreUObject.Class'"${path}"'`;
    /** @type {NewNode[]} */
    const nodes = [{ id: `widget-${name}`, group: 'Designer widgets', label: `Get ${name}`,
      build: () => k2('K2Node_VariableGet', [`VariableReference=(MemberName="${name}",bSelfContext=True)`],
        [{ category: 'object', object: own, name, out: true }]) }];
    if (events && path === '/Script/UMG.Button') {
      for (const [event, signature] of BUTTON_EVENTS) {
        nodes.push({ id: `widget-${name}-${event}`, group: 'Designer widgets', label: `${event.replace('On', 'On ')} (${name})`,
          build: () => k2('K2Node_ComponentBoundEvent', [
            `DelegatePropertyName="${event}"`, `DelegateOwnerClass=${own}`, `ComponentPropertyName="${name}"`,
            `EventReference=(MemberParent=/Script/CoreUObject.Package'"/Script/UMG"',MemberName="${signature}__DelegateSignature")`,
            'bInternalEvent=True', `CustomFunctionName="BndEvt__${name}_${event}_0_${signature}__DelegateSignature"`,
          ], [{ ...execOut }]) });
      }
    }
    return nodes;
  });
}

/** The nodes a kind of graph can take that match what was typed. What it already holds decides too. */
export function findNodes(/** @type {string} */ type, /** @type {string} */ query, content = '') {
  // Only an event graph with nothing in it yet may turn out to be either.
  const material = type === 'material' || content.includes('MaterialGraphNode');
  const either = !material && ['blueprint', 'graph'].includes(type) && !content.includes('/Script/BlueprintGraph.');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return NODES.filter((n) => (n.id === 'comment' || (n.material ? material || either : !material)) && !(n.event && ['function', 'function-library', 'macro', 'macro-library'].includes(type))
    && !(n.latent && type.startsWith('function'))
    && words.every((w) => `${n.group} ${n.label}`.toLowerCase().includes(w)));
}

/** @typedef {[name: string, category: string, text: string]} Exported one node of public/nodes/*.json */

/** The editor shows `PrintString` as "Print String"; a headless export gives the bare name. */
const friendly = (/** @type {string} */ name) => (name.includes(' ') ? name : words(name));

/** The engine's own node text, with fresh ids so two of the same do not share any. */
export const fromExport = (/** @type {Exported} */ [name, category, text], /** @type {boolean} */ material) => ({
  id: `engine-${category}-${name}`,
  group: category.split('|').join(' / ') || 'Engine',
  label: friendly(name),
  material,
  event: text.includes('Class=/Script/BlueprintGraph.K2Node_Event '),
  build: () => text.replace(/PinId=[0-9A-F]{32}/g, () => `PinId=${guid()}`),
});

const exported = /** @type {Record<string, Promise<NewNode[]>>} */ ({});
/** Fetched once, when first searched. A site without an export has only the starter set. */
export function engineNodes(/** @type {'blueprint' | 'material'} */ kind) {
  exported[kind] ??= fetch(`/static/nodes/${kind}.json.gz`)
    .then((r) => (r.ok && r.body ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json() : { nodes: [] }))
    .then((data) => data.nodes.map((/** @type {Exported} */ n) => fromExport(n, kind === 'material')))
    .catch(() => { delete exported[kind]; return []; });
  return exported[kind];
}

/** Exported nodes that match every word, closest names first. */
export function searchEngine(/** @type {NewNode[]} */ nodes, /** @type {string} */ query, limit = 80) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const typed = words.join(' ');
  const rank = (/** @type {NewNode} */ n) => {
    const label = n.label.toLowerCase();
    return (label === typed ? 0 : label.startsWith(typed) ? 1 : words.every((w) => label.includes(w)) ? 2 : 3);
  };
  return nodes.filter((n) => words.every((w) => `${n.group} ${n.label}`.toLowerCase().includes(w)))
    .sort((a, b) => rank(a) - rank(b) || a.label.length - b.label.length || a.label.localeCompare(b.label))
    .slice(0, limit);
}

/** Which of the two exports a graph may take from; see `findNodes`. */
export function kindsFor(/** @type {string} */ type, /** @type {string} */ content) {
  const found = findNodes(type, '', content);
  return /** @type {('blueprint' | 'material')[]} */ ([
    ...(found.some((n) => !n.material && n.id !== 'comment') ? ['blueprint'] : []),
    ...(found.some((n) => n.material) ? ['material'] : []),
  ]);
}
