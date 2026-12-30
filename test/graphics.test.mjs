import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadGame } from './helpers.mjs';
import { bitmap, blit, colorize, cursorImage, drawFrame, palette, path } from '../src/graphics.mjs';

const { assets, script } = loadGame();

test('every US 1.0 bitmap decodes and every path addresses valid sprite frames', () => {
  const counts = { backgrounds: 0, sprites: 0, paths: 0, steps: 0, palettes: 0 };
  for (const key of Object.keys(assets.index)) {
    const [type, id] = key.split('-').map(Number);
    if (type === 1) {
      assert.equal(palette(assets.get(type, id)).length, 256);
      counts.palettes++;
    } else if (type === 2) {
      for (let i = 0; i < assets.count(type, id); i++) {
        const frame = bitmap(assets.get(type, id, i));
        assert.equal(frame.pixels.length, frame.width * frame.height);
        if (frame.transparent) counts.sprites++;
        else counts.backgrounds++;
      }
    } else if (type === 4) {
      const steps = path(assets.get(type, id));
      counts.paths++;
      counts.steps += steps.length;
      assert.equal(steps.length, assets.count(2, id));
      for (const {frame, mode} of steps) assert.equal(assets.get(2, id, frame)[0], mode);
    }
  }
  assert.deepEqual(counts, { backgrounds: 35, sprites: 32203, paths: 503, steps: 32203, palettes: 35 });
});

test('composited title, projector pan, and two delta formats match inspected frames', () => {
  const cases = [
    // scene, sprite, frame, horizontal scroll, SHA-256 of RGBA
    [81, 0, 0, 0, '4566b4d652b48f604df2774da3bf2649700a43a044fcd00547d060bb5d151a95'],
    [1, 11001, 0, 640, '6cb770909c3083c210277e8fc99c61dfd3ed97c91ae1bb8fe7fac1ba05b763ad'],
    [34, 343001, 6, 0, 'a19b8f03d0b98a57f9f21f07d756d21dbee46979e3f9943563fc3ad59bcae489'],
    [10, 103001, 7, 0, '761895dcdfed7676a39c408aa215ed7331198fe44e627fef8b8432f2a0104aa6']
  ];
  for (const [scene, id, index, x, digest] of cases) {
    const background = scene * 10000 + 1;
    const target = new Uint8Array(640 * 480);
    blit(target, bitmap(assets.get(2, background)), -x);
    if (id) drawFrame(target, assets, id, path(assets.get(4, id)), index, x);
    const rgba = colorize(target, palette(assets.get(1, background)), new Uint32Array(target.length));
    assert.equal(createHash('sha256').update(rgba).digest('hex'), digest);
  }
});

test('seeking forward and backward across keyframes gives the same deltas as playback', () => {
  const id = 343001;
  const steps = path(assets.get(4, id));
  const render = (sequence, index) => {
    const target = new Uint8Array(640 * 480);
    drawFrame(target, assets, id, sequence, index);
    return target;
  };
  const sequential = Array.from({length: 28}, (_, i) => render(steps, i));
  for (const i of [4, 9, 11, 19, 8, 27, 27, 0]) assert.deepEqual(render(steps, i), sequential[i]);
});

test('engine cursor order preserves original click offsets and masks', () => {
  const images = Array.from({length: 8}, (_, i) => cursorImage(script, i + 2));
  assert.deepEqual(images.map(({x, y, pixels}) => [x, y, pixels.filter(Boolean).length]), [
    [3, 1, 521], [15, 14, 490], [3, 1, 521], [1, 13, 368],
    [30, 14, 368], [16, 2, 367], [15, 29, 367], [16, 15, 716]
  ]);
});
