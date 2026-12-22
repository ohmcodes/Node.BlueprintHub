// Draws a graph: nodes as HTML, wires as SVG, on one layer that pans and zooms.
// Paste text is untrusted: it only ever reaches the page through textContent.
import { linkKey, parseNodes } from './parse.js';
import { angled, curved, WIRE_STYLES } from './wires.js';
import { MAX_ZOOM, MIN_ZOOM } from './view.js';
import { el, helpDialog, setIcon, SVG, tool } from './ui.js';
import { editor } from './editor.js';
import { saveImage } from './image.js';
import { ENUMS } from './engine-enums.js';
import { cssColour, isColour } from './swatch.js';
import { parameters } from './params.js';
import { signatureOf } from './signature.js';
import { addPin, canSplit, conversions, convertOperator, convertType, recombinePin, replaceNode, splitPin } from './edit.js';
import { addsPins, commentColour, corner, eventNode, localCall, look, member, onSelf, pinColour, pinLabel, pinTip, property, replication, resolveWildcards, titlePin, unescape, usesReplicated, valueColour, words, shownPins, inactive, materialValue, preview, wire, variablePin } from './kinds.js';

/** @typedef {import('./parse.js').GraphNode} GraphNode */
/** @typedef {import('./parse.js').Pin} Pin */

const MAX_NODES = 1000;
const MAX_PINS = 60;
const TYPED = ['string', 'name', 'text', 'int', 'int64', 'byte', 'real', 'float', 'double'];
const TYPED_STRUCTS = ['Vector', 'Vector2D', 'Rotator', 'LinearColor', 'Color'];
/** Whether the editor gives an unwired pin of this type a box to type in. */
const typed = (/** @type {Pin} */ pin) => !pin.container && (TYPED.includes(pin.category)
  || (pin.category === 'struct' && (TYPED_STRUCTS.includes(pin.subObject) || pin.value !== '')));

/** The editor's dropdown for an engine enum. A project's own enum is not known here, so it stays a text box. */
function enumPicker(/** @type {Pin} */ pin) {
  const select = /** @type {HTMLSelectElement} */ (el('gv-value gv-enum', '', 'select'));
  select.setAttribute('aria-label', pin.label || words(pin.name));
  const entries = ENUMS[pin.subObject];
  const value = pin.value || entries[0][0];
  for (const [key, label] of entries.some(([k]) => k === value) ? entries : [...entries, [value, value]]) {
    const option = /** @type {HTMLOptionElement} */ (el('', label, 'option'));
    option.value = key;
    // As an attribute, so the saved image shows the choice too.
    if (key === value) option.setAttribute('selected', '');
    select.append(option);
  }
  // Arrow keys pick a value here; they must not pan the graph.
  select.addEventListener('keydown', (event) => event.stopPropagation());
  return select;
}

function pinRow(/** @type {Pin} */ pin, /** @type {Map<string, HTMLElement>} */ dots, /** @type {string} */ key, bare = false, self = false) {
  const row = el(`gv-pin ${pin.output ? 'gv-out' : 'gv-in'}`);
  row.dataset.node = key.slice(0, key.length - pin.id.length - 1);
  row.dataset.pin = pin.id;
  row.style.setProperty('--pin', pinColour(pin));
  row.dataset.tip = pinTip(pin).slice(0, 500);
  if (pin.depth) row.style.setProperty(pin.output ? 'margin-right' : 'margin-left', `${pin.depth * 12}px`);
  const dot = el(`gv-dot${pin.category === 'exec' ? ' gv-exec' : ''}${pin.links.length ? ' gv-linked' : ''}${pin.container ? ` gv-many gv-pin-${pin.container.toLowerCase()}` : ''}${pin.category === 'delegate' ? ' gv-delegate' : ''}`);
  dot.style.setProperty('--pin', pinColour(pin));
  if (pin.container === 'Map') dot.style.setProperty('--pin-value', valueColour(pin));
  dots.set(key, dot);
  const label = bare ? '' : pinLabel(pin);
  row.append(dot, el('gv-label', label, 'span'));
  // Control Rig values are only shown: nothing on the pin can be changed.
  if (pin.rig) {
    if (!pin.output && !pin.links.length && pin.category === 'bool') row.append(el(`gv-check gv-fixed${pin.value === 'true' ? ' gv-on' : ''}`, '', 'span'));
    else if (!pin.output && !pin.links.length && pin.value) row.append(el('gv-value', pin.value, 'span'));
    return row;
  }
  // A free Target pin of a call on this Blueprint means itself, and the editor says so.
  if (self && pin.name === 'self' && !pin.output && !pin.links.length) row.append(el('gv-value', 'self', 'span'));
  else if (!pin.output && !pin.links.length && pin.category === 'optional') {
    // A material node's own values are shown, not typed over: the node keeps them outside the pin.
    const value = materialValue(pin);
    if (value?.type === 'check') row.append(el(`gv-check gv-fixed${value.text ? ' gv-on' : ''}`, '', 'span'));
    else if (value?.type === 'colour') {
      const swatch = el('gv-value gv-swatch', '', 'span');
      swatch.style.background = value.text;
      row.append(swatch);
    } else if (value) row.append(el('gv-value', value.text, 'span'));
  } else if (!pin.output && !pin.links.length && pin.category !== 'exec') {
    // A bool shows its box even when the text gives no value, which means false.
    if (pin.category === 'bool' && !pin.container) row.append(el(`gv-check${pin.value === 'true' ? ' gv-on' : ''}`, '', 'span'));
    else if (!pin.container && Object.hasOwn(ENUMS, pin.subObject)) row.append(enumPicker(pin));
    else if (isColour(pin)) {
      const box = el('gv-value gv-swatch', '', 'span');
      box.dataset.value = pin.value;
      box.style.setProperty('--swatch', cssColour(pin.value));
      box.title = pin.value;
      row.append(box);
    } else if (typed(pin)) {
      const value = pin.value.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 'r' ? '' : c));
      const box = el('gv-value gv-typed', value || (pin.category === 'name' ? 'None' : ''), 'span');
      box.dataset.value = value;
      row.append(box);
    } else if (pin.value) row.append(el('gv-value', pin.value, 'span'));
  }
  return row;
}

