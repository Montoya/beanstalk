// TerraGlyph's type 3 resources consist of a 62-byte WAVE/stream header
// on part zero and independently decodable, at most one-second blocks.
const AUDIO = 3;
const HEADER_SIZE = 62;
const TICKS_PER_SECOND = 12;
const CODE_BITS = [1, 2, 4, 6];
const CODE_OFFSETS = [15, 14, 8, 0];
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readSound(assets, id) {
  const first = assets.get(AUDIO, id, 0);
  if (!first) return null;
  const header = view(first);
  const rate = header.getUint32(4, true);
  const count = header.getUint32(54, true);
  if (header.getUint16(0, true) !== 1 || header.getUint16(2, true) !== 1 ||
      header.getUint16(14, true) !== 8 || rate !== 22050 || !count || count > 65535) {
    throw new Error(`Invalid TGR audio header for ${id}`);
  }

  // The source-length field at +50 includes a few unused samples in some
  // clips. The mixer actually plays the lengths stored in each block.
  const blocks = [];
  let length = 0;
  for (let part = 0; part < count; part++) {
    const bytes = part ? assets.get(AUDIO, id, part) : first.subarray(HEADER_SIZE);
    if (!bytes || bytes.length < 8 || bytes[4] !== 0x10) {
      throw new Error(`Invalid TGR sound ${id}, part ${part}`);
    }
    const size = view(bytes).getUint32(0, true);
    if (!size || size > rate) throw new Error(`Invalid TGR block length ${size}`);
    blocks.push({bytes, size});
    length += size;
  }
  return {blocks, rate, length};
}

// ENGINE.EXE 00414c90..0041511f. Deltas wrap modulo 256. Packets share
// a continuous MSB-first bitstream, even when the next opcode is unaligned.
function expandBlock({bytes, size}, pcm) {
  if (bytes[6] & 0x80) {
    if (bytes.length < 7 + size) throw new Error('Truncated TGR PCM');
    pcm.set(bytes.subarray(7, 7 + size));
    return;
  }

  let bit = 8 * 8;
  function read(width) {
    const i = bit >>> 3;
    const shift = 16 - (bit & 7) - width;
    bit += width;
    if (bit > bytes.length * 8) throw new Error('Truncated TGR audio bitstream');
    return (((bytes[i] << 8) | bytes[i + 1]) >>> shift) & ((1 << width) - 1);
  }

  let previous = pcm[0] = bytes[7];
  let p = 1;
  while (p < size) {
    const op = read(8);
    if (op & 0x80) {
      const width = ((op >> 4) & 7) + 1;
      const bias = (1 << (width - 1)) - 1;
      for (let i = 0; i <= (op & 15); i++) {
        previous = (previous + 2 * (read(width) - bias)) & 255;
        pcm[p++] = previous;
      }
      previous = (previous + read(2) - 1) & 255;
    } else if (op & 0x40) {
      const end = p + (op & 63);
      pcm.fill(previous, p, end);
      p = end;
    } else {
      const group = op >> 4;
      const width = CODE_BITS[group];
      const count = 1 + read(2 + (width >> 1));
      for (let i = 0; i < count; i++) {
        // Compact equivalent of the signed multiplier table at 00428d38.
        const index = CODE_OFFSETS[group] + read(width);
        const scale = 1 + (op & 15) + (index >> 5);
        const delta = (index & 31) - 16;
        previous = (previous + scale * (delta < 0 ? delta : delta + 1)) & 255;
        pcm[p++] = previous;
      }
    }
  }
  if (p !== size) throw new Error('Overlong TGR audio packet');
}

function expandSound({blocks, rate, length}) {
  const samples = new Uint8Array(length);
  let offset = 0;
  for (const block of blocks) {
    expandBlock(block, samples.subarray(offset, offset + block.size));
    offset += block.size;
  }
  return {samples, sampleRate: rate};
}

export function decodeSound(assets, id) {
  const sound = readSound(assets, id);
  return sound && expandSound(sound);
}

// Keep SSOUND timing available before the browser grants audio playback,
// and in deterministic headless replays. The original mixer uses a running
// sample cursor even after a one-shot has finished (0040a3e0).
export class GameAudio {
  constructor(assets, now = () => performance.now()) {
    this.assets = assets;
    this.now = now;
    this.voices = new Map();
    this.fade = {from: 1, to: 1, start: 0, end: 0};
  }

  unlock() {
    if (!this.context) {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.connect(this.context.destination);
      this.applyVolume();
      for (const voice of this.voices.values()) this.startSource(voice);
      if (this.cd) this.startCD();
    }
    if (this.context.state !== 'running') return this.context.resume();
  }

