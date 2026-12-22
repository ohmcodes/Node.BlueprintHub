import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from '../public/js/viewer/edit.js';

// Each refusal here is a wire UE 5.9 took from the pasted text and then dropped or would not compile.

type Spec = { out?: boolean; sub?: string; object?: string; container?: string };
const pin = (id: string, category: string, { out, object, container = 'None' }: Spec = {}) =>
  `   CustomProperties Pin (PinId=${id},PinName="${id}",${out ? 'Direction="EGPD_Output",' : ''}PinType.PinCategory="${category}",`
  + `PinType.PinSubCategoryObject=${object ? `"/Script/CoreUObject.Class'/Script/Engine.${object}'"` : 'None'},PinType.ContainerType=${container},)`;
const node = (name: string, ...pins: string[]) => [`Begin Object Class=/Script/BlueprintGraph.K2Node_CallFunction Name="${name}"`, ...pins, 'End Object', ''].join('\n');

/** Why an output of one kind will not wire to an input of another, or empty. `more` are further pins of the input's node. */
const refusal = (from: string, out: Spec, to: string, into: Spec, ...more: string[]) =>
  connect(node('A', pin('A1', from, { ...out, out: true })) + node('B', pin('B1', to, into), ...more),
    { node: 'A', pin: 'A1' }, { node: 'B', pin: 'B1' }).error;

test('an enum gives a byte, but only its own values go into it', () => {
  const channel = { object: 'ECollisionChannel' };
  assert.equal(refusal('byte', channel, 'byte', {}), '');
  assert.equal(refusal('byte', channel, 'byte', channel), '');
  assert.match(refusal('byte', channel, 'byte', { object: 'EComponentMobility' }), /does not fit a EComponentMobility/);
  assert.match(refusal('byte', {}, 'byte', channel), /A byte does not fit/);
});

test('a plain Object does not go into a narrower class', () => {
  assert.match(refusal('object', { object: 'Object' }, 'object', { object: 'Actor' }), /cast to Actor/);
  assert.equal(refusal('object', { object: 'Actor' }, 'object', { object: 'Object' }), '');
  assert.equal(refusal('object', { object: 'Character' }, 'object', { object: 'Actor' }), '');
});

test('wildcards still respect collections', () => {
  const array = { container: 'Array' };
  const both = 'One pin is a single value and the other a collection.';
  // Add's TargetArray takes only an array.
  assert.equal(refusal('int', {}, 'wildcard', array), both);
  assert.equal(refusal('int', array, 'wildcard', array), '');
  // Its NewItem cannot become one.
  assert.match(refusal('int', array, 'wildcard', {}, pin('B2', 'wildcard', array)), /cannot hold another collection/);
  // A reroute takes either, and a Make Array's output goes into one.
  assert.equal(refusal('int', array, 'wildcard', {}), '');
  assert.equal(refusal('wildcard', array, 'wildcard', {}), '');
});
