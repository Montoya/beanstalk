// Decode the indexed PNG subset written by tools/sheets.mjs. Canvas's RGBA
// conversion would merge the two transparent indices required for deltas.
function sheetChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a)
    throw Error('Expected a PNG sprite sheet');
  let width, height, colors, bounds, data;
  for (let p = 8; p + 12 <= bytes.length;) {
    const size = view.getUint32(p);
    if (p + size + 12 > bytes.length) throw Error('Truncated sprite sheet');
    const tag = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const start = p + 8;
    if (tag === 'IHDR') {
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      if (size !== 13 || !width || !height || (width + 1) * height > 32 * 1024 * 1024 ||
          view.getUint16(start + 8) !== 0x0803 || view.getUint16(start + 10) || bytes[start + 12])
        throw Error('Unsupported sprite sheet format');
    } else if (tag === 'PLTE') {
      if (size !== 768) throw Error('Invalid sprite sheet palette');
      colors = new Uint32Array(256);
      for (let i = 0, q = start; i < 256; i++, q += 3)
        colors[i] = 0xff000000 | bytes[q + 2] << 16 | bytes[q + 1] << 8 | bytes[q];
    } else if (tag === 'beAN') {
      if (!size || size % 17) throw Error('Invalid sprite frame table');
      bounds = new DataView(bytes.buffer, bytes.byteOffset + start, size);
    } else if (tag === 'IDAT') {
      if (data) throw Error('Expected a single sprite sheet data chunk');
      data = bytes.subarray(start, start + size);
    } else if (tag === 'IEND') break;
    p += size + 12;
  }
  if (!width || !colors || !bounds || !data) throw Error('Incomplete sprite sheet');
  return {width, height, colors, bounds, data};
}

function sheetFrames({width: stride, height: rows, bounds, colors}, pixels) {
  if (pixels.length !== (stride + 1) * rows) throw Error('Incorrect sprite sheet size');
  for (let i = 0; i < rows; i++) {
    const p = i * (stride + 1);
    if (pixels[p] !== 0) throw Error('Unexpected PNG filter');
    pixels.copyWithin(i * stride, p + 1, p + 1 + stride);
  }
  // Keep the packed sheet and at most one expanded frame. Many animations
  // reuse identical images, and most steps only need their dimensions.
  const frames = [];
  let lastFrame, lastPixels;
  for (let p = 0; p < bounds.byteLength; p += 17) {
    const mode = bounds.getUint8(p);
    const width = bounds.getUint16(p + 1), height = bounds.getUint16(p + 3);
    const left = bounds.getUint16(p + 5), top = bounds.getUint16(p + 7);
    const w = bounds.getUint16(p + 9), h = bounds.getUint16(p + 11);
    const x = bounds.getUint16(p + 13), y = bounds.getUint16(p + 15);
    if (!width || !height || width > 1280 || height > 960 ||
        left + w > width || top + h > height || x + w > stride || y + h > rows)
      throw Error('Invalid frame bounds');
    frames.push({width, height, mode, transparent: !!(mode & 4),
      get pixels() {
        if (w === width && h === height && width === stride)
          return pixels.subarray(y * stride, (y + h) * stride);
        if (lastFrame === p) return lastPixels;
        const out = new Uint8Array(width * height);
        if ((mode & 4) && !(mode & 8)) out.fill(255);
        for (let row = 0; row < h; row++) {
          const src = (y + row) * stride + x;
          out.set(pixels.subarray(src, src + w), (top + row) * width + left);
        }
        lastFrame = p;
        return lastPixels = out;
      }
    });
  }
  return {frames, colors, byteLength: pixels.length + colors.byteLength + bounds.byteLength};
}

export async function readSheet(bytes) {
  const sheet = sheetChunks(bytes);
  const stream = new Blob([sheet.data]).stream().pipeThrough(new DecompressionStream('deflate'));
  // Fill the known-size atlas as data arrives. Collecting the entire response
  // and joining its chunks would temporarily duplicate up to 27 MiB on mobile.
  const pixels = new Uint8Array((sheet.width + 1) * sheet.height);
  const reader = stream.getReader();
  let used = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if (used + value.length > pixels.length) {
      await reader.cancel();
      throw Error('Sprite sheet exceeds its declared dimensions');
    }
    pixels.set(value, used);
    used += value.length;
  }
  return sheetFrames(sheet, pixels.subarray(0, used));
}

export function readSheetSync(bytes, inflateSync) {
  const sheet = sheetChunks(bytes);
  const data = inflateSync(sheet.data, {maxOutputLength: (sheet.width + 1) * sheet.height});
  return sheetFrames(sheet, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}
