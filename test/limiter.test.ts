import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { failureLimiter } from '../src/libs/limiter.ts';

describe('failure limiter', () => {
  it('blocks after max failures and unblocks on reset', () => {
    const l = failureLimiter(2, 60_000, 10);
    l.fail('alice');
    l.check('alice');
    l.fail('alice');
    assert.throws(() => l.check('alice'), /Too many failed attempts/);
    l.reset('alice');
    l.check('alice');
  });

  it('keeps a locked key locked when flooded with other keys', () => {
    const l = failureLimiter(1, 60_000, 3);
    l.fail('victim');
    for (let i = 0; i < 50; i++) l.fail(`junk-${i}`);
    assert.throws(() => l.check('victim'), /Too many failed attempts/);
  });

  it('frees expired keys when full', (t) => {
    // A frozen clock: with real time a slow runner can expire 'c' before it is checked.
    t.mock.timers.enable({ apis: ['Date'] });
    const l = failureLimiter(1, 1000, 2);
    l.fail('a');
    l.fail('b');
    t.mock.timers.tick(1001);
    l.fail('c');
    assert.throws(() => l.check('c'), /Too many failed attempts/);
  });
});
