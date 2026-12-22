// The window for a function's or custom event's inputs and outputs. The changes themselves are in signature.js;
// each one goes into the graph at once, so Ctrl+Z takes it back.
import { button, el } from './ui.js';
import { addReturn, editParam, PARAM_TYPES, signatureOf } from './signature.js';

/**
 * @param {{ nodes: () => import('./parse.js').GraphNode[], content: () => string, change: (content: string) => void }} graph
 */
export function parameters(graph) {
  const dialog = /** @type {HTMLDialogElement} */ (el('gv-raw gv-params', '', 'dialog'));
  const title = el('', '', 'strong');
  const list = el('gv-param-list');
  const problem = el('hint');
  problem.setAttribute('role', 'alert');
  const add = button('btn');
  const returns = button('btn', 'Add Return node');
  const close = button('btn ghost', 'Close');
  close.addEventListener('click', () => dialog.close());
  const row = el('row');
  row.append(add, returns, close);
  const note = el('hint');
  dialog.append(title, list, problem, row, note);
  /** The node the window is about. */
  let open = '';

  const node = () => graph.nodes().find((n) => n.name === open);
  const signature = () => {
    const found = node();
    return found ? signatureOf(graph.nodes(), found) : null;
  };
  /** Makes one change and says why if it cannot be made. */
  const edit = (/** @type {import('./signature.js').ParamChange} */ change) => {
    const result = editParam(graph.content(), open, change);
    problem.textContent = result.error;
    if (!result.error) graph.change(result.content);
    return result;
  };

  function line(/** @type {import('./signature.js').Param} */ param) {
    const item = el('gv-param');
    let name = param.name;
    const field = /** @type {HTMLInputElement} */ (el('', '', 'input'));
    field.value = name;
    field.maxLength = 100;
    field.setAttribute('aria-label', 'Name');
    const types = /** @type {HTMLSelectElement} */ (el('', '', 'select'));
    types.setAttribute('aria-label', 'Type');
    for (const [value, label] of [...(param.type ? [] : [['', param.other]]), ...PARAM_TYPES.map((t) => [t.id, t.title])]) {
      const option = /** @type {HTMLOptionElement} */ (el('', label, 'option'));
      option.value = value;
      types.append(option);
    }
    types.value = param.type;
    const array = /** @type {HTMLInputElement} */ (el('', '', 'input'));
    array.type = 'checkbox';
    array.checked = param.array;
    array.disabled = !param.type;
    const label = el('gv-param-array', '', 'label');
    label.append(array, 'Array');
    const remove = button('btn ghost', 'Remove');

    const retype = () => { if (!edit({ retype: name, type: types.value, array: array.checked }).error) array.disabled = false; };
    types.addEventListener('change', retype);
    array.addEventListener('change', retype);
    field.addEventListener('change', () => {
      const to = field.value.trim();
      if (!edit({ rename: name, to }).error) name = to;
      // The rows stay, so a button pressed to leave the box is still there to take the click.
      field.value = name;
      remove.setAttribute('aria-label', `Remove ${name}`);
    });
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.addEventListener('click', () => { edit({ remove: name }); draw(); });
    item.append(field, types, label, remove);
    return item;
  }

  function draw() {
    const now = signature();
    if (!now) return dialog.close();
    const one = now.side === 'inputs' ? 'input' : 'output';
    title.textContent = `${now.side === 'inputs' ? 'Inputs' : 'Outputs'} of ${now.name || 'this function'}`;
    list.replaceChildren(...now.params.length ? now.params.map(line) : [el('gv-param-none', `No ${now.side} yet.`)]);
    add.textContent = `Add ${one}`;
    returns.hidden = !now.noReturn;
    note.textContent = [now.noReturn ? 'Outputs are what the function returns: they go on a Return node.' : '',
      now.side === 'outputs' ? 'Every Return node of the function changes together.' : '',
      `Nodes elsewhere that call ${now.custom ? 'this event' : 'this function'} are not changed here.`].filter(Boolean).join(' ');
  }

  add.addEventListener('click', () => {
    const added = edit({ add: true });
    draw();
    const field = /** @type {HTMLInputElement | undefined} */ ([...list.querySelectorAll('input:not([type])')]
      .find((input) => /** @type {HTMLInputElement} */ (input).value === added.name));
    field?.select();
  });
  returns.addEventListener('click', () => {
    const result = addReturn(graph.content());
    problem.textContent = result.error;
    if (result.error) return;
    graph.change(result.content);
    // Straight on to what it returns.
    open = result.names[0];
    draw();
  });

  return {
    dialog,
    show(/** @type {string} */ name) {
      open = name;
      problem.textContent = '';
      draw();
      if (signature()) dialog.showModal();
    },
  };
}
