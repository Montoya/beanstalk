import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers.mjs';
import { Game } from '../src/game.mjs';

const data=loadGame();
function start(scene,storage) {
  const game=new Game({...data,storage,seed:51735});
  function run(call) {
    const result=call.next();
    assert.ok(result.done,'Unexpected read of group '+result.value);
  }
  run(game.open(scene));
  function tick(n) {
    for(let i=0;i<2*n;i++) run(game.step());
  }
  function click(x,y) {
    run(game.pointer(0,x,y));
    run(game.pointer(1,x,y));
    tick(75);
  }
  return {game,tick,click};
}

test('all original scene factory entries start and render',()=>{
  // Extract the cases from NewScene's selector table, excluding the
  // fallback to the splash and the special -100 used to exit the game.
  const scenes=[0];
  for(let id=1;id<100;id++) {
    if(data.script[0x1c0c+100+id]!==data.script[0x1c0c+100]) scenes.push(id);
  }
  assert.equal(scenes.length,35);
  const pixels=new Uint32Array(640*480);
  for(const id of scenes) {
    const {game,tick}=start(id);
    tick(60);
    assert.equal(game.scene,id);
    game.display.draw(pixels);
    assert.ok(pixels.some(color=>color!==pixels[0]),'Scene '+id+' should display artwork');
  }
});

test('the 12 original save slots survive a new session and support deletion',()=>{
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  function slots() {
    const {m}=start(0,storage).game;
    const root=m.r32(0x10031070);
    const slot=addr=>i=>m.invoke(addr,root,i);
    return {m,root,has:slot(0x10002e30),save:slot(0x10002e10),
      load:slot(0x10002e40),erase:slot(0x10002e60)};
  }
  const first=slots();
  for(let i=0;i<12;i++) {
    assert.equal(first.has(i),0);
    first.m.w32(first.root+0x190,4000+i);
    assert.equal(first.save(i),1);
  }
  const second=slots();
  for(let i=0;i<12;i++) {
    assert.equal(second.has(i),1);
    assert.equal(second.load(i),1);
    assert.equal(second.m.r32(second.root+0x190),4000+i);
    assert.equal(second.erase(i),1);
    assert.equal(second.has(i),0);
  }
});

test('original Options buttons save, load, and quit through confirmation',()=>{
  const {game,tick,click}=start(3);
  tick(160);
  click(18,462);
  assert.equal(game.scene,99);
  click(237,258);
  assert.equal(game.scene,96);
  click(81,141);
  click(515,418);
  click(307,257);
  assert.equal(game.scene,95);
  click(81,141);
  assert.equal(game.scene,3);
  tick(120);
  click(18,462);
  click(321,428);
  assert.equal(game.scene,92);
  click(210,213);
  assert.ok(game.ended);
});

test('Options remembers difficulty and displays both pages of instructions',()=>{
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const {game,tick,click}=start(3,storage);
  const shows=id=>game.display.visible().some(frame=>frame.id===id);
  tick(170);
  click(14,462);
  click(165,256);
  assert.equal(game.scene,97);
  click(442,194);
  assert.equal(values.get('beanstalk.EasyMode'),'0');
  click(512,416);
  click(381,265);
  assert.equal(game.scene,94);
  assert.ok(shows(941011));
  click(527,327);
  assert.ok(shows(941012));
  click(115,328);
  assert.ok(shows(941011));
  click(518,414);
  click(164,256);
  assert.ok(shows(971001));
  click(207,195);
  assert.ok(shows(971002));
  assert.equal(values.get('beanstalk.EasyMode'),'1');
});

test('the ending releases the one-shot narration and advances through the credits',()=>{
  const {game,tick}=start(22);
  tick(750);
  assert.ok(game.display.visible().some(f=>f.id===221007));
  tick(140);
  assert.equal(game.scene,82);
  tick(850);
  assert.equal(game.scene,99);
});

test('shuffling and restoring the order preserve the DLL random sequence',()=>{
  const replay = original => {
    const {m}=new Game({...data,seed:18946});
    const root=m.r32(0x10031070), order=root+0x9b;
    if(original) m.hooks.delete(0x1001f000);
    const rounds=[];
    for(const fresh of [1,0,1]) {
      m.bytes.fill(0,order,order+130);
      m.invoke(0x1001f000,root,fresh);
      rounds.push({
        order:m.bytes.slice(order,order+130),
        next:m.invoke(0x10002db0,0,0,9999)
      });
    }
    return rounds;
  };
  const rounds=replay(false);
  assert.deepEqual(rounds,replay(true));
  assert.deepEqual(rounds[0].order,rounds[1].order);
  assert.notDeepEqual(rounds[0].order,rounds[2].order);
});

test('decompiled clue methods agree with the DLL for every shuffled entry',()=>{
  const {m}=start(3).game;
  const root=m.r32(0x10031070);
  const compare=(address,...args)=>{
    const method=m.hooks.get(address);
    const result=m.invoke(address,root,...args);
    m.hooks.delete(address);
    assert.equal(result,m.invoke(address,root,...args));
    m.hooks.set(address,method);
    return result;
  };
  const seen=new Set();
  for(let index=0;index<130;index++) {
    m.w8(root+0x9a,index);
    const entry=m.r8(root+0x9b+index);
    seen.add(entry);
    const answer=m.r32(0x10031410+8*entry);
    assert.equal(compare(0x1001f0a0,answer),1);
    assert.equal(compare(0x1001f0a0,-1),0);
    assert.equal(compare(0x1001f0d0,0,0,0,0),-1);
    for(let i=0;i<4;i++) {
      const choices=[0,0,0,0];
      choices[i]=answer;
      assert.equal(compare(0x1001f0d0,...choices),answer);
    }
    for(const address of [0x1001ef50,0x1001ef70,0x1001efa0,0x1001efd0]) {
      assert.ok(data.assets.count(3,compare(address))>0);
    }
  }
  assert.equal(seen.size,130);
});
