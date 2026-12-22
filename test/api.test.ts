import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { keyActor } from '../src/functions/api-keys.ts';
import { openApi } from '../src/routes/openapi.ts';
import { created, graph, registered, setup, type App, type Client as Browser } from './helpers.ts';

/** Makes a key through the Settings form, as a person would. */
async function newKey(browser: Browser, write = true) {
  const res = await browser.post('/portal/api-keys', { name: 'test', ...(write && { can_write: '1' }) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  return /bph_[A-Za-z0-9_-]{20,}/.exec(res.body)![0];
}

const call = (app: App, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, key?: string, payload?: object) =>
  app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });

const input = { title: 'From a script', content: graph, ue_version: '5.9' };
/** Only the first bytes decide the type, so this passes as a PNG. */
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

test('a key is shown once, stored hashed, and can be revoked', async () => {
  const { app, db, close } = await setup();
  const ann = await registered(app, 'ann');
  const key = await newKey(ann);
  assert.ok(!(await ann.get('/portal/settings')).body.includes(key));
  const row = (await db.get('SELECT * FROM api_keys'))!;
  assert.ok(!JSON.stringify(row).includes(key));
  assert.equal((await call(app, 'GET', '/api/v1/me/blueprints', key)).statusCode, 200);

  const other = await registered(app, 'bob');
  assert.equal((await other.post(`/portal/api-keys/${row.id}/delete`)).statusCode, 404);
  assert.equal((await ann.post(`/portal/api-keys/${row.id}/delete`)).statusCode, 303);
  const after = await call(app, 'GET', '/api/v1/me/blueprints', key);
  assert.equal(after.statusCode, 401);
  assert.equal(after.headers['www-authenticate'], 'Bearer');
  await close();
});

test('the API creates, reads, changes and deletes', async () => {
  const { app, close } = await setup();
  const key = await newKey(await registered(app, 'ann'));

  const made = await call(app, 'POST', '/api/v1/blueprints', key, { ...input, tags: ['doors', 'ai'] });
  assert.equal(made.statusCode, 201, made.body);
  const bp = made.json();
  assert.equal(bp.visibility, 'private');
  assert.deepEqual(bp.tags.sort(), ['ai', 'doors']);
  assert.equal(bp.content, graph);
  const url = `/api/v1/blueprints/${bp.slug}`;

  // A signed-out caller and another account cannot tell a private one exists.
  assert.equal((await call(app, 'GET', url)).statusCode, 404);
  const bob = await newKey(await registered(app, 'bob'));
  assert.equal((await call(app, 'GET', url, bob)).statusCode, 404);
  assert.equal((await call(app, 'PATCH', url, bob, { base_version: 1, title: 'Mine' })).statusCode, 404);
  assert.equal((await call(app, 'DELETE', url, bob)).statusCode, 404);

  assert.equal((await call(app, 'PATCH', url, key, { title: 'No base' })).statusCode, 400);
  const renamed = await call(app, 'PATCH', url, key, { base_version: 1, title: 'Renamed', visibility: 'public' });
  assert.equal(renamed.statusCode, 200, renamed.body);
  assert.equal(renamed.json().title, 'Renamed');
  assert.equal(renamed.json().content, graph);
  assert.equal(renamed.json().version, 1);
  assert.deepEqual(renamed.json().tags.sort(), ['ai', 'doors']);

  const edited = graph.replace(/NodePosX=-?\d+/, 'NodePosX=4096');
  assert.equal((await call(app, 'PATCH', url, key, { base_version: 1, content: edited })).json().version, 2);
  const stale = await call(app, 'PATCH', url, key, { base_version: 1, content: graph });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().current_version, 2);
  assert.match(stale.json().error, /base_version/);
  assert.equal((await call(app, 'GET', `${url}?version=1`)).json().content, graph);
  assert.equal((await call(app, 'GET', `${url}/versions`)).json().versions.length, 2);

  assert.equal((await call(app, 'GET', '/api/v1/blueprints?q=renamed')).json().results[0].slug, bp.slug);
  assert.equal((await call(app, 'PUT', `${url}/star`, bob)).statusCode, 200);
  assert.equal((await call(app, 'GET', url)).json().stars, 1);
  const fork = await call(app, 'POST', `${url}/fork`, bob);
  assert.equal(fork.statusCode, 201, fork.body);
  assert.equal(fork.json().author, 'bob');

  assert.equal((await call(app, 'DELETE', url, key)).statusCode, 204);
  assert.equal((await call(app, 'GET', url, key)).statusCode, 404);
  await close();
});

