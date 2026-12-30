import { Assets, fetchBytes, parseJSON, unpackMemory } from './assets.mjs';
import { decodeOpus } from './audio.mjs';
import { Game } from './game.mjs';
import { cursors } from './graphics.mjs';

const [memory,manifest]=await Promise.all(['memory.json','manifest.json'].map(fetchBytes));
const {engine,script}=unpackMemory(parseJSON(memory));
const assets=new Assets(parseJSON(manifest),64*1024*1024,fetchBytes,decodeOpus);
const shapes=cursors(script);
const launch=document.querySelector('#launcher');
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d',{alpha:false});
const frame=ctx.createImageData(640,480);
const pixels=new Uint32Array(frame.data.buffer);
const input=[];
let game, last, elapsed, loading=false;
let storage;
try {
  localStorage.setItem('beanstalk.probe','1');
  localStorage.removeItem('beanstalk.probe');
  storage=localStorage;
} catch { /* Use the session's in-memory registry if storage is unavailable. */ }

function paint() {
  game.display.draw(pixels);
  ctx.putImageData(frame,0,0);
  canvas.style.cursor=game.shown?(shapes[game.cursor] || 'default'):'none';
}
function fail(e) {
  console.error(e);
  game?.audio.stopAll();
  const message=document.querySelector('#error');
  message.hidden=false;
  message.textContent='Game stopped. '+e.message.split('\n')[0];
}
function syncClock() {
  last=performance.now();
  const audio=game?.audio.context;
  if(!audio) return;
  if(document.hidden || loading) audio.suspend();
  else audio.resume();
}
document.addEventListener('visibilitychange',syncClock);

// Resource waits suspend the translated method at the CD read. No input,
// animation ticks or audio samples should elapse while a file is fetched.
async function resume(call,file) {
  loading=true;
  syncClock();
  canvas.style.cursor='wait';
  try {
    do {
      await assets.load(file);
      file=call.next().value;
    } while(file!==undefined);
    loading=false;
    syncClock();
    paint();
    requestAnimationFrame(update);
  } catch(e) { fail(e); }
}
function dispatch(call) {
  const result=call.next();
  if(result.done) return true;
  resume(call,result.value);
  return false;
}
function update(now) {
  try {
    if(!document.hidden) {
      elapsed+=Math.max(0,now-last);
      let dirty=false;
      while(input.length) {
        if(!dispatch(game.pointer(...input.shift()))) return;
        dirty=true;
      }
      while(elapsed>=41 && !game.ended) {
        elapsed-=41;
        if(!dispatch(game.step())) return;
        dirty=true;
      }
      if(game.ended) {
        game.audio.context?.close();
        game=null;
        canvas.hidden=true;
        launch.hidden=false;
        return;
      }
      if(dirty) paint();
    }
    last=now;
    requestAnimationFrame(update);
  } catch(e) { fail(e); }
}
function pointer(e) {
  if(!e.isPrimary || loading || !game) return;
  e.preventDefault();
  const box=canvas.getBoundingClientRect();
  const x=Math.floor((e.clientX-box.left)*640/box.width);
  const y=Math.floor((e.clientY-box.top)*480/box.height);
  if(input.at(-1)?.[0]===0) input.pop();
  input.push([0,x,y]);
  if(e.type==='pointerdown') {
    if(game.audio.context?.state!=='running') game.audio.unlock();
    if(e.button===0||e.button===2) input.push([e.button===2?4:1,x,y]);
  }
}
canvas.addEventListener('pointermove',pointer);
canvas.addEventListener('pointerdown',pointer);
canvas.addEventListener('contextmenu',e=>e.preventDefault());

await Promise.all([...assets.entrance(0)].map(file=>assets.load(file)));
launch.querySelector('span').textContent='Play';
launch.disabled=false;
launch.addEventListener('click',()=>{
  try {
    game=new Game({engine,script,assets,storage});
    game.audio.unlock();
    input.length=0;
    elapsed=0;
    last=performance.now();
    launch.hidden=true;
    canvas.hidden=false;
    ctx.fillRect(0,0,640,480);
    if(dispatch(game.open())) requestAnimationFrame(update);
  } catch(e) { fail(e); }
});
