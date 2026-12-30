// Each TGR directory starts with a record count, followed by 15-byte records.
// Keep this CD-specific interface on the build side of the web port.
export function readArchive(archive) {
  function* directory(offset) {
    for(let n=archive.readUInt32LE(offset), i=offset+4;n--;i+=15) {
      yield [archive[i],archive.readUInt32LE(i+1),archive.readUInt16LE(i+5),
        archive.readUInt32LE(i+7),archive.readUInt32LE(i+11)];
    }
  }
  const entries = new Map();
  for(const [,group,,table] of directory(0)) {
    for(const [type,id,part,start,size] of directory(table)) {
      const key = type+'-'+id;
      if(!entries.has(key)) entries.set(key,{group,type,id,parts:[]});
      const entry = entries.get(key);
      if(entry.group!==group || entry.parts[part] || start+size>archive.length) {
        throw Error('Invalid record '+key);
      }
      entry.parts[part] = archive.subarray(start,start+size);
    }
  }
  return {
    entries:entries.values(),
    get:(type,id,part=0)=>entries.get(type+'-'+id)?.parts[part]
  };
}
