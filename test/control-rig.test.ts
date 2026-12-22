// fixtures/control-rig.txt is what UE 5.9 itself wrote (RigVMController.export_nodes_to_text).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { detectType } from '../src/functions/detect.ts';
import { diffGraphs, summarize } from '../src/functions/graph.ts';
import { thumbnail } from '../src/functions/thumbnail.ts';
import { canReplicate, graphProblem, guessGraph } from '../public/js/viewer/graphs.js';
import { commentColour, look, pinColour, pinLabel, shownPins } from '../public/js/viewer/kinds.js';
import { parseNodes } from '../public/js/viewer/parse.js';
import { created, registered, setup } from './helpers.ts';

const sample = readFileSync(new URL('./fixtures/control-rig.txt', import.meta.url), 'utf8');
const nodes = parseNodes(sample);
const node = (name: string) => nodes.find((n) => n.name === name)!;
const pin = (name: string, id: string) => node(name).pins.find((p) => p.id === id)!;

test('the nodes of a real Control Rig copy are read, without what a collapsed node holds', () => {
  assert.deepEqual(nodes.map((n) => n.name).sort(), ['Begin', 'Branch', 'Dbg', 'Each', 'Enum', 'FreeKnot', 'GetSpeed', 'GetXf',
    'Grouped', 'Mul', 'Note', 'QMul', 'Reroute', 'Seq', 'SetSpeed', 'SetXf', 'VAdd']);
  assert.deepEqual([node('SetXf').x, node('SetXf').y, node('Begin').x], [600, 0, 0]);
  assert.deepEqual(['Begin', 'GetXf', 'SetXf', 'Mul', 'Each', 'SetSpeed', 'Grouped'].map((n) => look(node(n)).title),
    ['Forwards Solve', 'Get Transform', 'Set Transform', 'Multiply', 'Array Iterator', 'Set Speed', 'Grouped']);
  assert.equal(look(node('Reroute')).shape, 'knot');
  assert.equal(look(node('GetSpeed')).shape, 'variable');
  assert.equal(pinLabel(pin('GetSpeed', 'Value')), 'Speed');
});

test('pins carry their types, sub pins and colours', () => {
  assert.equal(pin('Begin', 'ExecutePin').category, 'exec');
  assert.equal(pinColour(pin('Begin', 'ExecutePin')), '#ffffff');
  assert.equal(pin('SetXf', 'Value').subObject, 'Transform');
  assert.deepEqual(pin('SetXf', 'Value').subPins, ['Value.Rotation', 'Value.Translation', 'Value.Scale3D']);
  assert.equal(pin('SetXf', 'Value.Translation.X').category, 'real');
  assert.equal(pin('SetXf', 'Value.Translation.X').depth, 2);
  assert.equal(pin('SetXf', 'Value.Translation.X').parent, 'Value.Translation');
  assert.equal(pin('Each', 'Array').container, 'Array');
  // Engine order (SubPins), not the order the text declares them in.
  assert.deepEqual(pin('Each', 'Element').subPins, ['Element.X', 'Element.Y', 'Element.Z']);
  assert.equal(pin('Mul', 'B').value, '3.5');
  assert.equal(pinLabel(pin('SetXf', 'bPropagateToChildren')), 'Propagate to Children');
  assert.equal(pinLabel(pin('SetXf', 'Value.Scale3D')), 'Scale 3D');
  assert.equal(pinLabel(pin('Seq', 'ExecuteContext')), 'Execute');

  const shown = shownPins(node('SetXf')).map((p) => p.id);
  assert.ok(shown.includes('Value.Rotation'), 'an expanded pin shows its parts');
  assert.ok(!shown.includes('CachedIndex'), 'a hidden pin stays hidden');
  // GetXf.Transform is closed, but its Translation is wired, so it shows.
  assert.ok(shownPins(node('GetXf')).some((p) => p.id === 'Transform.Translation'));
  assert.ok(!shownPins(node('Each')).some((p) => p.id === 'Element.X'));
});

