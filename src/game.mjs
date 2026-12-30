import { Machine } from './machine.mjs';
import { display } from './display.mjs';
import { GameAudio } from './audio.mjs';
import { sounds } from './sound-hooks.mjs';
import { effects } from './effects.mjs';
import { installClues } from './clues.mjs';
import { blocks } from '../game/blocks.mjs';

function platform(game,storage,seed) {
  const {m}=game;
  m.hook(0x403ce0,0,()=>{},true);
  m.hook(0x40f280,4,()=>{});
  for(const pc of [0x41818f,0x1002358c]) m.hook(pc,1,(_,n)=>m.alloc(n),true);
  for(const pc of [0x417d4d,0x1002357f]) m.hook(pc,1,(_,ptr)=>m.free(ptr),true);
  m.hook(0x1002359c,0,()=>Math.trunc(m.fpu.pop()));
  m.hook(0x10034528,0,()=>seed+game.ms);
  m.hook(0x414210,1,(p,name)=>{
    m.bytes.set(m.bytes.subarray(name&0xffffff,(name&0xffffff)+m.text(name).length+1),p);
    return p;
  });
  const key=p=>'beanstalk.'+m.text(p);
  m.hook(0x10022b00,2,p=>p);
  m.hook(0x10022b50,2,(_,k,value)=>{storage.setItem(key(k),String(value));return 1;});
  m.hook(0x10022c00,2,(_,k,d)=>Number(storage.getItem(key(k))??d));
  m.hook(0x10022da0,2,(_,k)=>{
    const exists=storage.getItem(key(k))!=null;
    storage.removeItem(key(k));
    return +exists;
  });
  m.hook(0x10022fa0,3,(_,k,buf,len)=>{
    storage.setItem(key(k),JSON.stringify(Array.from(m.bytes.subarray(buf,buf+len))));
    return 1;
  });
  m.hook(0x10023060,3,(_,k,buf,len)=>{
    const s=storage.getItem(key(k));
    if(!s) return 0;
    const data=JSON.parse(s);
    if(!Array.isArray(data) || data.length<len) return 0;
    m.bytes.set(data.slice(0,len),buf);
    return 1;
  });
  m.hook(0x40fed0,1,(_,shape)=>{game.cursor=shape===-1?m.r32(0x428bf0):shape;});
  m.hook(0x40fdb0,1,(_,shown)=>{game.shown=!!shown;});
  for(const p of [0x428098,0x4280a0,0x4280a4]) m.w32(p,m.alloc(4096));
  game.point=m.alloc(8);
}

export class Game {
  constructor({assets,engine,script,storage,seed=Date.now()&0x3fffffff}) {
    this.assets=assets;
    this.m=new Machine(blocks,engine,script);
    this.ticks=this.ms=0;
    this.shown=true;
    this.cursor=0;
    this.audio=new GameAudio(assets,()=>this.ms);
    const values=new Map();
    platform(this,storage??{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},seed);
    installClues(this.m);
    this.display=display(this);
    this.soundStep=sounds(this);
    this.effectStep=effects(this);
    const m=this.m;
    if(!m.invoke(0x1001f160,0,0x10000000,1,0)) throw Error('Could not initialize game');
    this.sceneBase=m.heap;
  }

  *open(scene=0) {
    const {m}=this;
    this.audio.stopAll();
    this.effectStep.reset();
    this.display.reset();
    this.scene=scene;
    if(scene===-100) { this.ended=true; return; }
    m.resetScene(this.sceneBase);
    this.assets.beginScene(scene);
    this.wrapper=yield* m.run(m.r32(0x428c04),0,scene);
    this.inner=m.r32(this.wrapper+16);
    m.w32(0x4299ac,this.inner);
    m.w32(m.r32(0x4280a0)+24,this.inner);
    yield* m.run(0x406190,this.inner);
  }

  *step() {
    if(this.ended) return;
    const {m}=this;
    this.ms+=41;
    if(this.ms%82) { this.effectStep(); return; }
    m.w32(m.r32(0x4280a4)+16,++this.ticks);
    this.soundStep();
    yield* m.run(0x405710,this.inner);
    this.effectStep();
    if(m.invoke(0x4056f0,this.inner)) yield* this.open(m.r32(0x428c08));
  }

  *pointer(kind,x,y) {
    if(this.ended) return;
    const {m,point}=this;
    m.w32(point,this.originX+x);
    m.w32(point+4,this.originY+480-y);
    yield* m.run(0x405780,this.inner,kind,point);
  }
}
