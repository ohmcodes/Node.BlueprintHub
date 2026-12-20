import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { replaceNode, setValue } from '../public/js/viewer/edit.js';
import { ENUMS } from '../public/js/viewer/engine-enums.js';
import { look, pinTip, replication, titlePin, usesReplicated, words } from '../public/js/viewer/kinds.js';
import { linkKey, parseNodes } from '../public/js/viewer/parse.js';
import { angled } from '../public/js/viewer/wires.js';
import { created, post, registered, setup } from './helpers.ts';

const sample = readFileSync(new URL('./fixtures/function-pure.txt', import.meta.url), 'utf8');

test('a pure function names its target like the editor', () => {
  const [node] = parseNodes(sample);
  assert.deepEqual(look(node), {
    shape: 'node', title: 'Get Server World Time Seconds', subtitle: 'Target is Game State Base', tone: 'pure', icon: 'Function',
  });
  assert.deepEqual(node.pins.map((p) => [p.label || p.name, p.category, p.subObject]),
    [['Target', 'object', 'GameStateBase'], ['ReturnValue', 'real', '']]);
  assert.deepEqual(node.pins[0].linkIds, ['036DF51D4CD8F40E0E4FD5AEEF1E728B']);
});

test('a library call, with its target pin hidden, has no subtitle', () => {
  const [node] = parseNodes(sample.replace('PinName="self",', 'PinName="self",bHidden=True,'));
  assert.equal(look(node).subtitle, '');
});

test('a cast is named after its class', () => {
  const [node] = parseNodes(`Begin Object Class=/Script/BlueprintGraph.K2Node_DynamicCast Name="C"
TargetType="/Script/Engine.BlueprintGeneratedClass'/Game/BP_Door.BP_Door_C'"
End Object`);
  assert.equal(look(node).title, 'Cast To BP_Door');
  assert.equal(look(node).tone, 'cast');
});

test('math from the engine draws as a symbol, a function of your own does not', () => {
  const call = (parent: string, name: string) => look(parseNodes(`Begin Object Class=/Script/BlueprintGraph.K2Node_CallFunction Name="M"
FunctionReference=(MemberParent="/Script/CoreUObject.Class'/Script/Engine.${parent}'",MemberName="${name}")
End Object`)[0]);
  assert.deepEqual(call('KismetMathLibrary', 'Greater_DoubleDouble'), { shape: 'compact', title: '>' });
  assert.equal(call('KismetArrayLibrary', 'Array_Length').title, 'LENGTH');
  assert.equal(call('MyLibrary', 'Add_Score').shape, 'node');
});

test('pin tooltips name the type as the editor does', () => {
  const [node] = parseNodes(readFileSync(new URL('./fixtures/variable-get.txt', import.meta.url), 'utf8'));
  assert.equal(look(node).shape, 'variable');
  assert.deepEqual(node.pins.map(pinTip), [
    'Match Start Time\nFloat (double-precision)', 'Target\nBP Shooter Game State Object Reference',
  ]);
});

test('a server event says where it runs, an ordinary one does not', () => {
  const event = (flags: number) => parseNodes(`Begin Object Class=/Script/BlueprintGraph.K2Node_CustomEvent Name="E"
CustomFunctionName="Hit"
FunctionFlags=${flags}
End Object`)[0];
  assert.match(replication(event(0x200040)), /Executes On Server/);
  assert.equal(replication(event(0)), '');
});

test('variables the author lists are marked replicated', () => {
  const [node] = parseNodes(readFileSync(new URL('./fixtures/variable-get.txt', import.meta.url), 'utf8'));
  assert.ok(usesReplicated(node, 'CurrentHP, Match Start Time'));
  assert.equal(usesReplicated(node, 'CurrentHP'), false);
  assert.equal(usesReplicated(node, ''), false);
});

test('each node keeps its own block, nested objects included', () => {
  const nodes = parseNodes('Begin Object Name="A"\n   Begin Object Name="Sub"\n   End Object\nEnd Object\nBegin Object Name="B"\n   NodePosX=1\nEnd Object\n');
  assert.equal(nodes[0].raw, 'Begin Object Name="A"\n   Begin Object Name="Sub"\n   End Object\nEnd Object');
  assert.equal(nodes[1].raw, 'Begin Object Name="B"\n   NodePosX=1\nEnd Object');
});

