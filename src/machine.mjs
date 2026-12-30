import { NeedGroup } from './assets.mjs';
// The translated methods share an address space and retain the original
// thiscall ABI. The DLL maps to the low 256 KiB and the EXE stays at 4 MiB.
const mask = 0xffffff;
const hex = x => '0x' + (x >>> 0).toString(16);
export class Machine {
  constructor(blocks, engine, script) {
    this.blocks = blocks;
    this.hooks = new Map();
    this.bytes = new Uint8Array(mask + 1);
    this.view = new DataView(this.bytes.buffer);
    this.bytes.set(engine, 0x400000);
    this.bytes.set(script);
    this.esp = 0xffff00;
    this.heap = 0x500000;
    this.sizes = new Map();
    this.released = new Map();
    this.fpu = [];
    this.eax=this.ecx=this.edx=this.ebx=this.esi=this.edi=this.ebp=0;
    this.c=this.o=false;
    this.z=0;
  }
  r8(p) { return this.bytes[p & mask]; }
  r16(p) { return this.view.getUint16(p & mask,true); }
  r32(p) { return this.view.getInt32(p & mask,true); }
  w8(p,v) { this.bytes[p & mask]=v; }
  w16(p,v) { this.view.setUint16(p & mask,v,true); }
  w32(p,v) { this.view.setInt32(p & mask,v,true); }
  text(p) {
    const start=p&mask;
    return String.fromCharCode(...this.bytes.subarray(start,this.bytes.indexOf(0,start)));
  }
  alloc(size) {
    const length=Math.max(8,(size+7)&~7);
    const p=this.released.get(length)?.pop() ?? this.heap;
    if(size<0 || size>0x900000 || p+length>0xe00000) throw Error('Scene heap exhausted allocating '+size);
    if(p===this.heap) this.heap+=length;
    this.bytes.fill(0,p,p+length);
    this.sizes.set(p,length);
    return p;
  }
  free(p) {
    const length=this.sizes.get(p);
    if(!length) return;
    this.sizes.delete(p);
    this.onFree?.(p);
    if(!this.released.has(length)) this.released.set(length,[]);
    this.released.get(length).push(p);
  }
  resetScene(start) {
    // Scene resources share a lifetime. Keep the DLL globals, game object
    // and platform state allocated before the first scene.
    this.sizes.clear();
    this.released.clear();
    this.heap=start;
  }
  push(v) { this.w32(this.esp-=4,v); }
  pop() { const x=this.r32(this.esp); this.esp+=4; return x; }
  ret(n) { const p=this.pop(); this.esp+=n; return p; }
  call(p,back) { this.push(back); return p; }
  hook(p, argc, handler, cdecl=false) {
    this.hooks.set(p,m=>{
      const args=[];
      for(let i=1;i<=argc;i++) args.push(m.r32(m.esp+i*4));
      const result=handler(m.ecx,...args);
      if(result!==undefined) m.eax=result|0;
      return m.ret(cdecl?0:argc*4);
    });
  }
  invoke(...args) {
    const call=this.run(...args);
    const r=call.next();
    if (!r.done) { call.return(); throw new NeedGroup(r.value); }
    return r.value;
  }
  *run(p,self=0,...args) {
    const saved=[this.esp,this.ecx,this.eax,this.edx,this.ebp,this.esi,this.edi,this.ebx];
    this.ecx=self;
    for(let i=args.length-1;i>=0;i--) this.push(args[i]);
    this.push(-1);
    const trace=new Int32Array(32);
    let count=0;
    try {
      while(p!==-1) {
        trace[count++&31]=p;
        if(count>1000000) throw Error('Game loop exceeded instruction budget');
        const fn=this.hooks.get(p) || this.blocks[p];
        if(!fn) throw Error('Unknown routine '+hex(p));
        try { p=fn(this); }
        catch (e) {
          if (!(e instanceof NeedGroup)) throw e;
          yield e.group;
        }
      }
      return this.eax;
    } catch(e) {
      e.message+='\n'+Array.from({length:Math.min(count,32)},(_,i)=>hex(trace[(Math.max(0,count-32)+i)&31])).join(' ');
      throw e;
    } finally {
      [this.esp,this.ecx,this.eax,this.edx,this.ebp,this.esi,this.edi,this.ebx]=saved;
    }
  }
  signed(x,w) { return x<<(32-w)>>(32-w); }
  unsigned(x,w) { return x<<(32-w)>>>(32-w); }
  add(x,y,w,carry=0) {
    const result=this.unsigned(x,w)+this.unsigned(y,w)+carry;
    this.c=result>=2**w;
    this.z=this.signed(result,w);
    this.o=this.signed(~(x^y)&(x^this.z),w)<0;
    return this.z;
  }
  sub(x,y,w,carry=0) {
    const result=this.unsigned(x,w)-this.unsigned(y,w)-carry;
    this.c=result<0;
    this.z=this.signed(result,w);
    this.o=this.signed((x^y)&(x^this.z),w)<0;
    return this.z;
  }
  adc(x,y,w) { return this.add(x,y,w,+this.c); }
  sbb(x,y,w) { return this.sub(x,y,w,+this.c); }
  inc(x,y,w) { const c=this.c, z=this.add(x,y,w); this.c=c; return z; }
  logic(x,w) { this.c=this.o=false; return this.z=this.signed(x,w); }
  and(x,y,w) { return this.logic(x&y,w); }
  or(x,y,w) { return this.logic(x|y,w); }
  xor(x,y,w) { return this.logic(x^y,w); }
  shift(x,k,n,w) {
    n&=31;
    if(!n) return x;
    let result;
    x=this.unsigned(x,w);
    if (k===4) result=x<<n;
    else if (k===5) result=x>>>n;
    else if (k===7) result=this.signed(x,w)>>n;
    else throw Error('Unexpected shift '+k);
    this.c=!!((x>>>(k===4?w-n:n-1))&1);
    this.o=this.signed(result^x,w)<0;
    return this.z=this.signed(result,w);
  }
  muldiv(k,x) {
    const signed=!!(k&1);
    const operand=BigInt(signed?x|0:x>>>0), lo=BigInt(this.eax>>>0);
    const pair=(BigInt(signed?this.edx:this.edx>>>0)<<32n)|lo;
    const result=k<6?(signed?BigInt(this.eax):lo)*operand:pair/operand;
    this.eax=Number(BigInt.asIntN(32,result));
    this.edx=Number(BigInt.asIntN(32,k<6?result>>32n:pair%operand));
  }
  stringOp(w,rep,fill) {
    const n=rep?this.ecx:1, len=n*(w/8);
    if (len<0||len>mask) throw Error('Invalid string length');
    if (fill) {
      for(let i=0;i<len;i+=w/8) this['w'+w](this.edi+i,this.eax);
    } else {
      const start=this.esi&mask;
      this.bytes.copyWithin(this.edi&mask,start,start+len);
      this.esi+=len;
    }
    this.edi+=len;
    if(rep) this.ecx=0;
  }
  parity() {
    let x=this.z&255;
    x^=x>>4; x^=x>>2;
    return this.pf ?? ((x&1)===((x>>1)&1));
  }
  sahf() {
    this.c=!!(this.eax&256);
    this.pf=!!(this.eax&1024);
    this.z=this.eax&16384?0:this.eax&32768?-1:1;
  }
  freg(op,b) {
    if(op===0xdf && b===0xe0) this.eax=(this.eax&~65535)|this.fpStatus;
    else throw Error('Unhandled FPU register '+hex(op)+' '+hex(b));
  }
  fmem(op,k,p) {
    const s=this.fpu, top=s.length-1, addr=p&mask;
    const integer=op===0xda||op===0xdb;
    const wide=op===0xdc||op===0xdd;
    const x=integer?this.r32(addr):wide?this.view.getFloat64(addr,true):this.view.getFloat32(addr,true);
    if(op&1) {
      if(k===0) s.push(x);
      else if(k===3) this.view[wide?'setFloat64':'setFloat32'](addr,s.pop(),true);
      else throw Error('Unhandled FPU store '+hex(op)+' '+k);
    } else if(k===0) s[top]+=x;
    else if(k===1) s[top]*=x;
    else if(k===2||k===3) {
      this.fpStatus=s[top]<x?256:s[top]===x?16384:0;
      if(k===3) s.pop();
    } else throw Error('Unhandled FPU operation '+hex(op)+' '+k);
  }
}
