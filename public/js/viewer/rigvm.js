// Control Rig (RigVM) clipboard text to the same nodes and pins the viewer draws for Blueprints.
//
// It is UObject export text, not the Blueprint kind: every node is a block holding one block per pin
// (sub pins nested inside), and every wire is a block of its own naming two pin paths ("GetXf.Transform").
// Each object appears twice: an empty "Class=... Name=" declaration, then a "Name=" block with its values.
// These graphs are only shown, never rewritten.

/** @typedef {import('./parse.js').GraphNode} GraphNode */
/** @typedef {import('./parse.js').Pin} Pin */

/** @typedef {{ name: string, cls: string, props: Map<string, string>, lists: Map<string, string[]>, children: Map<string, Block> }} Block */

// The paste is whatever someone typed, so every count is capped.
const MAX_BLOCKS = 40_000;
const MAX_NODES = 2000;
const MAX_PINS = 600;
const MAX_LINKS = 5000;
const MAX_DEPTH = 8;
const MAX_LIST = 200;

export const isRig = (/** @type {string} */ text) =>
  /^[ \t]*Begin Object Class=\/Script\/(RigVMDeveloper|ControlRigDeveloper)\.RigVM\w*(Node|Link) /m.test(text);

const short = (/** @type {string} */ path) => {
  const clean = path.replace(/["']+$/, '');
  return clean.slice(clean.lastIndexOf('.') + 1);
};
const unquote = (/** @type {string} */ value) => (value.startsWith('"') && value.endsWith('"') && value.length > 1
  ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value);

const block = (/** @type {string} */ name, /** @type {string} */ cls) => (
  /** @type {Block} */ ({ name, cls, props: new Map(), lists: new Map(), children: new Map() }));

/** The object tree of the text, and each top level block's own lines. */
function read(/** @type {string} */ content) {
  const root = block('', '');
  /** @type {{ block: Block, lines: string[], raw: string[] }[]} */
  const top = [];
  /** @type {Block[]} */
  const stack = [root];
  let made = 0;
  /** Blocks deeper than we follow, still counted so that their End lines match. */
  let skipped = 0;
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const current = top[top.length - 1];
    if (line.startsWith('Begin Object')) {
      if (skipped || stack.length > MAX_DEPTH + 2 || made >= MAX_BLOCKS) {
        skipped++;
      } else {
        const name = /\bName="([^"]*)"/.exec(line)?.[1] ?? '';
        const cls = /\bClass=(\S+)/.exec(line)?.[1]?.split('.').pop() ?? '';
        const parent = stack[stack.length - 1];
        let found = parent.children.get(name);
        if (!found || parent === root) {
          found = block(name, cls);
          parent.children.set(name, found);
          made++;
          if (parent === root) top.push({ block: found, lines: [], raw: [] });
        }
        stack.push(found);
      }
    } else if (line === 'End Object') {
      if (skipped) skipped--;
      else if (stack.length > 1) {
        stack.pop();
        if (stack.length === 1) {
          current?.lines.push(line);
          current?.raw.push(raw.trimEnd());
          continue;
        }
      }
    }
    if (stack.length < 2 || !line) continue;
    const owner = top[top.length - 1];
    owner.lines.push(line);
    owner.raw.push(raw.trimEnd());
    if (skipped || line.startsWith('Begin Object') || line === 'End Object') continue;
    const found = /^([A-Za-z_]\w*)(\((\d+)\))?=(.*)$/.exec(line);
    if (!found) continue;
    const at = stack[stack.length - 1];
    const [, key, indexed, index, value] = found;
    if (!indexed) at.props.set(key, value);
    else if (Number(index) < MAX_LIST) {
      let list = at.lists.get(key);
      if (!list) at.lists.set(key, list = []);
      list[Number(index)] = value;
    }
  }
  return top;
}

