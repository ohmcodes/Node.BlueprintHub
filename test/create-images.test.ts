import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { client, post, registered, setup, type App, type Client } from './helpers.ts';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

/** Sends the create form the way a browser does, with files under `image`. */
async function send(app: App, who: Client, files: Buffer[], over: Record<string, string> = {}, csrf?: string) {
  const page = await who.get('/create');
  const form = new FormData();
  form.set('_csrf', csrf ?? /name="csrf" content="([^"]+)"/.exec(page.body)![1]);
  for (const [name, value] of Object.entries(post(over))) form.set(name, value);
  // A file box left empty sends one nameless, empty part.
  if (!files.length) form.append('image', new Blob([]), '');
  files.forEach((data, i) => form.append('image', new Blob([new Uint8Array(data)]), `shot${i}.png`));
  const encoded = new Response(form);
  return app.inject({
    method: 'POST', url: '/create', cookies: who.jar,
    headers: { 'content-type': encoded.headers.get('content-type')! },
    payload: Buffer.from(await encoded.arrayBuffer()),
  });
}

test('images chosen while creating are saved with the blueprint', async (t) => {
  const { app, db, config, close } = await setup();
  t.after(close);
  const ann = await registered(app, 'ann');
  assert.match((await ann.get('/create')).body, /enctype="multipart\/form-data"[\s\S]*type="file" name="image"/);

  const res = await send(app, ann, [png, jpg], { description: 'Second: ![screenshot](image:2) and ![none](image:3)' });
  assert.equal(res.statusCode, 303, res.body);
  const url = String(res.headers.location);
  const images = await db.all<{ id: number }>('SELECT id FROM images ORDER BY id');
  assert.equal(images.length, 2);
  assert.deepEqual((await ann.get(`${url}/images/${images[0].id}`)).rawPayload, png);
  assert.equal((await ann.get(`${url}/images/${images[1].id}`)).headers['content-type'], 'image/jpeg');
  const { description } = (await db.get<{ description: string }>('SELECT description FROM blueprints'))!;
  assert.equal(description, `Second: ![screenshot](${url}/images/${images[1].id}) and ![none](image:3)`);
  assert.equal(readdirSync(config.mediaDir).length, 2);

  assert.equal((await send(app, ann, [])).statusCode, 303);
  assert.equal(readdirSync(config.mediaDir).length, 2);
});

test('a refused save leaves no blueprint and no files', async (t) => {
  const { app, db, config, close } = await setup();
  t.after(close);
  const ann = await registered(app, 'ann');
  const refused = async (files: Buffer[], over: Record<string, string>, message: RegExp) => {
    const res = await send(app, ann, files, over);
    assert.ok(res.statusCode >= 400, `${res.statusCode}`);
    assert.match(res.body, message);
    return res;
  };

  const kept = await refused([png], { title: '', description: 'keep me' }, /Title must be/);
  assert.match(kept.body, /keep me[\s\S]*Choose your images again|Choose your images again[\s\S]*keep me/);
  await refused([png, Buffer.from('\0\0\0\x18ftypmp42')], {}, /PNG, JPEG or WebP/);
  await refused([Buffer.concat([png, Buffer.alloc(1_000_000)])], {}, /up to 1 MB/);
  await refused(Array(6).fill(png), {}, /can have 5 images/);
  // Passes the form checks, then fails inside the save.
  await refused([png], { project_id: '999' }, /Unknown project/);
  assert.equal((await send(app, ann, [png], {}, 'wrong')).statusCode, 403);

  assert.deepEqual(readdirSync(config.mediaDir), []);
  assert.equal((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM blueprints'))!.n, 0);
});

test('guests get no file box and cannot upload', async (t) => {
  const { app, config, close } = await setup();
  t.after(close);
  const guest = client(app);
  await guest.post('/guest');
  const page = (await guest.get('/create')).body;
  assert.doesNotMatch(page, /type="file"|multipart/);
  assert.match(page, /Guests cannot upload images/);
  const res = await send(app, guest, [png]);
  assert.equal(res.statusCode, 403);
  assert.deepEqual(readdirSync(config.mediaDir), []);
});
