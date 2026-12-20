(() => {
  const theme = window.bhTheme;
  document.getElementById('mode-toggle')?.addEventListener('click', () => {
    theme.set({ mode: theme.get().mode === 'dark' ? 'light' : 'dark' });
    const select = document.getElementById('theme-mode');
    if (select) select.value = theme.get().mode;
  });

  for (const [id, key] of [['accent-pick', 'accent'], ['theme-accent', 'accent'], ['theme-mode', 'mode'], ['theme-icon', 'icon']]) {
    const input = document.getElementById(id);
    if (!input) continue;
    input.value = theme.get()[key];
    input.addEventListener('input', () => theme.set({ [key]: input.value }));
  }

  // Small screens start with cards and page sections folded, so there is less to scroll.
  const small = matchMedia('(max-width: 600px)').matches;
  document.querySelectorAll('.card-toggle').forEach((button) => {
    const card = button.closest('.card');
    const set = (open) => {
      card.classList.toggle('collapsed', !open);
      button.setAttribute('aria-expanded', String(open));
    };
    button.hidden = false;
    button.addEventListener('click', () => set(card.classList.contains('collapsed')));
    set(!small);
  });
  // A link or form that leads to a section (#comments) opens it.
  const reveal = () => {
    const target = document.getElementById(location.hash.slice(1));
    const fold = target?.closest('details');
    if (fold) { fold.open = true; target.scrollIntoView(); }
  };
  if (small) document.querySelectorAll('details.fold').forEach((fold) => { if (fold.id !== 'report') fold.open = false; });
  addEventListener('hashchange', reveal);
  reveal();

  // Puts an image's Markdown into the description where the cursor is.
  const insert = (text) => {
    const field = document.querySelector('textarea[name="description"]');
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    field.focus();
  };
  document.querySelectorAll('[data-insert]').forEach((button) => button.addEventListener('click', () => insert(button.dataset.insert)));

  // Images chosen for a new blueprint. They have no address yet, so Insert writes image:1, image:2...
  // and the server swaps in the real one when it saves.
  const picker = document.querySelector('input[data-images]');
  if (picker) {
    const gallery = document.querySelector('[data-chosen]');
    const show = () => {
      const files = [...picker.files];
      const problem = files.length > Number(picker.dataset.max) ? `Choose ${picker.dataset.max} images at most.`
        : files.some((file) => file.size > Number(picker.dataset.bytes)) ? 'Each image must be 1 MB or less.' : '';
      picker.setCustomValidity(problem);
      if (problem) picker.reportValidity();
      gallery.querySelectorAll('img').forEach((image) => URL.revokeObjectURL(image.src));
      gallery.replaceChildren(...(problem ? [] : files).map((file, i) => {
        const figure = document.createElement('figure');
        const image = document.createElement('img');
        image.src = URL.createObjectURL(file);
        image.alt = file.name;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn ghost small';
        button.textContent = 'Insert';
        button.addEventListener('click', () => insert(`![screenshot](image:${i + 1})`));
        figure.append(image, button);
        return figure;
      }));
    };
    picker.addEventListener('change', show);
    // A browser that goes back to the page may keep the chosen files.
    show();
  }

  document.querySelectorAll('[data-select]').forEach((field) => field.addEventListener('focus', () => field.select()));

  // A second click confirms. Not confirm(): some embedded browsers answer it "Cancel" without showing it.
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    const button = form.querySelector('button');
    const label = button.textContent;
    let timer;
    const disarm = () => { delete form.dataset.armed; button.textContent = label; };
    form.addEventListener('submit', (event) => {
      if (form.dataset.armed) return;
      event.preventDefault();
      form.dataset.armed = '1';
      button.textContent = `${form.dataset.confirm} Click again`;
      clearTimeout(timer);
      timer = setTimeout(disarm, 5000);
    });
  });
})();
