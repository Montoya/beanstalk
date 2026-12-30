const WIDTH = 640, HEIGHT = 480;
const word = (bytes, p) => bytes[p] | bytes[p + 1] << 8;
const dword = (bytes, p) => (word(bytes, p) | word(bytes, p + 2) << 16) >>> 0;

const SKIP = 255;

export function colorize(target, colors, output) {
  for (let i = 0; i < target.length; i++) output[i] = colors[target[i]];
  return output;
}

// x and y are canvas coordinates here. Clip each edge independently, including
// the horizontal and vertical pans on the large background plates.
export function blit(target, image, x = 0, y = 0, patch = false) {
  const {width, height, transparent} = image;
  const pixels = image.pixels;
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
      const frame = assets.get(2, id, step.frame);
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
