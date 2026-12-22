import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addWidget, fill, layout, movable, moveWidget, pasteWidgets, readWidgets, removeWidget } from '../public/js/viewer/layout.js';

const slot = (name: string, content: string, ...props: string[]) => [`   Begin Object Name="${name}"`, ...props.map((p) => `      ${p}`),
  `      Content="/Script/UMG.SizeBox'${content}'"`, '   End Object'].join('\n');
const sizeBox = (name: string) => `Begin Object Class=/Script/UMG.SizeBox Name="${name}"
   WidthOverride=130.000000
   HeightOverride=130.000000
   bOverride_WidthOverride=True
   bOverride_HeightOverride=True
End Object`;
const overlay = `Begin Object Class=/Script/UMG.Overlay Name="Root"
${slot('OverlaySlot_0', 'Right', 'Padding=(Right=50.000000,Bottom=400.000000)', 'HorizontalAlignment=HAlign_Right', 'VerticalAlignment=VAlign_Bottom')}
${slot('OverlaySlot_1', 'Left', 'VerticalAlignment=VAlign_Bottom')}
End Object
${sizeBox('Right')}
${sizeBox('Left')}
`;
const placed = (text: string) => Object.fromEntries(layout(readWidgets(text)).map((b) => [b.item.name, [b.x, b.y, b.width, b.height]]));

test('overlay children sit by their alignment and padding', () => {
  const at = placed(overlay);
  assert.deepEqual(at.Root, [0, 0, 1920, 1080]);
  assert.deepEqual(at.Right, [1740, 550, 130, 130]);
  assert.deepEqual(at.Left, [0, 950, 130, 130]);
});

test('moving a widget changes only its slot padding', () => {
  const moved = moveWidget(overlay, 'Right', -10, 20);
  assert.deepEqual(placed(moved).Right, [1730, 570, 130, 130]);
  assert.match(moved, /Padding=\(Right=60\.000000,Bottom=380\.000000\)/);
  // A slot without padding gets one.
  const added = moveWidget(overlay, 'Left', 40, -40);
  assert.deepEqual(placed(added).Left, [40, 910, 130, 130]);
  assert.equal(added.split('\n').length, overlay.split('\n').length + 1);
});

test('canvas slots move by their offsets', () => {
  const canvas = `Begin Object Class=/Script/UMG.CanvasPanel Name="Canvas"
${slot('CanvasPanelSlot_0', 'Box', 'LayoutData=(Offsets=(Left=100.000000,Top=50.000000,Right=200.000000,Bottom=80.000000))')}
End Object
${sizeBox('Box')}
`;
  assert.deepEqual(placed(canvas).Box, [100, 50, 200, 80]);
  assert.deepEqual(placed(moveWidget(canvas, 'Box', 5, 5)).Box, [105, 55, 200, 80]);
});

test('a widget inside a box moves with the box, and loops are refused', () => {
  const [root] = readWidgets(overlay);
  assert.equal(movable(root), null);
  assert.equal(movable(root.children[0])?.name, 'Right');
  const loop = `Begin Object Class=/Script/UMG.Overlay Name="A"
${slot('S', 'B')}
End Object
Begin Object Class=/Script/UMG.Overlay Name="B"
${slot('S', 'A')}
End Object
`;
  assert.ok(layout(readWidgets(loop)).length <= 2);
});

test('widgets are added to a new canvas and taken out again', () => {
  const one = addWidget('', 'Button');
  const two = addWidget(one.content, 'TextBlock');
  assert.deepEqual([one.name, two.name], ['Button_0', 'TextBlock_0']);
  const [root] = readWidgets(two.content);
  assert.deepEqual(root.children.map((c) => c.name), ['Button_0', 'TextBlock_0']);
  assert.deepEqual(placed(two.content).Button_0, [80, 80, 200, 70]);
  const left = removeWidget(two.content, 'Button_0');
  assert.deepEqual(readWidgets(left)[0].children.map((c) => c.name), ['TextBlock_0']);
  assert.match(left, /Slots\(0\)="\/Script\/UMG\.CanvasPanelSlot'CanvasPanelSlot_1'"/);
  assert.doesNotMatch(left, /Button_0|Slots\(1\)/);
});

test('pasted widgets join the canvas under free names', () => {
  const first = addWidget('', 'Button').content;
  assert.equal(pasteWidgets('', first).content, first);
  const copied = `Begin Object Class=/Script/UMG.Button Name="Button_0"
End Object
Begin Object Class=/Script/UMGEditor.WidgetSlotPair Name="WidgetSlotPair_0"
   WidgetName="Button_0"
End Object
`;
  const both = pasteWidgets(first, copied);
  assert.equal(both.error, '');
  assert.deepEqual(readWidgets(both.content)[0].children.map((c) => c.name), ['Button_0', 'Button_1']);
  assert.match(both.content, /WidgetName="Button_1"/);
  assert.match(pasteWidgets(first, 'hello').error, /not copied/);
});

// Written from knowledge of Unreal's clipboard format, not copied from an editor. Parts left at 1 are omitted.
const image = (name: string, ...props: string[]) => [`Begin Object Class=/Script/UMG.Image Name="${name}"`,
  ...props.map((p) => `   ${p}`), 'End Object'].join('\n');