function drawNode(/** @type {GraphNode} */ node, /** @type {Map<string, HTMLElement>} */ dots, event = false, open = false,
  /** @type {ReturnType<typeof signatureOf>} */ signature = null) {
  const kind = look(node);
  // The editor marks a call to an event with the event's icon, not the function's.
  if (event) kind.icon = 'Event';
  const box = el(`gv-node gv-${kind.shape}`);
  box.style.left = `${node.x}px`;
  box.style.top = `${node.y}px`;

  const bubble = () => {
    if (property(node, 'bCommentBubbleVisible') !== 'True') return;
    const comment = unescape(property(node, 'NodeComment'));
    if (comment) box.append(el('gv-bubble', comment));
  };

  if (kind.shape === 'comment') {
    box.style.width = `${node.rig?.width ?? (Number(property(node, 'NodeWidth')) || 400)}px`;
    box.style.height = `${node.rig?.height ?? (Number(property(node, 'NodeHeight')) || 200)}px`;
    box.style.setProperty('--comment', commentColour(node).join(' '));
    box.append(el('gv-title', kind.title));
    return box;
  }

  const pins = shownPins(node, open).slice(0, MAX_PINS);
  const key = (/** @type {Pin} */ p) => `${node.name} ${p.id}`;

  if (kind.shape === 'knot') {
    const dot = el(`gv-dot${pins.some((p) => p.links.length) ? ' gv-linked' : ''}`);
    if (pins[0]) box.style.setProperty('--pin', pinColour(pins[0]));
    for (const pin of pins) dots.set(key(pin), dot);
    box.append(dot);
    bubble();
    return box;
  }

  if (node.cls === 'K2Node_VariableSet') box.classList.add('gv-set');
  const badge = corner(node);
  if (badge) {
    const mark = el(`gv-corner gv-corner-${badge}`);
    mark.title = { server: 'Runs on the server only', client: 'Runs on the client only', latent: 'Latent: finishes later',
      interface: 'Interface event' }[badge];
    box.append(mark);
  }
  if (node.cls === 'K2Node_Message') {
    const mail = el('gv-message');
    mail.title = 'Interface message';
    box.append(mail);
  }
  if (kind.shape === 'variable') {
    const value = variablePin(node, true) ?? pins[0];
    box.style.setProperty('--pin', kind.tint ?? (value ? pinColour(value) : '#888'));
  }
  const inTitle = kind.title && kind.shape === 'node' ? titlePin(node) : undefined;
  if (kind.title && kind.shape === 'node') {
    const header = el(`gv-header gv-${kind.tone}`);
    if (kind.tint) header.style.setProperty('--tint', kind.tint);
    const text = el('gv-heading');
    text.append(el('gv-title', kind.title));
    if (kind.subtitle) text.append(el('gv-subtitle', kind.subtitle));
    if (kind.icon) {
      // The name comes from our own tables in kinds.js, never from the paste.
      const icon = el('gv-icon', '', 'span');
      icon.style.setProperty('--icon', `url(/static/img/engine/${kind.icon}.svg)`);
      header.append(icon);
    }
    const variable = variablePin(node);
    if (kind.tone === 'variable' && variable) header.style.setProperty('--tint', pinColour(variable));
    header.append(text);
    if (inTitle) {
      const row = pinRow(inTitle, dots, key(inTitle), true);
      row.classList.add('gv-title-pin');
      header.append(row);
    }
    box.append(header);
  }
  const body = el('gv-body');
  const inputs = el('gv-inputs');
  const outputs = el('gv-outputs');
  const self = onSelf(node);
  for (const pin of pins.filter((p) => p !== inTitle)) {
    const row = pinRow(pin, dots, key(pin), kind.shape === 'compact' && !pin.parent, self);
    // A setting that takes no wire has no pin to show, and a switched off result input is greyed.
    if (pin.unwirable) row.classList.add('gv-unwirable');
    if (inactive(node, pin)) {
      row.classList.add('gv-inactive');
      for (const part of [row, row.querySelector('.gv-dot')]) /** @type {HTMLElement} */ (part).style.setProperty('--pin', '#3f3f3f');
    }
    (pin.output ? outputs : inputs).append(row);
  }
  body.append(inputs, outputs);
  if (kind.shape === 'compact') inputs.after(el('gv-symbol', kind.title));
  box.append(body);
  const colour = preview(node);
  if (colour) {
    const sample = el('gv-preview');
    sample.style.background = colour;
    box.append(sample);
  }
  if (addsPins(node)) {
    const add = el('gv-add-pin', 'Add pin', 'button');
    add.setAttribute('type', 'button');
    add.dataset.add = node.name;
    box.append(add);
  }
  if (signature) {
    // Shown only while editing (viewer.css); the right-click menu offers the same.
    const edit = el('gv-edit-pins', `Edit ${signature.side}`, 'button');
    edit.setAttribute('type', 'button');
    edit.dataset.signature = node.name;
    box.append(edit);
  }
  if (property(node, 'EnabledState') === 'DevelopmentOnly') box.append(el('gv-devonly', 'Development Only'));
  if (property(node, 'AdvancedPinDisplay') && node.pins.some((p) => p.advanced && !p.hidden)) {
    const arrow = el(`gv-advanced${open ? ' gv-open' : ''}`, '', 'button');
    arrow.setAttribute('type', 'button');
    arrow.setAttribute('aria-expanded', String(open));
    arrow.setAttribute('aria-label', open ? 'Hide advanced pins' : 'Show advanced pins');
    arrow.title = arrow.getAttribute('aria-label') ?? '';
    arrow.dataset.advanced = node.name;
    box.append(arrow);
  }
  if (replication(node)) box.append(el('gv-replicated'));
  bubble();
  return box;
}

