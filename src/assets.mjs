export class Assets {
  constructor(index,cacheBytes=Infinity) {
    this.cacheBytes=cacheBytes;
    this.index = index;
    this.groups = new Map();
    this.pending = new Map();
  }
  // Do not evict during a scene. Playback and composition are synchronous
  // after loading, including sounds and frames from shared resource groups.
  beginScene() {
    if(!Number.isFinite(this.cacheBytes)) return;
    let total=0;
    for(const [id,bytes] of [...this.groups].reverse()) {
      total+=bytes.length;
      if(total>this.cacheBytes) this.groups.delete(id);
    }
  }
  count(type,id) { return this.index[type+'-'+id]?.[1].length || 0; }
  get(type,id,part=0) {
    const entry=this.index[type+'-'+id];
    if(!entry?.[1][part]) return null;
    const bytes=this.groups.get(entry[0]);
    if(!bytes) throw new NeedGroup(entry[0]);
    if(Number.isFinite(this.cacheBytes)) {
      this.groups.delete(entry[0]);
      this.groups.set(entry[0],bytes);
    }
    const [start,len]=entry[1][part];
    return bytes.subarray(start,start+len);
  }
  async load(id) {
    if(this.groups.has(id)) return;
    if(!this.pending.has(id)) {
      this.pending.set(id,fetchBytes(id+'.bin').then(bytes=>this.groups.set(id,bytes))
        .finally(()=>this.pending.delete(id)));
    }
    await this.pending.get(id);
  }
}
export class NeedGroup extends Error {
  constructor(group) { super('Waiting for group '+group); this.group=group; }
}
export async function fetchBytes(file) {
  const response=await fetch(new URL('../game/'+file,import.meta.url));
  if(!response.ok) throw Error('Could not load '+file+' ('+response.status+')');
  return new Uint8Array(await response.arrayBuffer());
}
