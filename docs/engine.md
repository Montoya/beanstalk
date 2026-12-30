# Buster and the Beanstalk engine notes

These addresses refer to the installed image layout of the supplied US 1.0
disc. `ENGINE.EXE` is based at `00400000` and `TINYTOON.DLL` at
`10000000`. Addresses and member offsets below are hexadecimal. Scene
numbers, frame counts and times are decimal. The names of public methods
come from the PE exports. Descriptions of internal methods follow their
observed calls and field accesses.

## Entry points

The DLL contains the scene factory and the game-specific C++ virtual
methods. The EXE supplies the common state machines. The build resolves
decorated export names and preserves the addresses in virtual tables.
An ordinary member function receives its object in ECX, pops its stack
arguments and returns a scalar in EAX. Static methods and the scene
factory normally use caller cleanup. The DLL entry point uses stdcall.

| Address | Operation |
| --- | --- |
| `1001f160` | DLL attachment assigns the scene factory to the exported variable at `00428c04` and initializes game state via `100022c0`. |
| `10031070` | Pointer to the persistent game object. Its `+9a` byte indexes the 130 shuffled entries beginning at `+9b`. |
| `10001080` | `SSCENE::NewScene(id)`, returning a scene wrapper. Its `+10` field points to the internal scene. |
| `00416f80` | Original Windows scene change. Binds the internal scene to `004299ac` and the input manager, then starts it. |
| `00406190` | Calls `SSCENE::ProcessStart`, which dispatches the wrapper's virtual Create and Start methods. |
| `00405710` | Updates all sprites in the live scene. |
| `004056f0` | Tests for termination. `SSCENE::Next` stores the requested destination in `00428c08`. |

The original Windows timer is set to **41 ms** at `0041738f`. At
`00417100` alternate callbacks advance logic and increment the counter
returned by `SGAME::Tick`. Both callbacks draw and advance the effects
list at `0040d0d0`. The nominal media timebase is 12 animation ticks
per second. Path stepping and effects use the timer, while audio has its
own sample clock.

## Scene factory

The byte table at `10001c0c` selects a branch from the jump table at
`10001b7c` using an index of `id + 100`. The initial ID 0 and explicit
ID 80 have the same Create routine. ID −100 returns null, which ends
the game. The other default cases also select the startup branch.

| ID | DLL Create method | Details |
| --- | --- | --- |
| 0, 80 | `10016eb0` | Opening screen, background 800001 |
| 81 | `10017450` | Title, background 810001 |
| 82 | `100179b0` | Credits, scrolling background 820001 and CD track 2 |
| 87 | `10017fc0` | Background 870001 |
| 1 | `100035e0` | Includes a horizontal viewport change of 640 pixels |
| 2, 23–29, 34, 35 | `1001b770` | Shared class with per-scene parameters at wrapper offsets `+48` through `+58` |
| 3 | `100042d0` | Own scene class |
| 4 | `10007130` | Own scene class |
| 5 | `10009060` | Own scene class |
| 6 | `1000b1f0` | Own scene class |
| 7 | `1000ca70` | Own scene class |
| 8 | `1000ea40` | Own scene class |
| 9 | `10010270` | Own scene class |
| 10 | `100126c0` | Own scene class |
| 11 | `10012a60` | Own scene class |
| 20 | `10016010` | Own scene class |
| 22 | `10016200` | Own scene class |
| 91–93 | `10003300` | Shared constructor `10003260` receives destinations 1, −100 and 3 respectively |
| 94 | `1001aef0` | Own scene class |
| 95 | `1001a2e0` | Load game |
| 96 | `100190d0` | Save and delete games |
| 97 | `10018cb0` | Own scene class |
| 99 | `100185d0` | Own scene class |

This table identifies dispatch targets. Some handlers require state
set by earlier scenes. Opening a scene directly can therefore differ
from reaching it through gameplay.

## Sprites and animation

A list node holds the object pointer followed by the next node pointer.
A list header holds the head, tail, current node and previous node, a
mutation flag at `+10` and a 16-bit count at `+12`. Iteration supports
callbacks inserting and removing objects. This matters when one sprite
starts another during an update.

| Object | Key fields |
| --- | --- |
| Internal scene | `+08` wrapper, `+0c` sprite list, `+20` state, `+3c` ordered hotspots, `+78` termination flag |
| Internal sprite | `+08` wrapper, `+0c` current animation, `+10` pending animation, `+14` state, `+18` scene, `+1c` retained frame, `+20` frame queue, `+34` visible, `+3c` depth, `+54` notification queue |
| Animation wrapper | `+0c` internal animation, `+10` sprite wrapper, `+14` allow automatic completion |
| Internal animation | `+08` wrapper, `+0c` local tick, `+10` frame pointer array, `+14` length, `+18` next step, `+1c` owner sprite, `+20` state, `+24` path, `+28` active effects, `+48` synchronization sound, `+4c` synchronization step |
| Internal path | `+33` steps per tick (16-bit), `+42` current step, `+46` step count |
| Internal frame | `+14` loaded byte, `+34` flags, `+35` and `+39` positioned coordinates, `+3d` depth, `+41` and `+45` dimensions, `+60` and `+64` path coordinates |

