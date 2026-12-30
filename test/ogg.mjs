import assert from 'node:assert/strict';

// Read Ogg's final 48 kHz granule position minus the codec's pre-skip.
// These checks work on a checkout without any audio tools or the source CD.
export function oggInfo(data) {
  const bytes=Buffer.from(data);
  assert.equal(bytes.toString('ascii',28,36),'OpusHead');
  const channels=bytes[37], skip=bytes.readUInt16LE(38);
  let offset=0, granule=0, flags=0, sequence=0;
  while (offset<bytes.length) {
    assert.equal(bytes.toString('ascii',offset,offset+4),'OggS');
    assert.equal(bytes.readUInt32LE(offset+18),sequence++);
    flags=bytes[offset+5];
    granule=Number(bytes.readBigInt64LE(offset+6));
    const count=bytes[offset+26];
    let size=27+count;
    for(let i=0;i<count;i++) size+=bytes[offset+27+i];
    offset+=size;
  }
  assert.equal(offset,bytes.length);
  assert.ok(flags & 4,'missing end of stream');
  assert.ok(granule>skip);
  return {channels,duration:(granule-skip)/48000};
}

// Emulate only the metadata returned by Web Audio in headless launch tests.
export class TestDecoder {
  constructor(channels,length,rate) {
    this.channels=channels;
    this.rate=rate;
  }
  async decodeAudioData(data) {
    const {channels,duration}=oggInfo(data);
    assert.equal(channels,this.channels);
    const length=Math.round(duration*this.rate);
    return {numberOfChannels:channels,length,sampleRate:this.rate,duration:length/this.rate};
  }
}
