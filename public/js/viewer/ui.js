// Small pieces of page the viewer and editor share. Text only ever arrives through textContent.

export const SVG = 'http://www.w3.org/2000/svg';

// Our own line icons, on a 16 by 16 grid.
const ICONS = {
  fullscreen: 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4',
  exit: 'M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4',
  reset: 'M8 3a5 5 0 1 1-4.6 3M3 2v4h4',
  curved: 'M2 13C8 13 8 3 14 3',
  angled: 'M2 13h3l6-10h3',
  link: 'M7 9l6-6M9 3h4v4M12 9v4H3V4h4',
  help: 'M5.5 5.5a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 .9-1 2.2M8 13v.2',
  edit: 'M3 13l.8-3L11 2.8 13.2 5 6 12.2zM9.5 4.3l2.2 2.2',
  add: 'M8 3v10M3 8h10',
  paste: 'M6 3H3v11h10V3h-3M6 2h4v3H6zM8 7v5M5.5 9.5h5',
  undo: 'M6 3L3 6l3 3M3 6h6a4 4 0 0 1 0 8H7',
  redo: 'M10 3l3 3-3 3M13 6H7a4 4 0 0 0 0 8h2',
  image: 'M2 3h12v10H2zM2 11l3.5-3.5L9 11l2-2 3 3M10.5 6h.01',
  save: 'M3 3h8l2 2v8H3zM5 3v3h5V3M5 13V9h6v4',
  comment: 'M2 3h12v8H8l-4 3v-3H2zM5 6h6M5 8.5h4',
};

export function setIcon(/** @type {HTMLElement} */ button, /** @type {keyof typeof ICONS} */ name, /** @type {string} */ label) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  button.replaceChildren(svg);
  button.title = label;
  button.setAttribute('aria-label', label);
}

export function el(/** @type {string} */ cls, /** @type {string} */ text = '', tag = 'div') {
  const element = document.createElement(tag);
  element.className = cls;
  if (text) element.textContent = text.slice(0, 2000);
  return element;
}

export function button(/** @type {string} */ cls, /** @type {string} */ text = '') {
  const element = /** @type {HTMLButtonElement} */ (el(cls, text, 'button'));
  element.type = 'button';
  return element;
}

export function tool(/** @type {string} */ cls, /** @type {keyof typeof ICONS} */ icon, /** @type {string} */ label) {
  const element = button(`gv-tool ${cls}`);
  setIcon(element, icon, label);
  return element;
}

export const CONTROLS = [
  ['Right-drag empty space (or a finger), or arrow keys', 'Pan'],
  ['Drag empty space', 'Select the nodes in the box; Shift adds'],
  ['Ctrl+A', 'Select all'],
  ['Scroll, or + and -', 'Zoom'],
  ['Drag a node, or a comment by its title', 'Move it; a comment takes the nodes inside along'],
  ['Click, Shift+click', 'Select'],
  ['Hover a pin', 'What it is'],
  ['Right-click an operator node', 'Convert the operator or its pin type'],
  ['Right-click (or press and hold) a Vector, Rotator or Transform pin', 'Split it into its parts, or recombine them'],
  ['Double right-click a node', 'Edit its raw text, link and replication'],
  ['Click a checkbox', 'Tick or untick a bool'],
  ['Pick from a list on a pin', 'Change an engine enum'],
  ['Click a value on a pin', 'Type a new one; Enter keeps it, Esc drops it'],
  ['Double left-click a variable', 'See or set its default value'],
  ['Double left-click a linked node', 'Open its blueprint in a new tab'],
  ['Double left-click a call to your own event, function or macro', 'Go to that node or graph'],
  ['Graph list, tabs and arrows', 'Move between event graph, functions, macros and designer'],
];
export const EDITING = [
  ['Drag from a pin to a pin', 'Connect'],
  ['Shift+click a pin, then another', 'Connect nodes far apart; Esc cancels'],
  ['Alt+click a pin', 'Break its wires'],
  ['Right-click empty space, or the + button', 'Add a new node'],
  ['Edit inputs or Edit outputs on a function entry, Return or custom event node (or right-click it)', 'Add, rename, retype or remove its parameters'],
  ['Ctrl+V, or the paste button', 'Add nodes copied in Unreal'],
  ['Delete', 'Remove the selected nodes (Ctrl+A first for all)'],
  ['Select a node, then its speech bubble button', 'Add or change its comment (Enter keeps it, Shift+Enter starts a line, Esc cancels)'],
  ['Ctrl+Z, Ctrl+Y', 'Undo, redo'],
  ['Ctrl+S', 'Save as a new version'],
];

/** The list of controls. */
export function helpDialog(/** @type {boolean} */ canEdit, material = false) {
  const dialog = /** @type {HTMLDialogElement} */ (el('gv-raw gv-help', '', 'dialog'));
  const section = (/** @type {string} */ title, /** @type {string[][]} */ rows) => {
    const list = el('', '', 'dl');
    for (const [keys, does] of rows) list.append(el('', keys, 'dt'), el('', does, 'dd'));
    dialog.append(el('', title, 'strong'), list);
  };
  // Material graphs have no variables to replicate.
  section('Graph controls', material ? CONTROLS.map(([keys, does]) => [keys, does.replace(', link and replication', ' and link')]) : CONTROLS);
  if (canEdit) section('Editing', EDITING);
  const close = button('btn ghost', 'Close');
  close.addEventListener('click', () => dialog.close());
  dialog.append(close);
  return dialog;
}
