// TerraGlyph's type 3 resources consist of a 62-byte WAVE/stream header
// on part zero and independently decodable, at most one-second blocks.
const AUDIO = 3;
const HEADER_SIZE = 62;
const CODE_BITS = [1, 2, 4, 6];
const CODE_OFFSETS = [15, 14, 8, 0];
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readSound(assets, id) {
  const first = assets.get(AUDIO, id, 0);
  if (!first) return null;
  const header = view(first);
  const rate = header.getUint32(4, true);
  const count = header.getUint32(54, true);
  if (header.getUint16(0, true) !== 1 || header.getUint16(2, true) !== 1 ||
      header.getUint16(14, true) !== 8 || rate !== 22050 || !count || count > 65535) {
    throw new Error(`Invalid TGR audio header for ${id}`);
  }

  // The source-length field at +50 includes a few unused samples in some
  // clips. The mixer actually plays the lengths stored in each block.
  const blocks = [];
  let length = 0;
  for (let part = 0; part < count; part++) {
    const bytes = part ? assets.get(AUDIO, id, part) : first.subarray(HEADER_SIZE);
    if (!bytes || bytes.length < 8 || bytes[4] !== 0x10) {
      throw new Error(`Invalid TGR sound ${id}, part ${part}`);
    }
    const size = view(bytes).getUint32(0, true);
    if (!size || size > rate) throw new Error(`Invalid TGR block length ${size}`);
    blocks.push({bytes, size});
    length += size;
  }
  return {blocks, rate, length};
}

// ENGINE.EXE 00414c90..0041511f. Deltas wrap modulo 256. Packets share
// a continuous MSB-first bitstream, even when the next opcode is unaligned.
function expandBlock({bytes, size}, pcm) {
  if (bytes[6] & 0x80) {
    if (bytes.length < 7 + size) throw new Error('Truncated TGR PCM');
    pcm.set(bytes.subarray(7, 7 + size));
    return;
  }

  let bit = 8 * 8;
  function read(width) {
    const i = bit >>> 3;
    const shift = 16 - (bit & 7) - width;
    bit += width;
    if (bit > bytes.length * 8) throw new Error('Truncated TGR audio bitstream');
    return (((bytes[i] << 8) | bytes[i + 1]) >>> shift) & ((1 << width) - 1);
  }

  let previous = pcm[0] = bytes[7];
  let p = 1;
  while (p < size) {
    const op = read(8);
    if (op & 0x80) {
      const width = ((op >> 4) & 7) + 1;
      const bias = (1 << (width - 1)) - 1;
      for (let i = 0; i <= (op & 15); i++) {
        previous = (previous + 2 * (read(width) - bias)) & 255;
        pcm[p++] = previous;
      }
      previous = (previous + read(2) - 1) & 255;
    } else if (op & 0x40) {
      const end = p + (op & 63);
      pcm.fill(previous, p, end);
      p = end;
    } else {
      const group = op >> 4;
      const width = CODE_BITS[group];
      const count = 1 + read(2 + (width >> 1));
      for (let i = 0; i < count; i++) {
        // Compact equivalent of the signed multiplier table at 00428d38.
        const index = CODE_OFFSETS[group] + read(width);
        const scale = 1 + (op & 15) + (index >> 5);
        const delta = (index & 31) - 16;
        previous = (previous + scale * (delta < 0 ? delta : delta + 1)) & 255;
        pcm[p++] = previous;
      }
    }
  }
  if (p !== size) throw new Error('Overlong TGR audio packet');
}

function expandSound({blocks, rate, length}) {
  const samples = new Uint8Array(length);
  let offset = 0;
  for (const block of blocks) {
    expandBlock(block, samples.subarray(offset, offset + block.size));
    offset += block.size;
  }
  return {samples, sampleRate: rate};
}

export function decodeSound(assets, id) {
  const sound = readSound(assets, id);
  return sound && expandSound(sound);
}
