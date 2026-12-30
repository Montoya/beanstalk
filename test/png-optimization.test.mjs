import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { chunk, makeSheet } from '../tools/sheets.mjs';
import { recompressPng } from '../tools/optimize-png.mjs';

function sprite(index) {
  const pixels = new Uint8Array(16 * 8).fill(41);
  pixels[1] = index;
  const colors = Uint32Array.from({length: 256}, (_, i) => 0xff000000 | i);
  return makeSheet([{width: 16, height: 8, mode: 0x57, pixels}], colors);
}

// Use stored DEFLATE blocks to guarantee a larger, valid source PNG on any
// zlib version. makeSheet always writes one IDAT immediately before IEND.
const small = sprite(255);
const idat = small.indexOf('IDAT') - 4;
const compressed = small.subarray(idat + 8, -16);
const rows = inflateSync(compressed);
const large = Buffer.concat([
  small.subarray(0, idat),
  chunk('IDAT', deflateSync(rows, {level: 0})),
  small.subarray(-12)
]);

test('smaller IDAT is accepted while retaining the complete original metadata', () => {
  const palette = small.indexOf('PLTE') - 4;
  const bounds = small.indexOf('beAN') - 4;
  const reordered = Buffer.concat([
    small.subarray(0, palette), small.subarray(bounds, idat),
    small.subarray(palette, bounds), small.subarray(idat)
  ]);
  const stripped = Buffer.concat([
    small.subarray(0, palette), chunk('PLTE', Buffer.alloc(768)), small.subarray(idat)
  ]);
  const split = Buffer.concat([
    small.subarray(0, idat), chunk('IDAT', compressed.subarray(0, 5)),
    chunk('IDAT', compressed.subarray(5)), small.subarray(-12)
  ]);
  assert.ok(large.length > small.length);
  for (const candidate of [small, reordered, stripped, split]) {
    assert.deepEqual(recompressPng(large, candidate), small);
  }
});

test('discarding metadata cannot disguise an increase in compressed image size', () => {
  const stripped = Buffer.concat([
    large.subarray(0, large.indexOf('tRNS') - 4), large.subarray(idat)
  ]);
  assert.ok(stripped.length < small.length);
  assert.deepEqual(recompressPng(small, large), small);
  assert.deepEqual(recompressPng(small, stripped), small);
});

test('a visually transparent change from skip to erase is rejected', () => {
  const changed = sprite(0);
  assert.ok(changed.length < large.length);
  assert.throws(() => recompressPng(large, changed), /scanlines/);
});