const tinted = (color: string, more = '') => `Brush=(${more}TintColor=(SpecifiedColor=${color},ColorUseRule=UseColor_Specified))`;
const fillOf = (text: string) => fill(readWidgets(text)[0]);

test('colour-only widgets are filled with their tint, alpha included', () => {
  assert.equal(fillOf(image('A', 'ColorAndOpacity=(G=0.000000,B=0.000000,A=0.500000)')), 'rgb(255 0 0 / 0.5)');
  assert.equal(fillOf(image('B', tinted('(R=0.000000,B=0.000000)'))), 'rgb(0 255 0 / 1)');
  // Both multiply, and linear values are shown as sRGB.
  assert.equal(fillOf(image('C', tinted('(R=0.500000,A=0.500000)', 'ImageSize=(X=64.000000,Y=64.000000),'),
    'ColorAndOpacity=(G=0.000000,B=0.000000,A=0.500000)')), 'rgb(188 0 0 / 0.25)');
  assert.equal(fillOf(image('D')), '');
  assert.equal(fillOf(image('E', tinted('(R=0.000000)', 'ResourceObject="/Script/Engine.Texture2D\'/Game/T.T\'",'))), '');
  assert.equal(fillOf(image('F', tinted('(R=0.000000)', 'DrawAs=NoDrawType,'))), '');
  const other = (cls: string, line: string) => fillOf(`Begin Object Class=/Script/UMG.${cls} Name="W"\n   ${line}\nEnd Object`);
  assert.equal(other('Border', 'BrushColor=(R=0.000000,G=0.000000)'), 'rgb(0 0 255 / 1)');
  assert.equal(other('Border', 'Background=(TintColor=(SpecifiedColor=(R=0.000000,B=0.000000,A=0.000000)))'), 'rgb(0 255 0 / 0)');
  assert.equal(other('Button', 'BackgroundColor=(G=0.000000,B=0.000000)'), 'rgb(255 0 0 / 1)');
  assert.equal(other('Button', 'WidgetStyle=(Normal=(TintColor=(SpecifiedColor=(R=0.000000,G=0.000000))),Hovered=(TintColor=(SpecifiedColor=(B=0.000000))))'),
    'rgb(0 0 255 / 1)');
  // A colour survives being pasted onto a canvas that already has widgets.
  const both = pasteWidgets(addWidget('', 'Button').content, image('Red', 'ColorAndOpacity=(G=0.000000,B=0.000000)'));
  assert.equal(fill(layout(readWidgets(both.content)).find((b) => b.item.name === 'Red')!.item), 'rgb(255 0 0 / 1)');
});

test('canvas children are drawn in ZOrder', () => {
  const canvas = `Begin Object Class=/Script/UMG.CanvasPanel Name="Canvas"
${slot('S0', 'Front', 'ZOrder=1')}
${slot('S1', 'Back', 'ZOrder=-1')}
End Object
${sizeBox('Front')}
${sizeBox('Back')}
`;
  assert.deepEqual(layout(readWidgets(canvas)).map((b) => b.item.name), ['Canvas', 'Back', 'Front']);
});

test('a widget pasted on its own stays as copied until another joins it on a canvas', () => {
  const copied = `${image('Image_0')}\n`;
  const alone = pasteWidgets('', copied).content;
  assert.equal(alone, copied);
  for (const next of [addWidget(alone, 'Image'), pasteWidgets(alone, copied)]) {
    assert.equal(next.error, '');
    const [root, ...others] = readWidgets(next.content);
    assert.deepEqual([root.cls, others.length], ['CanvasPanel', 0]);
    assert.deepEqual(root.children.map((c) => c.name), ['Image_0', 'Image_1']);
    assert.equal(addWidget(next.content, 'Button').error, '');
  }
  // Several copied without their parent share the canvas too.
  const pair = addWidget(`${image('A')}\n${image('B')}\n`, 'Button');
  assert.deepEqual(readWidgets(pair.content)[0].children.map((c) => c.name), ['A', 'B', 'Button_0']);
  // A panel at the top is the author's own, and is not wrapped.
  const box = 'Begin Object Class=/Script/UMG.VerticalBox Name="Box"\nEnd Object\n';
  assert.match(addWidget(box, 'Image').error, /canvas or overlay/);
});

// Written by Unreal itself: `npm run check:paste` rewrites it.
const copied = readFileSync(new URL('./fixtures/designer-copy.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('a Designer copy from Unreal is read, and its widgets move', () => {
  const [root] = readWidgets(copied);
  assert.deepEqual(root.children.map((c) => c.name), ['PlayButton', 'Logo']);
  assert.deepEqual(root.children[0].children.map((c) => c.name), ['PlayText']);
  assert.deepEqual(placed(moveWidget(copied, 'Logo', 25, 60)).Logo, [65, 100, 256, 256]);
});

test('an added or pasted widget names its parent, without which Unreal puts it outside the canvas', () => {
  for (const next of [addWidget('', 'Button').content, addWidget(copied, 'CheckBox').content, pasteWidgets(copied, copied).content]) {
    for (const block of next.match(/^ {3}Begin Object Name="[^"]*"[^\n]*\n[\s\S]*?^ {3}End Object/gm) ?? []) {
      assert.match(block, /Parent="\/Script\/UMG\.\w+'\w+'"/);
    }
  }
  assert.match(addWidget('', 'Button').content, /Parent="\/Script\/UMG\.CanvasPanel'CanvasPanel_0'"/);
});
