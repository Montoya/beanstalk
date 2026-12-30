import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Assets } from '../src/assets.mjs';
import { Game } from '../src/game.mjs';
import { loadGame } from './helpers.mjs';

test('play from startup through nine clues, all three keys, credits and Quit', () => {
  const source = loadGame();
  const assets = new Assets(source.assets.index, 64 * 1024 * 1024);
  const game = new Game({ ...source, assets, seed: 51735 });
  const screen = new Uint32Array(640 * 480);
  const scenes = [], clues = [], rewards = [];

  // Feed groups only on demand, including reads partway through a tick.
  function run(action) {
    for (const id of action) {
      assert.ok(source.assets.groups.has(id), 'unexpected asset request ' + id);
      assets.groups.set(id, source.assets.groups.get(id));
    }
  }

  function advance(ticks) {
    // Two 41 ms updates per game tick. Let the scripts drive all transitions.
    for (let i = 0; i < 2 * ticks && !game.ended; i++) {
      run(game.step());
      if (game.scene !== scenes.at(-1)) scenes.push(game.scene);
      for (const [handle, { id }] of game.audio.voices) {
        if (!game.audio.isPlaying(handle)) continue;
        // Clue narration and the nine room-specific success cues on this disc.
        if (id >= 404001 && id <= 464099 && id !== clues.at(-1)) clues.push(id);
        const cue = id % 10000;
        if (cue >= 1060 && cue <= 1068 && id !== rewards.at(-1)) rewards.push(id);
      }
    }
    if (!game.ended) game.display.draw(screen);
  }

  function click(room, x, y, ticks = 250) {
    assert.equal(game.scene, room, `room before click at (${x}, ${y}) on tick ${game.ticks}`);
    for (const kind of [0, 1]) run(game.pointer(kind, x, y));
    advance(ticks);
  }

  run(game.open());
  advance(80);
  click(0, 330, 225, 400);
  click(1, 330, 225, 1200);

  // Visit the kitchen and backtrack, then take the long way to Humpty Dumpty.
  click(3, 590, 410, 240);
  click(11, 20, 410, 130);
  click(3, 20, 410, 150);
  click(8, 553, 71);
  click(6, 604, 252);
  click(4, 347, 39);
  click(7, 485, 416, 680);
  click(7, 361, 433);
  click(4, 77, 260);
  click(4, 190, 440);
  click(3, 590, 410);
  click(11, 80, 146, 1200);
  assert.deepEqual(rewards, [71060, 41061, 111062]);

  // Second key. An incorrect kitchen guess must leave clue six active.
  click(3, 407, 49);
  click(4, 610, 159);
  click(5, 406, 256, 330);
  click(5, 243, 441);
  click(11, 36, 110, 360);
  click(11, 162, 287, 180);
  assert.deepEqual(clues, [434039, 414021, 464030, 424010, 464014, 454093]);
  assert.equal(rewards.length, 5);
  click(11, 77, 138, 1310);
  assert.deepEqual(rewards.slice(3), [51063, 111064, 111065]);

  // This seed places all three remaining answers in the same room.
  click(3, 407, 49);
  click(4, 347, 39);
  click(7, 177, 272, 350);
  click(7, 595, 362, 630);
  click(7, 308, 317, 2600);
  assert.deepEqual(clues.slice(6), [434035, 434047, 434095]);
  assert.deepEqual(rewards.slice(6), [71066, 71067, 71068]);

  // The final narration must finish once and advance through the credits.
  click(99, 320, 412, 100);
  click(92, 207, 217, 100);
  assert.equal(game.ended, true);
  assert.deepEqual(scenes, [
    0, 81, 87, 1, 34, 2, 3,
    11, 3, 8, 6, 4, 7, 4, 3, 11, 28, 25, 23, 3,
    4, 5, 11, 29, 26, 24, 3,
    4, 7, 35, 27, 22, 82, 99, 92, -100,
  ]);
});
