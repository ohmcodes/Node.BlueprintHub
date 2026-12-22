// Many people saving at once, then many programs on the REST API, over real HTTP against a throwaway database.
import assert from 'node:assert/strict';
import { createApiKey } from '../../src/functions/api-keys.ts';
import type { User } from '../../src/functions/users.ts';
import { graph, post, registered, setup } from '../helpers.ts';

const USERS = Number(process.env.LOAD_USERS || 100);
const EACH = Number(process.env.LOAD_EACH || 10);

const t = await setup();
const base = await t.app.listen({ port: 0, host: '127.0.0.1', backlog: 2048 });

async function visitor() {
  const jar = new Map<string, string>();
  async function send(path: string, form?: Record<string, string>) {
    const res = await fetch(base + path, {
      method: form ? 'POST' : 'GET', redirect: 'manual',
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: form ? new URLSearchParams(form) : undefined,
    });
    for (const line of res.headers.getSetCookie()) {
      const [name, value] = line.split(';')[0].split('=');
      jar.set(name, value);
    }
    return { status: res.status, location: res.headers.get('location') ?? '', text: await res.text() };
  }
  const submit = async (path: string, form: Record<string, string>) => {
    const csrf = /name="csrf" content="([^"]+)"/.exec((await send('/how-to')).text)![1];
    return send(path, { _csrf: csrf, ...form });
  };
  await submit('/guest', {});
  return { submit };
}

const timings: number[] = [];
const at = (all: number[], p: number) => `${Math.round(all[Math.floor((all.length - 1) * p)])} ms`;
const spread = (all: number[]) => {
  all.sort((a, b) => a - b);
  return `median ${at(all, 0.5)}, p95 ${at(all, 0.95)}, slowest ${at(all, 1)}`;
};

/** Programs with their own account and write key: create, read, change, read again and search. */
async function apiLoad() {
  const keys: string[] = [];
  for (let i = 0; i < USERS; i++) {
    await registered(t.app, `load${i}`);
    const user = (await t.db.get<User>('SELECT * FROM users WHERE username=?', `load${i}`))!;
    keys.push(await createApiKey(t.db, user, 'load', true));
  }
  const times = { reads: [] as number[], writes: [] as number[] };
  async function call(key: string, method: string, path: string, expect: number, body?: object) {
    const from = performance.now();
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const text = await res.text();
    times[method === 'GET' ? 'reads' : 'writes'].push(performance.now() - from);
    assert.equal(res.status, expect, `${method} ${path}: ${text}`);
    return JSON.parse(text);
  }
  const started = performance.now();
  await Promise.all(keys.map(async (key, i) => {
    for (let n = 0; n < EACH; n++) {
      const made = await call(key, 'POST', '/blueprints', 201, {
        title: `Api ${i}-${n}`, content: graph.replace('Hello', `Api ${i}-${n}`), ue_version: '5.9', visibility: 'public',
      });
      const path = `/blueprints/${made.slug}`;
      await call(key, 'GET', path, 200);
      const edited = graph.replace('Hello', `Edit ${i}-${n}`);
      await call(key, 'PATCH', path, 200, { base_version: 1, content: edited });
      const read = await call(key, 'GET', path, 200);
      assert.equal(read.version, 2);
      assert.equal(read.content, edited, 'no change may be lost');
      await call(key, 'GET', '/blueprints?q=Api', 200);
    }
  }));
  const seconds = (performance.now() - started) / 1000;

  const made = await call(keys[0], 'POST', '/blueprints', 201, { title: 'Race', content: graph, ue_version: '5.9' });
  const race = await Promise.all(['A', 'B'].map((x) => fetch(`${base}/api/v1/blueprints/${made.slug}`, {
    method: 'PATCH', headers: { authorization: `Bearer ${keys[0]}`, 'content-type': 'application/json' },
    body: JSON.stringify({ base_version: 1, content: graph.replace('Hello', x) }),
  })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);

  console.log(`REST API, ${USERS} keys at once: ${times.writes.length} writes and ${times.reads.length} reads in ${seconds.toFixed(1)} s`);
  console.log(`  writes: ${spread(times.writes)}`);
  console.log(`  reads: ${spread(times.reads)}`);
  console.log('stale API change correctly rejected');
}

try {
  const users = await Promise.all(Array.from({ length: USERS }, visitor));
  const started = performance.now();
  // Every user saves at the same moment, then again as soon as their last save returns.
  const results = (await Promise.all(users.map(async (u, i) => {
    const statuses: number[] = [];
    for (let n = 0; n < EACH; n++) {
      const from = performance.now();
      const res = await u.submit('/create', post({ title: `Load ${i}-${n}`, content: graph.replace('Hello', `Hi ${i}-${n}`) }));
      timings.push(performance.now() - from);
      statuses.push(res.status);
    }
    return statuses;
  }))).flat();
  const seconds = (performance.now() - started) / 1000;

  assert.equal(results.filter((s) => s === 303).length, USERS * EACH, 'every save must succeed');
  const { n } = (await t.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM blueprints'))!;
  assert.equal(n, USERS * EACH, 'no save may be lost');

  // Two editors, same starting version: exactly one wins.
  const [owner] = users;
  const slug = (await owner.submit('/create', post())).location.split('/').pop()!;
  const race = await Promise.all(['A', 'B'].map((x) =>
    owner.submit(`/blueprint/${slug}/edit`, post({ base_version: '1', content: graph.replace('Hello', x) }))));
  assert.deepEqual(race.map((r) => r.status).sort(), [303, 409]);

  console.log(`${results.length} saves with ${USERS} users writing at once: all stored in ${seconds.toFixed(1)} s`);
  console.log(`per request (two round trips): ${spread(timings)}`);
  console.log('stale edit correctly rejected');
  await apiLoad();
} finally {
  await t.close();
}