test('angled wires use straight runs and 45 degree diagonals', () => {
  const at = (x: number, y: number) => ({ x, y });
  assert.equal(angled(at(0, 0), at(200, 50)), 'M 0 0 L 134 0 L 184 50 L 200 50');
  assert.equal(angled(at(0, 0), at(82, 200)), 'M 0 0 L 16 0 L 66 50 L 66 200 L 82 200');
  assert.equal(angled(at(100, 0), at(0, 80)), 'M 100 0 L 116 0 L 116 40 L -16 40 L -16 80 L 0 80');
});

test('calls and casts have a link key', () => {
  const nodes = parseNodes('Begin Object Class=/Script/BlueprintGraph.K2Node_DynamicCast Name="C"\n   TargetType="/Script/Engine.BlueprintGeneratedClass\'/Game/BP_Door.BP_Door_C\'"\nEnd Object\n'
    + 'Begin Object Class=/Script/BlueprintGraph.K2Node_CallFunction Name="F"\n   FunctionReference=(MemberParent="/Script/CoreUObject.Class\'/Script/Engine.GameplayStatics\'",MemberName="GetGameState")\nEnd Object\n');
  assert.deepEqual(nodes.map(linkKey), ['cast:BP_Door', 'call:GameplayStatics.GetGameState']);
});

test('names split into words', () => {
  assert.equal(words('K2_GetActorLocation'), 'Get Actor Location');
  assert.equal(words('IsAIControlled'), 'Is AI Controlled');
});

test('the replicated variables field is saved and reaches the graph', async () => {
  const { app, close } = await setup();
  const c = await registered(app, 'repl');
  const slug = await created(c, { replicated: 'MatchStartTime\nCurrent HP, <b>"x' });
  assert.match((await c.get(`/blueprint/${slug}`)).body, /data-replicated="MatchStartTime, Current HP, bx"/);
  await c.post(`/blueprint/${slug}/edit`, post({ base_version: '1', replicated: 'Score' }));
  assert.match((await c.get(`/embed/${slug}`)).body, /data-replicated="Score"/);
  await close();
});

test('the viewer modules load together', async () => {
  // Catches a missing export, which type checking does not see in these files.
  const viewer = await import(new URL('../public/js/viewer/main.js', import.meta.url).href);
  assert.equal(typeof viewer.mount, 'function');
});

test('hand-edited node text replaces only that node', () => {
  const graph = 'Begin Object Class=/Script/A.K2Node_Knot Name="A"\n   NodePosX=1\nEnd Object\nBegin Object Class=/Script/A.K2Node_Knot Name="B"\nEnd Object\n';
  const edited = 'Begin Object Class=/Script/A.K2Node_Knot Name="A"\r\n   NodePosX=9\r\nEnd Object\r\n';
  assert.equal(replaceNode(graph, 'A', edited).content, graph.replace('NodePosX=1', 'NodePosX=9'));
  for (const bad of ['', 'hello', `${edited}junk`, edited + edited, edited.replace('Name="A"', 'Name="C"')]) {
    const result = replaceNode(graph, 'A', bad);
    assert.ok(result.error);
    assert.equal(result.content, graph);
  }
});

test('a typed value is written to its own pin only, escaped, and numbers are checked', () => {
  const pin = (id: string, category: string, rest: string) => `   CustomProperties Pin (PinId=${id},PinName="P",PinType.PinCategory="${category}",${rest})`;
  const graph = `Begin Object Class=/Script/A.K2Node_CallFunction Name="N"\n${pin('A1', 'bool', 'AutogeneratedDefaultValue="true",')}\n`
    + `${pin('A2', 'string', 'DefaultValue="old",')}\n${pin('A3', 'real', '')}\n${pin('A4', 'text', 'DefaultTextValue=NSLOCTEXT("ns", "key", "Hi"),')}\nEnd Object\n`;
  const write = (id: string, value: string) => setValue(graph, { node: 'N', pin: id }, value);
  assert.equal(write('A1', 'false').content, graph.replace('AutogeneratedDefaultValue', 'DefaultValue="false",AutogeneratedDefaultValue'));
  assert.equal(write('A2', 'say "a\\b"').content, graph.replace('"old"', () => String.raw`"say \"a\\b\""`));
  assert.equal(parseNodes(write('A3', '2.5').content)[0].pins[2].value, '2.5');
  assert.ok(write('A3', 'two').error);
  assert.equal(parseNodes(graph)[0].pins[3].value, 'Hi');
  assert.equal(write('A4', 'Bye').content, graph.replace('"Hi"', '"Bye"'));
  assert.ok(write('ZZ', '1').error);
});

