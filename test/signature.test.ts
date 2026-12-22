import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, splitPin } from '../public/js/viewer/edit.js';
import { look } from '../public/js/viewer/kinds.js';
import { parseNodes } from '../public/js/viewer/parse.js';
import { addReturn, editParam, signatureOf } from '../public/js/viewer/signature.js';

const exec = (id: string, name: string, output: boolean) => `   CustomProperties Pin (PinId=${id},PinName="${name}",${output ? 'Direction="EGPD_Output",' : ''}PinType.PinCategory="exec",PersistentGuid=0,)`;
const block = (cls: string, name: string, ...lines: string[]) => `Begin Object Class=/Script/BlueprintGraph.${cls} Name="${name}"\n${lines.join('\n')}\nEnd Object\n`;
const entry = block('K2Node_FunctionEntry', 'Entry', '   FunctionReference=(MemberName="ApplyDamage")', '   NodePosX=0', '   NodeGuid=A0', exec('E1', 'then', true));
const returns = (name: string) => block('K2Node_FunctionResult', name, '   FunctionReference=(MemberName="ApplyDamage")', '   NodePosX=600', '   NodeGuid=B0', exec(`${name}X`, 'execute', false));

const nodes = (content: string) => parseNodes(content);
const node = (content: string, name: string) => nodes(content).find((n) => n.name === name)!;
const data = (content: string, name: string) => node(content, name).pins.filter((p) => p.category !== 'exec' && !p.parent);
const declared = (content: string, name: string) => node(content, name).lines.filter((l) => l.startsWith('CustomProperties UserDefinedPin'));
const ok = (result: { content: string, error: string }) => { assert.equal(result.error, ''); return result.content; };

test('an input is added as a pin and a UserDefinedPin line, then renamed, retyped and removed', () => {
  let content = ok(editParam(entry, 'Entry', { add: true }));
  assert.deepEqual(data(content, 'Entry').map((p) => [p.name, p.output, p.category]), [['NewParam', true, 'bool']]);
  assert.deepEqual(declared(content, 'Entry'), ['CustomProperties UserDefinedPin (PinName="NewParam",PinType=(PinCategory="bool"),DesiredPinDirection=EGPD_Output)']);
  content = ok(editParam(content, 'Entry', { rename: 'NewParam', to: 'Amount' }));
  content = ok(editParam(content, 'Entry', { retype: 'Amount', type: 'vector', array: true }));
  assert.deepEqual(declared(content, 'Entry'), ['CustomProperties UserDefinedPin (PinName="Amount",PinType=(PinCategory="struct",PinSubCategoryObject="/Script/CoreUObject.ScriptStruct\'/Script/CoreUObject.Vector\'",ContainerType=Array),DesiredPinDirection=EGPD_Output)']);
  assert.equal(signatureOf(nodes(content), node(content, 'Entry'))!.params[0].type, 'vector');
  content = ok(editParam(content, 'Entry', { remove: 'Amount' }));
  assert.equal(data(content, 'Entry').length, 0);
  assert.equal(declared(content, 'Entry').length, 0);
});

test('every Return node changes together, and removing an output drops its wires at both ends', () => {
  const source = block('K2Node_VariableGet', 'Get', '   CustomProperties Pin (PinId=AB,PinName="Health",Direction="EGPD_Output",PinType.PinCategory="int",PersistentGuid=0,)');
  let content = entry + returns('One') + returns('Two') + source;
  content = ok(editParam(content, 'Two', { add: true }));
  content = ok(editParam(content, 'One', { retype: 'NewParam', type: 'int', array: false }));
  content = ok(editParam(content, 'One', { rename: 'NewParam', to: 'Left' }));
  for (const name of ['One', 'Two']) {
    assert.deepEqual(data(content, name).map((p) => [p.name, p.output, p.category, p.value]), [['Left', false, 'int', '0']]);
    assert.match(declared(content, name)[0], /PinName="Left",PinType=\(PinCategory="int"\),DesiredPinDirection=EGPD_Input\)/);
  }
  content = ok(connect(content, { node: 'One', pin: data(content, 'One')[0].id }, { node: 'Get', pin: 'AB' }));
  content = ok(editParam(content, 'Two', { remove: 'Left' }));
  assert.equal(data(content, 'One').length + data(content, 'Two').length, 0);
  assert.equal(node(content, 'Get').pins[0].links.length, 0);
});