/** The blocks of a list property such as `Pins(0)="...RigVMPin'Value'"`, in its order, then any it leaves out. */
function ordered(/** @type {Block} */ owner, /** @type {string} */ key) {
  const pins = [...owner.children.values()].filter((c) => c.cls === 'RigVMPin');
  const places = new Map((owner.lists.get(key) ?? []).map((value, i) => [/'([^']*)'/.exec(value)?.[1] ?? '', i]));
  return pins.map((pin, i) => ({ pin, at: places.get(pin.name) ?? MAX_LIST + i })).sort((a, b) => a.at - b.at).map((p) => p.pin);
}

const EXECUTE = /(ExecuteContext|ExecutePin)$/;
const NUMBERS = /^(float|double|u?int(8|16|32|64))$/;

/** A pin's C++ type as the category, object and container the viewer colours pins by. */
function typeOf(/** @type {Block} */ pin) {
  let cpp = unquote(pin.props.get('CPPType') ?? '').slice(0, 200);
  const container = cpp.startsWith('TArray<') ? 'Array' : '';
  if (container) cpp = cpp.slice(7, -1);
  const object = unquote(pin.props.get('CPPTypeObject') ?? '').slice(0, 300);
  const named = object ? short(object) : '';
  const of = (/** @type {string} */ category, sub = '', subObject = '') => ({ category, sub, subObject, container });
  if (EXECUTE.test(cpp)) return of('exec');
  if (cpp === 'bool') return of('bool');
  if (cpp === 'float' || cpp === 'double') return of('real', cpp);
  if (cpp === 'int32' || cpp === 'uint32' || cpp === 'int16' || cpp === 'uint16') return of('int');
  if (cpp === 'int64' || cpp === 'uint64') return of('int64');
  if (cpp === 'uint8' || cpp === 'int8') return of('byte');
  if (cpp === 'FName') return of('name');
  if (cpp === 'FString') return of('string');
  if (cpp === 'FText') return of('text');
  if (/\.Enum'/.test(object)) return of('byte', '', named);
  if (/\.(Class|Interface)'/.test(object) || cpp.startsWith('U') || cpp.startsWith('TObjectPtr<')) return of('object', '', named);
  if (cpp.startsWith('F')) return of('struct', '', named || cpp.slice(1));
  return of('wildcard');
}

/** What an unwired pin shows beside its name. Long struct text is left out: the sub pins say it. */
function valueOf(/** @type {Block} */ pin, /** @type {ReturnType<typeof typeOf>} */ type) {
  const text = unquote(pin.props.get('DefaultValue') ?? '');
  if (type.category === 'bool') return text.toLowerCase() === 'true' ? 'true' : 'false';
  if (type.category === 'exec' || type.container) return '';
  if (NUMBERS.test(unquote(pin.props.get('CPPType') ?? '')) && Number.isFinite(Number(text))) return text && String(Number(text));
  return text === '()' || text.length > 40 ? '' : text;
}

/** An `(X=1.0,Y=2.0)` value's numbers. */
const pair = (/** @type {string | undefined} */ value) => ['X', 'Y'].map((key) => {
  const number = Number(new RegExp(`\\b${key}=(-?[0-9.]+)`).exec(value?.slice(0, 200) ?? '')?.[1]) || 0;
  return Math.max(-1e6, Math.min(1e6, number));
});

/** A linear `(R=..,G=..,B=..)` colour as screen RGB. */
const screenColour = (/** @type {string | undefined} */ value, /** @type {number[]} */ fallback) => (value
  ? ['R', 'G', 'B'].map((c) => {
    const linear = Math.min(1, Math.max(0, Number(new RegExp(`\\b${c}=([0-9.]+)`).exec(value.slice(0, 200))?.[1]) || 0));
    return Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055));
  })
  : fallback);
const hex = (/** @type {number[]} */ rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

const spaced = (/** @type {string} */ name) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();

/** The title the editor shows: the node's own, else its template's name, else its function's. */
function titleOf(/** @type {Block} */ node) {
  const own = unquote(node.props.get('NodeTitle') ?? '');
  if (own) return own;
  const template = unquote(node.props.get('TemplateNotation') ?? '').split('(')[0].split('::')[0];
  if (template && !template.startsWith('DISPATCH_')) return template;
  const used = (template || unquote(node.props.get('ResolvedFunctionName') ?? '').split('::')[0])
    .replace(/^DISPATCH_/, '')
    .replace(/^F?(RigVMDispatch|RigVMFunction|RigUnit|RigDispatch)_/, '')
    .replace(/^(Math|ControlFlow)(?=[A-Z])/, '');
  if (used) return spaced(used);
  return spaced(node.cls === 'RigVMFunctionEntryNode' ? 'Entry' : node.cls === 'RigVMFunctionReturnNode' ? 'Return' : node.name);
}

/** The pins of one node, sub pins after their parent. A pin that goes both ways becomes two, sharing a path. */
function pinsOf(/** @type {Block} */ node, /** @type {Set<string>} */ wired) {
  /** @type {Pin[]} */
  const pins = [];
  const busy = (/** @type {string} */ path) => wired.has(`${node.name}.${path}`);
  const visit = (/** @type {Block} */ pin, /** @type {string} */ path, /** @type {Pin | undefined} */ parent, /** @type {boolean} */ open, /** @type {string} */ direction, /** @type {number} */ depth) => {
    if (pins.length >= MAX_PINS || depth > MAX_DEPTH) return false;
    const own = pin.props.get('Direction') ?? direction;
    const type = typeOf(pin);
    const subs = ordered(pin, 'SubPins');
    const made = /** @type {Pin} */ ({
      name: pin.name.slice(0, 80), output: own === 'Output', ...type, links: [], id: path, linkIds: [],
      label: unquote(pin.props.get('DisplayName') ?? '').slice(0, 80), valueCategory: '', valueObject: '',
      value: valueOf(pin, type), hidden: false, unwirable: own === 'Visible', advanced: false, tip: '',
      subPins: [], parent: parent?.id ?? '', rig: true, depth,
    });
    const at = pins.push(made) - 1;
    let linked = busy(path);
    for (const sub of subs) {
      const child = `${path}.${sub.name}`;
      made.subPins.push(child);
      if (visit(sub, child, made, pin.props.get('bIsExpanded') === 'True', own, depth + 1)) linked = true;
    }
    // Shown when its parent is open, and always when it or a part of it is wired, as the editor does.
    made.hidden = own === 'Hidden' || Boolean(parent?.hidden) || (Boolean(parent) && !open && !linked);
    if (made.subPins.length) made.value = '';
    if (own === 'IO') pins.splice(at + 1, 0, { ...made, output: true, id: `${path}>`, value: '', mirror: true, links: [], linkIds: [] });
    return linked;
  };
  for (const pin of ordered(node, 'Pins')) visit(pin, pin.name, undefined, true, 'Input', 0);
  return pins;
}

/** @returns {GraphNode[]} */
export function parseRig(/** @type {string} */ content) {
  const top = read(content);
  const links = top.filter((t) => t.block.cls === 'RigVMLink').slice(0, MAX_LINKS)
    .map((t) => [unquote(t.block.props.get('SourcePinPath') ?? ''), unquote(t.block.props.get('TargetPinPath') ?? '')])
    .filter(([from, to]) => from && to);
  const wired = new Set(links.flat());

  /** @type {Map<string, Map<string, Pin>>} */
  const byNode = new Map();
  const nodes = top.filter((t) => /^RigVM\w*Node$/.test(t.block.cls)).slice(0, MAX_NODES).map(({ block: found, lines, raw }) => {
    const pins = pinsOf(found, wired);
    byNode.set(found.name, new Map(pins.map((p) => [p.id, p])));
    const [x, y] = pair(found.props.get('Position'));
    const [width, height] = pair(found.props.get('Size'));
    const variable = found.cls === 'RigVMVariableNode';
    const name = variable ? unquote(found.children.get('Variable')?.props.get('DefaultValue') ?? '').slice(0, 80) : '';
    const value = variable ? pins.find((p) => p.name === 'Value') : undefined;
    if (value) value.label = name;
    const execIn = pins.some((p) => p.category === 'exec' && !p.output);
    const event = !execIn && pins.some((p) => p.category === 'exec' && p.output);
    const comment = found.cls === 'RigVMCommentNode';
    const colour = screenColour(found.props.get('NodeColor'), [111, 123, 138]);
    const title = (comment ? unquote(found.props.get('CommentText') ?? '').replace(/\\n/g, '\n')
      : variable ? `Set ${name}` : titleOf(found)).slice(0, 500);
    const shape = comment ? 'comment' : found.cls === 'RigVMRerouteNode' ? 'knot'
      : variable && value?.output ? 'variable' : 'node';
    const subtitle = found.cls === 'RigVMCollapseNode' ? 'Collapsed graph (not shown)'
      : found.cls === 'RigVMFunctionReferenceNode' ? 'Function' : '';
    return /** @type {GraphNode} */ ({
      name: found.name, cls: found.cls, id: found.name, x, y, lines, pins, raw: raw.join('\n'),
      rig: {
        shape, title, subtitle, tint: hex(colour), colour, width: width || 400, height: height || 200,
        variable: name, event, call: found.cls === 'RigVMUnitNode' || found.cls === 'RigVMDispatchNode',
      },
    });
  });

  const byName = new Map(nodes.map((n) => [n.name, n]));
  for (const [source, target] of links) {
    const end = (/** @type {string} */ path, /** @type {boolean} */ output) => {
      const dot = path.indexOf('.');
      const node = path.slice(0, dot);
      const pins = byNode.get(node);
      const id = path.slice(dot + 1);
      const pin = output ? pins?.get(`${id}>`) ?? pins?.get(id) : pins?.get(id);
      return pin && { node, pin };
    };
    const from = end(source, true);
    const to = end(target, false);
    if (!from || !to) continue;
    from.pin.links.push(to.node);
    from.pin.linkIds.push(to.pin.id);
    to.pin.links.push(from.node);
    to.pin.linkIds.push(from.pin.id);
    // A wire is its own block in the text, so the version diff is told about it on the node it enters.
    byName.get(to.node)?.lines.push(`Link=${source} -> ${target}`);
  }
  return nodes;
}
