import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_COMMENT, setComment } from '../public/js/viewer/edit.js';
import { property, unescape } from '../public/js/viewer/kinds.js';
import { parseNodes } from '../public/js/viewer/parse.js';

const block = (cls: string, name: string, ...lines: string[]) =>
  [`Begin Object Class=/Script/${cls} Name="${name}"`, ...lines.map((l) => `   ${l}`), 'End Object'].join('\n');
const graph = `${block('BlueprintGraph.K2Node_CallFunction', 'A', 'NodePosX=16', 'NodeGuid=A0')}
${block('BlueprintGraph.K2Node_CallFunction', 'B', 'NodeGuid=B0')}
`;
const comment = (content: string, at = 0) => unescape(property(parseNodes(content)[at], 'NodeComment'));

test('a comment is written escaped on its own node, changed, and removed without a trace', () => {
  const typed = 'say "hi" to C:\\new\nsecond line';
  const added = setComment(graph, 'A', typed);
  assert.ok(added.includes('NodeComment="say \\"hi\\" to C:\\\\new\\r\\nsecond line"\n   bCommentBubbleVisible=True\nEnd Object'));
  assert.equal(comment(added), typed);
  assert.equal(parseNodes(added).length, 2);
  assert.equal(parseNodes(added)[1].raw, parseNodes(graph)[1].raw);

  const changed = setComment(added.replace('   bCommentBubbleVisible=True', '   bCommentBubblePinned=True\n$&'), 'A', 'other');
  assert.equal(comment(changed), 'other');
  assert.equal(changed.match(/NodeComment=/g)?.length, 1);
  assert.equal(changed.match(/bCommentBubbleVisible=/g)?.length, 1);
  assert.match(changed, /bCommentBubblePinned=True/);

  assert.equal(setComment(changed, 'A', '  \n '), graph);
  assert.ok(comment(setComment(graph, 'A', 'x'.repeat(5000))).length === MAX_COMMENT);
  // Text cannot end the line and start a node of its own.
  assert.equal(parseNodes(setComment(graph, 'A', 'a\r\nEnd Object\nBegin Object Name="Z"')).length, 2);
});

test('a material node keeps its comment on the expression too', () => {
  const material = block('UnrealEd.MaterialGraphNode', 'MaterialGraphNode_0',
    'Begin Object Class=/Script/Engine.MaterialExpressionAdd Name="MaterialExpressionAdd_0"', 'End Object',
    'Begin Object Name="MaterialExpressionAdd_0"', '   Desc="old"', 'End Object', 'NodeGuid=1') + '\n';
  const added = setComment(material, 'MaterialGraphNode_0', 'new');
  assert.ok(added.includes('      Desc="new"\n      bCommentBubbleVisible=True\n   End Object'));
  assert.ok(added.includes('   NodeComment="new"\n   bCommentBubbleVisible=True\nEnd Object'));
  assert.doesNotMatch(added, /"old"/);
  assert.doesNotMatch(setComment(added, 'MaterialGraphNode_0', ''), /Desc=|NodeComment|bCommentBubble/);
});

test('a comment box keeps its title', () => {
  const box = `${block('UnrealEd.EdGraphNode_Comment', 'C', 'NodeComment="Title"')}\n`;
  assert.equal(setComment(box, 'C', 'other'), box);
});
