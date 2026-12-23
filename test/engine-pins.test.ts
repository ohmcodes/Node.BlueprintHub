import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { NODES } from '../public/js/viewer/catalog.js';
import { connect, pasteNodes, setValue } from '../public/js/viewer/edit.js';
import { colourText, cssColour, hexOf, isColour, parseColour } from '../public/js/viewer/swatch.js';
import { parseNodes } from '../public/js/viewer/parse.js';

const exported = JSON.parse(gunzipSync(readFileSync(new URL('../public/nodes/blueprint.json.gz', import.meta.url))).toString());
const mine = (id: string) => parseNodes(NODES.find((n) => n.id === id)!.build('Name', 'bool'))[0];
const engine = (name: string) => parseNodes(exported.nodes.find((n: string[]) => n[0] === name)[2])[0];
const names = (node: ReturnType<typeof mine>) => node.pins.map((p) => `${p.output ? '>' : '<'}${p.name}`);

test('hand-written nodes carry every pin the engine node has', () => {
  for (const [id, name] of [['move', 'Set Actor Location'], ['delay', 'Delay'], ['player', 'GetPlayerCharacter'],
    ['int64-to-string', 'To String (Integer64)'],
    ['begin', 'Event BeginPlay'], ['tick', 'Event Tick'], ['custom', 'CustomEvent']]) {
    assert.deepEqual(names(mine(id)).sort(), names(engine(name)).sort(), id);
  }
});

test('Set Actor Location has Sweep, Sweep Hit Result and Teleport', () => {
  const pins = mine('move').pins;
  assert.deepEqual(pins.filter((p) => ['bSweep', 'bTeleport'].includes(p.name)).map((p) => [p.category, p.value, p.output]),
    [['bool', 'false', false], ['bool', 'false', false]]);
  const hit = pins.find((p) => p.name === 'SweepHitResult')!;
  assert.deepEqual([hit.category, hit.subObject, hit.output], ['struct', 'HitResult', true]);
});

test('a colour value reads as a swatch and a pick writes Unreal text back', () => {
  const text = '(R=0.000000,G=0.660000,B=1.000000,A=1.000000)';
  assert.deepEqual(parseColour(text), [0, 0.66, 1, 1]);
  assert.equal(parseColour('(R=0.5)')[3], 1);
  assert.equal(hexOf('(R=1.000000,G=0.000000,B=0.000000,A=1.000000)'), '#ff0000');
  assert.match(cssColour(text), /^rgb\(0 \d+ 255 \/ 1\)$/);
  assert.equal(colourText('#ff0000', '(R=0,G=0,B=0,A=0.500000)'), '(R=1.000000,G=0.000000,B=0.000000,A=0.500000)');
  assert.equal(colourText(hexOf(text), text), text.replace('0.660000', colourText(hexOf(text), text).match(/G=([\d.]+)/)![1]));
});

test('Print String\'s Text Color is a colour pin that still takes a typed value', () => {
  const content = NODES.find((n) => n.id === 'print')!.build('', '');
  const node = parseNodes(content)[0];
  const pin = node.pins.find((p) => p.name === 'TextColor')!;
  assert.ok(isColour(pin));
  assert.ok(!isColour(mine('move').pins.find((p) => p.name === 'NewLocation')!));
  const next = setValue(content, { node: node.name, pin: pin.id }, colourText('#ff0000', pin.value));
  assert.equal(next.error, '');
  assert.equal(parseNodes(next.content)[0].pins.find((p) => p.name === 'TextColor')!.value, '(R=1.000000,G=0.000000,B=0.000000,A=1.000000)');
});

test('a new Custom Event can be wired to Set Timer by Event', () => {
  const timer = exported.nodes.find((n: string[]) => n[0] === 'Set Timer by Event')[2];
  const content = pasteNodes(NODES.find((n) => n.id === 'custom')!.build('OnTimer', ''), timer, 0, 200).content;
  const [event, call] = parseNodes(content);
  const end = (node: typeof event, name: string) => ({ node: node.name, pin: node.pins.find((p) => p.name === name)!.id });
  const wired = connect(content, end(event, 'OutputDelegate'), end(call, 'Delegate'));
  assert.equal(wired.error, '');
  assert.equal(parseNodes(wired.content)[0].pins.find((p) => p.name === 'OutputDelegate')!.links.length, 1);
});
