// Exercise the actual web entry point against a deterministic clock, canvas
// and resource reader. No server, browser profile, or persistent saves needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate as nextTask } from 'node:timers/promises';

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
  const button={disabled:true,querySelector:()=>button,addEventListener:(id,cb)=>handlers[id]=cb};
  const canvas={style:{},getContext:()=>context,toDataURL:()=>'',getBoundingClientRect:()=>box,
    addEventListener:(id,cb)=>handlers[id]=cb};
  const error={hidden:true};
  const doc={
    hidden:false,addEventListener(){},createElement:type=>type==='canvas'?canvas:{remove(){}},
    querySelector:name=>({'#launcher':button,canvas,'#error':error})[name],
    head:{append(tag) {
      requests.push(tag.src.split('/').pop().split('.')[0]);
      runInNewContext(readFileSync(tag.src,'utf8'),{document:{currentScript:tag}});
      tag.onload();
    }}
  };
  const env={
    document:doc, window:{}, console, performance:{now:()=>now},TextDecoder,atob,
    requestAnimationFrame:fn=>{raf=fn;},
    fetch:async url=>{
      requests.push(url.pathname.split('/').pop().split('.')[0]);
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
  assert.equal(button.disabled,false);
  assert.equal(requests.includes('3'),false);
  handlers.click();
  async function advance(ticks) {
    for(let i=0;i<ticks;i++) {
      now+=82;
      const update=raf;
      raf=null;
      update(now);
      if(!raf) await nextTask();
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
  assert.equal(canvas.hidden,false);
  assert.ok(new Set(new Uint32Array(lastFrame.buffer)).size>32);
  for(let i=0;i<6;i++) {
    press(330,225,'mouse');
    await advance(60);
  }
  assert.ok(requests.includes('3'));
  assert.ok(!requests.includes('11'));
  await advance(170);
  box={left:0,top:275.75,width:390,height:292.5};
  press(14,462,'touch');
  await advance(80);
  assert.ok(requests.includes('99'),'Tap in the lower left opens Options');
  press(236,261,'touch');
  await advance(80);
  assert.ok(requests.includes('96'),'Second tap opens Save Game');
});
