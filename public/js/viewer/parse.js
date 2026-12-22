// Unreal clipboard text to nodes and pins. Used by the browser viewer and by the server.
import { isRig, parseRig } from './rigvm.js';

/**
 * @typedef {object} Pin
 * @property {string} name
 * @property {boolean} output
 * @property {string} category
 * @property {string[]} links names of the nodes this pin is wired to
 * @property {string} id
 * @property {string[]} linkIds pin ids, in the same order as `links`
 * @property {string} label friendly name, or empty
 * @property {string} sub PinSubCategory
 * @property {string} subObject short name of PinSubCategoryObject, or empty
 * @property {string} container Array, Set, Map or empty
 * @property {string} valueCategory what a Map holds under its keys, or empty
 * @property {string} valueObject short name of that type's object, or empty
 * @property {string} value DefaultValue, or the words of DefaultTextValue on a text pin; still escaped
 * @property {boolean} hidden
 * @property {boolean} unwirable a material node's own setting, which takes no wire
 * @property {boolean} advanced folded away while the node's advanced section is closed
 * @property {string} tip PinToolTip as the editor wrote it, or empty
 * @property {string[]} subPins ids of the pins this one is split into (Split Struct Pin)
 * @property {string} parent id of the pin this one is a part of, or empty
 * @property {boolean} [rig] a Control Rig pin
 * @property {boolean} [mirror] the output side of a Control Rig pin that goes both ways; it has no label of its own
 * @property {number} [depth] how many pins a Control Rig sub pin sits under
 */

/**
 * @typedef {object} GraphNode
 * @property {string} name
 * @property {string} cls
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {string[]} lines every line of the block, trimmed, nested objects included
 * @property {Pin[]} pins
 * @property {string} raw the whole block as pasted, so it can be read and pasted back into the editor
 * @property {RigLook} [rig] set on Control Rig nodes: what they show, read from their text
 */

/** @typedef {{ shape: 'node' | 'comment' | 'knot' | 'variable', title: string, subtitle: string, tint: string,
 *   colour: number[], width: number, height: number, variable: string, event: boolean, call: boolean }} RigLook */

/** The value of `key="..."` or `key=word` on a line. */
const field = (/** @type {string} */ line, /** @type {string} */ key) => {
  const found = new RegExp(`[(, ]${key}=(?:"((?:\\\\.|[^"\\\\])*)"|([^,)]*))`).exec(line);
  return found?.[1] ?? found?.[2] ?? '';
};

/** `/Script/CoreUObject.Class'/Script/Engine.GameStateBase'` to `GameStateBase`. */
export const shortName = (/** @type {string} */ path) => {
  const clean = path.replace(/["']+$/, '');
  return clean === 'None' ? '' : clean.slice(clean.lastIndexOf('.') + 1);
};

/** A text pin's default: what comes before the words, the words, and what follows. */
export const TEXT_VALUE = /[(,]DefaultTextValue=((?:NSLOCTEXT\((?:"(?:\\.|[^"\\])*",\s*){2}|INVTEXT\()?)"?((?:(?<=")(?:\\.|[^"\\])*)?)"?\)?/;

const STRING = /\s*"((?:\\.|[^"\\])*)"/y;
const OPENING = /\s*(LOCGEN_FORMAT_NAMED|NSLOCTEXT|INVTEXT)\(/y;
const COMMA = /\s*,/y;
const CLOSING = /\s*\)/y;

/** The match of a sticky pattern at exactly `from`. */
const at = (/** @type {RegExp} */ pattern, /** @type {string} */ line, /** @type {number} */ from) => {
  pattern.lastIndex = from;
  return pattern.exec(line);
};

/**
 * One exported FText starting at `from`: the words it shows and where it ends. A split pin's name is
 * a format with its parts, which may be formats themselves. Undefined when it is not one of these.
 * @returns {{ text: string, end: number } | undefined}
 */
export function readText(/** @type {string} */ line, /** @type {number} */ from, depth = 0) {
  const opening = at(OPENING, line, from);
  if (!opening) {
    const string = at(STRING, line, from);
    return string ? { text: string[1], end: STRING.lastIndex } : undefined;
  }
  if (depth > 8) return undefined;
  /** @type {string[]} */
  const parts = [];
  let end = OPENING.lastIndex;
  while (!at(CLOSING, line, end)) {
    const part = readText(line, end, depth + 1);
    if (!part) return undefined;
    parts.push(part.text);
    end = part.end;
    if (at(COMMA, line, end)) end = COMMA.lastIndex;
  }
  end = CLOSING.lastIndex;
  if (opening[1] !== 'LOCGEN_FORMAT_NAMED') return { text: parts.at(-1) ?? '', end };
  const values = new Map();
  for (let i = 1; i + 1 < parts.length; i += 2) values.set(parts[i], parts[i + 1]);
  const text = (parts[0] ?? '').replace(/\{(\w+)\}/g, (all, key) => values.get(key) ?? all);
  // Cut short: a crafted format could otherwise repeat its parts into a huge name.
  return { text: text.slice(0, 200).trim(), end };
}

const PIN_REFERENCE = /(?:^|,)([^\s,]+) ([0-9A-Fa-f]+)/g;

/** @returns {Pin} */
function readPin(/** @type {string} */ line) {
  const references = (/** @type {RegExp} */ list) => [...(list.exec(line)?.[1] ?? '').matchAll(PIN_REFERENCE)];
  const links = references(/LinkedTo=\(([^)]*)\)/);
  const named = line.indexOf('PinFriendlyName=');
  const friendly = named < 0 ? undefined : readText(line, named + 'PinFriendlyName='.length)?.text;
  const container = field(line, 'PinType\\.ContainerType');
  return {
    name: field(line, 'PinName'),
    output: line.includes('Direction="EGPD_Output"'),
    category: field(line, 'PinType\\.PinCategory'),
    links: links.map((m) => m[1]),
    id: field(line, 'PinId'),
    linkIds: links.map((m) => m[2]),
    label: friendly ?? '',
    sub: field(line, 'PinType\\.PinSubCategory'),
    subObject: shortName(field(line, 'PinType\\.PinSubCategoryObject')),
    container: container === 'None' ? '' : container,
    valueCategory: container === 'Map' ? field(line, 'TerminalCategory') : '',
    valueObject: container === 'Map' ? shortName(field(line, 'TerminalSubCategoryObject')) : '',
    value: field(line, 'PinType\\.PinCategory') === 'text' ? TEXT_VALUE.exec(line)?.[2] ?? '' : field(line, 'DefaultValue'),
    hidden: line.includes('bHidden=True'),
    unwirable: line.includes('bNotConnectable=True'),
    advanced: line.includes('bAdvancedView=True'),
    tip: field(line, 'PinToolTip'),
    subPins: references(/[(,]SubPins=\(([^)]*)\)/).map((m) => m[2]),
    parent: /[(,]ParentPin=[^\s,)]+ ([0-9A-Fa-f]+)/.exec(line)?.[1] ?? '',
  };
}

