import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup({ RATE_LIMIT: 'on' }); });
after(() => t.close());

async function statuses(times: number, request: () => Promise<{ statusCode: number }>) {
  const seen: number[] = [];
  for (let i = 0; i < times; i++) seen.push((await request()).statusCode);
  return seen;
}

describe('rate limiting', () => {
  it('limits sign-in attempts', async () => {
    const c = client(t.app);
    const seen = await statuses(12, () => c.post('/login', { identity: 'nobody', password: 'wrong-password' }));
    assert.equal(seen[0], 401);
    assert.equal(seen.at(-1), 429);
  });

  for (const [url, allowed, form] of [
    ['/register', 5, { username: 'x' }],
    ['/guest', 5, {}],
    ['/forgot', 5, { email: 'a@example.test' }],
    ['/contact', 5, { message: 'hi', email: 'a@example.test' }],
    ['/create', 20, {}],
    ['/blueprint/none/report', 5, { reason: 'x' }],
    ['/blueprint/none/copy', 30, {}],
  ] as const) {
    it(`limits ${url}`, async () => {
      const c = client(t.app);
      const seen = await statuses(allowed + 1, () => c.post(url, { ...form }));
      assert.notEqual(seen[allowed - 1], 429);
      assert.equal(seen[allowed], 429);
    });
  }

  it('does not count static files against the page limit', async () => {
    const seen = await statuses(320, () => t.app.inject({ url: '/static/css/site.css' }));
    assert.ok(seen.every((s) => s === 200));
  });

  it('has a general limit on pages', async () => {
    const seen = await statuses(320, () => t.app.inject({ url: '/healthz' }));
    assert.equal(seen.at(-1), 429);
  });
});
