import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepHeight, resizeBar, savedHeight } from '../public/js/viewer/height.js';

const store = new Map<string, string>();
Object.assign(globalThis, { localStorage: {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
} });

test('the graph height is kept within bounds and remembered', () => {
  assert.equal(savedHeight(360), 360);
  assert.equal(keepHeight(120), 300);
  assert.equal(keepHeight(5000), 2000);
  assert.equal(keepHeight(700.4), 700);
  assert.equal(savedHeight(360), 700);
});

test('the bar under a graph resizes with a drag or the arrow keys', () => {
  const on: Record<string, (event: object) => void> = {};
  const handle = {
    addEventListener: (type: string, run: (event: object) => void) => { on[type] = run; },
    removeEventListener: (type: string) => { delete on[type]; },
    setPointerCapture: () => {},
  };
  let height = 400;
  resizeBar(handle as unknown as HTMLElement, () => height, (value) => { height = value; });

  on.keydown({ key: 'ArrowDown', preventDefault: () => {} });
  assert.equal(height, 440);
  on.keydown({ key: 'ArrowUp', preventDefault: () => {} });
  assert.equal(height, 400);

  on.pointerdown({ clientY: 100, pointerId: 1 });
  on.pointermove({ clientY: 250 });
  assert.equal(height, 550);
  on.pointermove({ clientY: 50 });
  assert.equal(height, 350);
  on.lostpointercapture({});
  assert.equal(on.pointermove, undefined);
});
