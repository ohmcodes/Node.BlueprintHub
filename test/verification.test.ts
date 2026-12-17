import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { getUserByName, googleSignIn, requestReset, resetPassword } from '../src/functions/users.ts';
import { startVerification } from '../src/functions/verification.ts';
import { registered, setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup(); });
after(() => t.close());

const user = async (name: string) => (await getUserByName(t.db, name))!;

describe('email verification', () => {
  it('starts unconfirmed and is confirmed by the link, once', async () => {
    const c = await registered(t.app, 'vera');
    assert.match((await c.get('/portal/settings')).body, /not confirmed/);
    const secret = (await startVerification(t.db, await user('vera')))!;
    const res = await c.get(`/verify-email?token=${secret}`);
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/portal/settings?verified=1');
    assert.ok((await user('vera')).email_verified_at);
    assert.equal((await c.get(`/verify-email?token=${secret}`)).statusCode, 400);
    assert.equal(await startVerification(t.db, await user('vera')), null, 'nothing left to verify');
  });

  it('refuses a link sent to an address the account no longer uses', async () => {
    await registered(t.app, 'moved');
    const secret = (await startVerification(t.db, await user('moved')))!;
    await t.db.run("UPDATE users SET email='new@example.test' WHERE username='moved'");
    assert.equal((await t.app.inject({ url: `/verify-email?token=${secret}` })).statusCode, 400);
    assert.equal((await user('moved')).email_verified_at, null);
  });

  it('links Google to an existing account only once its address is confirmed', async () => {
    await registered(t.app, 'gina');
    await assert.rejects(googleSignIn(t.db, 'google-gina', 'gina@example.test'), /already has an account/);
    await t.db.run("UPDATE users SET email_verified_at=1 WHERE username='gina'");
    assert.equal(await googleSignIn(t.db, 'google-gina', 'gina@example.test'), (await user('gina')).id);
  });

  it('marks new Google accounts and password resets as confirmed', async () => {
    const id = await googleSignIn(t.db, 'google-new', 'fresh@example.test');
    assert.ok((await t.db.get<{ v: number }>('SELECT email_verified_at AS v FROM users WHERE id=?', id))!.v);
    await registered(t.app, 'resetter');
    const reset = (await requestReset(t.db, 'resetter@example.test'))!;
    await resetPassword(t.db, reset.token, 'another-password-1');
    assert.ok((await user('resetter')).email_verified_at);
  });

  it('sends a new link from the settings page', async () => {
    const c = await registered(t.app, 'resend');
    const res = await c.post('/portal/verify-email');
    assert.equal(res.headers.location, '/portal/settings?sent=1');
    assert.match((await c.get('/portal/settings?sent=1')).body, /confirmation link is on its way/);
  });
});