test('nodes inherit their shape and colour as in the engine', () => {
  const of = (cls: string) => look(parseNodes(`Begin Object Class=/Script/BlueprintGraph.${cls} Name="N"\nEnd Object\n`)[0]);
  assert.equal(of('K2Node_Self').shape, 'variable');
  assert.equal(of('K2Node_Self').tint, '#aaeda0');
  assert.equal(of('K2Node_MakeArray').tint, '#aaeda0');
  assert.equal(of('K2Node_SwitchEnum').tint, of('K2Node_SwitchInteger').tint);
});

test('SpawnActor is titled and coloured as in the engine', () => {
  const spawn = (pin: string) => look(parseNodes(`Begin Object Class=/Script/BlueprintGraph.K2Node_SpawnActorFromClass Name="S"\n   CustomProperties Pin (PinId=A,PinName="Class",PinType.PinCategory="class",${pin})\nEnd Object\n`)[0]);
  assert.equal(spawn('').title, 'SpawnActor NONE');
  assert.equal(spawn('LinkedTo=(K2Node_VariableGet_0 AB,),').title, 'SpawnActor');
  assert.equal(spawn('DefaultObject="/Game/BP_Rocket.BP_Rocket_C",').title, 'SpawnActor BP_Rocket');
  assert.equal(spawn('').tone, 'function');
  assert.equal(ENUMS.ESpawnActorCollisionHandlingMethod[0].join(), 'Undefined,Default');
});

test('an interface message with no result is marked as an event', () => {
  const [node] = parseNodes(`Begin Object Class=/Script/BlueprintGraph.K2Node_Message Name="M"
   FunctionReference=(MemberName="Primary Thumbstick")
   CustomProperties Pin (PinId=A1,PinName="then",Direction="EGPD_Output",PinType.PinCategory="exec",)
End Object`);
  assert.equal(look(node).icon, 'Event');
});

test('a reroute is drawn as its own rounded dot, which the editor can still wire', () => {
  const read = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const [node] = parseNodes('Begin Object Class=/Script/BlueprintGraph.K2Node_Knot Name="K"\nEnd Object\n');
  assert.equal(look(node).shape, 'knot');
  const [material] = parseNodes('Begin Object Class=/Script/UnrealEd.MaterialGraphNode_Knot Name="M"\nEnd Object\n');
  assert.equal(look(material).shape, 'knot');
  const css = read('css/viewer.css');
  assert.match(css, /\.gv-node\.gv-knot::before \{ content: none; \}/);
  assert.match(css, /\.gv-knot \.gv-dot\.gv-dot\.gv-linked \{ background: #fff;/);
  assert.match(read('js/viewer/editor.js'), /closest\('\.gv-knot \.gv-dot'\)/);
});

test("an event's delegate output goes in the title bar, other delegate pins stay in the body", () => {
  const pin = 'CustomProperties Pin (PinId=AAAA,PinName="OutputDelegate",Direction="EGPD_Output",PinType.PinCategory="delegate",)';
  const of = (cls: string) => titlePin(parseNodes(`Begin Object Class=/Script/BlueprintGraph.${cls} Name="N"\n   ${pin}\nEnd Object`)[0])?.name;
  for (const cls of ['K2Node_Event', 'K2Node_CustomEvent', 'K2Node_ComponentBoundEvent', 'K2Node_ActorBoundEvent']) {
    assert.equal(of(cls), 'OutputDelegate', cls);
  }
  for (const cls of ['K2Node_CreateDelegate', 'K2Node_AddDelegate']) assert.equal(of(cls), undefined, cls);
});
