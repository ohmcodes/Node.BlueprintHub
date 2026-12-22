// A whole blueprint: the graph list, tabs and breadcrumb around one viewer per graph.
// Text from the paste only ever reaches the page through textContent.
import { joinGraphs, splitGraphs } from './graphs.js';
import { mount } from './main.js';
import { eventNode, localCall, member } from './kinds.js';
import { linkKey, parseNodes } from './parse.js';
import { colourLines, declarationLine } from './cpp.js';
import { designerWidgets } from './catalog.js';
import { designer } from './designer.js';
import { widgetTree } from './widgets.js';
import { button, el } from './ui.js';

/** @typedef {import('./graphs.js').Graph} Graph */
/** @typedef {NonNullable<Parameters<typeof mount>[2]> & { title?: string, onGraph?: (graph: Graph) => void }} Options
 * `start.graph` names the graph to open first; x, y and zoom then apply to that one. */

const SECTIONS = /** @type {const} */ ([['graph', 'Graphs', '▦'], ['widget', 'Designer', '▣'], ['function', 'Functions', 'ƒ'], ['macro', 'Macros', 'M'], ['cpp', 'C++', '{ }']]);
const MAX_LINES = 5000;

function treeList(/** @type {import('./widgets.js').Widget[]} */ widgets, depth = 0) {
  const list = el('', '', 'ul');
  for (const widget of widgets) {
    const item = el('', '', 'li');
    item.append(el('gv-widget-name', widget.name, 'span'), el('gv-widget-class', widget.cls, 'span'));
    if (widget.children.length && depth < 30) item.append(treeList(widget.children, depth + 1));
    list.append(item);
  }
  return list;
}

/** A read-only C++ file. */
function codeView(/** @type {string} */ code, /** @type {string} */ height) {
  const view = el('gv-code', '', 'pre');
  view.style.height = height;
  view.tabIndex = 0;
  const rows = colourLines(code).slice(0, MAX_LINES).map((runs) => {
    const row = el('gv-line');
    for (const [text, style] of runs) {
      const span = document.createElement('span');
      if (style) span.className = `gv-code-${style}`;
      span.textContent = text;
      row.append(span);
    }
    return row;
  });
  view.append(...rows);
  return {
    view,
    refresh() {},
    /** Scrolls the declaration of that name to the middle and marks it. */
    focus(/** @type {string} */ name) {
      const line = [declarationLine(code, name, 'function'), declarationLine(code, name, 'variable')].find((i) => i >= 0);
      const row = line === undefined ? undefined : rows[line];
      if (!row) return;
      view.scrollTop = row.offsetTop - view.clientHeight / 2;
      row.classList.add('gv-found');
      setTimeout(() => row.classList.remove('gv-found'), 1600);
    },
  };
}

