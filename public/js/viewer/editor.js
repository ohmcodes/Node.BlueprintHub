// The mouse and keyboard side of editing. The changes themselves are in edit.js.
import { takesNodes } from './catalog.js';
import { isRig } from './graphs.js';
import { connect, disconnect, MAX_COMMENT, moveNodes, pasteNodes, removeNodes, setComment, setValue } from './edit.js';
import { property, unescape } from './kinds.js';
import { isWidgetText } from './layout.js';
import { palette } from './palette.js';
import { button, el, setIcon, SVG, tool } from './ui.js';
import { colourText, hexOf } from './swatch.js';

/** @typedef {import('./parse.js').GraphNode} GraphNode */

const GRID = 16;

/**
 * @param {{
 *   frame: HTMLElement, holder: HTMLElement, wires: SVGElement, content: string,
 *   save?: { action: string, csrf: string, base: string },
 *   whole: (content: string) => string, changed: () => boolean, session: { saved: boolean },
 *   local?: boolean, fit: () => void, type: string,
 *   widgets?: () => import('./catalog.js').DesignerWidget[], designed?: () => boolean,
 *   view: () => { scale: number, x: number, y: number },
 *   nodes: () => GraphNode[], boxes: () => HTMLElement[],
 *   show: (content: string) => void, notice: (text: string) => void,
 * }} graph
 */
