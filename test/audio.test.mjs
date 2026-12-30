import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadGame } from './helpers.mjs';
import { blocks } from '../game/blocks.mjs';
import { Machine } from '../src/machine.mjs';
import { decodeSound, GameAudio } from '../src/audio.mjs';
import { sounds } from '../src/sound-hooks.mjs';

const { assets, engine, script } = loadGame();

test('all US 1.0 waveforms decode as 22,050 Hz mono', () => {
  let count = 0, parts = 0, samples = 0;
  const digest = createHash('sha256');
  for (const key of Object.keys(assets.index)) {
    const [type, id] = key.split('-').map(Number);
    if (type !== 3) continue;
    const clip = decodeSound(assets, id);
    assert.equal(clip.sampleRate, 22050);
    digest.update(clip.samples);
    samples += clip.samples.length;
    parts += assets.count(type, id);
    count++;
  }
  assert.deepEqual([count, parts, samples], [1180, 7862, 159638784]);
  assert.equal(digest.digest('hex'), '343dd590584afa847153a80e1f1d74ebcf37cbe1c80f4598628a2811a65b8de9');
});

// Compare with a second implementation by invoking the original decoder
// directly. Set FULL_AUDIO=1 to compare all 159 million output bytes.
test('the JavaScript decoder agrees with the translated CD decoder', () => {
  const m = new Machine(blocks, engine, script);
  const decoder = m.alloc(512), output = m.alloc(24576), input = m.alloc(24576);
  const ids = process.env.FULL_AUDIO
    ? Object.keys(assets.index).filter(k => k.startsWith('3-')).map(k => +k.slice(2))
    : [804001, 31003, 31011, 404040, 994099];
  for (const id of ids) {
    const { samples } = decodeSound(assets, id);
    let offset = 0;
    for (let i = 0; i < assets.count(3, id); i++) {
      const part = assets.get(3, id, i).subarray(i ? 0 : 62);
      m.bytes.fill(0, decoder, decoder + 512);
      m.bytes.set(part, output);
      m.bytes.set(part, input);
      m.w32(decoder + 0x50, output);
      m.w32(decoder + 0x54, part.length);
      m.w32(decoder + 0x58, input);
      m.w32(decoder + 0x5c, part.length);
      assert.equal(m.invoke(0x414c90, decoder, 0, 0), 1);
      const p = m.r32(decoder + 0x50), n = m.r32(decoder + 0x54);
      assert.deepEqual(samples.subarray(offset, offset + n), m.bytes.subarray(p, p + n));
      offset += n;
    }
    assert.equal(offset, samples.length);
  }
});

test('translated SSOUND and SANIMATION track the mixer clock and end of playback', () => {
  const m = new Machine(blocks, engine, script);
  m.hook(0x41818f, 1, (_, n) => m.alloc(n), true);
  m.hook(0x403ce0, 0, () => {}, true);
  let now = 0;
  const audio = new GameAudio(assets, () => now);
  const mix = sounds({m, assets, audio});
  const sound = m.invoke(0x410f00, m.alloc(0x34), 31003, 0);
  const animation = m.alloc(24), runtime = m.alloc(0x54);
  m.w32(animation + 12, runtime);
  m.w32(runtime + 0x18, 9);
  m.w32(runtime + 0x24, m.alloc(0x50));
  m.invoke(0x413630, animation, sound, 2); // Sync also loads the clip.
  assert.equal(m.invoke(0x4116d0, sound, 0), 2);
  assert.equal(audio.ticksPlayed(sound), -1000);
  m.invoke(0x411570, animation, sound, 0, -1);
  assert.equal(m.invoke(0x411060, sound), 1);
  assert.equal(audio.duration(31003), 2);
  now = 1000;
  mix();
  assert.equal(m.r32(runtime + 0x4c), 14);
  m.invoke(0x411650, sound);
  now = 4000;
  m.invoke(0x411670, sound);
  m.invoke(0x4110c0, sound);
  assert.equal(m.fpu.pop(), 12);
  now = 5000;
  mix();
  assert.equal(m.invoke(0x411060, sound), 0);
  assert.equal(m.invoke(0x411090, sound), 1);
  assert.equal(m.r32(runtime + 0x48), 0);
  m.invoke(0x411570, animation, sound, 8, -1);
  now = 15000;
  mix();
  assert.equal(m.invoke(0x411060, sound), 1);
  m.invoke(0x411690, sound);
  assert.equal(m.invoke(0x411060, sound), 0);
});

test('credits use the mixed-mode disc audio from track 2', {
  skip: !assets.count(5, 2) && 'Data-only ISO'
}, () => {
  const audio = new GameAudio(assets);
  assert.equal(audio.cdDuration(2), 63);
  assert.equal(createHash('sha256').update(assets.get(5, 2)).digest('hex'),
    'b352f043440bfae806592408d4b3dfbe448f6b08c8359c4c28ee0a83bd1ea175');
  audio.playCD(2);
  assert.equal(audio.cd.to, 63);
  audio.stopAll();
  assert.equal(audio.cd, null);
});

test('Web Audio joins a running clip at the game position and resumes after pauses', t => {
  const sources = [];
  const noop = () => {};
  class Context {
    state = 'running';
    currentTime = 0;
    destination = {};
    createGain() {
      return {
        gain: {cancelScheduledValues: noop, setValueAtTime: noop, linearRampToValueAtTime: noop},
        connect: noop
      };
    }
    createBuffer(channels, length, rate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {data, rate, getChannelData: i => data[i]};
    }
    createBufferSource() {
      const source = {
        connect: noop, disconnect: noop,
        start(...args) { this.when = args; },
        stop() { this.stopped = true; }
      };
      sources.push(source);
      return source;
    }
  }
  globalThis.AudioContext = Context;
  t.after(() => { delete globalThis.AudioContext; });
  let now = 0;
  const audio = new GameAudio(assets, () => now);
  audio.play(1, 31003);
  audio.volume(12, 256, 0);
  now = 500;
  assert.equal(audio.level(), 0.5);
  audio.unlock();
  const [source] = sources;
  assert.deepEqual(source.when, [0, 0.5]);
  assert.equal(source.buffer.rate, 22050);
  const { samples } = decodeSound(assets, 31003);
  assert.deepEqual(source.buffer.data[0], Float32Array.from(samples, n => (n - 128) / 128));
  audio.pause(1);
  assert.equal(source.stopped, true);
  now = 2500;
  audio.resume(1);
  assert.deepEqual(sources[1].when, [0, 0.5]);
  assert.equal(audio.level(), 1);
  audio.stopAll();
  assert.equal(sources[1].stopped, true);
});
