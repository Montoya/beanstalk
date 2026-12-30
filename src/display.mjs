import { bitmap, blit, path, drawFrame, palette, colorize } from './graphics.mjs';

// Host-side replacements for TerraGlyph's asynchronous CD reads and WinG
// invalidation. The translated engine retains its frame queues and Z order.
export function display(game) {
  const {m,assets}=game;
  game.palettes=new Map();
  game.palette=new Uint32Array(256).fill(0xff000000);
  const surfaces=new Map(), frames=new Map(), paths=new Map();
  const sequences=new Map();
  m.onFree=p=>{
    surfaces.delete(p);
    paths.delete(p);
    game.palettes.delete(p);
  };
  const layer=new Uint8Array(640*480);
  const id=p=>m.r32(p+4);
  const data=(type,p)=>assets.get(type,id(p));
  function ready(p) {
    const r=m.alloc(0x50);
    m.w8(r+0x14,1);
    m.w32(p+0x18,r);
    return r;
  }
  function loadPalette(p) {
    if(!game.palettes.has(p)) {
      game.palettes.set(p,palette(data(1,p)));
      ready(p);
    }
    return game.palettes.get(p);
  }
  m.hook(0x411b10,0,p=>id(p)?assets.count(1,id(p)):1);
  m.hook(0x411b70,3,p=>{loadPalette(p);});
  m.hook(0x414170,4,(_,r,g,b,adjust)=>{
    const p=m.invoke(0x411a80,m.alloc(32),0);
    const colors=new Uint32Array(256).fill(0xff000000|b<<16|g<<8|r);
    if(adjust) {
      const base=(x,max)=>Math.min(max,Math.max(x-3,0));
      for(let n=0;n<236;n++) {
        colors[n+10]=0xff000000 | (base(b,249)+Math.floor(n/36))<<16 |
          (base(g,250)+Math.floor(n/6)%6)<<8 | (base(r,250)+n%6);
      }
    }
    ready(p);
    game.palettes.set(p,colors);
    return p;
  },true);
  m.hook(0x411d90,1,p=>{ game.palette.set(loadPalette(p)); });
  function background(p) {
    if(!surfaces.has(p)) {
      surfaces.set(p,bitmap(data(2,p)));
      ready(p);
    }
    return surfaces.get(p);
  }
  m.hook(0x4118c0,3,p=>{ background(p); });
  m.hook(0x411a00,0,p=>{ game.background=background(p); });
  m.hook(0x411a20,2,(p,x,y)=>{
    game.background=background(p);
    game.originX=x;
    game.originY=y;
  });
  // SFRAMES uses one frame per numbered subresource. The original methods
  // query the stream on construction, then request individual frames.
  m.hook(0x412230,1,(p,i)=>{
    m.w32(p,0x4256b8);
    m.w32(p+4,i);
    m.w32(p+0x1c,assets.count(2,i));
    return p;
  });
  function loadPath(p) {
    if(!paths.has(p)) {
      const bytes=data(4,p);
      const steps=path(bytes);
      const r=ready(p);
      m.w8(r+0x32,bytes[2]);
      m.w16(r+0x33,bytes[3]|bytes[4]<<8);
      m.w32(r+0x46,steps.length);
      paths.set(p,steps);
    }
    return paths.get(p);
  }
  m.hook(0x412080,3,p=>{loadPath(p);});
  m.hook(0x4121d0,0,p=>loadPath(p).length);
  m.hook(0x412380,3,p=>{ assets.get(2,id(p)); });
  m.hook(0x4125e0,1,(p,n)=>n<0?n:m.r32(p+0x1c)-n);
  m.hook(0x413570,2,(wrapper,images,route)=>{
    const a=m.r32(wrapper+12), i=id(images);
    const steps=loadPath(route);
    // The last frame can remain visible after its animation object is
    // destroyed. Keep descriptors per path for the lifetime of the scene.
    const key=i+'-'+id(route);
    const cached=sequences.get(key);
    const items=cached?null:steps.map(s=>assets.get(2,i,s.frame));
    const list=m.alloc(steps.length*4);
    m.w32(a+0x10,list);
    m.w32(a+0x14,steps.length);
    m.w32(a+0x18,0);
    m.w32(a+0x24,m.r32(route+0x18));
    m.w32(a+0x3c,steps.length);
    m.w32(m.r32(route+0x18)+0x42,0);
    for(let n=0;n<steps.length;n++) {
      if(cached) {
        m.w32(list+n*4,cached[n]);
        continue;
      }
      const s=steps[n], bytes=items[n];
      const f=m.alloc(0x6c);
      m.w32(list+n*4,f);
      m.w8(f+0x14,1);
      m.w32(f+0x18,f);
      m.w16(f+0x21,s.frame);
      m.w8(f+0x34,s.mode);
      m.w32(f+0x41,bytes[1]|bytes[2]<<8);
      m.w32(f+0x45,bytes[3]|bytes[4]<<8);
      m.w8(f+0x49,1);
      m.w32(f+0x60,s.x);
      m.w32(f+0x64,s.y);
      frames.set(f,{id:i,steps,index:n});
    }
    if(!cached) sequences.set(key,steps.map((_,n)=>m.r32(list+n*4)));
  });
  for(const [addr,n] of [[0x407040,1],[0x4073d0,2],[0x406d10,1],[0x4017c0,2],
    [0x40ea40,1],[0x4124e0,0],[0x412130,0],[0x411ce0,0],[0x411960,0]]) m.hook(addr,n,()=>{});
  function visible() {
    const list=[];
    for(let n=m.r32(game.inner+12);n;n=m.r32(n+4)) {
      const s=m.r32(n), frame=frames.get(m.r32(s+0x1c));
      if(frame && m.r32(s+0x34)) list.push({...frame,depth:m.r32(s+0x3c)});
    }
    return list.sort((a,b)=>a.depth-b.depth);
  }
  function draw(out) {
    const {background:bg,originX:x,originY:y}=game;
    layer.fill(0);
    if(bg) blit(layer,bg,-x,480-bg.height+y);
    for(const f of visible()) drawFrame(layer,assets,f.id,f.steps,f.index,x,y);
    return colorize(layer,game.palette,out);
  }
  function reset() {
    sequences.clear(); frames.clear(); surfaces.clear(); paths.clear(); game.palettes.clear();
    game.background=null;
    game.originX=game.originY=0;
  }
  return {draw,visible,reset};
}
