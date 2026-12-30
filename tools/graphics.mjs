// TerraGlyph resource types 1, 2 and 4. The CPU-side surface is a top-down,
// one-byte-per-pixel DIB, so changing a palette never modifies the artwork.
const word = (bytes, p) => bytes[p] | bytes[p + 1] << 8;
const dword = (bytes, p) => (word(bytes, p) | word(bytes, p + 2) << 16) >>> 0;

export function palette(bytes) {
  if (bytes.length !== 1024) throw new Error('Invalid TGR palette');
  const colors = new Uint32Array(256);
  for (let i = 0, p = 0; i < 256; i++, p += 4)
    colors[i] = 0xff000000 | bytes[p] << 16 | bytes[p + 1] << 8 | bytes[p + 2];
  return colors;
}

// ENGINE 40c8f0 reads the 18-byte header, 40c790 and 40c870 unpack steps.
// Scene coordinates are relative to the lower left corner of the background.
export function path(bytes) {
  if (bytes[2] !== 0x10 || (bytes.length - 18) % 9) throw new Error('Invalid TGR path');
  const steps = [];
  for (let p = 18; p < bytes.length; p += 9) {
    steps.push({
      x: word(bytes, p), y: word(bytes, p + 2), z: word(bytes, p + 4),
      mode: bytes[p + 6], frame: word(bytes, p + 7), marker: word(bytes, 0)
    });
  }
  return steps;
}

// ENGINE 41005f. LZSS with a 12-bit dictionary address and a 4-bit length.
// Overlapping runs read bytes just written to the circular dictionary.
function background(bytes, size) {
  if (dword(bytes, 5) !== size) throw new Error('Invalid TGR background size');
  if (bytes[9] & 128) return bytes.subarray(13, 13 + size);
  const pixels = new Uint8Array(size);
  const dict = new Uint8Array(4096);
  let pos = 0xfee, p = 13, out = 0;
  dict.fill(0x20, 0, pos);
  while (p < bytes.length && out < size) {
    const flags = bytes[p++];
    for (let mask = 1; mask <= 128 && out < size; mask <<= 1) {
      if (flags & mask) {
        pixels[out++] = dict[pos++ & 4095] = bytes[p++];
      } else {
        const lo = bytes[p++], hi = bytes[p++];
        let from = lo | (hi & 0xf0) << 4;
        for (let i = 0; i < (hi & 15) + 3; i++)
          pixels[out++] = dict[pos++ & 4095] = dict[from++ & 4095];
      }
    }
  }
  if (p > bytes.length || out !== size) throw new Error('Truncated TGR background');
  return pixels;
}

// ENGINE 408e60. The stream walks the bitmap from the top scanline down.
// A skip leaves the previous pixel untouched. On a delta frame this differs
// from explicit zero, which restores the underlying background (408230).
// 255 is outside the game's artwork indices (0 and 10..245).
const SKIP = 255;
function sprite(bytes, width, height, delta) {
  const pixels = new Uint8Array(width * height);
  if (delta) pixels.fill(SKIP);
  let p = 9;
  for (let y = 0; y < height; y++) {
    let cursor = y * width;
    const end = cursor + width;
    while (cursor < end) {
      const op = bytes[p++];
      if (op === 4) {
        cursor++;
      } else if (op === 7 || op === 8) {
        cursor += op === 7 ? word(bytes, p) : bytes[p];
        p += op === 7 ? 2 : 1;
      } else if (op === 5 || op === 6) {
        const count = op === 5 ? word(bytes, p) : bytes[p];
        pixels.fill(bytes[p - 2], cursor, cursor + count);
        cursor += count;
        p += op === 5 ? 2 : 1;
      } else if (op >= 1 && op <= 3) {
        for (let i = 0; i < op; i++) pixels[cursor++] = bytes[p++];
      } else {
        pixels[cursor++] = op;
        pixels[cursor++] = bytes[p++];
        pixels[cursor++] = bytes[p++];
        pixels[cursor++] = bytes[p++];
      }
    }
    if (cursor !== end || p > bytes.length) throw new Error('Invalid TGR sprite row');
  }
  return pixels;
}

export function bitmap(bytes) {
  const mode = bytes[0], width = word(bytes, 1), height = word(bytes, 3);
  if (!width || !height || width > 1280 || height > 960) throw new Error('Invalid TGR image dimensions');
  let pixels;
  switch (mode) {
    case 0x31: pixels = bytes.subarray(5, 5 + width * height); break;
    case 0xb1: pixels = background(bytes, width * height); break;
    case 0x1d: case 0x17: case 0x57:
      pixels = sprite(bytes, width, height, !(mode & 8));
      break;
    default: throw new Error('Unsupported TGR bitmap mode ' + mode);
  }
  if (pixels.length !== width * height) throw new Error('Truncated TGR bitmap');
  if (mode & 32) {
    // The background is stored in Windows DIB order (bottom scanline first).
    const topDown = new Uint8Array(pixels.length);
    for (let row = 0; row < height; row++)
      topDown.set(pixels.subarray(row * width, (row + 1) * width), (height - 1 - row) * width);
    pixels = topDown;
  }
  return {width, height, pixels, transparent: !!(mode & 4), mode};
}
