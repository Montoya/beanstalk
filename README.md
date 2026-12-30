# beanstalk
Returned.

Web port of **Tiny Toon Adventures: Buster and the Beanstalk**, using the
1996 US 1.0 Windows disc. The original scenes run at 640 × 480. The browser
fits the picture to the viewport at 4:3 and maps mouse and touch positions
back to the game's coordinates.

## Play

With the local build present, open `index.html` in a browser and choose
**Play**. This first gesture enables sound. Keep `local/` and
`game/cover.bmp` alongside the page. To run over HTTP, use `npm start`
and open [the local game](http://127.0.0.1:8196/).

Click or tap to interact. During play, click or tap the lower-left
corner to open Options, or the speaker to hear a clue again.
Use Save and Load for the original 12
manual slots. Quit returns to the launcher. Saves use browser storage
and are specific to the browser and address. If storage is unavailable,
they last only for the current game session.

## Build from the disc

Use Node.js 20 or later. No packages need to be installed. Place the
original `TinyToon.img` in the project root and run from that directory.

| Command | Result |
| --- | --- |
| `npm run build` | Translate the game code and extract the original resources into `game/` (about 313 MiB). |
| `npm start` | Build if needed, then serve the HTTP version on loopback. |
| `npm run offline` | After building, generate `local/` (about 416 MiB) for opening the page directly from disk. Repeat after changing the source or game data. |
| `npm test` | After building, check the decoders, scene entry points, save slots, pointer handling and a complete scripted playthrough. |
| `FULL_AUDIO=1 npm test` | Also compare every waveform sample against the translated Windows decoder. |

The HTTP version needs only `index.html`, `src/` and `game/` at runtime.
It requests resource groups as scenes need them. Both builds run without
the disc once generated. The disc and generated files are ignored by Git.

## How the port works

`tools/disc.mjs` reads the CD and links the two Windows modules.
`tools/lift.mjs` translates x86 code into JavaScript functions in
`game/blocks.mjs`. The original scene and animation routines run against
the memory layout in `src/machine.mjs`. The hand-written modules in
`src/` implement the browser interfaces, graphics and audio decoders,
effects and clue selection. See [the engine notes](docs/engine.md) for
the scene map, timing and data structures.

This is a partial decompilation. Many routines still use the original
registers and memory offsets. The host callbacks target the supplied
US 1.0 executables. The raw image has no cue sheet, so the credits
track boundaries are inferred from the audio data.
