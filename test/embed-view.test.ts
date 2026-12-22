import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readView, viewQuery } from '../public/js/viewer/view.js';
import { created, registered, setup } from './helpers.ts';

test('view parameters are validated and clamped', () => {
  assert.deepEqual(readView({ graph: 'Open Door', x: '400', y: '-12.5', zoom: '0.75' }), { graph: 'Open Door', x: 400, y: -12.5, zoom: 0.75 });
  assert.deepEqual(readView({ x: '1e12', y: '-1e12', zoom: '50' }), { x: 1_000_000, y: -1_000_000, zoom: 2 });
  assert.deepEqual(readView({ zoom: '0' }), { zoom: 0.1 });
  assert.deepEqual(readView({ graph: '', x: '', y: 'abc', zoom: 'Infinity' }), {});
  assert.deepEqual(readView({ graph: ['a', 'b'], x: ['1', '2'] }), {});
  assert.deepEqual(readView({}), {});
});

test('a view written into an address is read back', () => {
  const query = viewQuery({ graph: 'A & "B"', x: 10.4, y: -3.6, zoom: 0.123456 });
  assert.deepEqual(readView(Object.fromEntries(new URLSearchParams(query))), { graph: 'A & "B"', x: 10, y: -4, zoom: 0.123 });
  assert.equal(viewQuery({}), '');
});

test('the embed page passes on only what is valid', async () => {
  const { app, close } = await setup();
  const c = await registered(app, 'viewer');
  const slug = await created(c);
  assert.match((await c.get(`/embed/${slug}`)).body, /data-start="\{\}"/);
  const body = (await c.get(`/embed/${slug}?x=5&zoom=9&y=%22%3E&graph=%22%3E%3Cb%3E`)).body;
  assert.match(body, /data-start="\{&quot;graph&quot;:&quot;\\&quot;&gt;&lt;b&gt;&quot;,&quot;x&quot;:5,&quot;zoom&quot;:2\}"/);
  assert.match((await c.get(`/blueprint/${slug}`)).body, /id="embed-view"/);
  await close();
});
