const TICKS_PER_SECOND = 12;

// Decode before a waiting game routine resumes, even for the opening sound
// loaded before Play. Each clip is cached at the rate of its source on disc.
const audioDecoders = new Map();
export async function decodeOpus(bytes, file) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) throw Error('This game requires Web Audio.');
  const channels = file.startsWith('music/') ? 2 : 1;
  if (!audioDecoders.has(channels)) {
    audioDecoders.set(channels, new Offline(channels,1,channels===1 ? 22050 : 44100));
  }
  // decodeAudioData takes ownership of the ArrayBuffer. Respect views over
  // larger buffers and avoid a copy for the usual whole-file fetch.
  const input = bytes.byteLength===bytes.buffer.byteLength ? bytes.buffer
    : bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  let audioBuffer;
  try {
    audioBuffer = await audioDecoders.get(channels).decodeAudioData(input);
  } catch (cause) {
    throw Error('Unable to decode '+file+'. Use a browser with Ogg Opus support.',{cause});
  }
  if (audioBuffer.numberOfChannels!==channels || !audioBuffer.length) {
    throw Error('Invalid audio in '+file);
  }
  return {audioBuffer,byteLength:audioBuffer.length*channels*4};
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
      this.master = this.context.createGain();
      this.master.connect(this.context.destination);
      this.master.gain.value = this.muted ? 0 : 1;
      this.output = this.context.createGain();
      this.output.connect(this.master);
      this.applyVolume();
      for (const voice of this.voices.values()) this.startSource(voice);
      if (this.cd) this.startCD();
    }
    if (this.context.state !== 'running') return this.context.resume();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 1;
  }

  duration(id) {
    return this.assets.get(3, id)?.duration ?? 0;
  }

  play(key, id, flags = 0, channel = -1) {
    this.stop(key);
    const sound = this.assets.get(3, id);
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
      duration: sound.duration, loop: !!(flags & 8)
    };
    this.voices.set(key, voice);
    this.startSource(voice, sound);
    return true;
  }

  startSource(voice, sound) {
    if (!this.context || voice.paused !== null || !this.active(voice)) return;
    // The original sample count drives the game clock. Browser resampling
    // and codec padding must not add a tick or extend a loop.
    const {buffer} = sound || this.assets.get(3, voice.id);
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
    if (voice.loop) {
      source.loopEnd = voice.duration;
      source.start(0, offset % voice.duration);
    } else {
      source.start(0, offset, voice.duration - offset);
    }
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
    return this.assets.get(5, track)?.duration ?? 0;
  }

  playCD(track, from = 0, to = this.cdDuration(track)) {
    this.stopCD();
    const clip = this.assets.get(5, track);
    if (!clip || from >= to) return;
    this.cd = {buffer:clip.buffer, from, to, started: this.now()};
    if (this.context) this.startCD();
  }

  startCD() {
    const {buffer, from, to, started} = this.cd;
    const offset = from + (this.now() - started) / 1000;
    if (offset >= to) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.master);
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
