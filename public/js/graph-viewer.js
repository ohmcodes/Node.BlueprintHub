// Joins the page to the graph viewer: height, copy button and settings from the page's attributes.
(() => {
  const source = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('graph-source'));
  const holder = document.getElementById('graph');
  if (!source || !holder) return;

  const MIN = 300;
  const MAX = 2000;
  const clamp = (/** @type {number} */ h) => Math.min(MAX, Math.max(MIN, Math.round(h)));
  // An embed fills its frame, and may not be allowed to use storage inside another site.
  const embedded = holder.hasAttribute('data-embed');
  let height = embedded
    ? Math.max(200, window.innerHeight - (source.value.startsWith('#graph ') ? 100 : 40))
    : clamp(Number(localStorage.getItem('bh-graph-height')) || Number(holder.dataset.height) || 600);

  const setHeight = (/** @type {number} */ value) => {
    height = clamp(value);
    for (const view of /** @type {NodeListOf<HTMLElement>} */ (holder.querySelectorAll('.gv, .gv-widgets, .gv-code'))) view.style.height = `${height}px`;
    localStorage.setItem('bh-graph-height', String(height));
  };

  // The graph on screen. Copy nodes takes this one, since Unreal pastes into one graph at a time.
  let shown = source.value;
  let copyLabel = 'Copy nodes';
  const copy = document.getElementById('copy-graph');
  const hint = document.getElementById('copy-hint');

  import('/static/js/viewer/blueprint.js')
    .then((viewer) => viewer.mountBlueprint(source.value, holder, { height: `${height}px`, title: holder.dataset.title,
      replicated: holder.dataset.replicated, repnotify: holder.dataset.repnotify, type: holder.dataset.type,
      links: JSON.parse(holder.dataset.links || '{}'),
      defaults: JSON.parse(holder.dataset.defaults || '{}'),
      edit: holder.dataset.edit ? { action: holder.dataset.edit, csrf: holder.dataset.csrf ?? '' } : undefined,
      save: holder.dataset.base ? { action: holder.dataset.save ?? '', csrf: holder.dataset.csrf ?? '', base: holder.dataset.base } : undefined,
      // The raw text card shows the blueprint as it is being edited.
      onChange: (/** @type {string} */ text) => {
        source.value = text;
        const card = /** @type {HTMLTextAreaElement | null} */ (document.querySelector('.raw-text textarea'));
        if (card) card.value = text;
      },
      onGraph: (/** @type {{ text: string, kind: string, name: string }} */ graph) => {
        shown = graph.text;
        if (copy) copy.textContent = copyLabel = graph.kind === 'cpp' ? 'Copy code' : 'Copy nodes';
        if (!hint) return;
        if (graph.kind === 'cpp') {
          hint.textContent = `${graph.name}, as the author posted it.`;
          return;
        }
        hint.textContent = graph.kind === 'widget' ? 'Then press Ctrl+V on the Hierarchy in the Widget Blueprint Designer.'
          : `Then press Ctrl+V in the Unreal graph editor${source.value.startsWith('#graph ') ? `, in ${graph.name}` : ''}.`;
      } }))
    .catch((error) => {
      console.error(error);
      holder.textContent = 'This graph could not be drawn. You can still copy the nodes.';
    });

  // No browser menu over the graph, so a right-drag pans like in the editor.
  holder.addEventListener('contextmenu', (event) => {
    if (!(event.target instanceof Element && event.target.closest('dialog'))) event.preventDefault();
  });

  const handle = document.getElementById('graph-resize');
  handle?.addEventListener('pointerdown', (event) => {
    const startY = event.clientY;
    const startHeight = height;
    handle.setPointerCapture(event.pointerId);
    const move = (/** @type {PointerEvent} */ e) => setHeight(startHeight + e.clientY - startY);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
  });
  handle?.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -40, ArrowDown: 40 }[event.key];
    if (!step) return;
    event.preventDefault();
    setHeight(height + step);
  });

  document.addEventListener('fullscreenchange', () => {
    const full = document.fullscreenElement;
    for (const view of /** @type {NodeListOf<HTMLElement>} */ (holder.querySelectorAll('.gv, .gv-widgets, .gv-code'))) view.style.height = full ? '' : `${height}px`;
  });

  copy?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shown);
    } catch {
      // Clipboard API needs HTTPS or localhost.
      const box = document.body.appendChild(document.createElement('textarea'));
      box.value = shown;
      box.select();
      document.execCommand('copy');
      box.remove();
    }
    if (!copy) return;
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = copyLabel; }, 1500);
  });
})();
