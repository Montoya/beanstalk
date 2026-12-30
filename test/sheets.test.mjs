import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { makeSheet } from '../tools/sheets.mjs';
import { readSheet, readSheetSync } from '../src/sheets.mjs';

const colors = Uint32Array.from({length: 256}, (_, i) =>
  0xff000000 | ((255 - i) << 16) | (i << 8) | (i ^ 13));
colors[41] = colors[42];

function frame(mode, width, pixels) {
  return {mode, width, height: pixels.length / width, transparent: !!(mode & 4),
    pixels: Uint8Array.from(pixels)};
}

test('the PNG keeps repeated palette entries, original bounds and both transparent indices', async () => {
  const frames = [
    frame(0x1d, 4, [0, 0, 0, 0, 0, 41, 42, 0, 0, 19, 11, 0]),
    frame(0x1d, 3, [41, 42, 0, 19, 11, 0]),
    frame(0x17, 3, [255, 255, 255, 255, 0, 255]),
    frame(0x57, 4, [255, 255, 255, 255, 255, 41, 42, 255, 255, 19, 11, 255]),
    frame(0x1d, 2, [0, 0]),
    frame(0x57, 3, [255, 255, 255]),
  ];
  const png = makeSheet(frames, colors);
  // The first, second and fourth images share a single cropped rectangle.
  // Packing it with the one-pixel erase takes an atlas of just 3 x 2.
  assert.equal(png.readUInt32BE(16), 3);
  assert.equal(png.readUInt32BE(20), 2);
  const offset = png.indexOf('tRNS') + 4;
  assert.equal(png[offset], 0);
  assert.equal(png[offset + 41], 255);
  assert.equal(png[offset + 255], 0);
  for (const sheet of [await readSheet(png), readSheetSync(png, inflateSync)]) {
    assert.deepEqual(sheet.colors, colors);
    for (const i of [3, 1, 4, 2, 5, 0, 2, 2])
      assert.deepEqual({...sheet.frames[i]}, frames[i]);
  }
});

test('a background is an opaque PNG at the original size', async () => {
  const background = frame(0xb1, 3, [0, 41, 42, 42, 41, 255]);
  const png = makeSheet([background], colors);
  assert.equal(png.readUInt32BE(16), 3);
  assert.equal(png.readUInt32BE(20), 2);
  assert.equal(png.indexOf('tRNS'), -1);
  const {frames} = await readSheet(png);
  assert.deepEqual({...frames[0]}, background);
  await assert.rejects(readSheet(png.subarray(0, -15)), /Truncated/);
});
