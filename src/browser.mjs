import { installMenu, fullscreenControls } from './menu.mjs';
import { hasManualSave, readAutosave } from './progress.mjs';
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
const stage=document.querySelector('#stage');
const bar=document.querySelector('#menubar');
const play=document.querySelector('#play');
const load=document.querySelector('#load');
const newButton=document.querySelector('#new');
const confirmNew=document.querySelector('#confirm');
const sound=document.querySelector('[data-command="sound"]');
const statusLine=document.querySelector('#save-status');
const notice=document.querySelector('#storage-notice');
let menuOpen=false, pendingCommand, statusTimer;
function announce(text) {
  clearTimeout(statusTimer);
  statusLine.textContent=text;
  statusTimer=setTimeout(()=>{statusLine.textContent='';},2800);
}
const fullscreen=fullscreenControls(stage,bar,()=>announce('Fullscreen unavailable'));

// Keep saves available from the launcher even if storage is blocked or full.
const session=new Map();
let persistent;
function sessionOnly() {
  persistent=null;
  notice.hidden=false;
  announce('Session only');
}
try {
  persistent=localStorage;
  persistent.setItem('beanstalk.probe','1');
  persistent.removeItem('beanstalk.probe');
} catch { sessionOnly(); }
const storage={
  getItem(key) {
    if(persistent) {
      try {
        const value=persistent.getItem(key);
        session.set(key,value);
        return value;
      } catch { sessionOnly(); }
    }
    return session.get(key)??null;
  },
  setItem(key,value) {
    session.set(key,value);
    try { persistent?.setItem(key,value); } catch { sessionOnly(); }
    if(key==='beanstalk.autosave') announce(persistent?'Autosaved':'Session only');
  },
  removeItem(key) {
    session.delete(key);
    try { persistent?.removeItem(key); } catch { sessionOnly(); }
  }
};
let muted=storage.getItem('beanstalk.muted')==='true';
sound.setAttribute('aria-checked',String(!muted));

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
  if(document.hidden || loading || menuOpen) audio.suspend();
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
    if(!document.hidden && !menuOpen) {
      elapsed+=Math.max(0,now-last);
      let dirty=false;
      if(pendingCommand) {
        const command=pendingCommand;
        pendingCommand=null;
        if(!dispatch(command==='exit'?game.open(-100):game.openOptions(Number(command)))) return;
        dirty=true;
      }
      while(input.length && !game.ended) {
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
        showLauncher();
        return;
      }
      if(dirty) paint();
    }
    last=now;
    requestAnimationFrame(update);
  } catch(e) { fail(e); }
}
function pointer(e) {
  if(!e.isPrimary || loading || menuOpen || pendingCommand || !game) return;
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

function showLauncher() {
  const checkpoint=readAutosave(storage);
  play.textContent=checkpoint?'Continue':'Play';
  play.disabled=false;
  newButton.hidden=!checkpoint;
  load.hidden=!hasManualSave(storage);
  stage.hidden=true;
  launch.hidden=false;
  fullscreen.leave();
  play.focus({preventScroll:true});
}

function start(mode) {
  try {
    game=new Game({engine,script,assets,storage});
    game.audio.setMuted(muted);
    game.audio.unlock();
    input.length=0;
    elapsed=0;
    last=performance.now();
    launch.hidden=true;
    stage.hidden=false;
    canvas.focus({preventScroll:true});
    ctx.fillRect(0,0,640,480);
    const action=mode==='continue'?game.continueGame():game.open(mode==='load'?95:0);
    if(dispatch(action)) requestAnimationFrame(update);
  } catch(e) { fail(e); }
}

function enabled(command) {
  if(command==='fullscreen') return fullscreen.supported;
  if(command==='sound') return true;
  if(loading) return false;
  if(command==='exit') return true;
  return game.canOpenOptions && game.scene!==Number(command);
}
function menuCommand(command) {
  if(command==='fullscreen') return fullscreen.enter();
  if(command==='sound') {
    muted=!muted;
    game.audio.setMuted(muted);
    sound.setAttribute('aria-checked',String(!muted));
    storage.setItem('beanstalk.muted',String(muted));
    return;
  }
  // Run scene changes on the next animation frame. Only the normal loop
  // should drive a generator that might suspend while fetching an asset.
  input.length=0;
  pendingCommand=command;
}
installMenu(bar,canvas,enabled,menuCommand,open=>{
  menuOpen=open;
  syncClock();
});
play.addEventListener('click',()=>start(readAutosave(storage)?'continue':'play'));
load.addEventListener('click',()=>start('load'));
newButton.addEventListener('click',()=>{
  confirmNew.returnValue='';
  confirmNew.showModal();
});
confirmNew.addEventListener('close',()=>{
  if(confirmNew.returnValue==='start') start('play');
});
window.addEventListener('storage',e=>{
  if(!game && !launch.hidden && !play.disabled) showLauncher();
});
await Promise.all([...assets.entrance(0)].map(file=>assets.load(file)));
showLauncher();
