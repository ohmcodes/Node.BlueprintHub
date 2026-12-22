/**
 * Pulls the graph editor's look out of an installed Unreal Engine into the viewer.
 *
 *   npm run sync:engine-style -- "D:\UE5 Engines\UE_5.9" [out-folder]
 *
 * Values come from the editor's source, images from its content. It writes
 * public/js/viewer/engine-style.js, public/css/engine-style.css and public/img/engine/.
 * Layout is not generated: the editor draws it in C++, so it lives in viewer.css by hand.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const [root, out = join(import.meta.dirname, '..')] = process.argv.slice(2);
const engine = root && existsSync(join(root, 'Engine')) ? join(root, 'Engine') : root ?? '';
if (!existsSync(join(engine, 'Source/Editor'))) {
  console.error('Give the engine folder, for example: npm run sync:engine-style -- "D:\\UE5 Engines\\UE_5.9"');
  process.exit(1);
}

const read = (path: string) => readFileSync(join(engine, path), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const settings = read('Source/Editor/GraphEditor/Private/GraphEditorSettings.cpp');
const style = read('Source/Editor/EditorStyle/Private/StarshipStyle.cpp');
const missing: string[] = [];
const need = <T>(value: T | undefined | null, what: string, fallback: T): T => {
  if (value === undefined || value === null) missing.push(what);
  return value ?? fallback;
};

// --- Colours ------------------------------------------------------------------------------------
const srgb = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0');
};
/** `1.0f, 0.5f, 0.f` (linear) to `#rrggbb`. */
const hex = (args: string) => `#${args.split(',').slice(0, 3).map((n) => srgb(parseFloat(n))).join('')}`;
const byName = (suffix: string) => new Map([...settings.matchAll(new RegExp(`(\\w+)${suffix}\\s*=\\s*FLinearColor\\(([^)]*)\\)`, 'g'))]
  .map((m) => [m[1], hex(m[2])]));

const pinSettings = byName('PinTypeColor');
const PIN_NAMES: Record<string, string> = {
  exec: 'Execution', bool: 'Boolean', byte: 'Byte', enum: 'Byte', class: 'Class', int: 'Int', int64: 'Int64',
  float: 'Float', double: 'Double', real: 'Real', name: 'Name', delegate: 'Delegate', object: 'Object',
  softobject: 'SoftObject', softclass: 'SoftClass', interface: 'Interface', string: 'String', text: 'Text',
  struct: 'Struct', wildcard: 'Wildcard',
};
const pinColours = Object.fromEntries(Object.entries(PIN_NAMES)
  .map(([category, name]) => [category, need(pinSettings.get(name), `pin colour ${name}`, '#8a8a8a')]));
const structColours = Object.fromEntries(['Vector', 'Rotator', 'Transform']
  .map((name) => [name, need(pinSettings.get(name), `pin colour ${name}`, '#8a8a8a')]));
const titleColours = byName('NodeTitleColor');

