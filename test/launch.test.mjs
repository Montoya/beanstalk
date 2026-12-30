// Exercise the actual web entry point against a deterministic clock, canvas
// and resource reader. No server, browser profile, or persistent saves needed.
import { test } from 'node:test';
import { TestDecoder } from './ogg.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setTimeout as wait } from 'node:timers/promises';

for (const offline of [false,true]) test(offline?'local script build':'HTTP build', {
  skip:offline && !existsSync('local/start.js')
}, async () => {
  const handlers={}, requests=[];
  let now=0, raf, lastFrame, box;
  const context={
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData:img=>{ if(img.data.length===640*480*4) lastFrame=img.data; },
    fillRect(){}
  };
  function element() {
    return {focus(){},setAttribute(k,v){this[k]=v;},addEventListener(k,fn){this[k]=fn;}};
  }
  const play=element(), load=element(), fresh=element(), stage=element(), launcher=element();
  const exit={dataset:{command:'exit'}}, save={dataset:{command:'96'}}, sound={...element(),dataset:{command:'sound'}};
  const bar={querySelectorAll:sel=>sel==='[data-command]'?[exit,save,sound]:[]};
  const canvas={style:{},focus(){},getContext:()=>context,toDataURL:()=>'',getBoundingClientRect:()=>box,
    addEventListener:(id,cb)=>handlers[id]=cb};
  const error={hidden:true};
  const elements={'#launcher':launcher,'#stage':stage,'#play':play,'#new':fresh,'#load':load,
    '#confirm':element(),'#menubar':bar,'#save-status':element(),'#storage-notice':element(),
    '[data-command="sound"]':sound,canvas,'#error':error};
  const doc={
    hidden:false,addEventListener(){},createElement:type=>type==='canvas'?canvas:{remove(){}},
    querySelector:name=>elements[name],
    head:{append(tag) {
      requests.push(tag.src.slice('local/'.length,-3));
      runInNewContext(readFileSync(tag.src,'utf8'),{document:{currentScript:tag}});
      tag.onload();
    }}
  };
  const saved=new Map();
  const env={
    OfflineAudioContext:TestDecoder,
    document:doc, window:{addEventListener(){}}, console, performance:{now:()=>now},TextDecoder,atob,Blob,DecompressionStream,
    setTimeout(){}, clearTimeout(){},
    localStorage:{getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
    requestAnimationFrame:fn=>{raf=fn;},
    fetch:async url=>{
      requests.push(url.pathname.split('/game/').pop());
      return {ok:true,arrayBuffer:()=>new Uint8Array(readFileSync(url)).buffer};
    }
  };
  if(offline) {
    runInNewContext(readFileSync('local/start.js','utf8'),env);
    await env.window.startBeanstalk();
  } else {
    Object.assign(globalThis,env);
    await import('../src/browser.mjs');
  }
  assert.equal(play.disabled,false);
  assert.equal(play.textContent,'Play');
  assert.ok(load.hidden && fresh.hidden);
  assert.deepEqual(requests.filter(file=>file.startsWith('scenes/')).sort(),
    ['scenes/80/audio/804001.ogg','scenes/80/background.png']);
  play.click();
  async function advance(ticks) {
    for(let i=0;i<ticks;i++) {
      now+=82;
      const update=raf;
      raf=null;
      update(now);
      // PNG inflation runs via asynchronous browser streams.
      const deadline=Date.now()+5000;
      while(!raf && error.hidden && Date.now()<deadline) await wait(1);
      assert.ok(error.hidden,error.textContent);
      assert.ok(raf);
    }
  }
  function press(x,y,pointerType) {
    const clientX=box.left+(x+0.25)*box.width/640;
    const clientY=box.top+(y+0.25)*box.height/480;
    handlers.pointerdown({isPrimary:true,type:'pointerdown',pointerType,clientX,clientY,button:0,preventDefault(){}});
  }
  // Letterboxing on a wide desktop, then on a portrait phone.
  box={left:320,top:0,width:1280,height:960};
  await advance(60);
  assert.equal(stage.hidden,false);
  assert.ok(new Set(new Uint32Array(lastFrame.buffer)).size>32);
  for(let i=0;i<6;i++) {
    press(330,225,'mouse');
    await advance(60);
  }
  assert.ok(requests.includes('scenes/03/background.png'));
  assert.ok(!requests.includes('scenes/11/background.png'));
  await advance(170);
  box={left:0,top:275.75,width:390,height:292.5};
  press(14,462,'touch');
  await advance(80);
  assert.ok(requests.includes('scenes/99/background.png'),'Tap in the lower left opens Options');
  press(236,261,'touch');
  await advance(80);
  assert.ok(requests.includes('scenes/96/background.png'),'Second tap opens Save Game');
  press(81,141,'touch');
  await advance(75);
  const slot=saved.get('beanstalk.Game0');
  assert.ok(slot);
  assert.equal(JSON.parse(saved.get('beanstalk.autosave')).room,3);

  function leave() {
    exit.onclick();
    now+=82;
    raf(now);
    assert.ok(!launcher.hidden && stage.hidden);
    assert.equal(play.textContent,'Continue');
    assert.ok(!load.hidden && !fresh.hidden);
  }
  leave();
  play.click();
  await advance(150);
  assert.ok(!stage.hidden && launcher.hidden);
  save.onclick();
  await advance(100);
  assert.equal(saved.get('beanstalk.Game0'),slot);
  leave();
  load.click();
  await advance(90);
  assert.ok(requests.includes('scenes/95/background.png'));
  press(81,141,'touch');
  await advance(150);
  assert.equal(JSON.parse(saved.get('beanstalk.autosave')).room,3);
  assert.equal(saved.get('beanstalk.Game0'),slot);
});
