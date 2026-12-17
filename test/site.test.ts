import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { client, created, graph, material, post, registered, setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup(); });
after(() => t.close());

describe('pages', () => {
  it('renders every public page', async () => {
    const c = client(t.app);
    for (const url of ['/', '/search', '/create', '/how-to', '/terms', '/privacy', '/contact', '/login', '/register', '/forgot', '/reset']) {
      const res = await c.get(url);
      assert.equal(res.statusCode, 200, url);
      assert.match(res.body, /<footer>/, url);
    }
    assert.match(String((await c.get('/feedback')).headers.location), /github\.com\/.+template=feedback\.yml$/);
    assert.equal((await c.get('/nope')).statusCode, 404);
    const home = await c.get('/');
    assert.match(home.headers['content-security-policy'] as string, /script-src 'self'/);
    assert.equal(home.headers['cross-origin-opener-policy'], 'same-origin');
    assert.ok(home.headers['permissions-policy']);
    assert.equal(home.headers['strict-transport-security'], undefined, 'no HSTS on plain http');
  });
});

describe('accounts', () => {
  it('registers, signs out and signs in', async () => {
    const c = await registered(t.app, 'alice');
    assert.equal((await c.get('/portal')).statusCode, 200);
    await c.post('/logout');
    assert.equal((await c.get('/portal')).statusCode, 303);
    assert.equal((await c.post('/login', { identity: 'alice', password: 'wrong-password' })).statusCode, 401);
    assert.equal((await c.post('/login', { identity: 'alice@example.test', password: 'test-password-123' })).statusCode, 303);
    assert.equal((await client(t.app).post('/register', { username: 'ALICE', email: 'b@example.test', password: 'test-password-123' })).statusCode, 409);
  });

  it('rejects a POST without a valid CSRF token', async () => {
    const c = client(t.app);
    assert.equal((await c.request('POST', '/register', { username: 'mallory' })).statusCode, 403);
    assert.equal((await c.request('POST', '/guest', { _csrf: 'nope' })).statusCode, 403);
  });

  it('upgrades a guest and keeps their blueprints', async () => {
    const c = client(t.app);
    await c.post('/guest');
    assert.equal((await c.post('/create', post({ visibility: 'private' }))).statusCode, 400);
    const slug = await created(c, { title: 'Guest post' });
    await c.post('/register', { username: 'upgraded', email: 'up@example.test', password: 'test-password-123' });
    assert.match((await c.get('/portal')).body, new RegExp(slug));
  });
});

describe('blueprints', () => {
  it('detects the graph type and rejects other text', async () => {
    const c = await registered(t.app, 'typer');
    const slug = await created(c, { content: material });
    assert.match((await c.get(`/blueprint/${slug}`)).body, /pill type">material/);
    assert.equal((await c.post('/create', post({ content: 'hello' }))).statusCode, 400);
    assert.equal((await c.post('/create', post({ ue_version: '3.0' }))).statusCode, 400);
  });

  it('hides private blueprints from everyone but the owner', async () => {
    const owner = await registered(t.app, 'owner');
    const other = await registered(t.app, 'other');
    const slug = await created(owner, { visibility: 'private', title: 'Secret door' });
    assert.equal((await owner.get(`/blueprint/${slug}`)).statusCode, 200);
    assert.equal((await other.get(`/blueprint/${slug}`)).statusCode, 404);
    assert.equal((await client(t.app).get(`/blueprint/${slug}`)).statusCode, 404);
    assert.doesNotMatch((await other.get('/search?q=Secret')).body, new RegExp(slug));
    assert.equal((await other.post(`/blueprint/${slug}/delete`)).statusCode, 404);
  });

  it('keeps unlisted out of lists, and lets a private workspace override', async () => {
    const owner = await registered(t.app, 'hider');
    const unlisted = await created(owner, { visibility: 'unlisted', title: 'Unlisted thing' });
    const anon = client(t.app);
    assert.equal((await anon.get(`/blueprint/${unlisted}`)).statusCode, 200);
    assert.doesNotMatch((await anon.get('/search')).body, new RegExp(unlisted));

    const slug = await created(owner, { title: 'Then locked' });
    const { id } = (await t.db.get<{ id: number }>(
      'SELECT w.id FROM workspaces w JOIN users u ON u.id=w.user_id WHERE u.username=?', 'hider'))!;
    await owner.post(`/portal/workspaces/${id}`, { name: 'Personal', visibility: 'private' });
    assert.equal((await anon.get(`/blueprint/${slug}`)).statusCode, 404);
    assert.equal((await owner.get(`/blueprint/${slug}`)).statusCode, 200);
  });

  it('versions edits and refuses a stale save', async () => {
    const c = await registered(t.app, 'editor');
    const slug = await created(c);
    const next = graph.replace('Hello from BlueprintHub', 'Changed');
    const save = (base: string, content: string) => c.post(`/blueprint/${slug}/edit`, post({ base_version: base, content }));
    assert.equal((await save('1', next)).statusCode, 303);
    const stale = await save('1', graph.replace('Hello from BlueprintHub', 'Too late'));
    assert.equal(stale.statusCode, 409);
    assert.match(stale.body, /Too late/);
    assert.match((await c.get(`/blueprint/${slug}`)).body, /Changed/);
    assert.match((await c.get(`/blueprint/${slug}?v=1`)).body, /Hello from BlueprintHub/);
    const other = await registered(t.app, 'intruder');
    assert.equal((await other.post(`/blueprint/${slug}/edit`, post({ base_version: '2' }))).statusCode, 403);
  });

  it('asks before saving something that looks like a secret', async () => {
    const c = await registered(t.app, 'leaky');
    const content = graph.replace('Hello from BlueprintHub', 'AKIAABCDEFGHIJKLMNOP');
    assert.equal((await c.post('/create', post({ content }))).statusCode, 422);
    assert.equal((await c.post('/create', post({ content, confirm_secrets: '1' }))).statusCode, 303);
  });

  it('escapes HTML in titles and descriptions', async () => {
    const c = await registered(t.app, 'xss');
    const slug = await created(c, { title: '<script>alert(1)</script>', description: '<img src=x onerror=alert(1)> [x](javascript:alert(1))' });
    const page = (await c.get(`/blueprint/${slug}`)).body;
    assert.doesNotMatch(page, /<script>alert|<img src=x|href="javascript:/);
  });

  it('filters search by text, engine, class and tag', async () => {
    const c = await registered(t.app, 'finder');
    const slug = await created(c, { title: 'Zebra inventory', ue_version: '4.27', class_tag: 'GameInstance', tags: 'Inventory, Save Game' });
    const has = async (query: string) => (await c.get(`/search?${query}`)).body.includes(`/blueprint/${slug}`);
    assert.ok(await has('q=zebr'));
    assert.ok(await has('engine=4.27&class_tag=GameInstance&tag=save-game&author=finder'));
    assert.ok(!await has('q=zebra&engine=5.9'));
    assert.equal((await c.get('/search?q=%22%29+OR+*')).statusCode, 200);
  });
});

describe('config', () => {
  it('parses TRUST_PROXY', () => {
    const trust = (TRUST_PROXY?: string) => loadConfig({ TRUST_PROXY }).trustProxy;
    assert.equal(trust(undefined), false);
    assert.equal(trust('false'), false);
    assert.equal(trust('true'), true);
    assert.deepEqual(trust('127.0.0.1, 172.18.0.0/16'), ['127.0.0.1', '172.18.0.0/16']);
  });
});
