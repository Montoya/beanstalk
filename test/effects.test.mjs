import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { blocks } from '../game/blocks.mjs';
import { Machine } from '../src/machine.mjs';
import { effects } from '../src/effects.mjs';

function setup() {
  const read = name => readFileSync(new URL('../game/' + name, import.meta.url));
  const m = new Machine(blocks, read('engine.bin'), read('script.bin'));
  m.hook(0x41818f, 1, (_, size) => m.alloc(size), true);
  m.hook(0x417d4d, 1, () => {}, true);
  const cd = [], levels = [];
  const game = {
    m, palettes: new Map(), palette: new Uint32Array(256).fill(0xff000000),
    originX: 0, originY: 480,
    audio: {
      volume: (...args) => levels.push(args),
      stopCD: () => cd.push('stop'),
      playCD: (...args) => cd.push(args),
      cdDuration: () => 63
    }
  };
  const step = effects(game);
  // Drive the same SEFFECT wrappers the game DLL calls.
  const start = p => m.invoke(0x4130b0, p);
  const active = p => m.invoke(0x413130, p);
  const started = p => m.invoke(0x413140, p);
  const advance = ticks => {
    for (let i = 0; i < ticks * 2; i++) step();
  };
  return {game, m, step, cd, levels, start, active, started, advance};
}

test('palette and volume transitions share the original effect clock', () => {
  const {m, game, levels, start, active, started, advance} = setup();
  const p = m.alloc(32);
  game.palettes.set(p, new Uint32Array(256).fill(0xff209fff));
  const fade = m.invoke(0x413290, m.alloc(12), 12, p);
  const volume = m.invoke(0x413320, m.alloc(8), 12, 255, -1);
  for (const effect of [fade, volume]) {
    assert.equal(started(effect), 0);
    start(effect);
    assert.equal(started(effect), 1);
    assert.equal(active(effect), 1);
  }
  advance(6);
  assert.equal(game.palette[128], 0xff104f7f);
  assert.deepEqual(levels, [[12, 255, -1]]);
  advance(6);
  assert.equal(game.palette[128], 0xff209fff);
  assert.equal(game.palette[0], 0xff000000);
  assert.equal(game.palette[255], 0xffffffff);
  assert.equal(active(fade), 0);
  assert.equal(active(volume), 0);
  assert.deepEqual(levels.at(-1), [0, 255]);
});

test('CD playback and credits scroll can finish independently or stop on a click', () => {
  const {m, game, step, cd, start, active, advance} = setup();
  const track = m.invoke(0x4133b0, m.alloc(8), 2, 0, 0, -1, -1);
  const pan = m.invoke(0x413200, m.alloc(8), 480, 0, -1);
  start(track);
  start(pan);
  advance(6);
  assert.equal(game.originY, 474);
  assert.deepEqual(cd, [[2, 0, 63]]);
  m.invoke(0x4130f0, pan); // Pause the scroll for six game ticks.
  advance(6);
  assert.equal(game.originY, 474);
  m.invoke(0x413110, pan);
  advance(474);
  assert.equal(game.originY, 0);
  assert.equal(active(pan), 0);
  assert.equal(active(track), 1);
  advance(63 * 12 - 486);
  assert.equal(active(track), 0);
  assert.deepEqual(cd, [[2, 0, 63], 'stop']);
  start(track);
  advance(1);
  m.invoke(0x4130d0, track);
  assert.equal(active(track), 0);
  assert.equal(cd.at(-1), 'stop');
  step.reset();
  assert.equal(m.r16(0x422912), 0);
});
