// One blueprint keeps all its graphs in one text: a "#graph <kind> <name>" line starts each one.
// Unreal's own lines at column 0 are only "Begin Object" and "End Object", so a header cannot be mistaken.
// Text without headers is a single event graph, which is every blueprint saved before this.

import { isRig } from './rigvm.js';

export { isRig };

/** @typedef {'graph' | 'function' | 'macro' | 'widget' | 'cpp'} GraphKind */
/** @typedef {{ kind: GraphKind, name: string, text: string }} Graph */

export const KINDS = /** @type {const} */ (['graph', 'function', 'macro', 'widget', 'cpp']);
export const MAX_GRAPHS = 40;
const HEADER = /^#graph (graph|function|macro|widget|cpp) (.*)$/;

export const cleanName = (/** @type {string} */ name) => name.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);

/** @returns {Graph[]} at least one */
export function splitGraphs(/** @type {string} */ content) {
  /** @type {{ kind: GraphKind, name: string, lines: string[] }[]} */
  const parts = [{ kind: 'graph', name: 'EventGraph', lines: [] }];
  let headers = 0;
  for (const line of content.split('\n')) {
    const found = HEADER.exec(line.trimEnd());
    if (!found) {
      parts[parts.length - 1].lines.push(line);
      continue;
    }
    // Nothing but blank lines before the first header: there is no unnamed graph.
    if (!headers++ && !parts[0].lines.join('').trim()) parts.pop();
    parts.push({ kind: /** @type {GraphKind} */ (found[1]), name: cleanName(found[2]), lines: [] });
  }
  return parts.map(({ kind, name, lines }) => ({ kind, name, text: lines.join('\n') }));
}

export function joinGraphs(/** @type {Graph[]} */ graphs) {
  const [first] = graphs;
  if (graphs.length === 1 && first.kind === 'graph' && first.name === 'EventGraph') return first.text;
  return graphs.map((g) => `#graph ${g.kind} ${cleanName(g.name)}\n${g.text.replace(/\n+$/, '')}`).join('\n');
}

export const isMaterial = (/** @type {string} */ text) => text.includes('MaterialGraphNode');

/**
 * Whether the form's boxes hold anything that can have replicated variables: material and Control Rig graphs cannot.
 * `choice` is the kind picked on the box, "material" and "control-rig" included. Empty boxes count only while all are empty.
 */
export function canReplicate(/** @type {{ choice: string, text: string }[]} */ parts) {
  const filled = parts.filter((p) => p.text.trim());
  const used = (filled.length ? filled : parts).filter((p) => p.choice !== 'cpp');
  return !used.length || used.some((p) => p.choice === 'widget'
    || (p.text.trim() ? !isMaterial(p.text) && !isRig(p.text) : p.choice !== 'material' && p.choice !== 'control-rig'));
}

/** Why the graphs cannot be saved, or empty. */
export function graphProblem(/** @type {string} */ content) {
  const graphs = splitGraphs(content);
  if (graphs.length > MAX_GRAPHS) return `A blueprint holds ${MAX_GRAPHS} graphs at most.`;
  const seen = new Set();
  for (const { kind, name, text } of graphs) {
    if (!name) return 'Every graph and file needs a name.';
    if (seen.has(name.toLowerCase())) return `Two graphs are called "${name}".`;
    seen.add(name.toLowerCase());
    if (kind === 'cpp') {
      if (!text.trim()) return `The file "${name}" is empty.`;
    } else if (!/^\s*Begin Object\b/m.test(text)) return `The graph "${name}" has no Unreal text in it.`;
  }
  return '';
}

/**
 * What a paste looks like, and the name it carries if it has one.
 * @returns {{ kind: GraphKind, name: string }}
 */
export function guessGraph(/** @type {string} */ text) {
  // A Control Rig copy names no graph, and its node names may look like C++.
  if (isRig(text)) return { kind: 'graph', name: '' };
  if (/K2Node_FunctionEntry/.test(text)) {
    const entry = /K2Node_FunctionEntry[\s\S]*?FunctionReference=\([^\n]*?MemberName="([^"]+)"/.exec(text)?.[1];
    return { kind: 'function', name: cleanName(entry ?? '') };
  }
  if (/^Begin Object Class=\/Script\/UMG\./m.test(text)) return { kind: 'widget', name: 'Designer' };
  if (/^Begin Object Class=\S*K2Node_Tunnel\b/m.test(text)) return { kind: 'macro', name: '' };
  if (!/^Begin Object\b/m.test(text) && /^\s*#(include|pragma)\b|\bU(CLASS|STRUCT|FUNCTION|PROPERTY)\s*\(|\b\w+::\w+\s*\(/m.test(text)) {
    // A header is named after its class, a source file after the class its functions belong to.
    const declared = /\b(?:class|struct)\s+(?:\w+_API\s+)?[AUFI](\w+)/.exec(text)?.[1];
    const defined = /\b[AUF](\w+)::\w+\s*\(/.exec(text)?.[1];
    return { kind: 'cpp', name: declared ? `${declared}.h` : defined ? `${defined}.cpp` : '' };
  }
  return { kind: 'graph', name: '' };
}