/** @typedef {{ slug: string, title: string }} NodeLink */
/** @typedef {{ label: string, event?: boolean, go: () => void }} Target somewhere in this blueprint that a node leads to */

const isVariable = (/** @type {GraphNode} */ node) => node.cls === 'K2Node_VariableGet' || node.cls === 'K2Node_VariableSet';

/** A form that posts to the page's node settings. */
function nodeForm(/** @type {{ action: string, csrf: string }} */ edit, /** @type {Record<string, string>} */ hidden) {
  const form = /** @type {HTMLFormElement} */ (el('gv-raw-form row', '', 'form'));
  form.method = 'post';
  form.action = edit.action;
  for (const [name, value] of Object.entries({ _csrf: edit.csrf, ...hidden })) {
    const input = /** @type {HTMLInputElement} */ (el('', '', 'input'));
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  return form;
}

/**
 * A window with one node's text and, for those who may edit, its settings. For a variable it also
 * opens without the text, to show just the default value. It opens over the page, fullscreen included.
 * @param {{ links: Record<string, NodeLink>, keyOf: (node: GraphNode) => string, mode: (node: GraphNode) => string,
 *   defaults: Record<string, string>, target: (node: GraphNode) => Target | undefined,
 *   apply: (name: string, text: string) => string, edit?: { action: string, csrf: string }, keeps: boolean, leaving: () => void }} about
 */
function rawDialog({ links, keyOf, mode, defaults, target: leadsTo, apply, edit, keeps, leaving }) {
  const dialog = /** @type {HTMLDialogElement} */ (el('gv-raw', '', 'dialog'));
  const title = el('gv-raw-title', '', 'strong');
  const settings = el('gv-raw-settings');
  const text = /** @type {HTMLTextAreaElement} */ (el('code', '', 'textarea'));
  text.spellcheck = false;
  text.setAttribute('aria-label', 'Raw node text');
  const copy = el('btn gv-copy-node', 'Copy node', 'button');
  const change = /** @type {HTMLButtonElement} */ (el('btn', 'Apply changes', 'button'));
  const problem = el('hint');
  problem.setAttribute('role', 'alert');
  change.type = 'button';
  let shown = '';
  change.addEventListener('click', () => {
    problem.textContent = apply(shown, text.value);
    if (!problem.textContent) dialog.close();
  });
  text.addEventListener('input', () => { change.disabled = false; copy.textContent = 'Copy node'; });
  const close = el('btn ghost', 'Close', 'button');
  copy.setAttribute('type', 'button');
  close.setAttribute('type', 'button');
  close.addEventListener('click', () => dialog.close());
  copy.addEventListener('click', async () => {
    text.select();
    try { await navigator.clipboard.writeText(text.value); } catch { document.execCommand('copy'); }
    copy.textContent = 'Copied';
  });
  const buttons = el('row');
  buttons.append(change, copy, close);
  dialog.append(title, settings, text, problem, buttons);
  dialog.addEventListener('submit', leaving);

  /** The variable's default: a box to type in for editors, plain text for everyone else. */
  const defaultValue = (/** @type {GraphNode} */ node, /** @type {boolean} */ unsaved) => {
    const name = member(node, 'VariableReference');
    const value = Object.hasOwn(defaults, name) ? defaults[name] : '';
    const bool = node.pins.find((p) => p.name === name)?.category === 'bool';
    if (!edit || unsaved) {
      settings.append(el('gv-raw-default', value ? `Default value: ${value}` : 'Default value: not given', 'div'));
      return;
    }
    const form = nodeForm(edit, { variable: name });
    const input = /** @type {HTMLInputElement | HTMLSelectElement} */ (el('wide', '', bool ? 'select' : 'input'));
    input.name = 'value';
    input.setAttribute('aria-label', 'Default value');
    if (input instanceof HTMLSelectElement) {
      for (const [key, label] of [['', 'Not given'], ['true', 'True'], ['false', 'False'], ...(['', 'true', 'false'].includes(value) ? [] : [[value, value]])]) {
        const option = /** @type {HTMLOptionElement} */ (el('', label, 'option'));
        option.value = key;
        input.append(option);
      }
    } else {
      input.maxLength = 1000;
      input.placeholder = 'Default value, for example 100 or (X=0,Y=0,Z=1)';
    }
    input.value = value;
    form.append(el('', 'Default value', 'span'), input, el('btn ghost', 'Save default', 'button'));
    settings.append(form, el('hint', 'Copied nodes do not carry it, so it is typed here. It is not pasted into Unreal.'));
  };

  const fill = (/** @type {GraphNode} */ node, /** @type {boolean} */ unsaved) => {
    settings.replaceChildren();
    const declared = leadsTo(node);
    if (isVariable(node) && declared) {
      const go = el('btn ghost', `Go to ${declared.label}`, 'button');
      go.setAttribute('type', 'button');
      go.addEventListener('click', () => { dialog.close(); declared.go(); });
      settings.append(go);
    }
    if (isVariable(node)) defaultValue(node, unsaved);
    const key = keyOf(node);
    const link = links[key];
    if (link) {
      const open = /** @type {HTMLAnchorElement} */ (el('gv-raw-link', `Open linked blueprint: ${link.title}`, 'a'));
      open.href = `/blueprint/${encodeURIComponent(link.slug)}`;
      open.target = '_blank';
      open.rel = 'noopener';
      settings.append(open);
    }
    if (!edit) return;
    if (unsaved) {
      if (!node.cls.startsWith('MaterialGraphNode')) settings.append(el('hint', 'Save your graph changes to set defaults, links or replication.'));
      return;
    }
    if (linkKey(node)) {
      const form = nodeForm(edit, { key });
      const target = /** @type {HTMLInputElement} */ (el('wide', '', 'input'));
      target.name = 'target';
      target.maxLength = 300;
      target.value = link ? `/blueprint/${link.slug}` : '';
      target.placeholder = 'Address of the blueprint to link';
      target.setAttribute('aria-label', target.placeholder);
      form.append(target, el('btn ghost', 'Save link', 'button'));
      const does = key.startsWith('cast:') ? 'casts to this class' : key.startsWith('macro:') ? 'uses this macro' : 'calls this function';
      settings.append(form, el('hint', `Applies to every node that ${does}. Leave empty to unlink.`));
    }
    if (isVariable(node)) {
      const name = member(node, 'VariableReference');
      const form = nodeForm(edit, { variable: name });
      const select = /** @type {HTMLSelectElement} */ (el('', '', 'select'));
      select.name = 'mode';
      select.setAttribute('aria-label', 'Replication');
      for (const [value, label] of [['none', 'Not replicated'], ['replicated', 'Replicated'], ['repnotify', 'RepNotify']]) {
        const option = /** @type {HTMLOptionElement} */ (el('', label, 'option'));
        option.value = value;
        select.append(option);
      }
      select.value = mode(node);
      const target = /** @type {HTMLInputElement} */ (el('wide', '', 'input'));
      target.name = 'target';
      target.maxLength = 300;
      target.value = links[`notify:${name}`] ? `/blueprint/${links[`notify:${name}`].slug}` : '';
      target.placeholder = `Address of the blueprint with OnRep_${name}`;
      target.setAttribute('aria-label', target.placeholder);
      const pick = () => { target.hidden = select.value !== 'repnotify'; };
      select.addEventListener('change', pick);
      pick();
      form.append(select, target, el('btn ghost', 'Save replication', 'button'));
      settings.append(form, el('hint', 'Pasted text does not say this, so it is set by hand.'));
    }
  };
  return {
    dialog,
    /** `brief` shows a variable's name and settings only, without the node's text. */
    show(/** @type {GraphNode} */ node, unsaved = false, brief = false) {
      shown = node.name;
      title.textContent = brief ? member(node, 'VariableReference') : node.name;
      text.hidden = change.hidden = copy.hidden = brief;
      // Control Rig text is not rewritten here.
      text.readOnly = Boolean(node.rig);
      if (node.rig) change.hidden = true;
      text.value = node.raw;
      if (keeps) text.dataset.was = text.value;
      change.disabled = true;
      problem.textContent = '';
      copy.textContent = 'Copy node';
      fill(node, unsaved);
      dialog.showModal();
    },
  };
}

/** Centre of a dot in graph units. Only valid while the layer is untransformed. */
function centre(/** @type {HTMLElement} */ dot, /** @type {DOMRect} */ origin) {
  const r = dot.getBoundingClientRect();
  return { x: r.left + r.width / 2 - origin.left, y: r.top + r.height / 2 - origin.top };
}

// An embed may not be allowed to use storage inside another site.
const stored = () => { try { return localStorage.getItem('bh-wires'); } catch { return null; } };
const store = (/** @type {string} */ value) => { try { localStorage.setItem('bh-wires', value); } catch { /* not kept */ } };

/**
 * @param {{ height?: string, replicated?: string, repnotify?: string, type?: string, links?: Record<string, NodeLink>,
 *   defaults?: Record<string, string>, edit?: { action: string, csrf: string },
 *   save?: { action: string, csrf: string, base: string }, onChange?: (content: string) => void,
 *   name?: string, title?: string, local?: boolean, screen?: HTMLElement, find?: (node: GraphNode) => Target | undefined,
 *   whole?: (content: string) => string, changed?: () => boolean, session?: { saved: boolean }, widgets?: () => import('./catalog.js').DesignerWidget[], designed?: () => boolean,
 *   start?: import('./view.js').StartView, onView?: () => void }} [options]
 */
export function mount(/** @type {string} */ content, /** @type {HTMLElement} */ holder, options = {}) {
  let nodes = resolveWildcards(parseNodes(content).slice(0, MAX_NODES));
  const frame = el('gv');
  frame.tabIndex = 0;
  frame.setAttribute('aria-label', `Graph with ${nodes.length} nodes. Arrow keys pan, plus and minus zoom.`);
  if (options.height) frame.style.height = options.height;
  const world = el('gv-world');
  const wires = document.createElementNS(SVG, 'svg');
  wires.setAttribute('class', 'gv-wires');
  const reset = tool('gv-fit', 'reset', 'Reset view');
  const wireButton = tool('gv-wire-style', 'curved', 'Wires');
  const full = tool('gv-full', 'fullscreen', 'Fullscreen');
  const help = tool('gv-help-button', 'help', 'Controls');
  const fullLabel = () => {
    const on = document.fullscreenElement === (options.screen ?? frame);
    setIcon(full, on ? 'exit' : 'fullscreen', on ? 'Leave fullscreen' : 'Fullscreen');
  };
  fullLabel();
  // An embed may not be allowed to fill the screen.
  full.hidden = !document.fullscreenEnabled;
  // A blueprint with several graphs fills the screen with its graph list and tabs too.
  const screen = options.screen ?? frame;
  full.addEventListener('click', () => (document.fullscreenElement === screen ? document.exitFullscreen() : screen.requestFullscreen()));
  screen.addEventListener('fullscreenchange', fullLabel);
  const snapshot = tool('gv-image', 'image', 'Save as image');
  const tools = el('gv-tools');
  tools.append(wireButton, reset, snapshot, full, help);
  // The graph's kind in the corner, as the editor writes it.
  const kindName = () => (nodes.some((n) => n.rig) ? 'control-rig'
    : nodes.some((n) => n.cls.startsWith('MaterialGraphNode')) ? 'material' : options.type ?? 'blueprint')
    .replace(/-/g, ' ').toUpperCase();
  const mark = el('gv-watermark', kindName());
  mark.setAttribute('aria-hidden', 'true');
  frame.append(mark, world, tools);
  const links = options.links ?? {};
  // Saving a node setting reloads the page; come back to the same spot in the graph.
  const viewKey = `bh-view ${location.pathname} ${options.name ?? ''}`;
  const mode = (/** @type {GraphNode} */ node) => {
    if (!usesReplicated(node, options.replicated ?? '')) return 'none';
    return usesReplicated(node, options.repnotify ?? '') ? 'repnotify' : 'replicated';
  };
  // What a node links by: what it calls, or the OnRep function of the variable it uses.
  const keyOf = (/** @type {GraphNode} */ node) => linkKey(node)
    || (mode(node) === 'repnotify' ? `notify:${member(node, 'VariableReference')}` : '');
  const raw = rawDialog({ links, keyOf, mode, edit: options.edit, keeps: Boolean(options.save || options.local), defaults: options.defaults ?? {},
    // Both are read only once the window is open, after the graph and its editor exist.
    target: (node) => target(node),
    apply: (name, text) => {
      const result = replaceNode(editing.content(), name, text);
      if (!result.error) editing.change(result.content);
      return result.error;
    },
    leaving: () => { try { sessionStorage.setItem(viewKey, JSON.stringify([scale, x, y])); } catch { /* not kept */ } } });
  const controls = helpDialog(Boolean(options.save || options.local),
    nodes.length ? nodes.some((n) => n.cls.startsWith('MaterialGraphNode')) : options.type === 'material');
  help.addEventListener('click', () => controls.showModal());
  const params = parameters({
    nodes: () => nodes,
    content: () => editing.content(),
    change: (next) => editing.change(next),
  });
  holder.replaceChildren(frame, raw.dialog, controls, params.dialog);

  // Short messages along the bottom of the graph.
  const message = el('gv-notice');
  message.setAttribute('role', 'status');
  message.hidden = true;
  frame.append(message);
  let fading = 0;
  const notice = (/** @type {string} */ text, /** @type {Node[]} */ ...extra) => {
    message.replaceChildren(text, ...extra);
    message.hidden = false;
    clearTimeout(fading);
    fading = window.setTimeout(() => { message.hidden = true; }, 6000);
  };

  let style = WIRE_STYLES.includes(stored() ?? '') ? /** @type {string} */ (stored()) : 'curved';
  /** @type {HTMLElement[]} */
  let boxes = [];
  /** @type {{ path: SVGPathElement, a: { x: number, y: number }, b: { x: number, y: number } }[]} */
  let wired = [];
  const route = () => {
    const shape = style === 'angled' ? angled : curved;
    for (const { path, a, b } of wired) path.setAttribute('d', shape(a, b));
    setIcon(wireButton, /** @type {'curved' | 'angled'} */ (style), `Wires: ${style}. Click to change.`);
  };
  wireButton.addEventListener('click', () => {
    style = WIRE_STYLES[(WIRE_STYLES.indexOf(style) + 1) % WIRE_STYLES.length];
    store(style);
    route();
  });

  /** Where a call leads inside this blueprint: a node of this graph first, then another graph. */
  const target = (/** @type {GraphNode} */ node) => {
    const call = localCall(node);
    const event = call?.kind === 'function' ? eventNode(nodes, call.name) : undefined;
    if (call && event) return { label: call.name, go: () => focus(call.name) };
    return options.find?.(node);
  };

  /** Advanced sections opened or closed here; others stay as the text says. Only a view, so nothing to save. */
  const opened = /** @type {Map<string, boolean>} */ (new Map());
  const isOpen = (/** @type {GraphNode} */ node) => opened.get(node.name) ?? property(node, 'AdvancedPinDisplay') === 'Shown';

  function draw() {
    /** @type {Map<string, HTMLElement>} */
    const dots = new Map();
    boxes = nodes.map((node) => {
      const call = localCall(node);
      const local = target(node);
      const box = drawNode(node, dots, call?.kind === 'function' && (Boolean(eventNode(nodes, call.name)) || Boolean(local?.event)), isOpen(node), signatureOf(nodes, node));
      if (usesReplicated(node, options.replicated ?? '')) box.append(el('gv-replicated'));
      const link = links[keyOf(node)];
      if (local || link) {
        const badge = el('gv-link', '', 'span');
        setIcon(badge, 'link', local ? `Double-click to go to: ${local.label}` : `Double-click to open: ${link.title}`);
        box.append(badge);
      }
      return box;
    });
    wires.replaceChildren();
    // Comments sit behind wires, wires behind the other nodes.
    world.replaceChildren(...boxes.filter((b) => b.classList.contains('gv-comment')), wires,
      ...boxes.filter((b) => !b.classList.contains('gv-comment')));
    // Measured untransformed, so positions come out in graph units.
    world.style.transform = '';
    const origin = world.getBoundingClientRect();
    wired = [];
    for (const node of nodes) {
      for (const pin of node.pins) {
        if (!pin.output) continue;
        const from = dots.get(`${node.name} ${pin.id}`);
        if (!from) continue;
        pin.links.slice(0, MAX_PINS).forEach((target, i) => {
          const to = dots.get(`${target} ${pin.linkIds[i]}`);
          if (!to) return;
          const path = document.createElementNS(SVG, 'path');
          wired.push({ path, a: centre(from, origin), b: centre(to, origin) });
          const drawn = wire(node, pin);
          path.setAttribute('stroke', drawn.colour);
          path.setAttribute('stroke-width', String(drawn.width));
          wires.append(path);
        });
      }
    }
    route();
  }

  let scale = 1;
  let x = 0;
  let y = 0;
  const apply = () => {
    world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    frame.style.backgroundPosition = `${x}px ${y}px`;
    frame.style.backgroundSize = [128, 128, 16, 16].map((s) => `${s * scale}px ${s * scale}px`).join(', ');
    options.onView?.();
  };
  /** The graph point in the middle of the frame and the zoom, whatever size the frame is. */
  const view = () => ({ x: (frame.clientWidth / 2 - x) / scale, y: (frame.clientHeight / 2 - y) / scale, zoom: scale });
  /** Moves from where the graph is to the asked-for view; what is not asked for stays. */
  const startAt = (/** @type {import('./view.js').StartView} */ asked) => {
    const to = { ...view(), ...asked };
    scale = to.zoom;
    x = frame.clientWidth / 2 - to.x * scale;
    y = frame.clientHeight / 2 - to.y * scale;
    apply();
  };
  const zoomAt = (/** @type {number} */ next, /** @type {number} */ px, /** @type {number} */ py) => {
    const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    x = px - ((px - x) / scale) * to;
    y = py - ((py - y) / scale) * to;
    scale = to;
    apply();
  };
  // 1:1 when the graph fits, smaller when it does not.
  function fit() {
    if (!boxes.length) return;
    const left = Math.min(...boxes.map((b) => b.offsetLeft));
    const top = Math.min(...boxes.map((b) => b.offsetTop));
    const width = Math.max(...boxes.map((b) => b.offsetLeft + b.offsetWidth)) - left;
    const height = Math.max(...boxes.map((b) => b.offsetTop + b.offsetHeight)) - top;
    scale = Math.max(0.1, Math.min(1, (frame.clientWidth - 80) / width, (frame.clientHeight - 80) / height));
    x = (frame.clientWidth - width * scale) / 2 - left * scale;
    y = (frame.clientHeight - height * scale) / 2 - top * scale;
    apply();
  }
  /** Puts the event of that name in the middle and marks it for a moment. */
  function focus(/** @type {string} */ name) {
    const found = eventNode(nodes, name);
    const box = found && boxes[nodes.indexOf(found)];
    if (!found || !box) return;
    scale = Math.max(scale, 0.75);
    x = frame.clientWidth / 2 - (found.x + box.offsetWidth / 2) * scale;
    y = frame.clientHeight / 2 - (found.y + box.offsetHeight / 2) * scale;
    apply();
    box.classList.add('gv-found');
    setTimeout(() => box.classList.remove('gv-found'), 1600);
  }
  snapshot.addEventListener('click', async () => {
    notice('Making the image…');
    try {
      await saveImage(world, boxes, [options.title, options.name].filter(Boolean).join(' - '));
      notice('Image saved.');
    } catch {
      notice('This browser could not make the image.');
    }
  });
  draw();
  fit();
  if (options.start) startAt(options.start);
  try {
    const kept = JSON.parse(sessionStorage.getItem(viewKey) ?? 'null');
    sessionStorage.removeItem(viewKey);
    if (kept) { [scale, x, y] = kept; apply(); }
  } catch { /* start fitted */ }

  let current = content;
  const editing = editor({
    frame, holder, wires, content, save: options.save, local: options.local, fit, notice, type: options.type ?? 'blueprint',
    widgets: options.widgets,
    designed: options.designed,
    whole: options.whole ?? ((text) => text),
    changed: options.changed ?? (() => current !== content),
    session: options.session ?? { saved: false },
    view: () => ({ scale, x, y }), nodes: () => nodes, boxes: () => boxes,
    show: (next) => {
      current = next;
      nodes = resolveWildcards(parseNodes(next).slice(0, MAX_NODES));
      mark.textContent = kindName();
      draw();
      apply();
      options.onChange?.(next);
    },
  });
  tools.prepend(...editing.buttons);
  editing.mark();

  frame.addEventListener('wheel', (event) => {
    // A long menu scrolls by itself.
    if (menu.contains(/** @type {Node} */ (event.target))) return;
    event.preventDefault();
    const r = frame.getBoundingClientRect();
    zoomAt(scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0015)), event.clientX - r.left, event.clientY - r.top);
  }, { passive: false });
  frame.addEventListener('pointerdown', (event) => {
    const target = /** @type {Node} */ (event.target);
    if (tools.contains(target) || message.contains(target) || menu.contains(target)) return;
    // A press inside a value being typed is for that box.
    if (/** @type {Element} */ (target).closest?.('.gv-field, .gv-enum, .gv-add-pin, .gv-edit-pins, .gv-advanced, .gv-comment-button')) return;
    // One elsewhere keeps what was typed first, so a drag does not start from the old text.
    if (document.activeElement?.matches('.gv-field')) /** @type {HTMLElement} */ (document.activeElement).blur();
    closeMenu();
    pressed = { x: event.clientX, y: event.clientY };
    if (editing.pointerdown(event)) return;
    let last = event;
    frame.setPointerCapture(event.pointerId);
    const move = (/** @type {PointerEvent} */ e) => {
      x += e.clientX - last.clientX;
      y += e.clientY - last.clientY;
      last = e;
      apply();
    };
    frame.addEventListener('pointermove', move);
    frame.addEventListener('lostpointercapture', () => frame.removeEventListener('pointermove', move), { once: true });
  });
  // One tooltip for all pins, beside the pointer.
  const tip = el('gv-tip');
  tip.hidden = true;
  frame.append(tip);
  const hideTip = () => { tip.hidden = true; };
  frame.addEventListener('pointermove', (event) => {
    const row = event.buttons ? null : /** @type {HTMLElement} */ (event.target).closest?.('.gv-pin');
    if (!(row instanceof HTMLElement)) return hideTip();
    tip.textContent = row.dataset.tip ?? '';
    tip.hidden = false;
    const r = frame.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(event.clientX - r.left + 14, frame.clientWidth - tip.offsetWidth - 4))}px`;
    tip.style.top = `${Math.max(0, Math.min(event.clientY - r.top + 18, frame.clientHeight - tip.offsetHeight - 4))}px`;
  });
  frame.addEventListener('pointerleave', hideTip);
  frame.addEventListener('pointerdown', hideTip);
  frame.addEventListener('wheel', hideTip, { passive: true });
  frame.addEventListener('keydown', (event) => {
    const pan = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
    const zoom = { '+': 1.2, '=': 1.2, '-': 1 / 1.2 }[event.key];
    if (pan) { x += pan[0]; y += pan[1]; apply(); }
    else if (zoom) zoomAt(scale * zoom, frame.clientWidth / 2, frame.clientHeight / 2);
    else return;
    event.preventDefault();
  });
  reset.addEventListener('click', fit);
  frame.addEventListener('click', (event) => {
    const arrow = /** @type {HTMLElement} */ (event.target).closest?.('.gv-advanced');
    if (arrow instanceof HTMLElement) {
      const name = arrow.dataset.advanced ?? '';
      const node = nodes.find((n) => n.name === name);
      if (!node) return;
      opened.set(name, !isOpen(node));
      draw();
      // The redraw replaced the button, so a keyboard user would lose their place.
      /** @type {HTMLElement | null} */ (world.querySelector(`[data-advanced="${CSS.escape(name)}"]`))?.focus({ preventScroll: true });
      return;
    }
    const edit = /** @type {HTMLElement} */ (event.target).closest?.('.gv-edit-pins');
    if (edit instanceof HTMLElement) return params.show(edit.dataset.signature ?? '');
    const add = /** @type {HTMLElement} */ (event.target).closest?.('.gv-add-pin');
    if (add instanceof HTMLElement) editing.change(addPin(editing.content(), add.dataset.add ?? ''));
  });
  // The drag captures the pointer, so ask what is under it rather than trusting the event's target.
  const nodeAt = (/** @type {MouseEvent} */ event) => boxes.indexOf(/** @type {HTMLElement} */ (
    document.elementFromPoint(event.clientX, event.clientY)?.closest('.gv-node')));
  // Double left-click follows a node's link.
  frame.addEventListener('dblclick', (event) => {
    // Two quick clicks on a checkbox or a value are meant for it.
    if (document.elementFromPoint(event.clientX, event.clientY)?.closest('.gv-check, .gv-typed, .gv-field, .gv-enum, .gv-add-pin, .gv-edit-pins, .gv-advanced, .gv-comment-button')) return;
    const index = nodeAt(event);
    if (index < 0) return;
    // A variable shows its default value.
    if (isVariable(nodes[index])) return raw.show(nodes[index], editing.dirty(), true);
    // A call to something in this blueprint goes there, as in the editor.
    const local = target(nodes[index]);
    if (local) return local.go();
    if (!keyOf(nodes[index])) return;
    const link = links[keyOf(nodes[index])];
    if (!link) {
      notice(options.edit ? 'Not linked yet. Double right-click the node to link it.'
        : 'No blueprint is linked to this node. Fork this blueprint to link your own.');
      return;
    }
    const address = `/blueprint/${encodeURIComponent(link.slug)}`;
    // The message keeps a plain link, for browsers that block the new tab.
    const open = /** @type {HTMLAnchorElement} */ (el('', link.title, 'a'));
    open.href = address;
    open.target = '_blank';
    open.rel = 'noopener';
    notice('Linked blueprint: ', open);
    window.open(address, '_blank', 'noopener');
  });
  // Browsers have no double right-click event, so count two on one node, close in time and place.
  let last = { index: -1, at: 0, x: 0, y: 0 };
  frame.addEventListener('contextmenu', (event) => {
    const index = nodeAt(event);
    const again = index >= 0 && index === last.index && event.timeStamp - last.at < 500
      && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 6;
    last = { index: again ? -1 : index, at: event.timeStamp, x: event.clientX, y: event.clientY };
    closeMenu();
    if (again) return raw.show(nodes[index], editing.dirty());
    // A right-drag pans; only a click in place opens the menu.
    if (index >= 0 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 6) openMenu(nodes[index], event);
  });

  // A finger held on a pin opens the same menu; not every touch browser sends the context menu event.
  let holding = 0;
  let held = { x: 0, y: 0 };
  const letGo = () => clearTimeout(holding);
  frame.addEventListener('pointerdown', (event) => {
    letGo();
    const target = /** @type {Element} */ (event.target);
    if (event.pointerType !== 'touch' || !event.isPrimary || menu.contains(target) || target.closest('.gv-field, .gv-enum')) return;
    const at = { clientX: event.clientX, clientY: event.clientY };
    held = { x: at.clientX, y: at.clientY };
    holding = window.setTimeout(() => {
      const index = nodeAt(/** @type {MouseEvent} */ (at));
      if (index >= 0 && pinAt(at)) openMenu(nodes[index], at);
    }, 500);
  });
  frame.addEventListener('pointermove', (event) => {
    if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > 8) letGo();
  });
  for (const type of ['pointerup', 'pointercancel']) frame.addEventListener(type, letGo);

  // A right-click on empty space adds a node there. Read on release, so a right-drag still pans.
  frame.addEventListener('pointerup', (event) => {
    if (event.button !== 2 || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= 6) return;
    if (tools.contains(/** @type {Node} */ (event.target)) || nodeAt(event) >= 0) return;
    // After the browser's own context menu event, which would otherwise land in the new window.
    const at = { x: event.clientX, y: event.clientY };
    setTimeout(() => editing.addAt(at));
  });

  // The editor's right-click menu on operator nodes.
  const menu = el('gv-menu');
  menu.hidden = true;
  frame.append(menu);
  let pressed = { x: 0, y: 0 };
  const closeMenu = () => { menu.hidden = true; };
  /** The pin whose row is at a place on screen. */
  const pinAt = (/** @type {{ clientX: number, clientY: number }} */ at) => {
    const row = /** @type {HTMLElement | null | undefined} */ (document.elementFromPoint(at.clientX, at.clientY)?.closest('.gv-pin'));
    const node = row && nodes.find((n) => n.name === row.dataset.node);
    return node ? node.pins.find((p) => p.id === row.dataset.pin) : undefined;
  };
  const openMenu = (/** @type {GraphNode} */ node, /** @type {{ clientX: number, clientY: number }} */ event) => {
    if (node.rig) return;
    const offers = conversions(node);
    const pin = pinAt(event);
    const split = Boolean(pin && canSplit(node, pin));
    const signature = signatureOf(nodes, node);
    if (!offers && !split && !pin?.parent && !signature) return;
    menu.replaceChildren();
    const section = (/** @type {string} */ title, /** @type {{ id: string, label: string }[]} */ entries,
      /** @type {string} */ prefix, /** @type {(content: string, name: string, to: string) => string} */ convert) => {
      if (!entries.length) return;
      menu.append(el('gv-menu-title', title));
      for (const { id, label } of entries) {
        const item = el('gv-menu-item', `${prefix}${label}`, 'button');
        item.setAttribute('type', 'button');
        item.addEventListener('click', () => { closeMenu(); editing.change(convert(editing.content(), node.name, id)); });
        menu.append(item);
      }
    };
    if (pin) {
      const act = (/** @type {typeof splitPin} */ change) => (/** @type {string} */ content) => change(content, { node: node.name, pin: pin.id });
      if (split) section('Pin', [{ id: '', label: 'Split Struct Pin' }], '', act(splitPin));
      if (pin.parent) section('Pin', [{ id: '', label: 'Recombine Struct Pin' }], '', act(recombinePin));
    }
    if (signature) {
      const item = el('gv-menu-item', `Edit ${signature.side}…`, 'button');
      item.setAttribute('type', 'button');
      item.addEventListener('click', () => { closeMenu(); params.show(node.name); });
      menu.append(el('gv-menu-title', signature.custom ? 'Event' : 'Function'), item);
    }
    if (offers) {
      section('Convert operator', offers.operators, 'Convert to ', convertOperator);
      section('Pin conversions', offers.types, 'To ', convertType);
    }
    menu.hidden = false;
    // Just clear of the pointer, so a second right-click still lands on the node.
    const r = frame.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(event.clientX - r.left + 8, frame.clientWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(0, Math.min(event.clientY - r.top + 8, frame.clientHeight - menu.offsetHeight - 4))}px`;
  };
  frame.addEventListener('wheel', (event) => { if (!menu.contains(/** @type {Node} */ (event.target))) closeMenu(); }, { passive: true });
  frame.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });
  return { refresh: editing.mark, focus, view };
}
