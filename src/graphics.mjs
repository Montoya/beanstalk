// TerraGlyph resource types 1, 2 and 4. The CPU-side surface is a top-down,
// one-byte-per-pixel DIB, so changing a palette never modifies the artwork.
const WIDTH = 640, HEIGHT = 480;
const word = (bytes, p) => bytes[p] | bytes[p + 1] << 8;
const dword = (bytes, p) => (word(bytes, p) | word(bytes, p + 2) << 16) >>> 0;

export function palette(bytes) {
  if (bytes.length !== 1024) throw new Error('Invalid TGR palette');
  const colors = new Uint32Array(256);
  for (let i = 0, p = 0; i < 256; i++, p += 4)
    colors[i] = 0xff000000 | bytes[p] << 16 | bytes[p + 1] << 8 | bytes[p + 2];
  return colors;
}

export function colorize(target, colors, output) {
  for (let i = 0; i < target.length; i++) output[i] = colors[target[i]];
  return output;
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

// x and y are canvas coordinates here. Clip each edge independently, including
// the horizontal and vertical pans on the large background plates.
export function blit(target, image, x = 0, y = 0, patch = false) {
  const {width, height, pixels, transparent} = image;
  const left = Math.max(0, -x), right = Math.min(width, WIDTH - x);
  const top = Math.max(0, -y), bottom = Math.min(height, HEIGHT - y);
  if (left >= right || top >= bottom) return;
  if (!transparent && !x && width === WIDTH) {
    target.set(pixels.subarray(top * WIDTH, bottom * WIDTH), (y + top) * WIDTH);
    return;
  }
  for (let row = top; row < bottom; row++) {
    const src = row * width, dst = (row + y) * WIDTH + x;
    if (!transparent) {
      target.set(pixels.subarray(src + left, src + right), dst + left);
      continue;
    }
    for (let col = left; col < right; col++) {
      const index = pixels[src + col];
      if (index !== SKIP && (index || patch)) target[dst + col] = index;
    }
  }
}

const cache = new WeakMap();

// A sprite can be independently redrawn or sought by rebuilding at most one
// group of deltas. Cache only its latest image, keyed by the decoded path.
export function drawFrame(target, assets, id, steps, index, originX = 0, originY = 0) {
  if (!steps[index]) return;
  let state = cache.get(steps);
  if (!state || state.id !== id || state.originX !== originX || state.originY !== originY || state.index > index) {
    state = {id, originX, originY, index: -1};
    cache.set(steps, state);
  }
  if (index !== state.index) {
    let start = index;
    while (start > state.index + 1 && !(steps[start].mode & 8)) start--;
    for (let i = start; i <= index; i++) {
      const step = steps[i];
      const frame = bitmap(assets.get(2, id, step.frame));
      const x = step.x - originX, y = HEIGHT - frame.height - step.y + originY;
      if (step.mode & 8) {
        state.image = frame;
        state.x = x;
        state.y = y;
      } else {
        if (!state.image?.layer) {
          const layer = new Uint8Array(WIDTH * HEIGHT);
          if (state.image) blit(layer, state.image, state.x, state.y);
          state.image = {width: WIDTH, height: HEIGHT, transparent: true, pixels: layer, layer: true};
          state.x = state.y = 0;
        }
        blit(state.image.pixels, frame, x, y, true);
      }
      state.index = i;
    }
  }
  blit(target, state.image, state.x, state.y);
}

// ENGINE 40fd20 loads the system arrow, hourglass, then RT_GROUP_CURSOR
// resources 101..108 from TINYTOON.DLL. Resolve those to RT_CURSOR entries
// in the mapped .rsrc section. The group order differs from the image order.
function resource(script, type, name) {
  const root = 0x37000;
  let directory = root;
  for (const id of [type, name, 1033]) {
    const count = word(script, directory + 12) + word(script, directory + 14);
    let p = directory + 16;
    const end = p + count * 8;
    while (p < end && dword(script, p) !== id) p += 8;
    if (p === end) throw new Error('Missing DLL resource ' + id);
    directory = root + (dword(script, p + 4) & 0x7fffffff);
  }
  return dword(script, directory);
}

export function cursorImage(script, shape) {
  const group = resource(script, 12, shape + 99);
  const p = resource(script, 1, word(script, group + 18));
  const pixels = new Uint32Array(32 * 32);
  // Each cursor is a 1-bit, bottom-up DIB with XOR and AND masks.
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const bit = 128 >> (x & 7);
      const offset = p + 52 + (31 - y) * 4 + (x >> 3);
      if (!(script[offset + 128] & bit))
        pixels[y * 32 + x] = script[offset] & bit ? 0xffffffff : 0xff000000;
    }
  }
  return {x: word(script, p), y: word(script, p + 2), pixels};
}

export function cursors(script) {
  const shapes = ['default', 'wait'];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(32, 32);
  for (let shape = 2; shape <= 9; shape++) {
    const {x, y, pixels} = cursorImage(script, shape);
    new Uint32Array(image.data.buffer).set(pixels);
    ctx.putImageData(image, 0, 0);
    shapes.push(`url(${canvas.toDataURL()}) ${x} ${y}, default`);
  }
  return shapes;
}