test('wires join pin paths, execute pins showing on both sides', () => {
  const ends = (name: string, id: string) => pin(name, id).links.map((other, i) => `${other} ${pin(name, id).linkIds[i]}`);
  assert.deepEqual(ends('Seq', 'A'), ['SetXf ExecutePin']);
  assert.deepEqual(ends('SetXf', 'ExecutePin'), ['Seq A']);
  assert.deepEqual(ends('SetXf', 'ExecutePin>'), ['Branch ExecuteContext']);
  assert.equal(pinLabel(pin('SetXf', 'ExecutePin>')), '');
  assert.deepEqual(ends('Reroute', 'Value'), ['GetXf Transform']);
  assert.deepEqual(ends('Reroute', 'Value>'), ['SetXf Value']);
  assert.deepEqual(ends('VAdd', 'A.X'), ['Mul Result']);
  assert.deepEqual(ends('VAdd', 'B'), ['GetXf Transform.Translation']);
  // Every wire end has its other end.
  for (const n of nodes) {
    for (const p of n.pins) p.links.forEach((other, i) => assert.ok(pin(other, p.linkIds[i]).links.includes(n.name)));
  }
});

test('a comment keeps its words, size and colour', () => {
  assert.deepEqual(look(node('Note')), { shape: 'comment', title: 'Move the spine', subtitle: '', tone: 'other', tint: '#5995cb' });
  assert.deepEqual([node('Note').rig!.width, node('Note').rig!.height, commentColour(node('Note'))], [900, 450, [89, 149, 203]]);
});

test('a paste is typed, named, summarised, compared and drawn as a Control Rig graph', () => {
  assert.equal(detectType(sample), 'control-rig');
  assert.equal(detectType(`${sample}\n#graph function F\nBegin Object Class=/Script/BlueprintGraph.K2Node_FunctionEntry Name="E"\nEnd Object\n`), 'control-rig');
  assert.deepEqual(guessGraph(sample), { kind: 'graph', name: '' });
  assert.equal(graphProblem(sample), '');
  assert.equal(canReplicate([{ choice: 'control-rig', text: sample }]), false);

  const summary = summarize(sample);
  assert.deepEqual(summary.variables, [{ name: 'Speed', type: 'real', get: 1, set: 1 }]);
  assert.deepEqual(summary.events, ['Forwards Solve']);
  assert.ok(summary.functions.some((f) => f.name === 'Set Transform'));
  assert.ok(summary.modules.includes('ControlRig'));

  const moved = diffGraphs(sample, sample.replace('Position=(X=600.000000,Y=0.000000)', 'Position=(X=640.000000,Y=0.000000)'));
  assert.deepEqual(moved.map((c) => [c.name, c.status]), [['SetXf', 'moved']]);
  const rewired = diffGraphs(sample, sample.replace('SourcePinPath="GetSpeed.Value"', 'SourcePinPath="Nothing.Value"'));
  assert.deepEqual(rewired.map((c) => [c.name, c.status]), [['Mul', 'changed']]);

  const png = thumbnail(sample);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('a crafted paste is read in bounded time', () => {
  const head = 'Begin Object Class=/Script/RigVMDeveloper.RigVMUnitNode Name="N"\n';
  const hostile = [
    // Blocks nested far past anything real, and never closed.
    head + '   Begin Object Class=/Script/RigVMDeveloper.RigVMPin Name="P"\n'.repeat(30_000),
    // Thousands of pins and wires on one node.
    `${head}${Array.from({ length: 8000 }, (_, i) => `   Begin Object Class=/Script/RigVMDeveloper.RigVMPin Name="p${i}"\n   End Object\n`).join('')}End Object\n`
      + 'Begin Object Class=/Script/RigVMDeveloper.RigVMLink Name="L"\n   SourcePinPath="N.p0"\n   TargetPinPath="N.p1"\nEnd Object\n'.repeat(5000),
    `${head}   NodeTitle="${'\\'.repeat(200_000)}\n   Position=(X=${'9'.repeat(200_000)}\nEnd Object\n`,
    `${head}   Pins(999999999)="x"\n   Position=(X=1e999,Y=--)\nEnd Object\n`,
  ];
  const started = Date.now();
  for (const text of hostile) {
    const [first] = parseNodes(text);
    assert.ok(first.pins.length <= 1200 && Number.isFinite(first.x) && first.rig!.title.length <= 500);
  }
  assert.ok(Date.now() - started < 3000);
});

test('a pasted Control Rig graph is saved and shown', async (t) => {
  const { app, close } = await setup();
  t.after(close);
  const author = await registered(app, 'rigger');
  const slug = await created(author, { content: sample, type: '' });
  const page = await author.get(`/blueprint/${slug}`);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /control-rig/);
});