export function editor(graph) {
  const { frame, holder, wires, notice } = graph;
  const saved = graph.content;
  // Anyone may move nodes about; only someone who may edit gets the other tools and can keep the result.
  // `local` is the paste form: every tool works, and the page keeps the text instead of saving it.
  const local = Boolean(graph.local);
  const canEdit = Boolean(graph.save) || local;
  let content = saved;
  let on = local;
  /** @type {string[]} */
  const undone = [];
  /** @type {string[]} */
  const redone = [];
  /** @type {Set<string>} */
  const selected = new Set();
  // Unsaved work in any graph of the blueprint counts: one save stores them all.
  const dirty = () => graph.changed();
  // A Control Rig graph is view only: its text is shaped differently, and nothing here rewrites it.
  const rigged = () => graph.nodes().some((n) => n.rig);

  /** @typedef {{ node: string, pin: string }[]} Ends */
  /** A connection started with Shift+click, waiting for its other end. @type {Ends | null} */
  let pending = null;
  const preview = document.createElementNS(SVG, 'path');
  preview.setAttribute('class', 'gv-pending');

  /** What on screen stands for a pin: its row, or the reroute dot. */
  const elementOf = (/** @type {Ends} */ ends) => {
    const row = [...frame.querySelectorAll('.gv-pin')].find((r) => r instanceof HTMLElement
      && r.dataset.node === ends[0]?.node && r.dataset.pin === ends[0]?.pin);
    if (row) return /** @type {HTMLElement} */ (row);
    const index = graph.nodes().findIndex((n) => n.name === ends[0]?.node);
    return /** @type {HTMLElement | null} */ (graph.boxes()[index]?.querySelector(':scope > .gv-dot') ?? null);
  };
  const drop = () => {
    pending = null;
    preview.remove();
    for (const item of frame.querySelectorAll('.gv-from')) item.classList.remove('gv-from');
  };

  const toggle = tool('gv-edit', 'edit', 'Edit graph');
  const create = tool('gv-add', 'add', 'Add node (right-click empty space)');
  const paste = tool('gv-paste', 'paste', 'Paste nodes (Ctrl+V)');
  const undo = tool('gv-undo', 'undo', 'Undo (Ctrl+Z)');
  const redo = tool('gv-redo', 'redo', 'Redo (Ctrl+Y)');
  const save = tool('gv-save', 'save', 'Save as a new version (Ctrl+S)');

  const mark = () => {
    const nodes = graph.nodes();
    // One selected node, for someone who may edit, wears the comment button.
    const lone = canEdit && selected.size === 1 ? [...selected][0] : '';
    for (const [i, box] of graph.boxes().entries()) {
      box.classList.toggle('gv-selected', selected.has(nodes[i].name));
      const shown = box.querySelector(':scope > .gv-comment-button');
      const wanted = nodes[i].name === lone && !box.classList.contains('gv-comment') && !box.querySelector(':scope > .gv-bubble-field');
      if (!wanted) shown?.remove();
      else if (!shown) box.append(commentButton(box, nodes[i]));
    }
    for (const item of [paste, undo, redo, save]) item.hidden = !on;
    // Always there for those who may edit: it is how an empty graph is started.
    create.hidden = !canEdit || !takesNodes(graph.type);
    toggle.hidden = !canEdit || local;
    if (local) save.hidden = true;
    undo.disabled = !undone.length;
    redo.disabled = !redone.length;
    save.disabled = !dirty();
    if (rigged()) for (const item of [toggle, create, paste, undo, redo, save]) item.hidden = true;
    toggle.classList.toggle('gv-on', on);
    toggle.setAttribute('aria-pressed', String(on));
    frame.classList.toggle('gv-editing', on && !rigged());
    // The graph may have been redrawn, or the starting node removed.
    if (pending) {
      const from = on ? elementOf(pending) : null;
      if (from) from.classList.add('gv-from');
      else drop();
    }
  };
  const show = (/** @type {string} */ next) => {
    content = next;
    graph.show(next);
    mark();
  };
  /** Records one step that can be undone. */
  const commit = (/** @type {string} */ next, /** @type {string} */ before = content) => {
    if (next === before) return;
    undone.push(before);
    if (undone.length > 100) undone.shift();
    redone.length = 0;
    show(next);
  };
  const step = (/** @type {string[]} */ from, /** @type {string[]} */ to) => {
    const next = from.pop();
    if (next === undefined) return;
    to.push(content);
    show(next);
  };

  /** A screen position in graph units. */
  const point = (/** @type {number} */ clientX, /** @type {number} */ clientY) => {
    const r = frame.getBoundingClientRect();
    const view = graph.view();
    return { x: (clientX - r.left - view.x) / view.scale, y: (clientY - r.top - view.y) / view.scale };
  };
  const add = (/** @type {string} */ text) => {
    if (rigged()) return notice('Control Rig graphs are view only. Change the raw text to replace this one.');
    if (isRig(text)) {
      // Only an empty paste box takes one, as copied.
      if (graph.nodes().length || !local) return notice('A Control Rig graph goes in a box of its own.');
      commit(text.replace(/\r\n/g, '\n'));
      return graph.fit();
    }
    // A graph with nothing else around it may still turn into the Designer; otherwise widgets do not go here.
    if (isWidgetText(text) && (graph.nodes().length || graph.designed?.() || !local)) {
      return notice('Those are widgets. Paste them on the Designer.');
    }
    const r = frame.getBoundingClientRect();
    const at = point(r.left + frame.clientWidth / 4, r.top + frame.clientHeight / 3);
    const result = pasteNodes(content, text, Math.round(at.x / GRID) * GRID, Math.round(at.y / GRID) * GRID);
    if (result.error) return notice(result.error);
    selected.clear();
    // An empty graph takes the text as copied, with its positions, ids and everything else.
    if (!graph.nodes().length) {
      commit(text.replace(/\r\n/g, '\n'));
      return graph.fit();
    }
    for (const name of result.names) selected.add(name);
    commit(result.content);
  };

  // New nodes go where the graph was right-clicked, else near the middle of what is on screen.
  /** @type {{ x: number, y: number } | null} */
  let spot = null;
  const insert = (/** @type {string} */ node) => {
    const r = frame.getBoundingClientRect();
    const at = spot ?? { x: r.left + frame.clientWidth / 3, y: r.top + frame.clientHeight / 3 };
    let { x, y } = point(at.x, at.y);
    x = Math.round(x / GRID) * GRID;
    y = Math.round(y / GRID) * GRID;
    // Not on top of another node: step to the right of whatever is there.
    const covered = () => graph.nodes().flatMap((n, i) => {
      const box = graph.boxes()[i];
      if (box.classList.contains('gv-comment')) return [];
      const [right, bottom] = [n.x + box.offsetWidth, n.y + box.offsetHeight];
      return x < right + GRID && x + GRID * 12 > n.x && y < bottom + GRID && y + GRID * 6 > n.y ? [right] : [];
    });
    for (let over = covered(); over.length; over = covered()) x = Math.ceil((Math.max(...over) + GRID * 2) / GRID) * GRID;
    const result = pasteNodes(content, node, x, y);
    if (result.error) return notice(result.error);
    on = true;
    selected.clear();
    for (const name of result.names) selected.add(name);
    commit(result.content);
    frame.focus();
  };
  const nodes = palette(graph.type, insert, () => content, graph.widgets ?? (() => []));
  holder.append(nodes.dialog);
  const choose = (/** @type {{ x: number, y: number } | null} */ at) => {
    spot = at;
    nodes.open();
  };
  create.addEventListener('click', () => choose(null));

  // For browsers that will not hand a web page the clipboard: paste into a box.
  const dialog = /** @type {HTMLDialogElement} */ (el('gv-raw', '', 'dialog'));
  const text = /** @type {HTMLTextAreaElement} */ (el('code', '', 'textarea'));
  text.placeholder = 'Copy nodes in Unreal, then press Ctrl+V here';
  text.setAttribute('aria-label', 'Nodes to add');
  const ok = button('btn', 'Add nodes');
  const cancel = button('btn ghost', 'Cancel');
  const row = el('row');
  row.append(ok, cancel);
  dialog.append(el('', 'Paste nodes', 'strong'), text, row);
  cancel.addEventListener('click', () => dialog.close());
  ok.addEventListener('click', () => { dialog.close(); add(text.value); });
  holder.append(dialog);

  const store = async () => {
    const target = graph.save;
    if (!target || save.disabled) return;
    save.disabled = true;
    try {
      const response = await fetch(target.action, {
        method: 'POST',
        body: new URLSearchParams({ _csrf: target.csrf, content: graph.whole(content), base_version: target.base }),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.error || 'The server did not accept it.');
      }
      graph.session.saved = true;
      location.reload();
    } catch (error) {
      mark();
      notice(`Not saved. ${/** @type {Error} */ (error).message}`);
    }
  };

  toggle.addEventListener('click', () => {
    on = !on;
    selected.clear();
    mark();
    frame.focus();
    if (on) notice('Editing. The ? button lists the controls.');
  });
  paste.addEventListener('click', () => { text.value = text.dataset.was = ''; dialog.showModal(); });
  undo.addEventListener('click', () => step(undone, redone));
  redo.addEventListener('click', () => step(redone, undone));
  save.addEventListener('click', store);
  // Ctrl+V over the graph just works; no need to press the pencil first.
  frame.addEventListener('paste', (event) => {
    if (!canEdit) return;
    event.preventDefault();
    on = true;
    add(event.clipboardData?.getData('text/plain') ?? '');
  });
  frame.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pending) return drop();
    // Only the empty box's own paste can be undone on a Control Rig graph; nothing selects or deletes there.
    if (rigged() && !['z', 'y'].includes(event.key.toLowerCase())) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const deleting = (key === 'delete' || key === 'backspace') && canEdit && selected.size > 0;
    if (command && key === 'a') {
      for (const node of graph.nodes()) selected.add(node.name);
      mark();
      event.preventDefault();
      return;
    }
    if (!on && canEdit && !deleting) return;
    if (deleting) {
      on = true;
      commit(removeNodes(content, selected));
      selected.clear();
    }
    else if (command && key === 'z' && !event.shiftKey) step(undone, redone);
    else if (command && (key === 'y' || key === 'z')) step(redone, undone);
    else if (command && key === 's') store();
    else return;
    event.preventDefault();
  });

  /** The pins under the pointer: one for a pin row, every pin of a reroute dot. */
  const pinsAt = (/** @type {number} */ clientX, /** @type {number} */ clientY) => {
    const hit = document.elementFromPoint(clientX, clientY);
    const pin = /** @type {HTMLElement | null} */ (hit?.closest('.gv-pin') ?? null);
    if (pin) return { element: pin, ends: [{ node: pin.dataset.node ?? '', pin: pin.dataset.pin ?? '' }] };
    const knot = /** @type {HTMLElement | null} */ (hit?.closest('.gv-knot .gv-dot') ?? null);
    if (!knot) return null;
    const node = graph.nodes()[graph.boxes().indexOf(/** @type {HTMLElement} */ (knot.closest('.gv-node')))];
    return { element: knot, ends: node.pins.map((p) => ({ node: node.name, pin: p.id })) };
  };

  /** Wires the first pair that fits; a reroute dot offers both of its pins. */
  const link = (/** @type {Ends} */ from, /** @type {Ends} */ to) => {
    let problem = '';
    for (const a of from) {
      for (const b of to) {
        const result = connect(content, a, b);
        if (!result.error) {
          drop();
          commit(result.content);
          return;
        }
        problem = result.error;
      }
    }
    notice(problem);
  };

  /** A line from a pin to the pointer. */
  const stretch = (/** @type {Element} */ from, /** @type {number} */ clientX, /** @type {number} */ clientY, line = preview) => {
    const r = (from.querySelector('.gv-dot') ?? from).getBoundingClientRect();
    const start = point(r.left + r.width / 2, r.top + r.height / 2);
    const end = point(clientX, clientY);
    line.setAttribute('d', `M ${start.x} ${start.y} L ${end.x} ${end.y}`);
    if (!line.isConnected) wires.append(line);
  };
  frame.addEventListener('pointermove', (event) => {
    const from = pending && elementOf(pending);
    if (from) stretch(from, event.clientX, event.clientY);
  });

  /** Follows the pointer until the button is let go. */
  const drag = (/** @type {PointerEvent} */ event, /** @type {(e: PointerEvent) => void} */ move,
    /** @type {(e: PointerEvent) => void} */ drop) => {
    frame.setPointerCapture(event.pointerId);
    let last = event;
    const moving = (/** @type {PointerEvent} */ e) => { last = e; move(e); };
    frame.addEventListener('pointermove', moving);
    frame.addEventListener('lostpointercapture', () => {
      frame.removeEventListener('pointermove', moving);
      drop(last);
    }, { once: true });
  };

  function wire(/** @type {PointerEvent} */ event, /** @type {NonNullable<ReturnType<typeof pinsAt>>} */ from) {
    drop();
    const line = document.createElementNS(SVG, 'path');
    line.setAttribute('class', 'gv-pending');
    drag(event, (e) => stretch(from.element, e.clientX, e.clientY, line), (e) => {
      line.remove();
      const to = pinsAt(e.clientX, e.clientY);
      if (to && to.element !== from.element) link(from.ends, to.ends);
    });
  }

  /** A box dragged over empty space selects what it touches, as in the editor. Shift adds to the selection. */
  function marquee(/** @type {PointerEvent} */ event) {
    const before = new Set(event.shiftKey ? selected : []);
    const area = el('gv-marquee');
    const start = point(event.clientX, event.clientY);
    const r = frame.getBoundingClientRect();
    const stretched = (/** @type {PointerEvent} */ e) => {
      const now = point(e.clientX, e.clientY);
      const [left, right] = [Math.min(start.x, now.x), Math.max(start.x, now.x)];
      const [top, bottom] = [Math.min(start.y, now.y), Math.max(start.y, now.y)];
      area.style.left = `${Math.min(event.clientX, e.clientX) - r.left}px`;
      area.style.top = `${Math.min(event.clientY, e.clientY) - r.top}px`;
      area.style.width = `${Math.abs(e.clientX - event.clientX)}px`;
      area.style.height = `${Math.abs(e.clientY - event.clientY)}px`;
      selected.clear();
      for (const name of before) selected.add(name);
      for (const [i, node] of graph.nodes().entries()) {
        const box = graph.boxes()[i];
        const [x2, y2] = [node.x + box.offsetWidth, node.y + box.offsetHeight];
        // A comment only when the whole of it is inside, so selecting the nodes on it leaves it alone.
        const hit = box.classList.contains('gv-comment')
          ? node.x >= left && x2 <= right && node.y >= top && y2 <= bottom
          : node.x < right && x2 > left && node.y < bottom && y2 > top;
        if (hit) selected.add(node.name);
      }
      mark();
    };
    frame.append(area);
    stretched(event);
    drag(event, stretched, () => area.remove());
  }

  function move(/** @type {PointerEvent} */ event, /** @type {number} */ index) {
    const nodes = graph.nodes();
    const boxes = graph.boxes();
    const name = nodes[index].name;
    if (event.shiftKey) {
      if (!selected.delete(name)) selected.add(name);
    } else if (!selected.has(name)) {
      selected.clear();
      selected.add(name);
    }
    mark();
    if (!selected.has(name)) return;
    const moving = new Set(selected);
    // A comment carries what lies inside it, as in the editor.
    for (const [i, node] of nodes.entries()) {
      if (!moving.has(node.name) || !boxes[i].classList.contains('gv-comment')) continue;
      for (const [j, other] of nodes.entries()) {
        if (other.x >= node.x && other.y >= node.y && other.x + boxes[j].offsetWidth <= node.x + boxes[i].offsetWidth
          && other.y + boxes[j].offsetHeight <= node.y + boxes[i].offsetHeight) moving.add(other.name);
      }
    }
    const before = content;
    const start = point(event.clientX, event.clientY);
    let moved = '0 0';
    drag(event, (e) => {
      const now = point(e.clientX, e.clientY);
      const dx = Math.round((now.x - start.x) / GRID) * GRID;
      const dy = Math.round((now.y - start.y) / GRID) * GRID;
      if (moved === `${dx} ${dy}`) return;
      moved = `${dx} ${dy}`;
      show(dx || dy ? moveNodes(before, moving, dx, dy) : before);
    }, () => {
      const after = content;
      if (after === before) return;
      content = before;
      commit(after, before);
      if (on) return;
      if (canEdit) {
        on = true;
        mark();
        notice('Moved. Save to keep it, or Ctrl+Z to undo.');
      } else notice('Moved on your screen only. Fork this blueprint to save changes.');
    });
  }

  /** Takes a change made outside the editor's own tools: a checkbox, the right-click menu, raw text. */
  function change(/** @type {string} */ next) {
    if (next === content) return;
    if (canEdit) on = true;
    commit(next);
    notice(canEdit ? 'Changed. Save to keep it, or Ctrl+Z to undo.' : 'Changed on your screen only. Fork this blueprint to save changes.');
  }

  const endOf = (/** @type {HTMLElement} */ row) => ({ node: row.dataset.node ?? '', pin: row.dataset.pin ?? '' });

  frame.addEventListener('change', (event) => {
    const picked = /** @type {HTMLElement} */ (event.target);
    const row = picked instanceof HTMLSelectElement ? picked.closest('.gv-pin') : null;
    if (!(picked instanceof HTMLSelectElement) || !(row instanceof HTMLElement)) return;
    const result = setValue(content, endOf(row), picked.value);
    frame.focus();
    change(result.content);
  });

  /** Swaps a value box for one to type in. Enter or leaving it keeps the text; Esc drops it. */
  function type(/** @type {HTMLElement} */ box, /** @type {Ends[number]} */ end) {
    const before = box.dataset.value ?? '';
    const field = /** @type {HTMLTextAreaElement} */ (el('gv-field', '', before.includes('\n') ? 'textarea' : 'input'));
    field.value = before;
    // Typed but not yet kept still counts as unsaved work.
    if (canEdit) field.dataset.was = field.value;
    field.size = Math.min(40, Math.max(6, before.length + 2));
    field.setAttribute('aria-label', 'Pin value');
    let done = false;
    const finish = (/** @type {boolean} */ keep) => {
      if (done) return;
      done = true;
      field.replaceWith(box);
      if (!keep || field.value === before) return;
      const result = setValue(content, end, field.value);
      if (result.error) notice(result.error);
      else change(result.content);
    };
    field.addEventListener('keydown', (event) => {
      // Keys typed here are not the graph's: Delete must not remove nodes.
      event.stopPropagation();
      if (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey)) return;
      event.preventDefault();
      finish(event.key === 'Enter');
      frame.focus();
    });
    field.addEventListener('paste', (event) => event.stopPropagation());
    field.addEventListener('blur', () => finish(true));
    box.replaceWith(field);
    field.focus();
    field.select();
  }

  /** Opens the browser's colour picker on a swatch; a pick writes Unreal's text for it. */
  function pick(/** @type {HTMLElement} */ swatch, /** @type {Ends[number]} */ end) {
    const before = swatch.dataset.value ?? '';
    const input = /** @type {HTMLInputElement} */ (el('gv-picker', '', 'input'));
    input.type = 'color';
    input.value = hexOf(before);
    input.setAttribute('aria-label', 'Pin colour');
    const rect = swatch.getBoundingClientRect();
    Object.assign(input.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.bottom}px`, width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
    document.body.append(input);
    input.addEventListener('change', () => {
      const result = setValue(content, end, colourText(input.value, before));
      frame.focus();
      if (result.error) notice(result.error);
      else change(result.content);
    });
    input.addEventListener('blur', () => input.remove());
    input.focus();
    if (typeof input.showPicker === 'function') { try { input.showPicker(); } catch { input.click(); } } else input.click();
  }

  /** Types a node's comment above it. Enter or leaving keeps the text, Esc drops it, no text removes it. */
  function annotate(/** @type {HTMLElement} */ box, /** @type {GraphNode} */ node) {
    // A hidden comment is offered too, so it is not typed over unseen.
    const before = unescape(property(node, 'NodeComment'));
    const field = /** @type {HTMLTextAreaElement} */ (el('gv-field gv-bubble-field', '', 'textarea'));
    field.value = before;
    field.dataset.was = field.value;
    field.maxLength = MAX_COMMENT;
    field.placeholder = 'Comment';
    field.enterKeyHint = 'done';
    field.setAttribute('aria-label', 'Node comment');
    const size = () => {
      const lines = field.value.split('\n');
      field.rows = Math.min(8, lines.length);
      field.cols = Math.min(40, Math.max(16, ...lines.map((l) => l.length + 2)));
    };
    let done = false;
    const finish = (/** @type {boolean} */ keep) => {
      if (done) return;
      done = true;
      const text = field.value;
      field.remove();
      box.classList.remove('gv-noting');
      if (keep && text !== field.dataset.was) change(setComment(content, node.name, text));
      mark();
    };
    field.addEventListener('input', size);
    field.addEventListener('keydown', (event) => {
      // Keys typed here are not the graph's: Delete must not remove nodes.
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return;
      event.preventDefault();
      finish(event.key === 'Enter');
      frame.focus({ preventScroll: true });
    });
    field.addEventListener('paste', (event) => event.stopPropagation());
    field.addEventListener('blur', () => finish(true));
    size();
    box.classList.add('gv-noting');
    box.append(field);
    mark();
    field.focus({ preventScroll: true });
    field.select();
  }

  function commentButton(/** @type {HTMLElement} */ box, /** @type {GraphNode} */ node) {
    const has = property(node, 'bCommentBubbleVisible') === 'True' && property(node, 'NodeComment');
    const item = button('gv-comment-button');
    setIcon(item, 'comment', has ? 'Edit comment' : 'Add comment');
    item.addEventListener('click', () => annotate(box, node));
    return item;
  }

  return {
    buttons: [toggle, create, paste, undo, redo, save],
    /** A right-click on empty space; `at` is where on screen. */
    addAt(/** @type {{ x: number, y: number }} */ at) { if (!create.hidden) choose(at); },
    mark,
    dirty,
    content: () => content,
    change,
    /** Takes over a left press on a pin or node while editing; false leaves it to panning. */
    pointerdown(/** @type {PointerEvent} */ event) {
      if (event.button !== 0 || rigged()) return false;
      // A bool's checkbox ticks with one click, with or without the pencil.
      const check = document.elementFromPoint(event.clientX, event.clientY)?.closest('.gv-check');
      const row = /** @type {HTMLElement | null | undefined} */ (check?.closest('.gv-pin'));
      if (check && row) {
        // The redraw removes what was pressed, so keep the keyboard on the graph for Ctrl+Z.
        event.preventDefault();
        frame.focus();
        change(setValue(content, endOf(row), String(!check.classList.contains('gv-on'))).content);
        return true;
      }
      const swatch = /** @type {HTMLElement | null | undefined} */ (document.elementFromPoint(event.clientX, event.clientY)?.closest('.gv-swatch'));
      const swatchRow = /** @type {HTMLElement | null | undefined} */ (swatch?.closest('.gv-pin'));
      if (swatch && swatchRow) {
        event.preventDefault();
        pick(swatch, endOf(swatchRow));
        return true;
      }
      const value = /** @type {HTMLElement | null | undefined} */ (document.elementFromPoint(event.clientX, event.clientY)?.closest('.gv-typed'));
      const boxRow = /** @type {HTMLElement | null | undefined} */ (value?.closest('.gv-pin'));
      if (value && boxRow) {
        event.preventDefault();
        type(value, endOf(boxRow));
        return true;
      }
      const pins = on ? pinsAt(event.clientX, event.clientY) : null;
      if (pins) {
        if (event.altKey) commit(pins.ends.reduce((result, end) => disconnect(result, end), content));
        else if (!event.shiftKey) wire(event, pins);
        else if (!pending) {
          pending = pins.ends;
          mark();
          notice('Shift+click the other pin to connect. Pan and zoom as you like; Esc cancels.');
        } else if (pending[0].node === pins.ends[0].node && pending[0].pin === pins.ends[0].pin) drop();
        else link(pending, pins.ends);
        return true;
      }
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      let box = hit?.closest('.gv-node');
      // A comment is held by its title; dragging inside it pans.
      if (box?.classList.contains('gv-comment') && !hit?.closest('.gv-title')) box = null;
      const index = graph.boxes().indexOf(/** @type {HTMLElement} */ (box));
      if (index < 0) {
        // A finger on empty space still pans.
        if (event.pointerType !== 'touch') {
          marquee(event);
          return true;
        }
        selected.clear();
        mark();
        return false;
      }
      move(event, index);
      return true;
    },
  };
}