test('the API refuses what the key or the input does not allow', async () => {
  const { app, close } = await setup();
  const ann = await registered(app, 'ann');
  const reading = await newKey(ann, false);
  const key = await newKey(ann);

  assert.equal((await call(app, 'POST', '/api/v1/blueprints', undefined, input)).statusCode, 401);
  assert.equal((await call(app, 'POST', '/api/v1/blueprints', reading, input)).statusCode, 403);
  assert.equal((await call(app, 'GET', '/api/v1/blueprints', 'bph_wrong')).statusCode, 401);
  assert.equal((await call(app, 'POST', '/api/v1/blueprints', key, { ...input, title: { a: 1 } })).statusCode, 400);
  const secret = await call(app, 'POST', '/api/v1/blueprints', key, { ...input, description: 'key sk-ant-api03-' + 'a'.repeat(40) });
  assert.equal(secret.statusCode, 422, secret.body);
  assert.match(secret.json().error, /confirm_secrets/);
  const missing = await call(app, 'GET', '/api/v1/nothing');
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.json(), { error: 'Not found' });

  // A signed-in browser gets no access from its cookie alone, so another site cannot act through it.
  const cookie = await app.inject({ method: 'POST', url: '/api/v1/blueprints', cookies: ann.jar, payload: input });
  assert.equal(cookie.statusCode, 401);
  // Guests have no keys.
  const { client } = await import('./helpers.ts');
  const guest = client(app);
  await guest.post('/guest');
  assert.equal((await guest.post('/portal/api-keys', { name: 'x' })).statusCode, 403);
  await close();
});

test('a key never carries maintainer powers, and stops when its owner is banned', async () => {
  const { app, db, close } = await setup();
  const key = await newKey(await registered(app, 'ann'));
  await db.run("UPDATE users SET role='admin', totp_secret='x' WHERE username='ann'");
  assert.equal((await keyActor(db, `Bearer ${key}`)).user!.role, 'user');
  await db.run("UPDATE users SET banned_at=1 WHERE username='ann'");
  assert.equal((await call(app, 'GET', '/api/v1/me/blueprints', key)).statusCode, 401);
  await close();
});

test('images are uploaded, listed and removed under the same rules as the web', async () => {
  const { app, config, db, close } = await setup();
  const ann = await registered(app, 'ann');
  const [key, reading] = [await newKey(ann), await newKey(ann, false)];
  const bob = await newKey(await registered(app, 'bob'));
  const slug = (await call(app, 'POST', '/api/v1/blueprints', key, input)).json().slug;
  const url = `/api/v1/blueprints/${slug}/images`;
  const data = png.toString('base64');

  // Private: others cannot tell it exists.
  assert.equal((await call(app, 'GET', url, bob)).statusCode, 404);
  assert.equal((await call(app, 'POST', url, bob, { data })).statusCode, 404);
  assert.equal((await call(app, 'POST', url, reading, { data })).statusCode, 403);
  assert.equal((await call(app, 'POST', url, undefined, { data })).statusCode, 401);

  for (const bad of [{}, { data: 'not base64!' }, { data: Buffer.from('<svg/>').toString('base64') }]) {
    assert.equal((await call(app, 'POST', url, key, bad)).statusCode, 400);
  }
  const large = Buffer.concat([png, Buffer.alloc(1_000_000)]).toString('base64');
  assert.match((await call(app, 'POST', url, key, { data: large })).json().error, /up to 1 MB/);

  const made = await call(app, 'POST', url, key, { data: `data:image/png;base64,${data}` });
  assert.equal(made.statusCode, 201, made.body);
  const [image] = made.json().images;
  assert.equal(image.url, `${config.baseUrl}/blueprint/${slug}/images/${image.id}`);
  assert.equal((await ann.get(`/blueprint/${slug}/images/${image.id}`)).statusCode, 200);

  // Sent together, still no more than five.
  const more = await Promise.all(Array.from({ length: 6 }, () => call(app, 'POST', url, key, { data })));
  assert.deepEqual(more.map((r) => r.statusCode).sort(), [201, 201, 201, 201, 400, 400]);
  assert.equal((await call(app, 'GET', url, reading)).json().images.length, 5);
  assert.equal(readdirSync(config.mediaDir).length, 5);

  // Public: anyone lists, only an editor changes.
  await call(app, 'PATCH', `/api/v1/blueprints/${slug}`, key, { base_version: 1, visibility: 'public' });
  assert.equal((await call(app, 'GET', url)).json().images.length, 5);
  assert.equal((await call(app, 'DELETE', `${url}/${image.id}`, bob)).statusCode, 403);
  assert.equal((await call(app, 'DELETE', `${url}/${image.id}`, reading)).statusCode, 403);
  assert.equal((await call(app, 'DELETE', `${url}/${image.id}`, key)).statusCode, 204);
  assert.equal((await call(app, 'DELETE', `${url}/${image.id}`, key)).statusCode, 404);
  assert.equal(readdirSync(config.mediaDir).length, 4);

  // A collaborator may, as on the web.
  const { id } = (await db.get<{ id: number }>('SELECT id FROM blueprints WHERE slug=?', slug))!;
  await db.run("INSERT INTO collaborators (blueprint_id, user_id, created_at) SELECT ?, id, 1 FROM users WHERE username='bob'", id);
  assert.equal((await call(app, 'POST', url, bob, { data })).statusCode, 201);
  await close();
});

