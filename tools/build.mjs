import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { bitmap, palette, path as animationPath } from './graphics.mjs';
import { decodeSound } from './audio.mjs';
import { readArchive } from './archive.mjs';
import { makeSheet } from './sheets.mjs';
import { optimizePngs } from './optimize-png.mjs';
import { encodeOpus } from './opus.mjs';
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
function write(name, data) {
  const file = 'game/' + name;
  mkdirSync(dirname(file), {recursive:true});
  writeFileSync(file, data);
  return name;
}

// Only the tables, resources and initial data are read by translated code.
// Store nonzero regions in little-endian words, at their original byte offsets.
const {source,instructions} = lift([exe,dll],symbols);
write('blocks.mjs', source);
function initialData({base,image,sections}) {
  const data = Buffer.alloc(image.length);
  for(const name of ['.text','.rdata','.data','.idata','.rsrc']) {
    const [start,end] = sections[name];
    image.copy(data,start,start,end);
  }
  for(const [pc,{next}] of instructions) {
    if(next && pc>=base && pc<base+image.length) data.fill(0,pc-base,next-base);
  }
  const ranges = [];
  let range;
  for(let i=0;i<data.length;i+=4) {
    const word=data.readUInt32LE(i);
    if(!word) continue;
    if(!range || i>range.offset+4*(range.words.length+3)) {
      range={offset:i,words:[]};
      ranges.push(range);
    }
    while(range.offset+range.words.length*4<i) range.words.push(0);
    range.words.push(word);
  }
  return {size:image.length,ranges};
}
write('memory.json',JSON.stringify({engine:initialData(exe),script:initialData(dll)})+'\n');
write('symbols.json',JSON.stringify(Object.fromEntries(symbols),null,2));

// The install disc's 8-bit launcher art is a bottom-up Windows bitmap.
const width=cover.readUInt32LE(18), height=cover.readUInt32LE(22);
const pixels=Buffer.alloc(width*height), first=cover.readUInt32LE(10);
for(let y=0;y<height;y++) {
  const offset=first+(height-y-1)*((width+3)&~3);
  cover.copy(pixels,y*width,offset,offset+width);
}
write('cover.png',makeSheet([{width,height,pixels,mode:0x31}],palette(cover.subarray(54,1078))));

// One link per independently playable asset. Share identical images and clips
// across rooms. IDs, part counts and depth/timing come from the original CD.
const catalog = {backgrounds:[],animations:[],audio:[],music:[]};
const seen = new Map();
function media(name,bytes,encode) {
  const digest=createHash('sha256').update(bytes).digest('hex');
  if(!seen.has(digest)) seen.set(digest,write(name,encode ? encode() : bytes));
  return seen.get(digest);
}
const disc=readArchive(archive);
const sceneDir = group => 'scenes/'+String(group).padStart(2,'0');
const paths = new Map();
for(const {group,type,id,parts} of disc.entries) {
  const dir=sceneDir(group);
  if(type===2) {
    const colors=palette(disc.get(1,group*10000+1));
    const frames=parts.map(bitmap);
    if(frames[0].transparent) {
      const src=media(dir+'/sprites/'+id+'.png',makeSheet(frames,colors));
      catalog.animations.push({id,src,frames:frames.length});
    } else {
      const src=media(dir+'/background.png',makeSheet(frames,colors));
      catalog.backgrounds.push({id,src});
    }
  } else if(type===3) {
    const folder=group>=40 && group<=46 ? 'clues/'+group : dir+'/audio';
    const {samples,sampleRate}=decodeSound(disc,id);
    const src=media(folder+'/'+id+'.ogg',samples,()=>encodeOpus(samples,1,sampleRate));
    catalog.audio.push({id,src,blocks:parts.length,samples:samples.length});
  } else if(type===4) {
    const bytes=parts[0];
    const steps=animationPath(bytes).map(({x,y,z,mode,frame})=>[x,y,z,mode,frame]);
    if(!paths.has(group)) paths.set(group,{});
    paths.get(group)[id]={
      marker:bytes.readUInt16LE(0),format:bytes[2],speed:bytes.readUInt16LE(3),steps
    };
  }
}
for(const bg of catalog.backgrounds) {
  const group=Math.floor(bg.id/10000);
  if(!paths.has(group)) continue;
  bg.paths=write(sceneDir(group)+'/paths.json',JSON.stringify(paths.get(group))+'\n');
}
const credits=creditsTrack(path);
if(credits) {
  const src=write('music/credits.ogg',encodeOpus(credits,2,44100));
  catalog.music.push({id:2,src,samples:credits.length/4});
}
optimizePngs(catalog);
const lists=Object.entries(catalog).map(([name,list])=>
  '  "'+name+'": [\n'+list.map(item=>'    '+JSON.stringify(item)).join(',\n')+'\n  ]');
write('manifest.json','{\n'+lists.join(',\n')+'\n}\n');
console.log(catalog.backgrounds.length,'backgrounds,',catalog.animations.length,
  'animations,',catalog.audio.length,'sounds,',catalog.music.length,'CD tracks');