  duration(id) {
    const sound = readSound(this.assets, id);
    return sound ? sound.length / sound.rate : 0;
  }

  play(key, id, flags = 0, channel = -1) {
    this.stop(key);
    const sound = readSound(this.assets, id);
    if (!sound) return false;
    if (channel >= 0) {
      for (const [k, voice] of this.voices) {
        if (voice.channel === channel) this.stop(k);
      }
    }
    // SSOUND::Play (00411490). The repeat flag is independent of the
    // SAMBIANCE storage class. Both types use the same mixer and codec.
    const voice = {
      id, channel, started: this.now(), paused: null,
      duration: sound.length / sound.rate, loop: !!(flags & 8)
    };
    this.voices.set(key, voice);
    this.startSource(voice, sound);
    return true;
  }

  startSource(voice, sound) {
    if (!this.context || voice.paused !== null || !this.active(voice)) return;
    const {samples, sampleRate} = expandSound(sound || readSound(this.assets, voice.id));
    const buffer = this.context.createBuffer(1, samples.length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (samples[i] - 128) / 128;
    const source = this.context.createBufferSource();
    source.loop = voice.loop;
    source.buffer = buffer;
    source.connect(this.output);
    source.onended = () => {
      source.disconnect();
      if (voice.source === source) voice.source = null;
    };
    voice.source = source;
    const offset = this.elapsed(voice);
    source.start(0, voice.loop ? offset % voice.duration : offset);
  }

  stop(key) {
    this.voices.get(key)?.source?.stop();
    this.voices.delete(key);
  }

  stopAll() {
    for (const key of this.voices.keys()) this.stop(key);
    this.stopCD();
  }

  // MCI plays CD audio directly, outside the waveform mixer.
  cdDuration(track) {
    const bytes = this.assets.get(5, track);
    return bytes ? bytes.length / (4 * 44100) : 0;
  }

  playCD(track, from = 0, to = this.cdDuration(track)) {
    this.stopCD();
    const bytes = this.assets.get(5, track);
    if (!bytes || from >= to) return;
    this.cd = {bytes, from, to, started: this.now()};
    if (this.context) this.startCD();
  }

  startCD() {
    const {bytes, from, to, started} = this.cd;
    const offset = from + (this.now() - started) / 1000;
    if (offset >= to) return;
    const pcm = view(bytes);
    const buffer = this.context.createBuffer(2, bytes.length / 4, 44100);
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0; i < out.length; i++) out[i] = pcm.getInt16(4*i + 2*c, true) / 32768;
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    source.onended = () => source.disconnect();
    this.cd.source = source;
    source.start(0, offset, to - offset);
  }

  stopCD() {
    this.cd?.source?.stop();
    this.cd = null;
  }

  pause(key) {
    const voice = this.voices.get(key);
    if (voice && voice.paused === null && this.active(voice)) {
      voice.paused = this.now();
      voice.source?.stop();
      voice.source = null;
    }
  }

  resume(key) {
    const voice = this.voices.get(key);
    if (voice && voice.paused !== null) {
      voice.started += this.now() - voice.paused;
      voice.paused = null;
      this.startSource(voice);
    }
  }

  elapsed(voice) {
    return Math.max(0, (voice.paused ?? this.now()) - voice.started) / 1000;
  }

  active(voice) {
    return !!voice && (voice.loop || this.elapsed(voice) < voice.duration);
  }

  isPlaying(key) {
    return this.active(this.voices.get(key));
  }

  ticksPlayed(key) {
    const voice = this.voices.get(key);
    return voice ? this.elapsed(voice) * TICKS_PER_SECOND : -1000;
  }

  // SVOLUME (0040d9b0) takes the duration in game ticks and mixer levels
  // in units of 1/256. A negative starting value means the current level.
  volume(ticks, target, from = -1) {
    const start = this.now();
    this.fade = {
      start, end: start + 1000 * ticks / TICKS_PER_SECOND,
      from: from < 0 ? this.level() : from / 256, to: target / 256
    };
    this.applyVolume();
  }

  level() {
    const {from, to, start, end} = this.fade;
    const now = this.now();
    if (now >= end) return to;
    return from + (to - from) * (now - start) / (end - start);
  }

  applyVolume() {
    if (!this.context) return;
    const gain = this.output.gain;
    const t = this.context.currentTime;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(this.level(), t);
    const remaining = this.fade.end - this.now();
    if (remaining > 0) gain.linearRampToValueAtTime(this.fade.to, t + remaining / 1000);
  }
}
