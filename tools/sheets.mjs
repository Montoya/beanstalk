// A standard, indexed PNG per animation. Its private beAN chunk records the
// frames' original bounds and modes. Never quantize or combine equal colors:
// palette indices are used directly by the game's fading and delta routines.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const crcTable = Uint32Array.from({length: 256}, (_, x) => {
  for (let n = 0; n < 8; n++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
  return x;
});

export function chunk(tag, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(tag, 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let n = 4; n < bytes.length - 4; n++)
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[n]) & 255];
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4);
  return bytes;
}

function trim({width, height, mode, pixels}) {
  if (!width || !height || pixels.length !== width * height)
    throw Error('Invalid source frame');
  if (!(mode & 4)) return {left: 0, top: 0, w: width, h: height, pixels};
  // Delta updates distinguish erasing a previous pixel (index 0) from
  // leaving it untouched (255). Only the latter can be trimmed on a delta.
  const blank = mode & 8 ? 0 : 255;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) {
    const start = y * width;
    let x = 0;
    while (x < width && pixels[start + x] === blank) x++;
    if (x === width) continue;
    left = Math.min(left, x);
    top = Math.min(top, y);
    bottom = y + 1;
    x = width;
    while (x > right && pixels[start + x - 1] === blank) x--;
    right = x;
  }
  if (!right) return {left: 0, top: 0, w: 0, h: 0, pixels: new Uint8Array(0)};
  const w = right - left, h = bottom - top;
  const cropped = new Uint8Array(w * h);
  for (let row = 0; row < h; row++) {
    const start = (top + row) * width + left;
    cropped.set(pixels.subarray(start, start + w), row * w);
  }
  return {left, top, w, h, pixels: cropped};
}

// Sort tallest first, keeping the PNG close to square and using any
// unoccupied space on earlier rows before starting another row.
function pack(tiles) {
  const area = tiles.reduce((sum, t) => sum + t.w * t.h, 0);
  const limit = Math.max(1, Math.ceil(Math.sqrt(area)), ...tiles.map(t => t.w));
  const rows = [];
  let width = 1, height = 0;
  for (const tile of tiles.sort((a, b) => b.h - a.h)) {
    let row = rows.find(r => r.x + tile.w <= limit);
    if (!row) {
      row = {x: 0, y: height};
      rows.push(row);
      height += tile.h;
    }
    tile.x = row.x;
    tile.y = row.y;
    row.x += tile.w;
    width = Math.max(width, row.x);
  }
  return {width, height: Math.max(height, 1)};
}

export function makeSheet(frames, colors) {
  if (!frames.length || colors.length !== 256) throw Error('Missing frame or palette');
  const unique = new Map();
  const records = frames.map(frame => {
    const tile = trim(frame);
    const key = tile.w + ':' + createHash('sha256').update(tile.pixels).digest('hex');
    if (!unique.has(key)) unique.set(key, tile);
    return {frame, tile: unique.get(key), left: tile.left, top: tile.top};
  });
  const {width, height} = pack([...unique.values()]);
  const bounds = Buffer.alloc(17 * frames.length);
  for (const [i, {frame, tile, left, top}] of records.entries()) {
    const p = i * 17;
    bounds[p] = frame.mode;
    const fields = [frame.width, frame.height, left, top, tile.w, tile.h, tile.x, tile.y];
    fields.forEach((value, j) => bounds.writeUInt16BE(value, p + 1 + 2 * j));
  }

  // Filter byte 0 is intentional. The atlas uses indices, not intensities.
  const rows = Buffer.alloc((width + 1) * height);
  for (const {w, h, pixels, x, y} of unique.values()) {
    for (let row = 0; row < h; row++)
      rows.set(pixels.subarray(row * w, (row + 1) * w), (y + row) * (width + 1) + x + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 3;
  const palette = Buffer.alloc(768);
  for (let i = 0; i < 256; i++) {
    palette[3 * i] = colors[i];
    palette[3 * i + 1] = colors[i] >>> 8;
    palette[3 * i + 2] = colors[i] >>> 16;
  }
  const chunks = [Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('PLTE', palette)];
  if (frames[0].mode & 4) {
    const alpha = Buffer.alloc(256, 255);
    alpha[0] = alpha[255] = 0;
    chunks.push(chunk('tRNS', alpha));
  }
  chunks.push(chunk('beAN', bounds), chunk('IDAT', deflateSync(rows, {level: 7})),
    chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}
