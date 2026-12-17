import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import { verifyIdToken } from '../src/libs/google.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }];
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { sub: '1', email: 'a@example.test', email_verified: true, aud: 'client', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 60 };
const token = (body: object = claims, header: object = { alg: 'RS256', kid: 'k1' }) => {
  const data = `${b64(header)}.${b64(body)}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`;
};

describe('google id token', () => {
  it('accepts a correctly signed token', async () => {
    assert.equal((await verifyIdToken(token(), 'client', keys)).sub, '1');
  });
  it('rejects forged, foreign, expired and unverified tokens', async () => {
    const forged = token().replace(/\.[^.]+$/, `.${Buffer.from('nope').toString('base64url')}`);
    for (const bad of [
      forged,
      token({ ...claims, aud: 'other' }),
      token({ ...claims, exp: 1 }),
      token({ ...claims, email_verified: false }),
      token(claims, { alg: 'none', kid: 'k1' }),
      token(claims, { alg: 'RS256', kid: 'unknown' }),
      'not-a-token',
    ]) {
      await assert.rejects(verifyIdToken(bad, 'client', keys), /Google sign-in failed/);
    }
  });
});
