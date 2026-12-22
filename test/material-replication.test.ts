import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canReplicate } from '../public/js/viewer/graphs.js';
import { CONTROLS } from '../public/js/viewer/ui.js';
import { graph, material } from './helpers.ts';

const box = (choice: string, text = '') => ({ choice, text });

test('the form offers replication only when a graph can have variables', () => {
  assert.equal(canReplicate([box('material', material)]), false);
  assert.equal(canReplicate([box('material')]), false);
  // Picked as an event graph, but the nodes say material.
  assert.equal(canReplicate([box('graph', material)]), false);
  assert.equal(canReplicate([box('material', material), box('cpp', '// code'), box('function')]), false);
  assert.equal(canReplicate([box('graph')]), true);
  assert.equal(canReplicate([box('material', material), box('graph', graph)]), true);
  assert.equal(canReplicate([box('material', material), box('widget', 'x')]), true);
  assert.equal(canReplicate([box('cpp', '// code')]), true);
});

test('the controls list has the line that material graphs reword', () => {
  assert.ok(CONTROLS.some(([, does]) => does.includes(', link and replication')));
});
