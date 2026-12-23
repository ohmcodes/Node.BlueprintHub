// Pastes what this site writes into a real Unreal Editor (tools/ue-export) and reports what did not arrive.
// Usage: npm run check:paste -- "D:\UE5 Engines\UE_5.9" [--all-engine-nodes]
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { conversionBetween, designerWidgets, fromExport, NODES, VARIABLE_TYPES, widgetNodes } from '../public/js/viewer/catalog.js';
import { connect, pasteNodes, setValue } from '../public/js/viewer/edit.js';
import { addWidget, moveWidget, NEW_WIDGETS, pasteWidgets, readWidgets, removeWidget } from '../public/js/viewer/layout.js';
import { parseNodes } from '../public/js/viewer/parse.js';

type Variable = { name: string; category: string; sub?: string; object?: string };
type Case = { id: string; target: 'actor' | 'function' | 'widget' | 'material'; text: string; designer?: string; variables?: Variable[]; compile?: boolean };
type Pin = { name: string; output: boolean; category: string; value: string; orphaned: boolean; links: string[] };
type Node = { name: string; class: string; title: string; message?: string; comment?: string; pins: Pin[]; expression?: string; properties?: Record<string, string> };
type Widget = { name: string; class: string; parent: string; variable: boolean; slot?: Record<string, string>; imageSize?: string };
type Result = { id: string; canImport?: boolean; nodes?: Node[]; widgets?: Widget[]; compile?: string[] };
type Item = ReturnType<typeof readWidgets>[number];

