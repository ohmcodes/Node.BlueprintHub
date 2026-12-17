// Development only (see src/libs/dev-reload.ts): reloads the page when the server's stamp changes.
(() => {
  /** @type {unknown} */
  let seen;
  let typed = false;
  document.addEventListener('input', (event) => { if (event.target instanceof Element && event.target.closest('form')) typed = true; });

  setInterval(async () => {
    if (document.hidden) return;
    /** @type {unknown} */
    let version;
    try {
      ({ version } = await (await fetch('/dev/version')).json());
    } catch {
      return; // restarting
    }
    seen ??= version;
    // Never throws away what someone typed or an unsaved graph.
    if (version !== seen && !typed && !document.querySelector('.gv-save:not([hidden]):not(:disabled)')) location.reload();
  }, 1000);
})();
