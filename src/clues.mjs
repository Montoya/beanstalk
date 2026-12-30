// Game-specific methods from TINYTOON.DLL. Keep the shuffle, current
// index and table in the game's own memory so save files use the same bytes.
const CLUE_TABLE = 0x10031410;
const CLUE_COUNT = 130;
const VARIANTS = [0x1001ef50, 0x1001ef70, 0x1001efa0, 0x1001efd0];

export function installClues(m) {
  // The DLL consumes all 2,600 random numbers even when it subsequently
  // restores an existing permutation. Later scenes share the same generator.
  m.hook(0x1001f000, 1, (self, reshuffle) => {
    const order = self + 0x9b;
    for (let i = 0; i < CLUE_COUNT; i++) m.w8(order + i, i);
    for (let i = 0; i < 1300; i++) {
      const a = order + m.invoke(0x10002db0, 0, 0, CLUE_COUNT - 1);
      const b = order + m.invoke(0x10002db0, 0, 0, CLUE_COUNT - 1);
      const tmp = m.r8(a);
      m.w8(a, m.r8(b));
      m.w8(b, tmp);
    }
    const key = m.r32(0x10031008); // "Indexes"
    if (!reshuffle) m.invoke(0x10023060, self + 4, key, order, CLUE_COUNT);
    return m.invoke(0x10022fa0, self + 4, key, order, CLUE_COUNT);
  });

  function currentEntry(self) {
    const index = m.r8(self + 0x9a);
    const clue = m.r8(self + 0x9b + index);
    return CLUE_TABLE + 8 * clue;
  }

  // 1001ee00. Each voice group has sub-IDs 4001 through 4099. A set
  // of four hints sometimes spans groups, e.g. 424099 then 434001.
  function hint(self, variant) {
    const first = m.r32(currentEntry(self) + 4);
    const group = Math.floor(first / 10000);
    const number = first % 10000 - 4000 + variant;
    return number <= 99 ? first + variant : (group + 1) * 10000 + 4000 + number - 99;
  }
  VARIANTS.forEach((address, n) => m.hook(address, 0, self => hint(self, n)));

  m.hook(0x1001f0a0, 1, (self, object) => +(m.r32(currentEntry(self)) === object));
  m.hook(0x1001f0d0, 4, (self, ...choices) => {
    const answer = m.r32(currentEntry(self));
    return choices.includes(answer) ? answer : -1;
  });
}