const engine = process.argv[2];
if (!engine || !existsSync(join(engine, 'Engine'))) {
  console.error('Give the engine folder: npm run check:paste -- "D:\\UE5 Engines\\UE_5.9"');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..');
const project = join(root, 'tools', 'ue-export', 'NodeExport.uproject');
const work = join(root, 'tools', 'ue-export', 'Saved', 'paste-check');
mkdirSync(work, { recursive: true });

execSync(`"${join(engine, 'Engine', 'Build', 'BatchFiles', 'Build.bat')}" NodeExportEditor Win64 Development "-Project=${project}" -WaitMutex`,
  { stdio: 'inherit' });

function unreal(out: string, ...args: string[]) {
  rmSync(out, { force: true });
  try {
    execFileSync(join(engine, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe'),
      [project, '-run=PasteCheck', `-Out=${out}`, ...args, '-unattended', '-nullrhi', '-nosplash'], { stdio: 'ignore', timeout: 900_000 });
  } catch (error) {
    // The editor exits with 1 over engine warnings of its own.
    if (!existsSync(out)) throw error;
  }
  if (!existsSync(out)) throw new Error(`Unreal wrote nothing; see tools/ue-export/Saved/Logs.`);
  return readFileSync(out, 'utf8');
}

const node = (id: string, value = 'Health', type = 'int') => NODES.find((n) => n.id === id)!.build(value, type);
const variable = (name: string, type: string): Variable => {
  const of = VARIABLE_TYPES[type];
  // `/Script/CoreUObject.Class'"/Script/Engine.Actor"'` names the object inside the quotes.
  return { name, category: of.category, sub: of.sub, object: of.object && /'"([^"]+)"'/.exec(of.object)?.[1] };
};

const cases: Case[] = [];

// Every node of the Add node menu on its own.
for (const entry of NODES) {
  const target = entry.material ? 'material' : 'actor';
  if (entry.asks === 'variable') {
    for (const type of Object.keys(VARIABLE_TYPES)) {
      cases.push({ id: `${entry.id}:${type}`, target: 'actor', text: entry.build('Health', type), variables: [variable('Health', type)], compile: true });
    }
    continue;
  }
  const value = { number: '2.5', colour: '#ff8000', parameter: 'Glow', name: 'My Event', text: 'A "quoted" note' }[entry.asks ?? 'name'] ?? '';
  cases.push({ id: entry.id, target, text: entry.build(value, 'int'), compile: target === 'actor' });
  if (target === 'actor' && !entry.event && !entry.latent && entry.id !== 'comment') cases.push({ id: `function:${entry.id}`, target: 'function', text: entry.build(value, 'int'), compile: true });
}
for (const entry of NODES.filter((n) => n.id === 'comment')) cases.push({ id: 'material:comment', target: 'material', text: entry.build('A note', '') });

// Wired graphs, built as the editor builds them.
type Step = [from: string, fromPin: string, to: string, toPin: string];
function wired(ids: string[], steps: Step[]) {
  let content = '';
  const names = new Map<string, string>();
  ids.forEach((id, i) => {
    const added = pasteNodes(content, node(id.replace(/#.*/, '')), i * 320, 0);
    content = added.content;
    names.set(id, added.names[0]);
  });
  for (const [from, fromPin, to, toPin] of steps) {
    const end = (id: string, pin: string, output: boolean) => {
      const found = parseNodes(content).find((n) => n.name === names.get(id))!;
      return { node: found.name, pin: found.pins.find((p) => (p.name === pin || p.label === pin) && p.output === output)!.id };
    };
    const result = connect(content, end(from, fromPin, true), end(to, toPin, false));
    if (result.error) throw new Error(`${from}.${fromPin} to ${to}.${toPin}: ${result.error}`);
    content = result.content;
  }
  return content;
}
cases.push({ id: 'wired:events', target: 'actor', compile: true, text: wired(['begin', 'branch', 'location', 'print', 'delay', 'sequence', 'destroy'], [
  ['begin', 'then', 'branch', 'execute'], ['location', 'ReturnValue', 'print', 'InString'], ['branch', 'then', 'print', 'execute'],
  ['print', 'then', 'delay', 'execute'], ['delay', 'then', 'sequence', 'execute'], ['sequence', 'then_1', 'destroy', 'execute'],
]) });
// A wire between two types puts a conversion node in the middle.
cases.push({ id: 'wired:conversions', target: 'actor', compile: true, text: wired(['begin', 'print', 'location', 'add', 'move'], [
  ['begin', 'then', 'print', 'execute'], ['location', 'ReturnValue', 'print', 'InString'], ['add', 'ReturnValue', 'move', 'NewLocation'],
].filter(([from]) => from !== 'add') as Step[]) });
cases.push({ id: 'wired:material', target: 'material', text: wired(['result', 'colour', 'scalar', 'material-multiply', 'texture', 'coordinate', 'lerp'], [
  ['colour', 'Output', 'material-multiply', 'A'], ['scalar', 'Output', 'material-multiply', 'B'], ['coordinate', 'Output', 'texture', 'UVs'],
  ['material-multiply', 'Output', 'lerp', 'A'], ['texture', 'RGB', 'lerp', 'B'], ['lerp', 'Output', 'result', 'Base Color'],
]) });

// An operator takes its type from a wire or a value that is not zero, as one dragged from Unreal's menu does.
const typed = (text: string, pin: string, value: string) => setValue(text, { node: parseNodes(text)[0].name,
  pin: parseNodes(text)[0].pins.find((p) => p.name === pin)!.id }, value).content;
for (const id of ['add', 'greater']) {
  const got = typed(node(id), 'A', '5.0');
  cases.push({ id: `typed:${id}`, target: 'actor', compile: true, text: got });
}
cases.push({ id: 'wired:operators', target: 'actor', compile: true, text: wired(['tick', 'greater', 'branch', 'add', 'delay'], [
  ['tick', 'then', 'branch', 'execute'], ['tick', 'DeltaSeconds', 'greater', 'A'], ['greater', 'ReturnValue', 'branch', 'Condition'],
  ['tick', 'DeltaSeconds', 'add', 'A'], ['branch', 'then', 'delay', 'execute'], ['add', 'ReturnValue', 'delay', 'Duration'],
]) });

// A menu event's delegate wired into an engine node, as for a timer.
{
  const data = JSON.parse(gunzipSync(readFileSync(join(root, 'public', 'nodes', 'blueprint.json.gz'))).toString());
  const timer = (data.nodes as [string, string, string][]).find((n) => n[0] === 'Set Timer by Event')!;
  const content = pasteNodes(NODES.find((n) => n.id === 'custom')!.build('OnTimer', ''), fromExport(timer, false).build(), 0, 200).content;
  const [event, call] = parseNodes(content);
  const end = (of: typeof event, name: string) => ({ node: of.name, pin: of.pins.find((p) => p.name === name)!.id });
  const result = connect(content, end(event, 'OutputDelegate'), end(call, 'Delegate'));
  if (result.error) throw new Error(result.error);
  cases.push({ id: 'wired:timer', target: 'actor', compile: true, text: result.content });
}

// Widgets made on the Designer, and the nodes of those widgets.
const sample = unreal(join(work, 'sample.txt'), '-Sample').replace(/\r\n/g, '\n');
writeFileSync(join(root, 'test', 'fixtures', 'designer-copy.txt'), sample);
const designers = new Map<string, string>();
let all = '';
for (const cls of Object.keys(NEW_WIDGETS) as (keyof typeof NEW_WIDGETS)[]) {
  designers.set(`add:${cls}`, addWidget('', cls).content);
  all = addWidget(all, cls).content;
}
designers.set('add:all', all);
designers.set('add:moved', moveWidget(moveWidget(all, 'Button_0', 250, 40), 'Image_0', -30, 15));
designers.set('add:removed', removeWidget(all, 'TextBlock_0'));
designers.set('copy:as-is', sample);
designers.set('copy:moved', moveWidget(moveWidget(sample, 'PlayButton', 100, -50), 'Logo', 25, 60));
designers.set('copy:added', addWidget(sample, 'CheckBox').content);
designers.set('copy:pasted-twice', pasteWidgets(sample, sample).content);
designers.set('copy:removed', removeWidget(sample, 'Logo'));
for (const [id, text] of designers) cases.push({ id: `designer:${id}`, target: 'widget', text: '', designer: text, compile: true });

const button = addWidget('', 'Button').content;
for (const [from, designer] of [['added', button], ['copied', sample]] as const) {
  for (const entry of widgetNodes(designerWidgets(designer), 'widget-blueprint')) {
    cases.push({ id: `widget:${from}:${entry.id}`, target: 'widget', designer, text: entry.build('', ''), compile: true });
  }
}

// The engine's own node list. Its nodes came out of Unreal, so a sample shows that the trimming kept them whole.
const every = process.argv.includes('--all-engine-nodes');
for (const kind of ['blueprint', 'material'] as const) {
  const data = JSON.parse(gunzipSync(readFileSync(join(root, 'public', 'nodes', `${kind}.json.gz`))).toString());
  (data.nodes as [string, string, string][]).forEach((entry, i) => {
    if (every || i % 10 === 0) cases.push({ id: `engine:${kind}:${entry[1]}|${entry[0]}`, target: kind === 'material' ? 'material' : 'actor', text: fromExport(entry, kind === 'material').build() });
  });
}

const input = join(work, 'cases.json');
writeFileSync(input, JSON.stringify(cases));
console.log(`Pasting ${cases.length} cases into Unreal...`);
const results = JSON.parse(unreal(join(work, 'results.json'), `-In=${input}`)) as Result[];

/** Numbers and number lists compare by value; Unreal writes them in its own way. */
const same = (a: string, b: string) => {
  const plain = (v: string) => v.replace(/-?\d+(\.\d+)?/g, (n) => String(Number(n))).replace(/\s+/g, '').toLowerCase();
  return plain(a) === plain(b) || (b === "" && Number(a) === 0 && a !== "");
};

const flatten = (items: Item[]): Item[] => items.flatMap((i) => [i, ...flatten(i.children)]);

function problems(wanted: Case, got: Result) {
  const out: string[] = [];
  for (const line of got.compile ?? []) out.push(line);
  if (wanted.designer !== undefined) {
    for (const item of flatten(readWidgets(wanted.designer))) {
      const widget = got.widgets?.find((w) => w.name === item.name);
      if (!widget) { out.push(`widget ${item.name} is missing`); continue; }
      if (widget.parent !== (item.parent?.name ?? '')) out.push(`widget ${item.name} is in "${widget.parent}", not "${item.parent?.name ?? ''}"`);
      for (const line of item.slot?.props ?? []) {
        const [key, ...rest] = line.split('=');
        const value = rest.join('=');
        // The parent is compared above.
        if (key === 'Parent') continue;
        const have = widget.slot?.[key];
        // Unreal writes a whole struct where the text names only what differs from the default.
        const numbers = [...value.matchAll(/(\w+)=(-?\d+(?:\.\d+)?)/g)];
        const inside = (text: string, name: string) => new RegExp(`[(,]${name}=(-?[\\d.]+)`).exec(text)?.[1] ?? '0';
        const offsets = /Offsets=(\([^)]*\))/.exec(value)?.[1];
        const ok = have !== undefined && (key === 'LayoutData' ? !offsets || numbers.filter(([, n]) => offsets.includes(`${n}=`))
          .every(([, n]) => same(inside(/Offsets=(\([^)]*\))/.exec(have)?.[1] ?? '', n), inside(offsets, n)))
          : numbers.length ? numbers.every(([, n, v]) => same(inside(have, n), v)) : same(have, value));
        if (!ok) out.push(`widget ${item.name}: ${key}=${value} became ${have}`);
      }
    }
  }
  if (!wanted.text) return out;
  // The material's own result node cannot be copied or pasted: every material has one already.
  const expected = parseNodes(wanted.text).filter((n) => n.cls !== 'MaterialGraphNode_Root');
  const nodes = got.nodes ?? [];
  if (!expected.length) return out;
  if (!got.canImport) out.push('Unreal cannot import the text');
  if (nodes.length !== expected.length) out.push(`${expected.length} nodes became ${nodes.length}`);
  const missing = new Set(parseNodes(wanted.text).filter((n) => !expected.includes(n)).map((n) => n.name));
  for (const want of expected) {
    // With no wire and only zeros, Unreal leaves a new operator untyped until it is wired.
    const untyped = want.cls === 'K2Node_PromotableOperator' && want.pins.every((p) => !p.links.length && !Number(p.value));
    const have = nodes.find((n) => n.name === want.name) ?? nodes.find((n) => n.class === want.cls);
    if (!have) { out.push(`${want.name} (${want.cls}) is missing`); continue; }
    if (have.message) out.push(`${have.title}: ${have.message}`);
    // A material's pins are built from its expression, so they are matched by their place.
    const pins = want.cls === 'MaterialGraphNode'
      ? [false, true].flatMap((output) => want.pins.filter((p) => p.output === output).map((pin, i) => ({ pin, found: have.pins.filter((p) => p.output === output)[i] })))
      : want.pins.map((pin) => ({ pin, found: have.pins.find((p) => p.name === pin.name && p.output === pin.output) }));
    for (const { pin, found } of pins) {
      if (!found) { if (!pin.hidden) out.push(`${have.title}: pin ${pin.name} is gone`); continue; }
      if (found.orphaned) out.push(`${have.title}: pin ${pin.name} is orphaned`);
      const links = pin.links.filter((name) => !missing.has(name));
      if (found.links.length < links.length) out.push(`${have.title}: pin ${pin.name} lost a wire to ${links.join(', ')}`);
      if (!pin.output && !pin.hidden && !links.length && pin.value && !untyped && want.cls !== 'MaterialGraphNode' && !same(pin.value, found.value)) {
        out.push(`${have.title}: ${pin.name}=${pin.value} became "${found.value}"`);
      }
    }
  }
  return out;
}

const failed = cases.flatMap((wanted, i) => {
  const got = results[i];
  const found = got?.id === wanted.id ? problems(wanted, got) : ['no result'];
  return found.length ? [{ id: wanted.id, problems: found }] : [];
});
writeFileSync(join(work, 'failed.json'), JSON.stringify(failed, null, 1));
for (const { id, problems: found } of failed.slice(0, 80)) console.log(`${id}\n  ${found.slice(0, 6).join('\n  ')}`);
console.log(`${cases.length - failed.length} of ${cases.length} pasted as written; ${failed.length} did not (tools/ue-export/Saved/paste-check/failed.json).`);
process.exitCode = failed.length ? 1 : 0;
