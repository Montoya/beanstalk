import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Assets, decodeAsset, unpackMemory } from '../src/assets.mjs';
import { readSheetSync } from '../src/sheets.mjs';

export const read = file=>readFileSync(new URL('../game/'+file,import.meta.url));
export function readAsset(file) {
  return decodeAsset(file,read(file),bytes=>readSheetSync(bytes,inflateSync));
}

// Synchronous playback for inspecting the original per-tick methods. Decode
// lazily so checking a single room never needs every sprite sheet in RAM.
class TestAssets extends Assets {
  read(file) {
    if (!this.files.has(file)) {
      this.beginScene();
      this.files.set(file,readAsset(file));
    }
    return super.read(file);
  }
}

export function loadGame() {
  const manifest=JSON.parse(read('manifest.json'));
  const assets=new TestAssets(manifest,64*1024*1024);
  return {assets,manifest,...unpackMemory(JSON.parse(read('memory.json')))};
}
