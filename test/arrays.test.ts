import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addPin } from '../public/js/viewer/edit.js';
import { addsPins, look, pinColour, pinTip, resolveWildcards, valueColour } from '../public/js/viewer/kinds.js';
import { parseNodes } from '../public/js/viewer/parse.js';
import { summarize } from '../src/functions/graph.ts';
import { thumbnail } from '../src/functions/thumbnail.ts';

const pin = (id: string, name: string, category: string, extra = '', out = false) =>
  `CustomProperties Pin (PinId=${id},PinName="${name}",${out ? 'Direction="EGPD_Output",' : ''}PinType.PinCategory="${category}",${extra})`;
const node = (cls: string, name: string, lines: string[]) =>
  `Begin Object Class=/Script/BlueprintGraph.${cls} Name="${name}"\n${lines.map((l) => `   ${l}`).join('\n')}\nEnd Object\n`;

// An int variable into Make Array, whose wildcard array goes on to a Length.
const make = node('K2Node_MakeArray', 'Make', [
  pin('A1', 'Array', 'wildcard', 'PinType.ContainerType=Array,LinkedTo=(Length B1,),', true),
  pin('A2', '[0]', 'wildcard', 'LinkedTo=(Get C1,),'),
]);
const length = node('K2Node_CallArrayFunction', 'Length', [
  'FunctionReference=(MemberParent="/Script/CoreUObject.Class\'/Script/Engine.KismetArrayLibrary\'",MemberName="Array_Length")',
  pin('B0', 'execute', 'exec'),
  pin('B3', 'self', 'object', 'bHidden=True,'),
  pin('B1', 'TargetArray', 'wildcard', 'PinType.ContainerType=Array,LinkedTo=(Make A1,),'),
  pin('B2', 'ReturnValue', 'int', '', true),
]);
const get = node('K2Node_VariableGet', 'Get', [pin('C1', 'Scores', 'int', 'LinkedTo=(Make A2,),', true)]);
const map = node('K2Node_MakeMap', 'Map', [
  pin('D1', 'Map', 'wildcard', 'PinType.PinValueType=(TerminalCategory="wildcard"),PinType.ContainerType=Map,', true),
  pin('D2', 'Key 0', 'name'),
  pin('D3', 'Value 0', 'bool'),
]);

test('wildcard pins of container nodes take the wired type, without touching the text', () => {
  const nodes = resolveWildcards(parseNodes(make + length + get + map));
  const [array, item] = nodes[0].pins;
  assert.deepEqual([array.category, item.category, nodes[1].pins[2].category], ['int', 'int', 'int']);
  assert.equal(pinColour(array), pinColour(nodes[2].pins[0]));
  assert.equal(pinTip(array), 'Array\nArray of Integer');
  const out = nodes[3].pins[0];
  assert.deepEqual([out.category, out.valueCategory], ['name', 'bool']);
  assert.notEqual(pinColour(out), valueColour(out));
  assert.equal(pinTip(out), 'Map\nMap of Name to Boolean');
  assert.equal(parseNodes(make)[0].pins[0].category, 'wildcard');
});

test('a container with nothing typed wired to it stays a wildcard', () => {
  const [alone] = resolveWildcards(parseNodes(length));
  assert.equal(alone.pins[2].category, 'wildcard');
});

test('array, set and map functions are compact nodes', () => {
  assert.deepEqual(look(parseNodes(length)[0]), { shape: 'compact', title: 'LENGTH' });
  const add = parseNodes(node('K2Node_CallFunction', 'S', [
    'FunctionReference=(MemberParent="/Script/CoreUObject.Class\'/Script/Engine.BlueprintSetLibrary\'",MemberName="Set_Add")',
  ]))[0];
  assert.deepEqual(look(add), { shape: 'compact', title: 'ADD' });
});

test('Add pin adds an element, or a pair on a map', () => {
  assert.equal(addsPins(parseNodes(length)[0]), false);
  const [grown, other] = parseNodes(addPin(make + get, 'Make'));
  assert.deepEqual(grown.pins.map((p) => [p.name, p.links.length]), [['Array', 1], ['[0]', 1], ['[1]', 0]]);
  assert.equal(new Set(grown.pins.map((p) => p.id)).size, 3);
  assert.equal(other.pins.length, 1);
  assert.deepEqual(parseNodes(addPin(map, 'Map'))[0].pins.map((p) => p.name), ['Map', 'Key 0', 'Value 0', 'Key 1', 'Value 1']);
});

test('variables say they are containers, and the preview still draws', () => {
  const array = node('K2Node_VariableGet', 'V', ['VariableReference=(MemberName="Scores",bSelfContext=True)',
    pin('E1', 'Scores', 'int', 'PinType.ContainerType=Array,', true)]);
  assert.equal(summarize(array).variables[0].type, 'int array');
  assert.ok(thumbnail(make + length + get + map + array).length > 1000);
});

test('the pin pictures the styles name are there', () => {
  const css = readFileSync(new URL('../public/css/viewer.css', import.meta.url), 'utf8');
  for (const [, name] of css.matchAll(/url\(\.\.\/img\/engine\/([\w.]+)\)/g)) {
    assert.ok(existsSync(new URL(`../public/img/engine/${name}`, import.meta.url)), name);
  }
});
