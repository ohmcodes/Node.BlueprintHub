import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNodes, type GraphNode } from '../public/js/viewer/parse.js';
import { inactive, look, materialValue, pinColour, pinLabel, preview, wire } from '../public/js/viewer/kinds.js';

const pin = (name: string, extra: string, id = 'A') => `   CustomProperties Pin (PinId=${id},PinName="${name}",${extra})`;
const expression = (cls: string, properties: string[] = [], pins: string[] = []) => parseNodes([
  'Begin Object Class=/Script/UnrealEd.MaterialGraphNode Name="MaterialGraphNode_0"',
  `   Begin Object Class=/Script/Engine.MaterialExpression${cls} Name="E"`, '   End Object',
  '   Begin Object Name="E"', ...properties.map((p) => `      ${p}`), '   End Object', ...pins, 'End Object', '',
].join('\n'))[0];
const heading = (node: GraphNode) => { const { title, subtitle, tint } = look(node); return [title, subtitle ?? '', tint]; };

test('material nodes take the captions and title colours of the editor', () => {
  assert.deepEqual(heading(expression('Constant', ['R=0.5'])), ['0.5', '', '#a1ff45']);
  assert.deepEqual(heading(expression('Constant3Vector', ['Constant=(R=1.000000,G=0.250000,B=0.000000,A=0.000000)'])), ['1,0.25,0', '', '#ffca23']);
  assert.deepEqual(heading(expression('ScalarParameter', ['ParameterName="Glow"', 'DefaultValue=2.000000'])), ["'Glow'", 'Param (2)', '#a1ff45']);
  assert.deepEqual(heading(expression('LinearInterpolate')), ['Lerp', '', '#aaeda0']);
  assert.deepEqual(heading(expression('OneMinus')), ['1-x', '', '#aaeda0']);
  assert.deepEqual(heading(expression('TextureSampleParameter2D', ['ParameterName="Base"'])), ["'Base'", 'Param2D', '#00aaf5']);
  assert.deepEqual(heading(expression('TextureCoordinate', ['CoordinateIndex=1'])), ['TexCoord[1]', '', '#ff0000']);
  assert.deepEqual(heading(expression('ComponentMask', ['R=True', 'G=True'])), ['Mask ( R G )', '', '#aaeda0']);
  assert.deepEqual(heading(expression('StaticSwitchParameter', ['ParameterName="Wet"'])), ["'Wet'", 'Switch Param (False)', '#008080']);
  assert.equal(look(parseNodes('Begin Object Class=/Script/UnrealEd.MaterialGraphNode_Comment Name="C"\nEnd Object\n')[0]).shape, 'comment');
});

test('material pins, wires, values and previews are drawn as the editor draws them', () => {
  const node = expression('TextureSample', [], [
    pin('UVs', 'PinType.PinCategory="optional",PinType.PinSubCategory="byte",DefaultValue="0",'),
    pin('R', 'Direction="EGPD_Output",PinType.PinCategory="mask",PinType.PinSubCategory="red",'),
    pin('A', 'Direction="EGPD_Output",PinType.PinCategory="mask",PinType.PinSubCategory="alpha",'),
    pin('Input', 'PinType.PinCategory="required",'),
  ]);
  const [uvs, red, alpha, required] = node.pins;
  assert.deepEqual(node.pins.map(pinColour), ['#3f3f3f', '#ff0000', '#bcbcbc', '#ffffff']);
  assert.equal(pinLabel(uvs), 'UVs');
  assert.deepEqual(materialValue(uvs), { type: 'box', text: '0' });
  assert.equal(materialValue(required), undefined);
  assert.equal(materialValue(red), undefined);
  assert.deepEqual(wire(node, red), { colour: '#ffffff', width: 1.5 });
  assert.equal(alpha.unwirable, false);
  assert.equal(preview(expression('Constant3Vector', ['Constant=(R=1.000000,G=0.000000,B=0.000000)'])), '#ff0000');
  assert.equal(preview(node), '');
  const [swatch] = expression('Constant3Vector', [], [pin('Constant', 'PinType.PinCategory="optional",PinType.PinSubCategory="rgb",DefaultValue="1.0,0.0,0.0",bNotConnectable=True,')]).pins;
  assert.deepEqual(materialValue(swatch), { type: 'colour', text: '#ff0000' });
  assert.equal(swatch.unwirable, true);

  const [root] = parseNodes([
    'Begin Object Class=/Script/UnrealEd.MaterialGraphNode_Root Name="Root"',
    pin('Base Color', 'PinType.PinCategory="materialinput",', 'A'),
    pin('Opacity', 'PinType.PinCategory="materialinput",', 'B'), 'End Object', '',
  ].join('\n'));
  assert.equal(look(root).tint, '#ffd3aa');
  assert.deepEqual(root.pins.map((p) => inactive(root, p)), [false, true]);
});
