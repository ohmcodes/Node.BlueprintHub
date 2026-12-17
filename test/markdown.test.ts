import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderMarkdown } from '../src/libs/markdown.ts';

describe('markdown', () => {
  it('shows own images inline and outside images as links', () => {
    assert.match(renderMarkdown('![shot](/blueprint/abc/images/1)'), /<img src="\/blueprint\/abc\/images\/1" alt="shot">/);
    const outside = renderMarkdown('![pixel](https://tracker.example/p.gif)');
    assert.doesNotMatch(outside, /<img/);
    assert.match(outside, /<a href="https:\/\/tracker\.example\/p\.gif" rel="nofollow ugc noopener">pixel<\/a>/);
    assert.doesNotMatch(renderMarkdown('![x](//tracker.example/p.gif)'), /<img/);
    assert.doesNotMatch(renderMarkdown('![x](javascript:alert(1))'), /<(a|img)\b/);
  });
});
