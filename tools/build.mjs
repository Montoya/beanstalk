import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readDisc, mapPE, link } from './disc.mjs';
import { lift } from './lift.mjs';
import { creditsTrack } from './cdaudio.mjs';

const path = process.argv[2] || 'TinyToon.img';
const {engine,script,archive,cover} = readDisc(path);
// Host callbacks refer to absolute method addresses in this release.
// Check both images before replacing an existing, playable build.
for (const [name,bytes,expected] of [
  ['ENGINE.EXE',engine,'84a6aa13979f885f85003d0c39617b85d763a1eb4776dbe70d3dad7dedf137ad'],
  ['TINYTOON.DLL',script,'631ff82e993810389e65fa94d97c211d4c9ac5f388e19763aa21fad4f297ecfa']
]) {
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw Error(name+' differs from the supported US 1.0 release. Check the disc version.');
  }
}
const exe=mapPE(engine), dll=mapPE(script);
const symbols=link(exe,dll);
mkdirSync('game',{recursive:true});
writeFileSync('game/blocks.mjs',lift([exe,dll],symbols));
writeFileSync('game/cover.bmp',cover);
writeFileSync('game/engine.bin',exe.image);
writeFileSync('game/script.bin',dll.image);
writeFileSync('game/symbols.json',JSON.stringify(Object.fromEntries(symbols),null,2));

// Preserve original part numbers and bytes. Bundle adjacent resources per
// group so each scene can load separately, retaining the CD's random access.
function directory(offset) {
  const records=[];
  for(let n=archive.readUInt32LE(offset), i=offset+4;n--;i+=15) {
    records.push([archive[i],archive.readUInt32LE(i+1),archive.readUInt16LE(i+5),
      archive.readUInt32LE(i+7),archive.readUInt32LE(i+11)]);
  }
  return records;
}
const index={};
for(const [,scene,,table] of directory(0)) {
  const entries=directory(table), data=[];
  let length=0;
  for(const [type,id,part,start,size] of entries) {
    const key=type+'-'+id;
    const entry=index[key]??=[scene,[]];
    if(entry[0]!==scene||entry[1][part]||start+size>archive.length) throw Error('Bad record '+key);
    entry[1][part]=[length,size];
    length+=size;
    data.push(archive.subarray(start,start+size));
  }
  writeFileSync('game/'+scene+'.bin',Buffer.concat(data));
}
// SCDAUDIO uses the mixed-mode disc's second track, outside ISO 9660.
const credits = creditsTrack(path);
if (credits) {
  index['5-2'] = [100, [[0, credits.length]]];
  writeFileSync('game/100.bin', credits);
}
writeFileSync('game/assets.json',JSON.stringify(index));
console.log(Object.keys(index).length,'resources');
