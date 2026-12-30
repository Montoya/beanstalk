import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { Assets, NeedAsset } from '../src/assets.mjs';
import { Game } from '../src/game.mjs';
import { loadGame, read } from './helpers.mjs';
import { readDisc } from '../tools/disc.mjs';
import { readArchive } from '../tools/archive.mjs';
import { bitmap, palette, path } from '../tools/graphics.mjs';

const data=loadGame();
const {manifest}=data;

test('all asset links stay under the web root and resolve to regular web files',()=>{
  const base=new URL('https://example.invalid/beanstalk/game/');
  const files=new Set(Object.values(data.assets.index).map(({src})=>src));
  for (const src of files) {
    assert.match(src,/^[\w/-]+\.(png|ogg|json)$/);
    assert.ok(new URL(src,base).href.startsWith(base.href));
    assert.ok(statSync('game/'+src).isFile(),src);
  }
  assert.ok(files.size<manifest.animations.length+manifest.audio.length,
    'duplicate content should be shared');
});

test('parallel reads share a request, cache its result and recover after failed reads',async()=>{
  let calls=0;
  const assets=new Assets(manifest,1024,async file=>{
    if(++calls===1) throw Error('offline');
    return read(file);
  });
  const id=434039, {src}=assets.index['3-'+id];
  assert.throws(()=>assets.get(3,id),NeedAsset);
  await assert.rejects(assets.load(src),/offline/);
  await Promise.all([assets.load(src),assets.load(src)]);
  await assets.load(src);
  assert.equal(calls,2);
  assert.ok(assets.get(3,id).duration>0);
  assert.ok(assets.files.get(src).byteLength>1024);
  assets.beginScene(-100);
  assert.throws(()=>assets.get(3,id),NeedAsset);
});

test('cold room entry leaves unrelated sprites and all clue dialogue on the server',async()=>{
  const requests=[];
  const assets=new Assets(manifest,64*1024*1024,async file=>{
    requests.push(file);
    return read(file);
  });
  const game=new Game({...data,assets,seed:51735});
  for (const file of game.open(3)) await assets.load(file);
  for (let i=0;i<110;i++) {
    for (const file of game.step()) await assets.load(file);
  }
  await Promise.all(assets.pending.values());
  assert.ok(requests.includes('scenes/03/background.png'));
  assert.ok(requests.includes('scenes/03/paths.json'));
  assert.ok(requests.every(file=>file.startsWith('scenes/03/')));
  assert.ok(!requests.includes(assets.index['2-31085'].src));
  assert.equal(new Set(requests).size,requests.length);
  const bytes=requests.reduce((total,file)=>total+statSync('game/'+file).size,0);
  assert.ok(bytes<1024*1024,'opening room assets exceeded 1 MiB: '+bytes);
});

test('the exported PNGs and paths reproduce every original palette, frame and step',{
  skip:!existsSync('TinyToon.img') && 'requires the optional source disc'
},()=>{
  const disc=readArchive(readDisc('TinyToon.img').archive);
  for (const {type,id,parts} of disc.entries) {
    if (type===1) assert.deepEqual(data.assets.get(1,id),palette(parts[0]));
    if (type===2) {
      assert.equal(data.assets.count(2,id),parts.length);
      for(let i=0;i<parts.length;i++) {
        const original=bitmap(parts[i]), frame=data.assets.get(2,id,i);
        assert.equal(frame.width,original.width);
        assert.equal(frame.height,original.height);
        assert.equal(frame.mode,original.mode);
        assert.deepEqual(frame.pixels,original.pixels,'bitmap '+id+' frame '+i);
      }
    }
    if (type===4) {
      const route=data.assets.get(4,id);
      assert.equal(route.format,parts[0][2]);
      assert.equal(route.speed,parts[0].readUInt16LE(3));
      assert.deepEqual(route.steps,path(parts[0]));
    }
  }
});
