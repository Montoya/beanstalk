// The EXE runs its effects list twice per animation tick. Retain the original
// queue, virtual calls, and lifetime checks. Redirect the display, mixer, and
// MCI operations that would otherwise go to WinG or Windows multimedia.
export function effects(game) {
  const {m, audio} = game;
  const fades = new Map();
  const begin = self => m.invoke(0x40d300, self);
  const duration = self => m.r32(self + 4);
  const elapsed = self => m.r32(self + 8);
  function init(self, vtable, halfTicks) {
    m.w32(self, vtable);
    m.w32(self + 4, halfTicks);
    m.w32(self + 8, 0);
    m.w32(self + 12, 1);
    return self;
  }

  // SPAN::Advance already applies motion only on odd half-ticks (40d570).
  // The viewport scrolls in the opposite direction to the WinG blit.
  m.hook(0x407720, 2, (_, dx, dy) => {
    game.originX -= dx;
    game.originY += dy;
  });

  // SFADE stores an SPALETTE handle and takes a snapshot of the displayed
  // palette at the first step. Both palettes remain immutable during blending.
  m.hook(0x413290, 2, (wrapper, ticks, palette) => {
    const self = init(m.alloc(0x18), 0x426450, 2 * ticks);
    m.w32(wrapper, 0x425ae0);
    m.w32(wrapper + 4, self);
    m.w32(self + 0x14, palette);
    return wrapper;
  });
  function blend(self) {
    const {from, to} = fades.get(self);
    const total = duration(self), t = elapsed(self), s = total - t;
    const colors = game.palette;
    for (let i = 1; i < 255; i++) {
      const a = from[i], b = to[i];
      const r = ((a & 255) * s + (b & 255) * t) / total;
      const g = (((a >>> 8) & 255) * s + ((b >>> 8) & 255) * t) / total;
      const blue = (((a >>> 16) & 255) * s + ((b >>> 16) & 255) * t) / total;
      colors[i] = 0xff000000 | blue << 16 | g << 8 | r;
    }
    // The two Windows system palette entries are pinned in 0040d8a4.
    colors[0] = 0xff000000;
    colors[255] = 0xffffffff;
  }
  m.hook(0x40d950, 0, begin);
  m.hook(0x40d730, 0, self => {
    const to = game.palettes.get(m.r32(self + 0x14));
    if (!to) throw Error('Missing target palette for SFADE');
    fades.set(self, {from: game.palette.slice(), to});
    game.palette = new Uint32Array(256);
    blend(self);
  });
  m.hook(0x40d770, 0, blend);
  m.hook(0x40d920, 0, self => { fades.delete(self); });

  // SVOLUME takes two levels in 1/256 units. Web Audio applies the ramp at
  // sample rate. The translated effect retains the original completion time.
  m.hook(0x40d9b0, 3, (self, ticks, to, from) => {
    init(self, 0x4264e0, ticks * 2);
    m.w32(self + 0x10, to);
    m.w32(self + 0x14, from);
    return self;
  });
  m.hook(0x40da50, 0, self => {
    begin(self);
    audio.volume(duration(self) / 2, m.r32(self + 0x10), m.r32(self + 0x14));
  });
  m.hook(0x40db50, 0, () => {});
  m.hook(0x40dae0, 0, self => audio.volume(0, m.r32(self + 0x10)));
  m.hook(0x40db10, 0, self => {
    m.w32(self + 12, 1);
    audio.volume(0, audio.level() * 256);
  });
  m.hook(0x40db30, 0, self => {
    m.w32(self + 12, 0);
    audio.volume((duration(self) + 1 - elapsed(self)) / 2, m.r32(self + 0x10));
  });

  // The credits request track 2 from 0:00 to the end. The MCI length
  // calculation (40dd95) keeps minutes and seconds but discards CD frames.
  m.hook(0x40dc80, 5, (self, track, min, sec, endMin, endSec) => {
    const from = min * 60 + sec;
    const end = endMin === -1 && endSec === -1
      ? Math.floor(audio.cdDuration(track)) : endMin * 60 + endSec;
    init(self, 0x426558, Math.max(2, (end - from) * 24));
    m.w32(self + 0x10, 0);
    m.w32(self + 0x58, track);
    m.w32(self + 0x5c, from);
    m.w32(self + 0x60, end);
    return self;
  });
  function playCD(self) {
    const start = m.r32(self + 0x5c) + (elapsed(self) - 1) / 24;
    const end = m.r32(self + 0x60);
    if (end > start) audio.playCD(m.r32(self + 0x58), start, end);
  }
  m.hook(0x40df30, 0, playCD);
  m.hook(0x40df60, 0, () => audio.stopCD());
  m.hook(0x40e0a0, 0, self => {
    m.w32(self + 12, 1);
    audio.stopCD();
  });
  m.hook(0x40e0d0, 0, self => {
    m.w32(self + 12, 0);
    playCD(self);
  });
  m.hook(0x40deb0, 0, self => m.invoke(0x40d0b0, self));

  const step = () => m.invoke(0x40d0d0);
  step.reset = () => {
    fades.clear();
    m.bytes.fill(0, 0x422900, 0x422914);
    audio.stopCD();
  };
  return step;
}
