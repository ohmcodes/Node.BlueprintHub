import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { setup } from './helpers.ts';

const TOKEN = 'metrics-token-0123456789';
let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup({ METRICS_TOKEN: TOKEN }); });
after(() => t.close());

describe('metrics', () => {
  it('answers only with the token and counts requests', async () => {
    await t.app.inject({ url: '/' });
    await t.app.inject({ url: '/nope' });
    assert.equal((await t.app.inject({ url: '/metrics' })).statusCode, 401);
    assert.equal((await t.app.inject({ url: '/metrics', headers: { authorization: 'Bearer wrong' } })).statusCode, 401);
    const res = await t.app.inject({ url: '/metrics', headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] as string, /^text\/plain/);
    assert.match(res.body, /^blueprinthub_http_requests_total\{status="2xx"\} [1-9]/m);
    assert.match(res.body, /^blueprinthub_http_requests_total\{status="4xx"\} [1-9]/m);
    assert.match(res.body, /^blueprinthub_database_bytes [1-9]/m);
    assert.match(res.body, /^blueprinthub_blueprints 0$/m);
  });

  it('does not exist without a token setting', async () => {
    const plain = await setup();
    try {
      assert.equal((await plain.app.inject({ url: '/metrics' })).statusCode, 404);
    } finally {
      await plain.close();
    }
  });
});
