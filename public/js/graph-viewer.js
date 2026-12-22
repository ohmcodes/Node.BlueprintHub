// Joins the page to the graph viewer: height, copy button and settings from the page's attributes.
(() => {
  const source = document.getElementById('graph-source');
  const holder = document.getElementById('graph');
  if (!source || !holder) return;

  // An embed fills its frame, and may not be allowed to use storage inside another site.
  const embedded = holder.hasAttribute('data-embed');
  let height = embedded ? Math.max(200, window.innerHeight - (source.value.startsWith('#graph ') ? 100 : 40)) : 0;
  const views = () => holder.querySelectorAll('.gv, .gv-widgets, .gv-code');

  // The graph on screen. Copy nodes takes this one, since Unreal pastes into one graph at a time.
  let shown = source.value;
  let copyLabel = 'Copy nodes';
  const copy = document.getElementById('copy-graph');
  const hint = document.getElementById('copy-hint');

  Promise.all([import('/static/js/viewer/blueprint.js'), import('/static/js/viewer/height.js')])
    .then(([viewer, sizes]) => {
      if (!embedded) height = sizes.savedHeight(Number(holder.dataset.height) || 600);
      const handle = document.getElementById('graph-resize');
      if (handle) {
        sizes.resizeBar(handle, () => height, (value) => {
          height = sizes.keepHeight(value);
          for (const view of views()) view.style.height = `${height}px`;
        });
      }
      viewer.mountBlueprint(source.value, holder, { height: `${height}px`, title: holder.dataset.title,
      replicated: holder.dataset.replicated, repnotify: holder.dataset.repnotify, type: holder.dataset.type,
      links: JSON.parse(holder.dataset.links || '{}'),
      defaults: JSON.parse(holder.dataset.defaults || '{}'),
      edit: holder.dataset.edit ? { action: holder.dataset.edit, csrf: holder.dataset.csrf } : undefined,
      save: holder.dataset.base ? { action: holder.dataset.save, csrf: holder.dataset.csrf, base: holder.dataset.base } : undefined,
      // The raw text card shows the blueprint as it is being edited.
      onChange: (text) => {
        source.value = text;
        const card = document.querySelector('.raw-text textarea');
        if (card) card.value = text;
      },
      onGraph: (graph) => {
        shown = graph.text;
        if (copy) copy.textContent = copyLabel = graph.kind === 'cpp' ? 'Copy code' : 'Copy nodes';
        if (!hint) return;
        if (graph.kind === 'cpp') {
          hint.textContent = `${graph.name}, as the author posted it.`;
          return;
        }
        hint.textContent = graph.kind === 'widget' ? 'Then press Ctrl+V on the Hierarchy in the Widget Blueprint Designer.'
          : `Then press Ctrl+V in the Unreal graph editor${source.value.startsWith('#graph ') ? `, in ${graph.name}` : ''}.`;
      } });
    })
    .catch((error) => {
      console.error(error);
      holder.textContent = 'This graph could not be drawn. You can still copy the nodes.';
    });

  // No browser menu over the graph, so a right-drag pans like in the editor.
  holder.addEventListener('contextmenu', (event) => {
    if (!event.target.closest('dialog')) event.preventDefault();
  });

  document.addEventListener('fullscreenchange', () => {
    const full = document.fullscreenElement;
    for (const view of views()) view.style.height = full ? '' : `${height}px`;
  });

  // Tells the server a copy button was used; it decides whether that counts.
  async function count() {
    const { count: url, csrf } = copy.dataset;
    try {
      const response = await fetch(url, { method: 'POST', keepalive: true, body: csrf ? new URLSearchParams({ _csrf: csrf }) : undefined });
      const total = document.getElementById('copy-count');
      if (total && response.ok) total.textContent = (await response.json()).copies;
    } catch { /* the copy itself worked */ }
  }
  // The Copy node button in a node's popup.
  holder.addEventListener('click', (event) => { if (event.target.closest('.gv-copy-node')) count(); });

  copy.addEventListener('click', async () => {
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
    count();
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = copyLabel; }, 1500);
  });
})();
