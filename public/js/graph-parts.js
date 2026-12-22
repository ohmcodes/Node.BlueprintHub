// The paste form, as one box per graph. They are joined back into the one "content" field the form sends,
// so without JavaScript the single box still works.
import { designerWidgets } from './viewer/catalog.js';
import { designer } from './viewer/designer.js';
import { keepHeight, resizeBar, savedHeight } from './viewer/height.js';
import { canReplicate, guessGraph, isMaterial, isRig, joinGraphs, KINDS, MAX_GRAPHS, splitGraphs } from './viewer/graphs.js';
import { mount } from './viewer/main.js';
import { parseNodes } from './viewer/parse.js';

const holder = document.getElementById('graph-parts');
const field = holder?.querySelector('textarea[name="content"]');
const form = field?.closest('form');

if (holder && field && form) {
  const LABELS = { graph: 'Event graph', material: 'Material graph', 'control-rig': 'Control Rig graph', function: 'Function', macro: 'Macro', widget: 'Widget designer', cpp: 'C++ file' };
  const DEFAULTS = { graph: 'EventGraph', material: 'Material', 'control-rig': 'RigGraph', function: 'NewFunction', macro: 'NewMacro', widget: 'Designer', cpp: 'MyClass.h' };
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const list = make('div', { className: 'graph-list' });
  const add = make('button', { type: 'button', className: 'btn ghost', textContent: 'Add function, macro, designer or C++' });
  const readers = new Map();
  // "Material" and "Control Rig" are choices on this form only: they are saved as graphs, and their nodes say what they are.
  const asGraph = ['material', 'control-rig'];
  const choiceOf = (kind, text) => (kind !== 'graph' ? kind : isMaterial(text) ? 'material' : isRig(text) ? 'control-rig' : kind);
  const choices = ['graph', 'material', 'control-rig', ...KINDS.filter((kind) => kind !== 'graph')];

  // The hidden field carries the result, so it must not be "required" itself.
  field.required = false;
  field.closest('label').hidden = true;

  // One height for every graph box, remembered and shared with the blueprint page.
  let height = savedHeight(360);
  const tall = (value) => { for (const view of list.querySelectorAll('.part-graph .gv')) view.style.height = value; };
  const parts = () => [...list.children].map((box) => readers.get(box)());
  const sync = () => {
    const filled = parts().filter((g) => g.text.trim());
    field.value = filled.length ? joinGraphs(filled) : '';
    for (const box of list.children) box.querySelector('.part-remove').hidden = list.children.length === 1;
    add.disabled = list.children.length >= MAX_GRAPHS;
    // Hidden, not removed: what was typed there is still sent, so nothing stored is lost.
    form.querySelector('input[name="replicated"]').closest('label').hidden = !canReplicate(parts());
  };

  /** A free name: NewFunction, NewFunction_2... */
  const free = (base, own) => {
    const taken = new Set([...list.children].filter((box) => box !== own).map((box) => readers.get(box)().name.toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}_${i}`;
    return name;
  };

  function part(graph) {
    const box = make('fieldset', { className: 'graph-part' });
    const kind = make('select', { ariaLabel: 'Kind of graph' });
    for (const value of choices) kind.append(make('option', { value, textContent: LABELS[value] }));
    kind.value = choiceOf(graph.kind, graph.text);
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
    const handle = make('div', { className: 'graph-resize', tabIndex: 0, hidden: true });
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'horizontal');
    handle.setAttribute('aria-label', 'Drag or use arrow keys to change graph height');
    resizeBar(handle, () => height, (value) => {
      height = keepHeight(value);
      tall(`${height}px`);
    });
    box.append(row, canvas, handle, raw);
    let drawn;
    const drawable = () => kind.value !== 'widget' && kind.value !== 'cpp';
    const view = () => {
      handle.hidden = !drawable();
      if (kind.value === 'widget') {
        summary.hidden = false;
        canvas.hidden = false;
        canvas.classList.remove('is-empty');
        if (drawn !== `widget\n${text.value}`) {
          drawn = `widget\n${text.value}`;
          canvas.replaceChildren(designer(text.value, { onChange: (next) => {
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
        widgets: () => parts().filter((g) => g.kind === 'widget').flatMap((g) => designerWidgets(g.text)), height: `${height}px`, type: kind.value === 'graph' ? 'blueprint' : kind.value,
        onChange: (next) => {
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
        kind.value = choiceOf(guess.kind, text.value);
        name.value = free(guess.name || DEFAULTS[kind.value], box);
      }
      canvas.classList.toggle('is-empty', !parseNodes(text.value).length);
      // Designer text pasted onto a graph turns the box into a designer.
      if (!drawable()) view();
      sync();
    });
    remove.addEventListener('click', () => { box.remove(); readers.delete(box); sync(); });
    readers.set(box, () => ({ kind: asGraph.includes(kind.value) ? 'graph' : kind.value, choice: kind.value,
      name: name.value.trim() || DEFAULTS[kind.value], text: text.value }));
    return box;
  }

  const saved = field.value.trim() ? splitGraphs(field.value) : [];
  for (const graph of saved) list.append(part({ ...graph, chosen: true }));
  // A Widget Blueprint has two panels, as in Unreal: the Designer, and the graph with everything else.
  const tabs = make('div', { className: 'part-tabs', hidden: true });
  let panel = 'widget';
  const buttons = [['widget', 'Designer'], ['graph', 'Graph']].map(([id, label]) => {
    const tab = make('button', { type: 'button', className: 'btn ghost small', textContent: label });
    tab.addEventListener('click', () => { panel = id; arrange(true); });
    tabs.append(tab);
    return [id, tab];
  });
  function arrange(redraw) {
    const boxes = [...list.children];
    const designs = boxes.some((box) => readers.get(box)().kind === 'widget');
    tabs.hidden = !designs;
    for (const [id, tab] of buttons) tab.classList.toggle('on', id === panel);
    for (const box of boxes) {
      box.hidden = designs && (readers.get(box)().kind === 'widget') !== (panel === 'widget');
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
    box.querySelector('.gv')?.focus();
  });
  form.addEventListener('submit', (event) => {
    sync();
    if (field.value) return;
    event.preventDefault();
    list.querySelector('.gv, textarea').focus();
  });
  const hint = make('p', { className: 'hint', textContent: 'Build a graph here with the + button, or bring your own. One blueprint holds all its graphs. In Unreal open each graph, select all, copy, click its box here and press Ctrl+V. C++ files go in their own boxes too.' });
  holder.append(tabs, list, add, hint);
  // Measured when drawn, so only once it is on the page.
  for (const box of list.children) box.draw();
  arrange(false);
  // A right-drag pans, so no browser menu over a graph.
  list.addEventListener('contextmenu', (event) => { if (event.target.closest('.gv')) event.preventDefault(); });
  sync();
}