test('names are checked: none twice across inputs and outputs, and nothing that breaks a pin line', () => {
  let content = ok(editParam(entry + returns('Return'), 'Entry', { add: true }));
  content = ok(editParam(content, 'Return', { add: true }));
  assert.equal(data(content, 'Return')[0].name, 'NewParam_1');
  assert.match(editParam(content, 'Return', { rename: 'NewParam_1', to: 'newparam' }).error, /already/);
  assert.match(editParam(content, 'Entry', { rename: 'NewParam', to: 'a",LinkedTo=(x' }).error, /without quotes/);
  assert.match(editParam(content, 'Entry', { rename: 'NewParam', to: 'then' }).error, /keeps for itself/);
  assert.match(editParam(content, 'Entry', { rename: 'NewParam', to: '  ' }).error, /Type a name/);
  assert.equal(editParam(content, 'Entry', { rename: 'NewParam', to: 'NewParam' }).content, content);
});

test('a kept line keeps its default, and an unknown type stays as it is', () => {
  const pin = '   CustomProperties Pin (PinId=P1,PinName="Set",Direction="EGPD_Output",PinType.PinCategory="int",PinType.ContainerType=Set,PersistentGuid=0,)';
  const line = '   CustomProperties UserDefinedPin (PinName="Set",PinType=(PinCategory="int",ContainerType=Set),DesiredPinDirection=EGPD_Output,PinDefaultValue="4")';
  const pasted = entry.replace('End Object', `${pin}\n${line}\nEnd Object`);
  const [param] = signatureOf(nodes(pasted), nodes(pasted)[0])!.params;
  assert.deepEqual([param.type, param.other], ['', 'Set of Integer']);
  const renamed = ok(editParam(pasted, 'Entry', { rename: 'Set', to: 'Ids' }));
  assert.match(renamed, /UserDefinedPin \(PinName="Ids",PinType=\(PinCategory="int",ContainerType=Set\),DesiredPinDirection=EGPD_Output,PinDefaultValue="4"\)/);
});

test('a split input keeps its parts when renamed and loses them when removed', () => {
  let content = ok(editParam(entry, 'Entry', { add: true }));
  content = ok(editParam(content, 'Entry', { retype: 'NewParam', type: 'vector', array: false }));
  // A pasted graph can arrive already split, though splitting is not offered on an entry node here.
  const other = content.replace('K2Node_FunctionEntry', 'K2Node_CallFunction');
  content = splitPin(other, { node: 'Entry', pin: data(content, 'Entry')[0].id }).replace('K2Node_CallFunction', 'K2Node_FunctionEntry');
  content = ok(editParam(content, 'Entry', { rename: 'NewParam', to: 'HitPoint' }));
  assert.deepEqual(node(content, 'Entry').pins.filter((p) => p.parent).map((p) => [p.name, p.label]),
    [['HitPoint_X', 'Hit Point X'], ['HitPoint_Y', 'Hit Point Y'], ['HitPoint_Z', 'Hit Point Z']]);
  assert.equal(declared(content, 'Entry').length, 1);
  content = ok(editParam(content, 'Entry', { remove: 'HitPoint' }));
  assert.equal(node(content, 'Entry').pins.length, 1);
});

test('Add Return node makes a wired Return with the function name', () => {
  assert.equal(signatureOf(nodes(entry), nodes(entry)[0])!.noReturn, true);
  const made = addReturn(entry);
  const content = ok(made);
  const [first, second] = nodes(content);
  assert.equal(second.cls, 'K2Node_FunctionResult');
  assert.ok(second.lines.includes('FunctionReference=(MemberName="ApplyDamage")'));
  assert.ok(second.x > first.x);
  assert.deepEqual(first.pins[0].links, [second.name]);
  assert.deepEqual([look(first).title, look(second).title], ['Apply Damage', 'Return Node']);
  assert.equal(signatureOf(nodes(content), first)!.noReturn, false);
});

test('a custom event takes inputs, and an inherited function takes none', () => {
  const event = block('K2Node_CustomEvent', 'Event', '   CustomFunctionName="Hit"', '   NodeGuid=C0',
    '   CustomProperties Pin (PinId=D1,PinName="OutputDelegate",Direction="EGPD_Output",PinType.PinCategory="delegate",PersistentGuid=0,)', exec('D2', 'then', true));
  let content = ok(editParam(event, 'Event', { add: true }));
  content = ok(editParam(content, 'Event', { retype: 'NewParam', type: 'actor', array: true }));
  assert.match(content, /PinType\.bIsConst=True/);
  assert.match(declared(content, 'Event')[0], /Engine\.Actor'",ContainerType=Array,bIsConst=True\)/);
  const now = signatureOf(nodes(content), nodes(content)[0])!;
  assert.deepEqual([now.name, now.side, now.params.map((p) => p.name)], ['Hit', 'inputs', ['NewParam']]);

  const inherited = entry.replace('(MemberName="ApplyDamage")', '(MemberParent="/Script/CoreUObject.Class\'/Script/Engine.Actor\'",MemberName="UserConstructionScript")');
  assert.equal(signatureOf(nodes(inherited), nodes(inherited)[0]), null);
  assert.notEqual(editParam(inherited, 'Entry', { add: true }).error, '');
});
