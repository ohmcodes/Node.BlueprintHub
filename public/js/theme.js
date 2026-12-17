// Loaded in <head> so the page never flashes the wrong theme.
(() => {
  const root = document.documentElement;
  const signedIn = root.hasAttribute('data-server-theme');
  const saved = JSON.parse(localStorage.getItem('bh-theme') || '{}');
  const theme = signedIn
    ? { mode: root.dataset.theme, accent: root.dataset.accent, icon: root.dataset.icon }
    : { mode: 'dark', accent: '#22d3ee', icon: 'accent', ...saved };

  function apply() {
    root.dataset.theme = theme.mode;
    root.dataset.icon = theme.icon;
    root.style.setProperty('--accent', theme.accent);
    localStorage.setItem('bh-theme', JSON.stringify(theme));
  }

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  window.bhTheme = {
    get: () => ({ ...theme }),
    /** @param {Partial<BhTheme>} change */
    set(change) {
      Object.assign(theme, change);
      apply();
      if (!signedIn) return;
      // The colour picker fires continuously; save once it settles.
      clearTimeout(timer);
      timer = setTimeout(() => fetch('/portal/theme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...theme, _csrf: document.querySelector('meta[name=csrf]')?.getAttribute('content') ?? '' }),
      }), 400);
    },
  };
  apply();
})();