/** @returns {GraphNode[]} */
export function parseNodes(/** @type {string} */ content) {
  // Control Rig copies are a different text, read by its own module.
  if (isRig(content)) return parseRig(content);
  /** @type {GraphNode[]} */
  const nodes = [];
  let depth = 0;
  /** @type {GraphNode | undefined} */
  let node;
  /** @type {string[]} */
  let block = [];
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('Begin Object')) {
      if (depth++ === 0) {
        const name = /\bName="([^"]*)"/.exec(line)?.[1] ?? `node_${nodes.length}`;
        node = { name, cls: /\bClass=([^\s]+)/.exec(line)?.[1]?.split('.').pop() ?? '', id: name, x: 0, y: 0, lines: [], pins: [], raw: '' };
        nodes.push(node);
        block = [raw.trimEnd()];
        continue;
      }
    } else if (line === 'End Object') {
      if (depth > 0 && --depth === 0) {
        if (node) node.raw = [...block, raw.trimEnd()].join('\n');
        node = undefined;
      }
      if (depth === 0) continue;
    }
    if (node) block.push(raw.trimEnd());
    if (!node || !line) continue;
    node.lines.push(line);
    if (depth !== 1) continue;
    if (line.startsWith('NodePosX=')) node.x = Number(line.slice(9)) || 0;
    else if (line.startsWith('NodePosY=')) node.y = Number(line.slice(9)) || 0;
    else if (line.startsWith('NodeGuid=')) node.id = line.slice(9);
    else if (line.startsWith('CustomProperties Pin')) node.pins.push(readPin(line));
  }
  return nodes;
}

/**
 * What a node calls, casts to or takes from a macro library, as one key for linking it to a blueprint; empty for other nodes.
 * @param {GraphNode} node
 */
export function linkKey(node) {
  if (node.cls === 'K2Node_DynamicCast') {
    const target = node.lines.find((l) => l.startsWith('TargetType='))?.slice(11, 1011);
    const cls = target ? shortName(target).replace(/_C$/, '') : '';
    return cls ? `cast:${cls}` : '';
  }
  if (node.cls === 'K2Node_MacroInstance') {
    const line = node.lines.find((l) => l.startsWith('MacroGraphReference=('))?.slice(0, 1000) ?? '';
    const found = /MacroGraph=[^,]*?(\/[A-Za-z0-9_/-]+)\.[A-Za-z0-9_-]+:([^'",)]+)/.exec(line);
    // The engine's own macros are not anyone's blueprint.
    return found && !found[1].startsWith('/Engine/') ? `macro:${found[2]}` : '';
  }
  // Cut short: a reference is a few hundred characters, and a crafted one must not stall the regex below.
  const line = node.lines.find((l) => l.startsWith('FunctionReference=('));
  const call = line?.endsWith(')') ? line.slice(19, -1).slice(0, 1000) : '';
  const member = /MemberName="([^"]+)"/.exec(call)?.[1];
  const parent = /MemberParent=[^,]*?\.([A-Za-z0-9_]+)['"]+(?:,|$)/.exec(call)?.[1];
  return member ? `call:${parent ? `${parent}.` : ''}${member}` : '';
}