test('changes are limited per account, not per key', async () => {
  const { app, close } = await setup({ RATE_LIMIT: 'on' });
  const ann = await registered(app, 'ann');
  const [one, two] = [await newKey(ann), await newKey(ann)];
  const slug = await created(ann);
  for (let i = 0; i < 30; i++) {
    assert.equal((await call(app, 'PUT', `/api/v1/blueprints/${slug}/star`, i % 2 ? one : two)).statusCode, 200);
  }
  assert.equal((await call(app, 'PUT', `/api/v1/blueprints/${slug}/star`, two)).statusCode, 429);
  const upload = await call(app, 'POST', `/api/v1/blueprints/${slug}/images`, one, { data: png.toString('base64') });
  assert.equal(upload.statusCode, 429);
  assert.equal((await call(app, 'GET', `/api/v1/blueprints/${slug}`, two)).statusCode, 200);
  await close();
});

test('the description lists every route that exists', async () => {
  const { app, config, close } = await setup();
  for (const [path, methods] of Object.entries(openApi(config).paths)) {
    for (const method of Object.keys(methods)) {
      assert.ok(app.hasRoute({ method: method.toUpperCase() as 'GET', url: path.replace(/\{(\w+)\}/g, ':$1') }), `${method} ${path}`);
    }
  }
  assert.equal((await call(app, 'GET', '/api/openapi.json')).json().openapi, '3.1.0');
  assert.match((await call(app, 'GET', '/api')).body, /claude mcp add/);
  await close();
});

test('an MCP client can use the tools its key allows', async () => {
  const { app, close } = await setup();
  const ann = await registered(app, 'ann');
  const [key, reading] = [await newKey(ann), await newKey(ann, false)];
  const address = await app.listen({ port: 0, host: '127.0.0.1' });

  async function connect(bearer?: string, options = {}) {
    const client = new Client({ name: 'test', version: '1' }, options);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`), {
      requestInit: { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} },
    }));
    return client;
  }
  const names = async (client: Client) => (await client.listTools()).tools.map((t) => t.name);
  const run = async (client: Client, name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as { text: string }[];
    return { error: !!result.isError, text: first.text };
  };

  // Both the older handshake and the newer protocol.
  for (const options of [{}, { versionNegotiation: { mode: 'auto' } }]) {
    const anonymous = await connect(undefined, options);
    assert.deepEqual(await names(anonymous), ['search_blueprints', 'get_blueprint', 'list_images']);
    await anonymous.close();

    const reader = await connect(reading, options);
    assert.equal((await names(reader)).includes('create_blueprint'), false);
    assert.equal((await names(reader)).includes('add_image'), false);
    await reader.close();

    const writer = await connect(key, options);
    assert.equal(writer.getProtocolEra(), options.versionNegotiation ? 'modern' : 'legacy');
    assert.ok((await names(writer)).includes('delete_blueprint'));
    const video = 'https://example.com/clip';
    const made = await run(writer, 'create_blueprint', { ...input, visibility: 'public', video_url: video, expiration: '1d' });
    assert.equal(made.error, false, made.text);
    const bp = JSON.parse(made.text);
    assert.equal(bp.video_url, video);
    const saved = await run(writer, 'update_blueprint', { slug: bp.slug, base_version: 1, title: 'By MCP' });
    assert.equal(JSON.parse(saved.text).title, 'By MCP');
    assert.match((await run(writer, 'search_blueprints', { q: 'MCP' })).text, new RegExp(bp.slug));
    const added = await run(writer, 'add_image', { slug: bp.slug, data: png.toString('base64') });
    assert.equal(added.error, false, added.text);
    const [image] = JSON.parse(added.text).images;
    assert.equal((await run(writer, 'remove_image', { slug: bp.slug, id: image.id })).error, false);
    assert.deepEqual(JSON.parse((await run(writer, 'list_images', { slug: bp.slug })).text), { images: [] });
    assert.equal((await run(writer, 'delete_blueprint', { slug: bp.slug })).error, false);
    const gone = await run(writer, 'get_blueprint', { slug: bp.slug });
    assert.deepEqual(gone, { error: true, text: 'Not found' });
    await writer.close();
  }

  await assert.rejects(connect('bph_wrong'));
  const foreign = await app.inject({ method: 'POST', url: '/mcp', headers: { origin: 'https://evil.example' }, payload: {} });
  assert.equal(foreign.statusCode, 403);
  await close();
});
