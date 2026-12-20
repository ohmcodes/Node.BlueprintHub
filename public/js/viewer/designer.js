// The Designer preview: the widgets drawn on a 1920 by 1080 screen, dragged or nudged into place.
import { addWidget, fill, layout, movable, moveWidget, NEW_WIDGETS, pasteWidgets, readWidgets, removeWidget, SCREEN } from './layout.js';
import { button, el } from './ui.js';

const SNAP = 5;

/**
 * @param {string} content
 * @param {{ onChange?: (content: string) => void, save?: (content: string) => Promise<string> }} options
 *   without `onChange` moves are for the reader's own view; `save` resolves to a problem, or empty
 */
export function designer(content, options = {}) {
  const view = el('gv-designer');
  const bar = el('gv-designer-bar');
  const note = el('gv-designer-note', 'Drag a widget to move it, or select one and use the arrow keys. Ctrl+V pastes widgets. 1920 × 1080.', 'span');
  note.setAttribute('role', 'status');
  const undo = button('btn ghost small', 'Undo');
  const save = button('btn small', 'Save');
  bar.append(note, undo, save);
  const screen = el('gv-screen');
  // Focusable, so Ctrl+V lands here.
  screen.tabIndex = 0;
  screen.setAttribute('aria-label', 'Designer screen. Ctrl+V adds widgets copied in Unreal.');
  // Adding and removing only where the result is kept.
  const tools = el('gv-designer-add');
  const remove = button('btn ghost small', 'Delete');
  if (options.onChange) {
    for (const cls of /** @type {(keyof typeof NEW_WIDGETS)[]} */ (Object.keys(NEW_WIDGETS))) {
      const add = button('btn ghost small', `+ ${cls.replace(/([a-z])([A-Z])/g, '$1 $2').replace('Text Block', 'Text')}`);
      add.addEventListener('click', () => {
        const result = addWidget(text, cls);
        if (result.error) note.textContent = result.error;
        else {
          selected = result.name;
          commit(result.content, text);
        }
      });
      tools.append(add);
    }
    tools.append(remove);
  }
  view.append(bar, tools, screen);

  let text = content;
  let selected = '';
  /** @type {string[]} */
  const undone = [];
  const percent = (/** @type {number} */ value, /** @type {number} */ of) => `${(value / of) * 100}%`;

  function draw() {
    const boxes = layout(readWidgets(text));
    const focused = screen.contains(document.activeElement);
    screen.replaceChildren();
    for (const { item, x, y, width, height } of boxes) {
      const box = el('gv-widget');
      box.dataset.name = item.name;
      box.style.cssText = `left:${percent(x, SCREEN.width)};top:${percent(y, SCREEN.height)};`
        + `width:${percent(width, SCREEN.width)};height:${percent(height, SCREEN.height)}`;
      box.style.backgroundColor = fill(item);
      box.title = `${item.name} (${item.cls})`;
      // Textures stay in the project, so the common round controls are drawn as rings.
      if (/thumbstick|joystick/i.test(item.cls)) box.classList.add('gv-stick');
      else if (item.props.some((l) => l.includes('VirtualJoystick_Thumb'))) box.classList.add('gv-ring');
      else if (!item.children.length) box.append(el('gv-widget-name', item.name, 'span'));
      if (movable(item) === item) {
        box.classList.add('gv-movable');
        box.tabIndex = 0;
        box.setAttribute('aria-label', `${item.name}, ${item.cls}. Arrow keys move it.`);
      }
      if (item.name === selected) box.classList.add('gv-selected');
      screen.append(box);
    }
    if (focused) /** @type {HTMLElement | null} */ (screen.querySelector('.gv-selected'))?.focus();
    undo.hidden = !undone.length;
    remove.disabled = !boxes.some((b) => b.item.name === selected && b.item.parent);
    save.hidden = !options.save || text === content;
  }

  const commit = (/** @type {string} */ next, /** @type {string} */ before) => {
    if (next !== before) {
      undone.push(before);
      if (undone.length > 100) undone.shift();
    }
    text = next;
    draw();
    options.onChange?.(text);
  };

  /** The box to move for a press on any widget: itself, or the panel child that holds it. */
  const moverOf = (/** @type {EventTarget | null} */ target) => {
    const box = /** @type {HTMLElement | null} */ (/** @type {Element} */ (target)?.closest('.gv-widget'));
    if (!box) return null;
    const items = layout(readWidgets(text)).map((b) => b.item);
    const item = items.find((i) => i.name === box.dataset.name);
    return item ? movable(item) : null;
  };

  screen.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const item = moverOf(event.target);
    selected = item?.name ?? '';
    draw();
    if (!item) return;
    event.preventDefault();
    /** @type {HTMLElement | null} */ (screen.querySelector('.gv-selected'))?.focus();
    const before = text;
    const scale = SCREEN.width / screen.clientWidth;
    const snap = (/** @type {number} */ v) => Math.round((v * scale) / SNAP) * SNAP;
    screen.setPointerCapture(event.pointerId);
    const move = (/** @type {PointerEvent} */ e) => {
      text = moveWidget(before, item.name, snap(e.clientX - event.clientX), snap(e.clientY - event.clientY));
      draw();
    };
    screen.addEventListener('pointermove', move);
    screen.addEventListener('lostpointercapture', () => {
      screen.removeEventListener('pointermove', move);
      if (text !== before) commit(text, before);
    }, { once: true });
  });
  const discard = () => {
    if (!options.onChange || !selected) return;
    const next = removeWidget(text, selected);
    selected = '';
    commit(next, text);
  };
  remove.addEventListener('click', discard);
  screen.addEventListener('paste', (event) => {
    if (!options.onChange) return;
    event.preventDefault();
    event.stopPropagation();
    const result = pasteWidgets(text, event.clipboardData?.getData('text/plain') ?? '');
    if (result.error) note.textContent = result.error;
    else {
      selected = result.name;
      commit(result.content, text);
      screen.focus();
    }
  });
  screen.addEventListener('keydown', (event) => {
    if (event.key === 'Delete' || event.key === 'Backspace') return discard();
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const item = way && moverOf(event.target);
    if (!way || !item) return;
    event.preventDefault();
    selected = item.name;
    const step = event.shiftKey ? 1 : SNAP * 2;
    commit(moveWidget(text, item.name, way[0] * step, way[1] * step), text);
  });
  undo.addEventListener('click', () => {
    const last = undone.pop();
    if (last === undefined) return;
    text = last;
    draw();
    options.onChange?.(text);
  });
  save.addEventListener('click', async () => {
    save.disabled = true;
    const problem = await options.save?.(text);
    if (problem) {
      note.textContent = `Not saved. ${problem}`;
      save.disabled = false;
    }
  });
  draw();
  return view;
}
