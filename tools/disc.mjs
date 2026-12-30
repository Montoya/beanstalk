// ISO 9660, either raw Mode 1 sectors or a cooked image.
import { openSync, readSync, closeSync } from 'node:fs';

export function readDisc(path) {
  const fd = openSync(path, 'r');
  const block = Buffer.alloc(2352);
  try {
    readSync(fd, block, 0, block.length, 0);
    const raw = block[0] === 0 && block[1] === 255 && block[15] === 1;
    function read(sector, size) {
      const out = Buffer.alloc(size);
      for (let p = 0; p < size; p += 2048, sector++) {
        const len = Math.min(2048, size - p);
        const off = raw ? sector * 2352 + 16 : sector * 2048;
        if (readSync(fd, out, p, len, off) !== len) throw Error('Truncated CD image');
      }
      return out;
    }
    const root = read(16, 2048);
    if (root.toString('ascii', 1, 6) !== 'CD001') throw Error('Expected a Mode 1 or ISO 9660 disc');
    function child(dir, name) {
      const bytes = read(dir.readUInt32LE(2), dir.readUInt32LE(10));
      for (let i = 0; i < bytes.length;) {
        const len = bytes[i];
        if (!len) { i += 2048 - i % 2048; continue; }
        const entry = bytes.subarray(i, i + len);
        if (entry.toString('ascii', 33, 33 + entry[32]).split(';')[0] === name) return entry;
        i += len;
      }
      throw Error('Missing ' + name);
    }
    function file(name) {
      const entry = name.split('/').reduce(child, root.subarray(156));
      return read(entry.readUInt32LE(2), entry.readUInt32LE(10));
    }
    return { cover: file('SETUP/BUSTER.BMP'), engine: file('GAME/ENGINE.EXE'), script: file('GAME/TINYTOON.DLL'), archive: file('TINYTOON.TGR') };
  } finally { closeSync(fd); }
}

// The DLL imports exported C++ methods by decorated name. Resolve their VAs,
// including the pointers used by compiled virtual method tables.
export function mapPE(bytes) {
  const pe = bytes.readUInt32LE(60), opt = pe + 24;
  const base = bytes.readUInt32LE(opt + 28);
  const image = Buffer.alloc(bytes.readUInt32LE(opt + 56));
  const u = offset => image.readUInt32LE(offset);
  const str = offset => image.toString('ascii', offset, image.indexOf(0, offset));
  const directory = n => bytes.readUInt32LE(opt + 96 + n * 8);
  const sections = {};
  for (let i = 0; i < bytes.readUInt16LE(pe + 6); i++) {
    const p = opt + bytes.readUInt16LE(pe + 20) + i * 40;
    const rva = bytes.readUInt32LE(p + 12), start = bytes.readUInt32LE(p + 20);
    const size = bytes.readUInt32LE(p + 16);
    sections[bytes.toString('ascii',p,p+8).split('\0')[0]] = [rva, rva+size];
    bytes.copy(image, rva, start, start + size);
  }
  const exports = {}, imports = [], targets = new Set();
  const exp = directory(0);
  for (let i = 0; i < u(exp + 24); i++) {
    const name = str(u(u(exp+32)+i*4)), ordinal = image.readUInt16LE(u(exp+36)+i*2);
    exports[name] = base + u(u(exp+28) + ordinal*4);
  }
  for (let d = directory(1); u(d); d += 20) {
    for (let i = 0; u(u(d)+i); i+=4) {
      imports.push({ lib:str(u(d+12)), name:str(u(u(d)+i)+2), rva:u(d+16)+i });
    }
  }
  const [start,end] = sections['.text'];
  for (let p=directory(5); p+8<=image.length && u(p+4); p+=u(p+4)) {
    for (let j=8; j<u(p+4); j+=2) {
      const r = image.readUInt16LE(p+j);
      if ((r>>>12)!==3) continue;
      const site = u(p)+(r&4095);
      const address = u(site);
      // Switch statements use both an indexed load of selector bytes
      // and a jump through a pointer table. Their base addresses are data,
      // even though they point into .text. Keep relocations in the table.
      if (site>=start && site<end) {
        const jumpTable = image[site-3]===0xff && image[site-2]===0x24 && (image[site-1]&0xc7)===0x85;
        const selectors = image[site-2]===0x8a && (image[site-1]&0xc0)===0x80;
        if (jumpTable || selectors) continue;
      }
      if (address>=base+start && address<base+end) targets.add(address);
    }
  }
  return { base, image, targets, imports, exports, sections };
}

export function link(engine, script) {
  const symbols = new Map();
  for (const mod of [engine, script]) {
    for (const [name,addr] of Object.entries(mod.exports)) symbols.set(addr, name);
    for (const {lib,name,rva} of mod.imports) {
      const target = lib.toLowerCase()==='engine.exe' ? engine.exports[name] : mod.base + rva;
      if (!target) throw Error('Unresolved import ' + name);
      mod.image.writeUInt32LE(target, rva);
      symbols.set(target, name);
    }
  }
  return symbols;
}
