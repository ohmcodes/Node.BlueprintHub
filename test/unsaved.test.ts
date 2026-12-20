import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { created, post, registered, setup } from './helpers.ts';

const source = readFileSync(new URL('../public/js/unsaved.js', import.meta.url), 'utf8');

const field = (type: string, name: string, value = '') => ({ type, name, value, checked: false });
function form(elements: ReturnType<typeof field>[], over: Record<string, unknown> = {}) {
  const self = {
    method: 'post', elements, classList: { contains: () => false }, hasAttribute: () => false,
    closest: (selector: string): unknown => (selector === 'form' ? self : null), ...over,
  };
  return self;
}

/** The script on a page holding these forms and marked boxes. */
function page(forms: ReturnType<typeof form>[], boxes: object[] = []) {
  const listeners: Record<string, ((event: object) => void)[]> = {};
  const addEventListener = (type: string, run: (event: object) => void) => { (listeners[type] ??= []).push(run); };
  runInNewContext(source, { addEventListener, document: { forms, addEventListener, querySelectorAll: () => boxes } });
  const fire = (type: string, event: object = {}) => { for (const run of listeners[type] ?? []) run(event); };
  fire('DOMContentLoaded');
  const warns = () => {
    let asked = false;
    fire('beforeunload', { preventDefault: () => { asked = true; } });
    return asked;
  };
  return { fire, warns };
}

test('a form warns only once something in it changed', () => {
  const title = field('text', 'title', 'Old');
  const { warns } = page([form([field('hidden', '_csrf', 'x'), title])]);
  assert.equal(warns(), false);
  title.value = 'New';
  assert.ok(warns());
  title.value = 'Old';
  assert.equal(warns(), false);
});

test('sending the form does not warn, a cancelled send and another form still do', () => {
  const title = field('text', 'title');
  const body = field('textarea', 'body');
  const edit = form([title]);
  const comment = form([body]);
  const { fire, warns } = page([edit, comment]);
  title.value = 'New';
  fire('submit', { target: edit, defaultPrevented: true });
  assert.ok(warns());
  fire('submit', { target: edit, defaultPrevented: false });
  assert.equal(warns(), false);
  body.value = 'Nice graph';
  assert.ok(warns());
  body.value = '';
  fire('pageshow');
  assert.ok(warns());
});

test('sign-in forms, search and lone pickers never warn', () => {
  const name = field('text', 'username');
  const q = field('text', 'q');
  const category = field('select-one', 'category_id');
  const { warns } = page([form([name, field('password', 'password')]), form([q], { method: 'get' }), form([category])]);
  name.value = q.value = category.value = 'changed';
  assert.equal(warns(), false);
});

test('a form made later is watched from its first focus, and forgotten when its window closes', () => {
  const forms: ReturnType<typeof form>[] = [];
  const { fire, warns } = page(forms);
  let open = true;
  const mode = field('select-one', 'mode', 'none');
  const settings: ReturnType<typeof form> = form([mode], {
    classList: { contains: (name: string) => name === 'gv-raw-form' },
    closest: (selector: string) => (selector === 'form' ? settings : open ? null : {}),
  });
  forms.push(settings);
  fire('focusin', { target: settings });
  assert.equal(warns(), false);
  mode.value = 'replicated';
  assert.ok(warns());
  open = false;
  assert.equal(warns(), false);
});

test('a marked box warns when its text differs', () => {
  const box = { value: 'raw', dataset: { was: 'raw' }, closest: () => null };
  const { warns } = page([], [box]);
  assert.equal(warns(), false);
  box.value = 'raw, edited';
  assert.ok(warns());
});

test('a page the server sent back unsaved warns at once', async (t) => {
  const { app, close } = await setup();
  t.after(close);
  const ann = await registered(app, 'ann');
  const fresh = await ann.get('/create');
  assert.match(fresh.body, /js\/unsaved\.js/);
  assert.doesNotMatch(fresh.body, /data-unsaved/);
  const refused = await ann.post('/create', post({ title: '' }));
  assert.match(refused.body, /<form[^>]*data-unsaved/);
  const slug = await created(ann);
  assert.doesNotMatch((await ann.get(`/blueprint/${slug}/edit`)).body, /data-unsaved/);
  assert.ok(page([form([], { hasAttribute: () => true, elements: [field('text', 'title')] })]).warns());
});

test('a chosen file counts as unsaved work', () => {
  const picker = Object.assign(field('file', 'image'), { files: [] as { name: string; size: number }[] });
  const { warns } = page([form([field('text', 'title'), picker])]);
  assert.equal(warns(), false);
  picker.files = [{ name: 'shot.png', size: 9 }];
  assert.ok(warns());
  picker.files = [];
  assert.equal(warns(), false);
});