// --- Icons --------------------------------------------------------------------------------------
const brushes = new Map([...style.matchAll(/Set\(\s*"([\w.]+)",\s*new IMAGE_BRUSH_SVG\(\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
const icons = new Map<string, string>(); // file name without extension -> source path under a Slate folder
function icon(brush: string) {
  const path = brushes.get(brush);
  if (!path) return undefined;
  const name = basename(path).replace(/^icon_Blueprint_/, '');
  icons.set(name, `${path}.svg`);
  return name;
}

// --- Per node class -----------------------------------------------------------------------------
const nodeFolders = ['Source/Editor/BlueprintGraph/Private', 'Source/Editor/AnimGraph/Private',
  'Source/Editor/UnrealEd/Private'];
const nodeSource = nodeFolders.filter((f) => existsSync(join(engine, f))).flatMap((folder) =>
  (readdirSync(join(engine, folder), { recursive: true }) as string[])
    .filter((f) => /(K2Node|AnimGraphNode|MaterialGraphNode|EdGraphNode)\w*\.cpp$/.test(f))
    .map((f) => read(join(folder, f)))).join('\n');

/** The body of `UClass::method`, up to the closing brace at the start of a line. */
function methods(method: string) {
  return new Map([...nodeSource.matchAll(new RegExp(`\\bU(\\w+)::${method}\\([^)]*\\)\\s*const\\s*\\n\\{([\\s\\S]*?)\\n\\}`, 'g'))]
    .map((m) => [m[1], m[2].replace(/\/\/.*$/gm, '')]));
}

const nodeTints: Record<string, string> = {};
const manual: string[] = [];
for (const [cls, body] of methods('GetNodeTitleColor')) {
  const returns = [...body.matchAll(/return\s+([^;]+);/g)].map((m) => m[1].trim());
  const literal = returns.length === 1 ? /^FLinearColor\(([\d.f,\s]+)\)$/.exec(returns[0])?.[1] : undefined;
  const setting = returns.length === 1 ? /->(\w+?)NodeTitleColor$/.exec(returns[0])?.[1] : undefined;
  if (literal) nodeTints[cls] = hex(literal);
  else if (setting && titleColours.has(setting)) nodeTints[cls] = titleColours.get(setting)!;
  else if (returns.length === 1 && returns[0] === 'FLinearColor::White') nodeTints[cls] = '#ffffff';
  else manual.push(cls);
}

// --- What a class inherits ------------------------------------------------------------------------
// Read from the headers: a class with no colour or shape of its own takes its parent's.
const classes = new Map<string, { parent: string; body: string }>();
for (const folder of ['Source/Editor/BlueprintGraph/Classes', 'Source/Editor/BlueprintGraph/Public']) {
  if (!existsSync(join(engine, folder))) continue;
  for (const file of (readdirSync(join(engine, folder), { recursive: true }) as string[]).filter((f) => f.endsWith('.h'))) {
    const header = read(join(folder, file));
    const found = [...header.matchAll(/^class\s+(?:\w+_API\s+)?U(K2Node\w*)\s*:\s*public\s+U(\w+)/gm)];
    found.forEach((m, i) => classes.set(m[1], { parent: m[2], body: header.slice(m.index, found[i + 1]?.index) }));
  }
}
/** The class and its parents, nearest first. */
function chain(cls: string) {
  const out: string[] = [];
  for (let c: string | undefined = cls; c && !out.includes(c); c = classes.get(c)?.parent) out.push(c);
  return out;
}
const pureBodies = methods('IsNodePure');
/** The answer of the nearest class that declares a yes or no method. */
function answers(cls: string, method: string) {
  const own = chain(cls).find((c) => new RegExp(`\\b${method}\\(\\)\\s*const`).test(classes.get(c)?.body ?? ''));
  if (!own) return false;
  const inline = new RegExp(`\\b${method}\\(\\)\\s*const[^;{]*\\{\\s*return\\s+(\\w+)`).exec(classes.get(own)!.body)?.[1];
  const defined = method === 'IsNodePure' ? /^\s*return\s+true;\s*$/.test((pureBodies.get(own) ?? '').replace(/[{}]/g, '')) : false;
  return inline === 'true' || defined;
}
const variableClasses: string[] = [];
const callClasses: string[] = [];
for (const cls of [...classes.keys()].sort()) {
  if (answers(cls, 'DrawNodeAsVariable')) variableClasses.push(cls);
  if (chain(cls).includes('K2Node_CallFunction')) callClasses.push(cls);
  const owner = chain(cls).find((c) => c === 'K2Node' || /\bGetNodeTitleColor\(\)/.test(classes.get(c)?.body ?? ''));
  if (nodeTints[cls] || !owner) continue;
  const inherited = owner === 'K2Node'
    ? titleColours.get(answers(cls, 'IsNodePure') ? 'PureFunctionCall' : 'FunctionCall')
    : nodeTints[owner];
  if (inherited) nodeTints[cls] = inherited;
}
need(variableClasses.includes('K2Node_Self') || undefined, 'variable-shaped classes', false);

const nodeIcons: Record<string, string> = {};
for (const [cls, body] of methods('GetIconAndTint')) {
  const names = [...new Set([...body.matchAll(/"((?:GraphEditor|Kismet)\.[\w.]+_16x)"/g)].map((m) => m[1]))];
  const name = names.length === 1 ? icon(names[0]) : undefined;
  if (name) nodeIcons[cls] = name;
}

// The standard macros pick their icon by macro name inside one method.
const macroIcons: Record<string, string> = {};
const macroBody = methods('GetIconAndTint').get('K2Node_MacroInstance') ?? '';
for (const branch of macroBody.matchAll(/if\s*\(([^{]*?)\)\s*\{\s*IconName\s*=\s*"([\w.]+)"/g)) {
  const name = icon(branch[2]);
  for (const macro of branch[1].matchAll(/TEXT\(\s*"([^"]+)"\s*\)/g)) if (name) macroIcons[macro[1]] = name;
}
for (const brush of ['GraphEditor.Function_16x', 'GraphEditor.Macro_16x', 'GraphEditor.Event_16x']) {
  need(icon(brush), `icon ${brush}`, '');
}

// --- Compact nodes: CompactNodeTitle on the engine's library functions ---------------------------
const compactTitles: Record<string, string> = {};
const libraries = 'Source/Runtime/Engine/Classes/Kismet';
for (const file of readdirSync(join(engine, libraries)).filter((f) => f.endsWith('.h'))) {
  // A UFUNCTION(...) line, then the declaration it applies to.
  for (const m of read(join(libraries, file)).matchAll(/UFUNCTION\((.*)\)\s*\n\s*([^\n]+)/g)) {
    const title = /CompactNodeTitle\s*=\s*"((?:\\.|[^"])*)"/.exec(m[1])?.[1];
    const name = /(\w+)\s*\(/.exec(m[2].replace(/UE_DEPRECATED\([^)]*\)/g, ''))?.[1];
    if (title && name) compactTitles[name] = title === '->' ? '\u2022' : title;
  }
}
// Promotable operators carry only the operation name: take the title most of its overloads use.
const families = new Map<string, Map<string, number>>();
for (const [name, title] of Object.entries(compactTitles)) {
  const family = name.split('_')[0];
  if (family === 'Array') continue;
  const titles = families.get(family) ?? new Map<string, number>();
  families.set(family, titles.set(title, (titles.get(title) ?? 0) + 1));
}
const operators = Object.fromEntries([...families]
  .map(([family, titles]) => [family, [...titles].sort((a, b) => b[1] - a[1])[0][0]]));

// --- Material expressions -----------------------------------------------------------------------
// The editor picks a material node's title colour and caption from the expression inside it.
const expressions = new Map<string, { parent: string; named: boolean }>();
const expressionHeaders = 'Source/Runtime/Engine/Public/Materials';
for (const file of readdirSync(join(engine, expressionHeaders)).filter((f) => /^MaterialExpression\w*\.h$/.test(f))) {
  const header = read(join(expressionHeaders, file));
  const found = [...header.matchAll(/^class\s+(?:\w+_API\s+)?UMaterialExpression(\w*)\s*:\s*public\s+U(\w+)/gm)];
  found.forEach((m, i) => expressions.set(m[1], {
    parent: m[2].replace(/^MaterialExpression/, ''),
    named: /HasAParameterName\(\)[^;{]*\{\s*return\s+true/.test(header.slice(m.index, found[i + 1]?.index)),
  }));
}
const lineage = (cls: string) => {
  const out: string[] = [];
  for (let c: string | undefined = cls; c && !out.includes(c); c = expressions.get(c)?.parent) out.push(c);
  return out;
};
const title = (name: string) => need(titleColours.get(name), `title colour ${name}`, '#aaeda0');
const setting = (name: string) => need(pinSettings.get(name), `pin colour ${name}`, '#8a8a8a');
// In the order of UMaterialGraphNode::GetNodeTitleColor; the first rule that fits wins.
const materialRules: [string[], string][] = [
  [['StaticBool'], setting('Boolean')],
  [['Constant', 'ScalarParameter'], setting('Float')],
  [['Constant2Vector', 'Constant3Vector', 'Constant4Vector', 'VectorParameter'], setting('Vector')],
  [['TextureBase', 'SparseVolumeTextureBase', 'FontSample'], setting('Object')],
  [['FunctionInput', 'TextureCoordinate'], title('Event')],
  [['MaterialFunctionCall', 'MaterialAttributeLayers'], title('FunctionCall')],
  [['FunctionOutput', 'MaterialLayerOutput', 'CustomOutput'], title('Result')],
  [['SubstrateBSDF', 'SubstrateUtilityBase'], '#b51de6'],
];
const materialTints: Record<string, string> = {};
for (const cls of expressions.keys()) {
  const line = lineage(cls);
  const rule = cls === 'StaticBoolParameter' ? materialRules[0]
    : materialRules.find(([of]) => of.some((c) => line.includes(c)));
  // Parameters are teal unless a rule above already gave them a colour.
  const named = line.includes('DynamicParameter') || line.some((c) => expressions.get(c)?.named);
  if (rule) materialTints[cls] = rule[1];
  else if (named) materialTints[cls] = '#008080';
}
need(materialTints.Constant && materialTints.TextureSample ? true : undefined, 'material title colours', false);

// A caption that is one fixed text; the ones built from values are worded in kinds.js.
const materialCaptions: Record<string, string> = {};
const expressionSources = 'Source/Runtime/Engine/Private/Materials';
for (const file of readdirSync(join(engine, expressionSources)).filter((f) => /^MaterialExpression\w*\.cpp$/.test(f))) {
  for (const m of read(join(expressionSources, file)).matchAll(/\bUMaterialExpression(\w+)::GetCaption\([^)]*\)\s*const\s*\n\{([\s\S]*?)\n\}/g)) {
    const adds = m[2].split('\n').filter((l) => l.includes('OutCaptions.Add(') && !l.includes('ParameterName'));
    const text = adds.length === 1 ? /OutCaptions\.Add\(\s*(?:FString\()?\s*TEXT\("([^"%]*)"\)\s*\)/.exec(adds[0])?.[1] : undefined;
    if (text) materialCaptions[m[1]] = text;
  }
}
need(materialCaptions.LinearInterpolate, 'material captions', '');

// --- Enums --------------------------------------------------------------------------------------
// A pin holds an enum value's code name; the editor lists and shows their display names.
const enums: Record<string, [string, string][]> = {};
const spaced = (name: string) => name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim();
for (const module of ['CoreUObject', 'Engine', 'InputCore', 'SlateCore', 'Slate', 'UMG', 'AIModule', 'NavigationSystem', 'GameplayTags']) {
  for (const visibility of ['Classes', 'Public']) {
    const folder = join('Source/Runtime', module, visibility);
    if (!existsSync(join(engine, folder))) continue;
    for (const file of (readdirSync(join(engine, folder), { recursive: true }) as string[]).filter((f) => f.endsWith('.h'))) {
      const header = read(join(folder, file)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|#).*$/gm, '').replace(/([,{}\w)])[ \t]*\/\/.*$/gm, '$1');
      const found = header.matchAll(/UENUM\s*\([^\n]*\n\s*(?:namespace\s+(\w+)\s*\{\s*enum\s+\w+|enum\s+(?:class\s+)?(\w+))[^{;]*\{([\s\S]*?)\}/g);
      for (const m of found) {
        const entries = [...m[3].matchAll(/(\w+)\s*(?:=[^,U]+)?(?:\s*UMETA\s*\(((?:"(?:\\.|[^"\\])*"|[^()"]|\([^()]*\))*)\))?\s*(?:,|$)/g)]
          .filter((e) => !/(^|_)MAX$/i.test(e[1]) && !/\bHidden\b/.test((e[2] ?? '').replace(/"(?:\\.|[^"\\])*"/g, '')))
          .map((e): [string, string] => [e[1], /DisplayName\s*=\s*"((?:\\.|[^"\\])*)"/.exec(e[2] ?? '')?.[1] ?? spaced(e[1])]);
        if (entries.length) enums[m[1] ?? m[2]] = entries;
      }
    }
  }
}
need(enums.ESpawnActorCollisionHandlingMethod, 'enum values', []);

// --- Editor style values ------------------------------------------------------------------------
const linear = (brush: string) => {
  const args = new RegExp(`"${brush.replace(/\./g, '\\.')}",\\s*FLinearColor\\(([^)]*)\\)`).exec(style)?.[1];
  return need(args && hex(args), brush, '#222222');
};
/** Slate point sizes are 4/3 CSS pixels. */
const fontSize = (brush: string) => {
  const name = brush.replace(/\./g, '\\.');
  const font = '\\.SetFont\\(\\s*DEFAULT_FONT\\(\\s*"\\w+",\\s*(\\d+)';
  // The style is either written inside Set() or built in a variable just before it.
  let points = new RegExp(`"${name}",\\s*FTextBlockStyle\\(NormalText\\)\\s*${font}`).exec(style)?.[1];
  const set = new RegExp(`Set\\(\\s*"${name}",\\s*(\\w+)\\s*\\)`).exec(style);
  if (!points && set) {
    const before = style.slice(0, set.index);
    points = [...before.matchAll(new RegExp(`\\b${set[1]}\\s*=\\s*FTextBlockStyle\\(NormalText\\)\\s*${font}`, 'g'))].at(-1)?.[1];
  }
  return `${Number((need(Number(points) || undefined, brush, 9) * 4 / 3).toFixed(2))}px`;
};
/** A box brush margin, `16.f/64.f, 25.f/64.f, ...` (left, top, right, bottom), as image pixels in CSS order. */
const slice = (brush: string) => {
  const args = new RegExp(`"${brush.replace(/\./g, '\\.')}",\\s*new BOX_BRUSH\\(\\s*"[^"]+",\\s*FMargin\\(([^)]*)\\)`).exec(style)?.[1];
  const parts = need(args, brush, '16.f/64.f').split(',').map((p) => Math.round(parseFloat(p)));
  const [left, top = left, right = left, bottom = top] = parts;
  return `${top} ${right} ${bottom} ${left}`;
};
const px = (value: string) => value.split(' ').map((n) => `${n}px`).join(' ');
const slices = { body: slice('Graph.Node.Body'), var: slice('Graph.VarNode.Body'), gloss: slice('Graph.VarNode.Gloss') };
const css: Record<string, string> = {
  'grid-line': linear('Graph.Panel.GridLineColor'),
  'grid-rule': linear('Graph.Panel.GridRuleColor'),
  'title-size': fontSize('Graph.Node.NodeTitle'),
  'comment-size': fontSize('Graph.CommentBlock.Title'),
  'subtitle-size': fontSize('Graph.Node.NodeTitleExtraLines'),
  'pin-size': fontSize('Graph.Node.PinName'),
  'symbol-size': fontSize('Graph.CompactNode.Title'),
  'tint-function': need(titleColours.get('FunctionCall'), 'function colour', '#79c9ff'),
  'tint-pure': need(titleColours.get('PureFunctionCall'), 'pure colour', '#aaeda0'),
  'tint-event': need(titleColours.get('Event'), 'event colour', '#ff0000'),
  'tint-cast': nodeTints.K2Node_DynamicCast ?? '#00c4ce',
  'body-slice': slices.body, 'body-width': px(slices.body),
  'var-slice': slices.var, 'var-width': px(slices.var),
  'gloss-slice': slices.gloss, 'gloss-width': px(slices.gloss),
};

// --- Write ---------------------------------------------------------------------------------------
const images = [
  ...['RegularNode_body', 'RegularNode_title_gloss', 'RegularNode_color_spill', 'RegularNode_title_highlight',
    'VarNode_body', 'VarNode_color_spill', 'VarNode_gloss', 'Pin_connected_VarA', 'Pin_disconnected_VarA',
    'ArrayPin_connected', 'ArrayPin_disconnected', 'Replicated', 'MessageIcon', 'AuthorityOnly', 'ClientEvent', 'LatentIcon', 'InterfaceEventIcon'].map((n) => `Graph/${n}.png`),
  'Old/Graph/ExecPin_Connected.png', 'Old/Graph/ExecPin_Disconnected.png',
  // The Set and Map pins.
  ...['pillset', 'pillmapkey', 'pillmapvalue'].map((n) => `Starship/Blueprints/${n}.svg`),
  ...icons.values(),
];
const slate = ['Content/Editor/Slate', 'Content/Slate'];
const imageDir = join(out, 'public/img/engine');
mkdirSync(imageDir, { recursive: true });
let copied = 0;
for (const image of images) {
  const from = slate.map((dir) => join(engine, dir, image)).find(existsSync);
  if (!from) { missing.push(`image ${image}`); continue; }
  copyFileSync(from, join(imageDir, basename(image).replace(/^icon_Blueprint_/, '')));
  copied++;
}

const buildFile = join(engine, 'Build/Build.version');
const build = existsSync(buildFile) ? JSON.parse(readFileSync(buildFile, 'utf8')) : undefined;
const version = build ? `${build.MajorVersion}.${build.MinorVersion}` : 'unknown';
const note = `Generated by scripts/sync-engine-style.ts from Unreal Engine ${version}. Do not edit.`;
const sorted = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)));
const table = (name: string, map: Record<string, string>) =>
  `export const ${name} = /** @type {Record<string, string>} */ (${JSON.stringify(sorted(map), null, 1)});\n`;

mkdirSync(join(out, 'public/js/viewer'), { recursive: true });
mkdirSync(join(out, 'public/css'), { recursive: true });
writeFileSync(join(out, 'public/js/viewer/engine-style.js'), `// ${note}\n`
  + table('PIN_COLOURS', pinColours) + table('STRUCT_COLOURS', structColours) + table('NODE_TINTS', nodeTints)
  + table('NODE_ICONS', nodeIcons) + table('MACRO_ICONS', macroIcons) + table('COMPACT_TITLES', compactTitles)
  + table('OPERATORS', operators)
  + table('MATERIAL_TINTS', materialTints) + table('MATERIAL_CAPTIONS', materialCaptions)
  + `export const VARIABLE_CLASSES = ${JSON.stringify(variableClasses)};\n`
  + `export const CALL_CLASSES = ${JSON.stringify(callClasses)};\n`);
writeFileSync(join(out, 'public/js/viewer/engine-enums.js'), `// ${note}\n`
  + `export const ENUMS = /** @type {Record<string, [string, string][]>} */ (${JSON.stringify(Object.fromEntries(Object.entries(enums).sort(([a], [b]) => (a < b ? -1 : 1))))});\n`);
writeFileSync(join(out, 'public/css/engine-style.css'),
  `/* ${note} */\n:root {\n${Object.entries(css).map(([k, v]) => `  --gv-${k}: ${v};`).join('\n')}\n}\n`);
writeFileSync(join(imageDir, 'README.txt'), `Images copied from the Unreal Engine ${version} editor. (c) Epic Games, Inc.\n`
  + 'Not covered by this repository\'s licence. To remove them, delete this folder and the "Engine images" block\n'
  + 'in public/css/viewer.css. To refresh them: npm run sync:engine-style -- "<engine folder>"\n');

console.log(`Unreal Engine ${version}: ${Object.keys(nodeTints).length} node colours, ${Object.keys(nodeIcons).length} node icons, `
  + `${Object.keys(macroIcons).length} macro icons, ${Object.keys(compactTitles).length} compact titles, ${copied} images.`);
if (manual.length) console.log(`Colour decided in code, check by eye: ${manual.sort().join(', ')}`);
if (missing.length) console.log(`Not found, defaults used: ${missing.join(', ')}`);
