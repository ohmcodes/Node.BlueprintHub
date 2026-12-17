// The paste form, as one box per graph. They are joined back into the one "content" field the form sends,
// so without JavaScript the single box still works.
import { designerWidgets } from './viewer/catalog.js';
import { designer } from './viewer/designer.js';
import { guessGraph, joinGraphs, KINDS, MAX_GRAPHS, splitGraphs } from './viewer/graphs.js';
import { mount } from './viewer/main.js';
import { parseNodes } from './viewer/parse.js';

const holder = document.getElementById('graph-parts');
const field = /** @type {HTMLTextAreaElement | null | undefined} */ (holder?.querySelector('textarea[name="content"]'));
const form = field?.closest('form');

/** @typedef {import('./viewer/graphs.js').Graph} Graph */
/** @typedef {import('./viewer/graphs.js').GraphKind} GraphKind */
/** @typedef {{ kind: string, name: string, text: string, chosen?: boolean }} Part A box's start; kind may also be 'material'. */
/** @typedef {HTMLFieldSetElement & { draw: () => void, redraw: () => void }} PartBox */

if (holder && field && form) {
  /** @type {Record<string, string>} */
  const LABELS = { graph: 'Event graph', material: 'Material graph', function: 'Function', macro: 'Macro', widget: 'Widget designer', cpp: 'C++ file' };
  /** @type {Record<string, string>} */
  const DEFAULTS = { graph: 'EventGraph', material: 'Material', function: 'NewFunction', macro: 'NewMacro', widget: 'Designer', cpp: 'MyClass.h' };
  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {Partial<HTMLElementTagNameMap[K]>} [props]
   * @returns {HTMLElementTagNameMap[K]}
   */
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const list = make('div', { className: 'graph-list' });
  const add = make('button', { type: 'button', className: 'btn ghost', textContent: 'Add function, macro, designer or C++' });
  /** @type {Map<Element, () => Graph>} */
  const readers = new Map();
  // "Material" is a choice on this form only: it is saved as a graph, and its nodes say what it is.
  const choices = ['graph', 'material', ...KINDS.filter((kind) => kind !== 'graph')];
  const isMaterial = (/** @type {string} */ text) => text.includes('MaterialGraphNode');

  // The hidden field carries the result, so it must not be "required" itself.
  field.required = false;
  const label = field.closest('label');
  if (label) label.hidden = true;

  /** What a box holds now. Every box in the list has a reader. */
  const read = (/** @type {Element} */ box) => /** @type {() => Graph} */ (readers.get(box))();
  const parts = () => [...list.children].map(read);
  const sync = () => {
    const filled = parts().filter((g) => g.text.trim());
    field.value = filled.length ? joinGraphs(filled) : '';
    for (const box of list.children) {
      const remove = /** @type {HTMLButtonElement} */ (box.querySelector('.part-remove'));
      remove.hidden = list.children.length === 1;
    }
    add.disabled = list.children.length >= MAX_GRAPHS;
  };

  /**
   * A free name: NewFunction, NewFunction_2...
   * @param {string} base
   * @param {Element} [own]
   */
  const free = (base, own) => {
    const taken = new Set([...list.children].filter((box) => box !== own).map((box) => read(box).name.toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}_${i}`;
    return name;
  };

  /** @param {Part} graph */
  function part(graph) {
    const box = /** @type {PartBox} */ (make('fieldset', { className: 'graph-part' }));
    const kind = make('select', { ariaLabel: 'Kind of graph' });
    for (const value of choices) kind.append(make('option', { value, textContent: LABELS[value] }));
    kind.value = graph.kind === 'graph' && isMaterial(graph.text) ? 'material' : graph.kind;
    const name = make('input', { value: graph.name, maxLength: 80, ariaLabel: 'Graph name', placeholder: 'Name, as in Unreal' });
    const remove = make('button', { type: 'button', className: 'btn ghost small part-remove', textContent: 'Remove' });
    const text = make('textarea', { rows: 8, spellcheck: false, className: 'code', value: graph.text,
      ariaLabel: 'Graph text or code', placeholder: 'Add nodes on the graph, paste nodes copied in Unreal, or a .h or .cpp file' });
    const row = make('div', { className: 'row' });
    row.append(kind, name, remove);
    // Graphs are pasted onto a graph; the text is there for those who want it, and for designer and C++.
    const canvas = make('div', { className: 'part-graph' });
    const raw = make('details', { className: 'part-raw' });
    const summary = make('summary', { textContent: 'Raw text' });
    raw.append(summary, text);
    box.append(row, canvas, raw);
    /** @type {string | undefined} */
    let drawn;
    const drawable = () => kind.value !== 'widget' && kind.value !== 'cpp';
    const view = () => {
      if (kind.value === 'widget') {
        summary.hidden = false;
        canvas.hidden = false;
        canvas.classList.remove('is-empty');
        if (drawn !== `widget\n${text.value}`) {
          drawn = `widget\n${text.value}`;
          canvas.replaceChildren(designer(text.value, { onChange: (/** @type {string} */ next) => {
            text.value = next;
            drawn = `widget\n${next}`;
            text.dispatchEvent(new Event('input', { bubbles: true }));
          } }));
        }
        return;
      }
      canvas.hidden = !drawable();
      summary.hidden = !drawable();
      if (!drawable()) raw.open = true;
      canvas.classList.toggle('is-empty', !parseNodes(text.value).length);
      // The graph is drawn again when its kind changes, even with the same text.
      if (!drawable() || drawn === `${kind.value}\n${text.value}`) return;
      drawn = `${kind.value}\n${text.value}`;
      mount(text.value, canvas, { local: true,
        designed: () => parts().some((g) => g.kind === 'widget'),
        widgets: () => parts().filter((g) => g.kind === 'widget').flatMap((g) => designerWidgets(g.text)), height: '360px', type: kind.value === 'graph' ? 'blueprint' : kind.value,
        onChange: (/** @type {string} */ next) => {
          text.value = next;
          drawn = `${kind.value}\n${next}`;
          // Bubbles, so the page knows the form holds work.
          text.dispatchEvent(new Event('input', { bubbles: true }));
        } });
    };
    // Typed into the raw box: draw it once the author leaves the box.
    text.addEventListener('change', view);
    box.draw = view;
    box.redraw = () => { drawn = undefined; view(); };
    // A name and kind the author has not chosen follow what is pasted.
    let chosen = graph.chosen;
    kind.addEventListener('change', () => { chosen = true; drawn = undefined; view(); sync(); });
    name.addEventListener('input', () => { chosen = true; sync(); });
    text.addEventListener('input', () => {
      if (!chosen && text.value.trim()) {
        const guess = guessGraph(text.value);
        kind.value = guess.kind === 'graph' && isMaterial(text.value) ? 'material' : guess.kind;
        name.value = free(guess.name || DEFAULTS[kind.value], box);
      }
      canvas.classList.toggle('is-empty', !parseNodes(text.value).length);
      // Designer text pasted onto a graph turns the box into a designer.
      if (!drawable()) view();
      sync();
    });
    remove.addEventListener('click', () => { box.remove(); readers.delete(box); sync(); });
    readers.set(box, () => ({ kind: /** @type {GraphKind} */ (kind.value === 'material' ? 'graph' : kind.value),
      name: name.value.trim() || DEFAULTS[kind.value], text: text.value }));
    return box;
  }

  const saved = field.value.trim() ? splitGraphs(field.value) : [];
  for (const graph of saved) list.append(part({ ...graph, chosen: true }));
  // A Widget Blueprint has two panels, as in Unreal: the Designer, and the graph with everything else.
  const tabs = make('div', { className: 'part-tabs', hidden: true });
  let panel = 'widget';
  /** @type {[string, HTMLButtonElement][]} */
  const buttons = [['widget', 'Designer'], ['graph', 'Graph']].map(([id, label]) => {
    const tab = make('button', { type: 'button', className: 'btn ghost small', textContent: label });
    tab.addEventListener('click', () => { panel = id; arrange(true); });
    tabs.append(tab);
    return [id, tab];
  });
  /** @param {boolean} redraw */
  function arrange(redraw) {
    const boxes = /** @type {PartBox[]} */ ([...list.children]);
    const designs = boxes.some((box) => read(box).kind === 'widget');
    tabs.hidden = !designs;
    for (const [id, tab] of buttons) tab.classList.toggle('on', id === panel);
    for (const box of boxes) {
      box.hidden = designs && (read(box).kind === 'widget') !== (panel === 'widget');
      // A graph drawn while hidden had no size to fit itself to.
      if (redraw && !box.hidden) box.redraw();
    }
    add.hidden = designs && panel === 'widget';
  }
  list.addEventListener('change', () => arrange(false));

  // /create?kind=material starts on a material graph.
  const start = new URLSearchParams(location.search).get('kind') === 'material' ? 'material' : 'graph';
  const widget = new URLSearchParams(location.search).get('kind') === 'widget';
  if (!saved.length && widget) list.append(part({ kind: 'widget', name: DEFAULTS.widget, text: '', chosen: true }));
  if (!saved.length) list.append(part({ kind: start, name: DEFAULTS[start], text: '', chosen: start === 'material' || widget }));
  add.addEventListener('click', () => {
    const box = part({ kind: 'function', name: free('NewFunction'), text: '', chosen: false });
    list.append(box);
    sync();
    box.draw();
    arrange(false);
    /** @type {HTMLElement | null} */ (box.querySelector('.gv'))?.focus();
  });
  form.addEventListener('submit', (event) => {
    sync();
    if (field.value) return;
    event.preventDefault();
    /** @type {HTMLElement | null} */ (list.querySelector('.gv, textarea'))?.focus();
  });
  const hint = make('p', { className: 'hint', textContent: 'Build a graph here with the + button, or bring your own. One blueprint holds all its graphs. In Unreal open each graph, select all, copy, click its box here and press Ctrl+V. C++ files go in their own boxes too.' });
  holder.append(tabs, list, add, hint);
  // Measured when drawn, so only once it is on the page.
  for (const box of /** @type {PartBox[]} */ ([...list.children])) box.draw();
  arrange(false);
  // A right-drag pans, so no browser menu over a graph.
  list.addEventListener('contextmenu', (event) => { if (event.target instanceof Element && event.target.closest('.gv')) event.preventDefault(); });
  sync();
}
