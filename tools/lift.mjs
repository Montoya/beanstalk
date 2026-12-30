// Static translation of the 32-bit MSVC instruction subset in the two game
// modules. Follow code pointers from PE relocations as well as direct branches:
// the text sections also contain inline tables, which must not be disassembled.
const hex = n => '0x' + (n >>> 0).toString(16);
const regs = ['eax','ecx','edx','ebx','esp','ebp','esi','edi'].map(x=>'m.'+x);
const conditions = ['m.o','!m.o','m.c','!m.c','!m.z','m.z','m.c||!m.z','!m.c&&m.z',
  'm.z<0','m.z>=0','m.parity()','!m.parity()','(m.z<0)!=m.o','(m.z<0)==m.o','!m.z||(m.z<0)!=m.o','m.z&&(m.z<0)==m.o'];
const ops = ['add','or','adc','sbb','and','sub','xor','cmp'];

function instruction(module, pc) {
  const {base,image:b} = module;
  let i = pc-base, width=32, rep=false;
  const u8 = () => b[i++];
  const number = (w=width) => { const x=b.readIntLE(i,w/8); i+=w/8; return x; };
  const reg = (n,w=width) => {
    const full = regs[w===8 ? n&3 : n];
    const high = w===8 && n>3;
    return {
      read: w===32 ? full : high ? `((${full}>>>8)&255)` : `(${full}&${(1<<w)-1})`,
      write: x => w===32 ? `${full}=(${x})|0;` : high ?
        `${full}=(${full}&~65280)|(((${x})&255)<<8);` :
        `${full}=(${full}&~${(1<<w)-1})|((${x})&${(1<<w)-1});`
    };
  };
  const mem = (addr,w=width) => ({ addr, read:`m.r${w}(${addr})`, write:x=>`m.w${w}(${addr},${x});` });
  function modrm(w=width) {
    const m=u8(), mod=m>>6, rm=m&7, ext=(m>>3)&7;
    const r=reg(ext,w);
    if (mod===3) return {ext,r,v:reg(rm,w)};
    const parts=[];
    let index=rm;
    if (rm===4) {
      const sib=u8(), ix=(sib>>3)&7;
      if (ix!==4) parts.push(regs[ix]+'*'+(1<<(sib>>6)));
      index=sib&7;
    }
    if (mod || index!==5) parts.push(regs[index]);
    if (mod===0 && index===5) parts.push(hex(number(32)));
    if (mod===1 || mod===2) parts.push(number(mod===1?8:32));
    return {ext,r,v:mem(parts.join('+'),w)};
  }
  function alu(k,a,x,w=width) {
    if (k===7) return `m.sub(${a.read},${x},${w});`;
    return a.write(`m.${ops[k]}(${a.read},${x},${w})`);
  }
  const test = (a,x,w) => `m.and(${a.read},${x},${w});`;
  const inc = (r,k,w) => r.write(`m.inc(${r.read},${k?-1:1},${w})`);
  let end=false, target=null;
  function branch(w,cc) {
    const off=number(w);
    target=base+i+off;
    end=true;
    return cc===undefined ? `return ${hex(target)};` : `return ${conditions[cc]}?${hex(target)}:${hex(base+i)};`;
  }
  let op=u8();
  while ([0x64,0x66,0xf3,0xf2].includes(op)) {
    if(op===0x66) width=16;
    if(op===0xf3||op===0xf2) rep=true;
    op=u8();
  }
  function decode() {
    const w=op&1?width:8;
    if(op<0x40 && (op&7)<=5) {
      const k=op>>3;
      if (op&4) return alu(k,reg(0,w),number(w),w);
      const {r,v}=modrm(w);
      return op&2?alu(k,r,v.read,w):alu(k,v,r.read,w);
    }
    if(op>=0x40 && op<0x50) return inc(reg(op&7),op&8,width);
    if(op>=0x50 && op<0x58) return `m.push(${regs[op&7]});`;
    if(op>=0x58 && op<0x60) return reg(op&7).write('m.pop()');
    if(op>=0x70 && op<0x80) return branch(8,op&15);
    if(op>=0xb0 && op<0xc0) return reg(op&7,op&8?width:8).write(number(op&8?width:8));
    switch(op) {
      case 0x68: case 0x6a: return `m.push(${number(op===0x68?width:8)});`;
      case 0x69: case 0x6b: {
        const {r,v}=modrm(); return r.write(`Math.imul(${v.read},${number(op===0x69?width:8)})`);
      }
      case 0x80: case 0x81: case 0x83: {
        const {v,ext}=modrm(w); return alu(ext,v,number(op===0x83?8:w),w);
      }
      case 0x84: case 0x85: { const {r,v}=modrm(w); return test(r,v.read,w); }
      case 0x88: case 0x89: case 0x8a: case 0x8b: {
        const {r,v}=modrm(w); return op&2?r.write(v.read):v.write(r.read);
      }
      case 0x8d: { const {r,v}=modrm(); return r.write(v.addr); }
      case 0x90: case 0x9b: case 0xfc: return '';
      case 0x99: return 'm.edx=m.eax>>31;';
      case 0x9e: return 'm.sahf();';
      case 0xa0: case 0xa1: case 0xa2: case 0xa3: {
        const r=reg(0,w), v=mem(hex(number(32)),w);
        return op&2?v.write(r.read):r.write(v.read);
      }
      case 0xa4: case 0xa5: case 0xaa: case 0xab: return `m.stringOp(${w},${rep},${op>=0xaa});`;
      case 0xa8: case 0xa9: return test(reg(0,w),number(w),w);
      case 0xc0: case 0xc1: case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
        const {v,ext}=modrm(w);
        const by=op<0xd0?u8():op&2?'m.ecx':1;
        return v.write(`m.shift(${v.read},${ext},${by},${w})`);
      }
      case 0xc2: case 0xc3: end=true; return `return m.ret(${op===0xc2?number(16):0});`;
      case 0xc6: case 0xc7: return modrm(w).v.write(number(w));
      case 0xc9: return 'm.esp=m.ebp;m.ebp=m.pop();';
      case 0xe8: {
        const off=number(32);
        target=base+i+off; end=true; return `m.push(${hex(base+i)});return ${hex(target)};`;
      }
      case 0xe9: case 0xeb: return branch(op===0xe9?32:8);
      case 0xf6: case 0xf7: {
        const {v,ext}=modrm(w);
        if (!ext) return test(v,number(w),w);
        if (ext===2) return v.write('~'+v.read);
        if (ext===3) return v.write(`m.sub(0,${v.read},${w})`);
        if (ext>=4 && w===32) return `m.muldiv(${ext},${v.read});`;
        break;
      }
      case 0xfe: case 0xff: {
        const {v,ext}=modrm(w);
        if (ext<=1) return inc(v,ext,w);
        if (ext===6) return `m.push(${v.read});`;
        if (ext===2 || ext===4) {
          end=true;
          return ext===2?`return m.call(${v.read},${hex(base+i)});`:`return ${v.read};`;
        }
        break;
      }
      case 0x0f: {
        const op2=u8();
        if ((op2&0xf0)===0x80) return branch(32,op2&15);
        if ((op2&0xf0)===0x90) return modrm(8).v.write(`(${conditions[op2&15]})?1:0`);
        if (op2===0xaf) { const {r,v}=modrm(); return r.write(`Math.imul(${r.read},${v.read})`); }
        if ([0xb6,0xb7,0xbe,0xbf].includes(op2)) {
          const size=op2&1?16:8, {v,ext}=modrm(size);
          return reg(ext).write(op2&8?`m.signed(${v.read},${size})`:v.read);
        }
        break;
      }
      case 0xd8: case 0xd9: case 0xda: case 0xdb: case 0xdc: case 0xdd: case 0xde: case 0xdf: {
        const byte=b[i], {ext,v}=modrm();
        if (byte>=192) return `m.freg(${op},${byte});`;
        return `m.fmem(${op},${ext},${v.addr});`;
      }
    }
    throw Error('Untranslated opcode '+b.subarray(pc-base,pc-base+6).toString('hex'));
  }
  const code=decode();
  return {code,next:base+i,end,target,fall:op!==0xe9&&op!==0xeb&&op!==0xc2&&op!==0xc3&&!(op===0xff&&code.startsWith('return ')&&!code.startsWith('return m.call'))};
}