`SSPRITE::Start` at `00413940` assigns a pending animation, calls its
Create method, and resets its local tick. The sprite update at `00404d20`
dispatches state 1 to readiness checking, state 2 to the idle handler
and state 3 to the current animation. Ready result 1 activates the
animation and processes the first tick immediately. Result 86 takes
the end path. Other results wait.

The animation update at `00401830` calls virtual AdvanceTick through
`00414560`. A nonzero return advances the local tick. The path position
can change inside this callback. The engine rereads it before queuing
frames at `00401ba0`. A paused animation can instead dispatch pending
messages. Once automatic completion is enabled, the engine waits for
the frame sequence and registered effects to finish before calling
virtual AtEnd via `004145f0`. This can queue a successor animation.
The sprite retains its last displayed frame until replaced or hidden.

The draw queue at `00407171` orders entries by
`1000 * depth + insertionOrder`. Walking the scene's sprite list and
stably sorting by signed depth reproduces that ordering for this game.
For a frame at path coordinates (x, y), its top-left pixel in the
640 × 480 viewport is (x − originX, 480 − height − y + originY).

## Pointer and message handling

The conversion at `00407980` maps a desktop point to
(x + originX, 480 − y + originY). Both components are signed 32-bit
integers. `00405780` receives the Windows mouse message minus `0200`
and a pointer to the converted point. The dispatch tables at `00405960`
and `0040597c` recognize move (0), left button down (1), and right
button down (4). Hit testing at `00410770` uses inclusive boundaries
and accounts for rectangles attached to moving sprites.

The messenger at `00410410` filters the notification, then forwards
it to subscribers. Its five 32-bit fields are source, event code, two
parameters and an optional sprite. The low event bits 1, 2, 4 and 8
denote enter, leave, left down and right down. The high nibble selects
click, key, trigger or generic message dispatch at `00414570`.
A sprite's queue filter returns 0 to drop, 1 to enqueue or 2 to deliver
immediately. The default `SSPRITE::QueueMessage` delivers triggers
immediately and limits other pending notifications to the sprite's
configured queue depth.

## Effect timing

`src/effects.mjs` uses the translated list manager and effect virtual
tables. The manager advances one half-tick at a time and removes finished
effects. The timing fields are duration at `+04`, 1-based position at
`+08`, and pause state at `+0c`. The first, intermediate and final
callbacks are selected by `0040d2a0`.

- `SFADE` blends each channel using integer division. Palette entries 0 and 255 stay black and white during the transition.
- `SPAN` scrolls only on odd half-ticks. The credits start at vertical origin 480 and pan one pixel per game tick for 480 ticks.
- `SVOLUME` stores mixer levels in units of 1/256. A negative initial level uses the current gain.
- `SCDAUDIO` uses the minutes and seconds of the CD track length. The credits request track 2 from its beginning through the whole-second portion of the track.

## Clue order, answers and hints

The table at `10031410` contains 130 pairs of 32-bit integers. The
first field is the target object ID and the second is the first spoken
hint. There are 129 distinct targets. Object 73003 occurs twice.
The game shuffles table indices, so both rows must stay in the table.

`1001f000` initially writes the numbers 0 through 129 to the game
object at `+9b`. It swaps two independently selected entries 1,300
times using the inclusive random range function at `10002db0`.
Unless a fresh shuffle was requested, it then tries to restore the
130 bytes from the registry value `Indexes`. In either case it writes
the resulting order back. Consuming the same random numbers matters
even when a saved order exists.

The byte at `+9a` selects an index in that order. `1001f0a0` compares
one object ID with the target. `1001f0d0` searches four candidate IDs
and returns the target or −1. The four methods at `1001ef50`,
`1001ef70`, `1001efa0` and `1001efd0` select the spoken variants.
The voice groups use sub-IDs 4001 through 4099, so the next clip after
424099 is 434001. The tests in `test/game.test.mjs` compare these
methods in `src/clues.mjs` against the translated DLL routines.

## Original save slots

The loader and saver use 12 slots, numbered from 0. The wrappers at
`10002e10`, `10002e30`, `10002e40` and `10002e60` write, probe, load
and delete a slot respectively. The DLL formats the Windows registry
value name as `Game%d`. A full record holds 424 bytes from the game
object at `[10031070]`. The probe requests only the first byte of the
same record. Loading must therefore support a short read and leave
neighboring memory untouched.
