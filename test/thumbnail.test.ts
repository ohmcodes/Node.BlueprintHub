import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { thumbnail } from '../src/functions/thumbnail.ts';
import { GLYPHS } from '../src/libs/font.ts';

const sample = readFileSync(join(import.meta.dirname, 'fixtures/preview.txt'), 'utf8').replace(/\r\n/g, '\n');

/** The pixels of one of our PNGs: 8-bit RGB, one IDAT, no row filters. */
function decode(png: Buffer) {
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const at = (x: number, y: number) => [...raw.subarray(y * (width * 3 + 1) + 1 + x * 3).subarray(0, 3)];
  let white = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (at(x, y).every((c) => c > 250)) white++;
  return { width, height, white, at };
}

const call = (name: string, x: number, extra = '') => `Begin Object Class=/Script/BlueprintGraph.K2Node_CallFunction Name="${name}"
   FunctionReference=(MemberName="PrintString")
   NodePosX=${x}
   NodePosY=0
${extra}
End Object`;

describe('link preview image', () => {
  it('has a complete and well formed font', () => {
    for (let code = 32; code < 127; code++) assert.ok(GLYPHS[String.fromCharCode(code)], String.fromCharCode(code));
    for (const [char, glyph] of Object.entries(GLYPHS)) assert.match(glyph, /^\d( ([0-4][0-8])+)*$/, char);
  });

  it('draws the start of a graph large, with titles', () => {
    const image = decode(thumbnail(sample));
    assert.deepEqual([image.width, image.height], [1200, 630]);
    assert.ok(image.white > 2000, `text and exec wires are white: ${image.white}`);
    // A graph much wider than the picture is not shrunk to fit: its far end makes no difference.
    assert.deepEqual(thumbnail(`${sample}\n${call('Far', 90000)}`), thumbnail(`${sample}\n${call('Further', 95000)}`));
  });

  it('copes with empty text, odd numbers and functions only', () => {
    for (const text of ['', call('Huge', 1e999), `${call('A', -1e300)}\n${call('B', 1e300)}`]) {
      assert.equal(decode(thumbnail(text)).width, 1200);
    }
    assert.ok(decode(thumbnail(`#graph graph EventGraph\n\n#graph function Fire\n${call('A', 0)}`)).white > 100);
  });
});
