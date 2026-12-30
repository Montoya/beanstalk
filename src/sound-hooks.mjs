// Bridge the engine's two sound interfaces to a single Web Audio source.
// SSOUND holds a pointer to the first block. That block is both a resource
// and, at +0x104, an effect registered on the current animation. Retaining
// both vtables lets the original Play, Sync, Loaded, and event code run.
export function sounds(game) {
  const {m, assets, audio} = game;
  const owner = effect => m.r32(effect - 0x104 + 0x208);

  m.hook(0x410f00, 2, (self, id, preload) => {
    const count = assets.count(3, id);
    m.w32(self, 0x425498);
    m.w32(self + 4, id);
    m.w32(self + 0x14, preload);
    m.w32(self + 0x18, m.alloc(4 * count));
    m.w32(self + 0x2c, count);
    return self;
  });

  m.hook(0x4110f0, 3, self => {
    const id = m.r32(self + 4);
    if (!assets.get(3, id)) return;
    const current = m.r32(self + 0x24);
    if (current) {
      m.w8(current + 0x14, 1);
      return;
    }
    const data = m.alloc(0x218);
    m.w32(data, 0x426138);
    m.w8(data + 0x14, 1);
    m.w8(data + 0x1c, 3);
    m.w32(data + 0x1d, id);
    m.w32(data + 0x104, 0x426120);
    m.w32(data + 0x180, -1);
    m.w32(data + 0x208, self);
    m.w32(self + 0x24, data);
    // A web group contains every block, so all slots report ready at once.
    const slots = m.r32(self + 0x18), count = m.r32(self + 0x2c);
    for (let i = 0; i < count; i++) m.w32(slots + i * 4, data);
  });

  // SSOUND::Play has already handled channel selection, loop and reuse flags.
  m.hook(0x409990, 0, effect => {
    const data = effect - 0x104, self = owner(effect);
    if (m.r32(data + 0x1e4)) return;
    const ok = audio.play(self, m.r32(self + 4),
      m.r32(data + 0x1dc) ? 8 : 0, m.r32(data + 0x180));
    m.w32(data + 0x1e4, +ok);
    m.w8(data + 0x210, +ok);
  });
  m.hook(0x40a3e0, 0, data => { m.fpu.push(audio.ticksPlayed(m.r32(data + 0x208))); });
  m.hook(0x409db0, 0, effect => audio.pause(owner(effect)));
  m.hook(0x409dd0, 0, effect => audio.resume(owner(effect)));

  function detach(data) {
    const sync = m.r32(data + 0x108);
    if (sync && m.r32(sync + 0x48) === data) m.w32(sync + 0x48, 0);
    m.w32(data + 0x108, 0);
    m.w32(data + 0x1e4, 0);
  }
  function finish(self, data) {
    detach(data);
    // ENGINE 409e27 releases the loaded stream after a one-shot. Keeping
    // Loaded(0) true here would cause the ending to play its narration again.
    if (!m.r32(data + 0x1dc) && !m.r32(data + 0x1e0)) m.w8(data + 0x14, 0);
    m.invoke(0x411740, self); // SSOUND::ProcessEnd, including chained clips
    m.w32(data + 0x180, -1);
  }

  m.hook(0x409fc0, 0, effect => {
    const self = owner(effect);
    audio.stop(self);
    finish(self, effect - 0x104);
  });
  m.hook(0x4113d0, 0, self => {
    if (m.r32(self + 0x10)) return;
    audio.stop(self);
    const data = m.r32(self + 0x24);
    if (data) { detach(data); m.free(data); }
    const slots = m.r32(self + 0x18), count = m.r32(self + 0x2c);
    for (let i = 0; i < count; i++) m.w32(slots + i * 4, 0);
    m.w32(self + 0x24, 0);
  });

  // In the CD engine, WaveMix signals after each one-second part. The
  // translated synchronizer updates the frame position only when required.
  return function mix() {
    for (const [self, voice] of audio.voices) {
      const data = m.r32(self + 0x24);
      if (!data || !m.r32(data + 0x1e4)) continue;
      const seconds = Math.floor(audio.elapsed(voice) + 1e-8);
      const sync = m.r32(data + 0x108);
      if (sync && seconds > (voice.reported || 0)) {
        voice.reported = seconds;
        m.invoke(0x401dd0, sync, seconds * 12 + m.r32(data + 0x1ec));
      }
      if (!audio.isPlaying(self)) finish(self, data);
    }
  };
}
