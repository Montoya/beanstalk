# beanstalk
Returned.

Web port of **Tiny Toon Adventures: Buster and the Beanstalk**, using the
1996 US 1.0 Windows disc. The original scenes run at 640 × 480. The browser
fits the picture to the viewport at 4:3 and maps mouse and touch positions
back to the game's coordinates.

## Play

Use `npm start` and open [the local game](http://127.0.0.1:8196/).
Choose **Play** to begin. If you've played before, **Continue** resumes
the latest autosave and **New Game** starts over after confirmation.
**Load Game** appears whenever you have a manual save. To open
`index.html` directly from a file manager, first run `npm run offline`.
Keep `local/`, `favicon.ico` and `game/cover.png` alongside the page.

Click or tap to interact. The hidden lower-left corner opens the original
Options screen. Click the speaker to hear the clue again. The menu bar
pauses play while open. **File** gives you access to the 12 manual slots.
**View → Enter Fullscreen** hides the bar. Press **Escape** to exit
fullscreen. The original corner shortcut still works in fullscreen.

The game autosaves separately when you enter a playable room or solve a
clue. Continue restores the room and repeats the current clue, or starts
the key sequence after a third answer. Completing the story clears the
autosave when the credits start. Manual saves remain available.

Saves stay in this browser profile and are specific to the protocol, host
and port. HTTP and HTTPS have separate saves. If browser storage is
unavailable, saves last until the page closes or reloads.

## GitHub Pages

In the repository's **Settings → Pages**, set **Build and deployment →
Source** to **GitHub Actions** once. Commit the exported assets under
`game/` together with `index.html`, `favicon.ico`, `og-image.png`, `src/`, the workflow and the tests.

On every push to `main`, [the Pages workflow](.github/workflows/pages.yml)
runs `npm test`, including the asset checks and a playthrough from startup
through the credits. If the tests pass, it publishes the page, favicon,
1200 × 630 link preview, browser modules and runtime files. Relative URLs
keep the game playable under the repository subdirectory.

Deployment uses the committed web files directly. Neither GitHub Actions
nor players need the original disc, FFmpeg, OxiPNG or the offline copy.
Git excludes `*.img`, `*.iso`, `local/`, `generated_images/`, `game/preview.png` and
`game/symbols.json`.

## Web assets

The runtime assets in `game/` total about 117.3 MiB. The browser starts with the
runtime, manifest, cover and opening screen. Each scene requests its
first-frame artwork in parallel. Other animations, sound effects and
spoken clues load on demand. Repeated resources point to one file.
Between scenes the loader keeps up to 64 MiB of recently decoded assets.

| Path under `game/` | Contents |
| --- | --- |
| `manifest.json` | Original resource IDs mapped to relative URLs and frame counts, audio block counts and original audio sample counts |
| `scenes/NN/background.png` | Background and 256-color palette |
| `scenes/NN/sprites/ID.png` | One packed sheet per animation, including the original delta updates |
| `scenes/NN/paths.json` | Animation timing and steps, each stored as `[x, y, z, mode, frame]` |
| `scenes/NN/audio/ID.ogg` | Speech, music and effects in mono Ogg Opus at a 32 kbps VBR target |
| `clues/NN/ID.ogg` | Individual spoken clues in the same mono format |
| `music/credits.ogg` | Credits track in stereo Ogg Opus at a 128 kbps VBR target |
| `blocks.mjs`, `memory.json` | Translated code, lookup tables, cursor resources and initial state |

The 528 PNGs total about 89.5 MiB. The build uses OxiPNG at compression
level 12 (`--nx -f 0 --zc 12`). It checks every decompressed row and keeps
only smaller image data, preserving the original palette, transparency and
private `beAN` frame table. Avoid running a general optimizer directly on
these files. In delta frames, transparent index 0 erases a pixel and
index 255 leaves it untouched.

The 943 unique audio files total about 24.3 MiB. Web Audio decodes each
clip once while it is cached. For exact animation cues and loop points,
the game uses the original sample counts in the manifest at 22,050 Hz for
mono sounds and 44,100 Hz for the stereo credits. Audio is lossy.
Playback requires a browser with Ogg Opus decoding. On Apple devices,
see the [Safari 18.4 platform requirements](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/).

## Development

Use Node.js 20 or later. Playing, serving, testing and generating the
offline copy from existing assets need no npm packages, FFmpeg or OxiPNG.

Rebuilding from disc requires `TinyToon.img` in the project root, OxiPNG
and FFmpeg with the `libopus` encoder. The build uses `ffmpeg` on PATH by default.
Set `FFMPEG` to the executable path to override it. Every rebuild encodes
directly from the disc's decoded PCM to avoid repeated lossy compression.

The PNG step uses ImageOptim's bundled OxiPNG on macOS when installed in
`/Applications`, then falls back to `oxipng` on PATH. Set `OXIPNG` to an
executable path to override both. To optimize an existing build without
the disc or FFmpeg, run `npm run optimize:png`. Run `npm run offline`
afterwards if you also use the local copy.

| Command | Result |
| --- | --- |
| `npm start` | Serve the existing web build on loopback. Build from disc if the manifest is missing. |
| `npm run build` | Regenerate the web assets and translated code from the supplied disc. |
| `npm run optimize:png` | Losslessly recompress the existing game's PNGs at level 12. |
| `npm run offline` | Generate the optional local copy. Repeat after changing source or game data. |
| `npm test` | Check asset links, Ogg timing and channels, scene entry points, saves, input and a full playthrough. With the disc present, also compare the artwork and a sample of the source audio. |
| `FULL_AUDIO=1 npm test` | With the disc present, compare every pre-encoding waveform sample against the translated Windows decoder. |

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
