import { readFileSync } from 'node:fs';
import { Assets } from '../src/assets.mjs';

export function loadGame() {
  const read = file=>new Uint8Array(readFileSync(new URL('../game/'+file,import.meta.url)));
  const assets=new Assets(JSON.parse(new TextDecoder().decode(read('assets.json'))));
  for(const [group] of Object.values(assets.index)) {
    if(!assets.groups.has(group)) assets.groups.set(group,read(group+'.bin'));
  }
  return {assets,engine:read('engine.bin'),script:read('script.bin')};
}
