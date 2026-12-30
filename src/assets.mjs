import { readSheet } from './sheets.mjs';

// The same immutable file can serve several of the original numeric IDs.
export function assetIndex(manifest) {
  const index = {}, routes = new Map();
  for (const {id, src, paths} of manifest.backgrounds) {
    index['1-'+id] = index['2-'+id] = {src, count:1};
    if (paths) routes.set(Math.floor(id / 10000), paths);
  }
  for (const {id, src, frames} of manifest.animations) {
    index['2-'+id] = {src, count:frames};
    index['4-'+id] = {src:routes.get(Math.floor(id / 10000)), count:1};
  }
  for (const {id, src, blocks, samples} of manifest.audio) {
    index['3-'+id] = {src, count:blocks, duration:samples/22050};
  }
  for (const {id, src, samples} of manifest.music) index['5-'+id] = {src, count:1, duration:samples/44100};
  return index;
}

export function unpackMemory({engine,script}) {
  function unpack({size,ranges}) {
    const bytes = new Uint8Array(size);
    const data = new DataView(bytes.buffer);
    for (const {offset,words} of ranges) {
      for (let i=0;i<words.length;i++) data.setUint32(offset+i*4,words[i],true);
    }
    return bytes;
  }
  return {engine:unpack(engine),script:unpack(script)};
}

export function parseJSON(bytes) {
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function decodeAsset(file, bytes, png = readSheet, audio) {
  if (file.endsWith('.png')) return png(bytes);
  // Headless replays only need the original clock and file availability.
  if (file.endsWith('.ogg')) return audio ? audio(bytes,file) : {byteLength:bytes.byteLength};
  if (!file.endsWith('/paths.json')) throw Error('Unknown asset '+file);
  const paths = parseJSON(bytes);
  for (const path of Object.values(paths)) {
    path.steps = path.steps.map(([x,y,z,mode,frame])=>({x,y,z,mode,frame,marker:path.marker}));
  }
  return {paths,byteLength:bytes.length};
}

// The scene's first frame needs these sprites regardless of the selected clue
// or difficulty. Start them together to avoid a round trip per sprite. Let the
// script choose the remaining animations and dialogue as the player explores.
const entranceSprites = {
  1:[13001,11001,11002,11003,11004,11005],
  3:[31021,31008,31013,31003], 4:[43012,41003],
  5:[53005,53011,53009,53012,53013,53017,51003],
  6:[63003,63007,63010,63013,61003], 7:[71009,71013,71006],
  8:[83004,81010,83005,81004], 9:[91003,91009,93009,93005,93007,93011],
  10:[103001], 11:[113004,111012,111015,111006,113005,113009,113008,111016,111010,113002],
  22:[221001,221002,221003,221004,221005,221006,221007],
  94:[941011], 99:[991001]
};

export class Assets {
  constructor(manifest,cacheBytes=Infinity,reader,audioDecoder) {
    this.index = assetIndex(manifest);
    this.cacheBytes = cacheBytes;
    this.files = new Map();
    this.pending = new Map();
    this.reader = reader;
    this.audioDecoder = audioDecoder;
  }

  entrance(scene) {
    const base = (scene || 80)*10000;
    const keys = ['2-'+(base+1)];
    for (const id of entranceSprites[scene] || []) keys.push('2-'+id);
    if (scene===2 || (scene>=23 && scene<=29) || scene===34 || scene===35) {
      keys.push('2-'+(base+3001),'3-'+(base+3001));
    }
    if (scene===1) keys.push('3-13001');
    if ([0,80,81,87].includes(scene)) keys.push('3-'+(base+4001));
    if (scene===82) keys.push('5-2');
    if (scene===99) keys.push('3-994099');
    const urls = new Set();
    for (const key of keys) {
      if (this.index[key]) urls.add(this.index[key].src);
      const path = this.index['4-'+key.slice(2)];
      if (path) urls.add(path.src);
    }
    return urls;
  }

  beginScene(scene) {
    // A draw or sound callback must never lose a resource mid-animation.
    // Trim the least recently used decoded files only between scenes.
    let total=0;
    for (const [src,value] of [...this.files].reverse()) {
      total+=value.byteLength;
      if (total>this.cacheBytes) this.files.delete(src);
    }
    if (this.reader) {
      // Speculative failures are retried at the actual read, where the
      // normal loading/error handling can report them if still needed.
      for (const file of this.entrance(scene)) this.load(file).catch(()=>{});
    }
  }

  count(type,id) { return this.index[type+'-'+id]?.count || 0; }

  read(src) {
    const value=this.files.get(src);
    if (!value) throw new NeedAsset(src);
    if (Number.isFinite(this.cacheBytes)) {
      this.files.delete(src);
      this.files.set(src,value);
    }
    return value;
  }

  get(type,id,part=0) {
    const entry=this.index[type+'-'+id];
    if (!entry || part<0 || part>=entry.count) return null;
    const data=this.read(entry.src);
    switch(type) {
      case 1: return data.colors;
      case 2: return data.frames[part];
      case 3: case 5: return {buffer:data.audioBuffer, duration:entry.duration};
      case 4: return data.paths[id];
      default: return data;
    }
  }

  async load(src) {
    if (this.files.has(src)) return;
    if (!this.pending.has(src)) {
      const request=this.reader(src)
        .then(bytes=>decodeAsset(src,bytes,readSheet,this.audioDecoder))
        .then(value=>{ this.files.set(src,value); })
        .finally(()=>this.pending.delete(src));
      this.pending.set(src,request);
    }
    return this.pending.get(src);
  }
}

export class NeedAsset extends Error {
  constructor(file) { super('Waiting for '+file); this.file=file; }
}

export async function fetchBytes(file) {
  const response=await fetch(new URL('../game/'+file,import.meta.url));
  if(!response.ok) throw Error('Could not load '+file+' ('+response.status+')');
  return new Uint8Array(await response.arrayBuffer());
}
