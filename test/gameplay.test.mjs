import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Assets } from '../src/assets.mjs';
import { Game } from '../src/game.mjs';
import { loadGame, readAsset } from './helpers.mjs';

test('play from startup through nine clues, all three keys, credits and Quit', () => playthrough(false));
test('continue in a fresh game immediately after each of the nine answers', () => playthrough(true));

function playthrough(reload) {
  const source = loadGame();
  const assets = new Assets(source.manifest, 64 * 1024 * 1024);
  const values = new Map();
  const storage = reload ? {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  } : undefined;
  let game = new Game({ ...source, assets, storage, seed: 51735 });
  let restarts = 0;
  const screen = new Uint32Array(640 * 480);
  const scenes = [], clues = [], rewards = [];

  // Feed files only on demand, including reads partway through a tick.
  function run(action) {
    for (const file of action) {
      assets.files.set(file, readAsset(file));
    }
  }

  function reloadAfterAnswer() {
    if (game.scene < 3 || game.scene > 11) return;
    const { m } = game, root = m.r32(0x10031070);
    const stage = m.r8(root + 0x186), answers = m.r8(root + 0x185);
    const progress = 3 * (stage - 1) + answers;
    if (progress <= restarts) return;
    assert.equal(progress, restarts + 1);
    restarts++;
    assert.ok(values.has('beanstalk.autosave'), 'missing autosave for answer ' + progress);
    // The final answer for a key must lead to the reward scene even if the
    // player closes the tab before the success animation finishes.
    const scene = answers === 3 ? [28, 29, 35][stage - 1] : game.scene;
    const nextHint = m.invoke(0x1001ef50, root);
    game = new Game({ ...source, assets, storage, seed: 333 });
    run(game.continueGame());
    assert.equal(game.scene, scene);
    const restored = game.m.r32(0x10031070);
    assert.equal(game.m.r8(restored + 0x186), stage);
    assert.equal(game.m.r8(restored + 0x185), answers);
    assert.equal(game.m.invoke(0x1001ef50, restored), nextHint);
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
      if (reload) reloadAfterAnswer();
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
  // Immediate reloads interrupt the success cues and spoken clues.
  if (!reload) assert.deepEqual(rewards, [71060, 41061, 111062]);

  // Second key. An incorrect kitchen guess must leave clue six active.
  click(3, 407, 49);
  click(4, 610, 159);
  click(5, 406, 256, 330);
  click(5, 243, 441);
  click(11, 36, 110, 360);
  click(11, 162, 287, 180);
  if (reload) assert.equal(restarts, 5);
  else {
    assert.deepEqual(clues, [434039, 414021, 464030, 424010, 464014, 454093]);
    assert.equal(rewards.length, 5);
  }
  click(11, 77, 138, 1310);
  if (!reload) assert.deepEqual(rewards.slice(3), [51063, 111064, 111065]);

  // This seed places all three remaining answers in the same room.
  click(3, 407, 49);
  click(4, 347, 39);
  click(7, 177, 272, 350);
  click(7, 595, 362, 630);
  click(7, 308, 317, 2600);
  if (reload) {
    assert.equal(restarts, 9);
    assert.equal(values.has('beanstalk.autosave'), false);
    assert.equal([...values.keys()].some(key => key.startsWith('beanstalk.Game')), false);
  } else {
    assert.deepEqual(clues.slice(6), [434035, 434047, 434095]);
    assert.deepEqual(rewards.slice(6), [71066, 71067, 71068]);
  }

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
}
