// Asks before a refresh or a closed tab throws away typed work. The browser words the question itself.
// Graph and Designer changes on a blueprint page are watched in viewer/blueprint.js.
(() => {
  const TYPED = ['textarea', 'text', 'email', 'url'];
  // What each form held before anyone touched it.
  const before = new WeakMap();
  let submitted = null;

  const fields = (form) => [...form.elements];
  const held = (f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked
    // A chosen file is work too; its name and size say which.
    : f.type === 'file' ? [...f.files ?? []].map((file) => [file.name, file.size]) : f.value);
  const snapshot = (form) => JSON.stringify(fields(form).filter((f) => f.name).map((f) => [f.name, held(f)]));
  // Editing forms only: not sign-in forms, and not a lone picker such as the star category.
  const editing = (form) => form.method === 'post'
    && !fields(form).some((f) => f.type === 'password' || f.autocomplete === 'one-time-code')
    && (form.classList.contains('gv-raw-form') || fields(form).some((f) => f.name && TYPED.includes(f.type)));
  const remember = (form) => { if (!before.has(form) && editing(form)) before.set(form, snapshot(form)); };
  const all = () => { for (const form of document.forms) remember(form); };
  // What sits in a closed window is already given up.
  const shown = (item) => !item.closest('dialog:not([open])');

  const unsaved = () => [...document.forms].some((form) => form !== submitted && editing(form) && shown(form)
      // data-unsaved: the server sent the page back without saving it.
      && (form.hasAttribute('data-unsaved') || (before.has(form) && before.get(form) !== snapshot(form))))
    // A box outside any form that says what it held, such as a node's raw text.
    || [...document.querySelectorAll('[data-was]')].some((box) => shown(box) && box.value !== box.dataset.was);

  // After the module scripts, which fill in the graph boxes.
  document.addEventListener('DOMContentLoaded', all);
  // And for a form made later: before its first change.
  for (const type of ['focusin', 'pointerdown']) {
    document.addEventListener(type, (event) => { const form = event.target.closest?.('form'); if (form) remember(form); }, true);
  }
  // Runs after the form's own listeners, so a submit they cancelled does not count.
  addEventListener('submit', (event) => { if (!event.defaultPrevented) submitted = event.target; });
  // Back from the next page with this one kept in memory.
  addEventListener('pageshow', () => { submitted = null; });
  addEventListener('beforeunload', (event) => { if (unsaved()) { event.preventDefault(); event.returnValue = ''; } });
})();