export function lift(modules,symbols) {
  const blocks = new Set(), instructions = new Map();
  const moduleOf = pc => pc>=0x10000000 ? modules[1] : modules[0];
  const inCode = pc => {
    const {base, sections} = moduleOf(pc);
    return pc>=base+4096 && pc<base+sections['.text'][1];
  };
  for(const mod of modules) {
    for(const p of [...mod.targets,...Object.values(mod.exports)]) if(inCode(p)) blocks.add(p);
  }
  for(const addr of [0x40d0d0,0x1001f160,0x100022c0,0x405710,0x4056f0,0x406190,0x405780,0x4061b0]) blocks.add(addr);
  for (const start of blocks) {
    let p=start;
    while(!instructions.has(p) && inCode(p)) {
      let inst;
      try { inst=instruction(moduleOf(p),p); }
      catch (e) { inst={code:`throw Error('${e.message} at ${hex(p)}');`,end:true}; }
      instructions.set(p,inst);
      if (inst.target && inCode(inst.target)) blocks.add(inst.target);
      if (inst.end) {
        if(inst.fall) blocks.add(inst.next);
        break;
      }
      p=inst.next;
    }
  }
  const lines=['// Generated from the supplied disc by tools/lift.mjs.','export const blocks = {'];
  for (const start of [...blocks].sort((a,b)=>a-b)) {
    if (symbols.has(start)) lines.push('// '+symbols.get(start));
    lines.push(hex(start)+'(m){');
    let pc=start;
    while (true) {
      const inst=instructions.get(pc);
      if (!inst) throw Error('No instruction at '+hex(pc));
      if(inst.code) lines.push('  '+inst.code);
      if(inst.end) break;
      pc=inst.next;
      if(blocks.has(pc)) { lines.push('  return '+hex(pc)+';'); break; }
    }
    lines.push('},');
  }
  lines.push('};','');
  console.log(instructions.size,'instructions and',blocks.size,'basic blocks');
  // Give the exporter the decoded instruction boundaries. Jump tables and
  // literal data between instructions still belong to the runtime image.
  return {source:lines.join('\n'), instructions};
}