export function mountBlueprint(/** @type {string} */ content, /** @type {HTMLElement} */ holder, /** @type {Options} */ options = {}) {
  const graphs = splitGraphs(content);
  const original = joinGraphs(graphs);
  const whole = () => joinGraphs(graphs);
  // One plain graph needs no list around it.
  const single = graphs.length === 1 && graphs[0].kind !== 'widget' && graphs[0].kind !== 'cpp';

  const root = el('gv-bp');
  const side = el('gv-side', '', 'nav');
  side.setAttribute('aria-label', 'Graphs of this blueprint');
  const main = el('gv-main');
  const tabs = el('gv-tabs');
  const crumbs = el('gv-crumbs');
  const back = button('gv-arrow', '←');
  const forward = button('gv-arrow', '→');
  back.setAttribute('aria-label', 'Back');
  forward.setAttribute('aria-label', 'Forward');
  const trail = el('gv-trail', '', 'span');
  crumbs.append(back, forward, trail);
  const panes = el('gv-panes');
  main.append(tabs, crumbs, panes);
  root.append(side, main);
  holder.replaceChildren(single ? panes : root);

  /** @type {Map<number, { pane: HTMLElement, viewer?: { refresh: () => void, focus: (name: string) => void, view?: () => import('./view.js').StartView } }>} */
  const views = new Map();
  const open = /** @type {number[]} */ ([]);
  /** @type {number[]} */
  let history = [];
  let at = -1;
  let shown = -1;
  let start = 0;
  const session = { saved: false };
  // One save stores every graph and the Designer, so one warning covers them all.
  if (options.save) addEventListener('beforeunload', (event) => { if (whole() !== original && !session.saved) event.preventDefault(); });
  const lastKey = `bh-graph ${location.pathname}`;

  /** Opens a graph or file and marks what was asked for in it. */
  const reach = (/** @type {number} */ index, /** @type {string} */ name) => {
    go(index);
    views.get(index)?.viewer?.focus(name);
  };

  /** The C++ file declaring what a node calls or reads: a function, or a variable of this class. */
  const inCode = (/** @type {import('./parse.js').GraphNode} */ node) => {
    const variable = node.cls === 'K2Node_VariableGet' || node.cls === 'K2Node_VariableSet';
    const key = linkKey(node);
    // "call:Parent.Member" for another class, "call:Member" for this one.
    const [, parent, called] = /^call:(?:(\w+)\.)?(\w+)$/.exec(key) ?? [];
    const name = variable ? member(node, 'VariableReference') : called;
    if (!name) return undefined;
    const index = graphs.findIndex((g) => g.kind === 'cpp'
      // A call on another class counts only in a file that names that class.
      && (!parent || new RegExp(`\\b[AUFI]${parent.replace(/_C$/, '')}\\b`).test(g.text))
      && declarationLine(g.text, name, variable ? 'variable' : 'function') >= 0);
    return index < 0 ? undefined : { label: `${name} in ${graphs[index].name}`, go: () => reach(index, name) };
  };

  /** Where a node leads outside its own graph: a function or macro, an event, else C++. */
  const find = (/** @type {import('./parse.js').GraphNode} */ node) => {
    const call = localCall(node);
    if (call) {
      const own = graphs.findIndex((g) => g.kind === call.kind && g.name === call.name);
      if (own >= 0) return { label: call.name, go: () => go(own) };
      const holds = call.kind === 'function'
        ? graphs.findIndex((g) => g.kind === 'graph' && eventNode(parseNodes(g.text), call.name)) : -1;
      if (holds >= 0) return { label: call.name, event: true, go: () => reach(holds, call.name) };
    }
    return inCode(node);
  };

  function build(/** @type {number} */ index, /** @type {HTMLElement} */ pane) {
    const graph = graphs[index];
    if (graph.kind === 'cpp') {
      const code = codeView(graph.text, options.height ?? '');
      pane.append(code.view);
      return code;
    }
    if (graph.kind === 'widget') {
      const tree = el('gv-widgets');
      tree.style.height = options.height ?? '';
      const roots = widgetTree(graph.text);
      const hierarchy = el('');
      const list = () => {
        const now = widgetTree(graph.text);
        hierarchy.replaceChildren(el('gv-widgets-title', 'Hierarchy'), now.length ? treeList(now) : el('', 'No widgets found in this text.'));
      };
      if (roots.length) {
        const target = options.save;
        tree.append(el('gv-widgets-title', 'Designer'), designer(graph.text, {
          onChange: (text) => {
            graph.text = text;
            options.onChange?.(whole());
            options.onGraph?.(graph);
          },
          save: target ? async () => {
            const response = await fetch(target.action, {
              method: 'POST',
              body: new URLSearchParams({ _csrf: target.csrf, content: whole(), base_version: target.base }),
            });
            if (!response.ok) return (await response.json().catch(() => ({}))).error || 'The server did not accept it.';
            session.saved = true;
            location.reload();
            return '';
          } : undefined,
        }));
      }
      list();
      tree.append(hierarchy);
      pane.append(tree);
      return undefined;
    }
    return mount(graph.text, pane, {
      ...options, name: graph.name, session, whole,
      start: index === start ? options.start : undefined,
      changed: () => whole() !== original,
      type: graph.kind === 'graph' ? options.type : graph.kind,
      designed: () => graphs.some((g) => g.kind === 'widget'),
      widgets: () => graphs.filter((g) => g.kind === 'widget').flatMap((g) => designerWidgets(g.text)),
      screen: single ? undefined : root,
      find: single ? undefined : find,
      onChange: (text) => {
        graph.text = text;
        options.onChange?.(whole());
        options.onGraph?.(graph);
      },
    });
  }

  function show(/** @type {number} */ index) {
    shown = index;
    let view = views.get(index);
    const first = !view;
    if (!view) views.set(index, view = { pane: el('gv-pane') });
    for (const [i, other] of views) other.pane.hidden = i !== index;
    if (first) {
      panes.append(view.pane);
      // Built while visible, since the viewer measures its nodes.
      view.viewer = build(index, view.pane);
    } else view.viewer?.refresh();
    if (!open.includes(index)) open.push(index);
    options.onGraph?.(graphs[index]);
    if (!single) {
      try { sessionStorage.setItem(lastKey, graphs[index].name); } catch { /* not kept */ }
      draw();
    }
  }

  function go(/** @type {number} */ index) {
    if (index === shown) return;
    history = [...history.slice(0, at + 1), index];
    at = history.length - 1;
    show(index);
  }

  const entry = (/** @type {number} */ index, /** @type {string} */ cls) => {
    const graph = graphs[index];
    const item = button(cls);
    item.append(el('gv-mark', SECTIONS.find(([kind]) => kind === graph.kind)?.[2], 'span'), el('', graph.name, 'span'));
    if (index === shown) item.setAttribute('aria-current', 'true');
    item.addEventListener('click', () => go(index));
    return item;
  };

  function draw() {
    side.replaceChildren(el('gv-side-title', 'My Blueprint'));
    for (const [kind, title] of SECTIONS) {
      const found = graphs.flatMap((g, i) => (g.kind === kind ? [i] : []));
      if (!found.length) continue;
      side.append(el('gv-section', title), ...found.map((i) => entry(i, 'gv-graph')));
    }
    tabs.replaceChildren(...open.map((index) => {
      const tab = el(index === shown ? 'gv-tab gv-current' : 'gv-tab');
      tab.append(entry(index, 'gv-tab-name'));
      if (open.length > 1) {
        const close = button('gv-tab-close', '×');
        close.setAttribute('aria-label', `Close ${graphs[index].name}`);
        close.addEventListener('click', () => {
          open.splice(open.indexOf(index), 1);
          if (index === shown) go(open[open.length - 1]);
          else draw();
        });
        tab.append(close);
      }
      return tab;
    }));
    trail.replaceChildren(el('', options.title ?? 'Blueprint', 'span'), el('', '›', 'span'), el('gv-here', graphs[shown].name, 'span'));
    back.disabled = at <= 0;
    forward.disabled = at >= history.length - 1;
  }

  back.addEventListener('click', () => { if (at > 0) show(history[--at]); });
  forward.addEventListener('click', () => { if (at < history.length - 1) show(history[++at]); });

  // A view in the address means the same for every reader, so the graph last looked at does not count then.
  if (options.start && Object.keys(options.start).length) {
    const asked = options.start.graph?.toLowerCase();
    start = Math.max(0, graphs.findIndex((g) => g.name.toLowerCase() === asked));
  } else {
    try {
      const last = sessionStorage.getItem(lastKey);
      start = Math.max(0, graphs.findIndex((g) => g.name === last));
    } catch { /* start at the first */ }
  }
  go(start);

  return {
    /** What is on screen now, to build an address from. */
    currentView: () => ({ graph: single ? undefined : graphs[shown].name, ...views.get(shown)?.viewer?.view?.() }),
  };
}
