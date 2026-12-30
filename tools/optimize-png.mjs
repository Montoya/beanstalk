import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { chunk } from './sheets.mjs';

// The game reads one IDAT chunk. An optimizer can split its compressed
// stream into multiple chunks or reorder the other chunks in the PNG.
function imageData(png) {
  const parts = [];
  let start, end;
  for (let i = 8; i < png.length;) {
    const next = i + 12 + png.readUInt32BE(i);
    if (next > png.length) throw Error('Truncated PNG chunk');
    if (png.toString('ascii', i + 4, i + 8) === 'IDAT') {
      if (end !== undefined && end !== i) throw Error('Nonconsecutive IDAT chunks');
      start ??= i;
      end = next;
      parts.push(png.subarray(i + 8, end - 4));
    }
    i = next;
  }
  if (!parts.length) throw Error('Missing PNG image data');
  return {start, end, data:Buffer.concat(parts)};
}

export function recompressPng(original, candidate) {
  // Retain the original palette, transparency and beAN table verbatim.
  // Compare the raw scanlines, including the filter byte and both indices
  // that render as transparent but have different meanings during playback.
  const {start, end, data} = imageData(original);
  const compressed = imageData(candidate).data;
  const expected = inflateSync(data);
  if (!inflateSync(compressed, {maxOutputLength:expected.length}).equals(expected)) {
    throw Error('OxiPNG changed indexed scanlines');
  }
  if (compressed.length >= data.length) return original;
  return Buffer.concat([original.subarray(0,start), chunk('IDAT',compressed), original.subarray(end)]);
}

export function optimizePngs({backgrounds, animations}) {
  const bundled = '/Applications/ImageOptim.app/Contents/Frameworks/ImageOptimGPL.framework/Resources/oxipng';
  const program = process.env.OXIPNG || (existsSync(bundled) ? bundled : 'oxipng');
  const names = new Set(['cover.png', ...backgrounds.map(b=>b.src), ...animations.map(a=>a.src)]);
  const dir = mkdtempSync(join(tmpdir(),'beanstalk-png-'));
  try {
    const files = [...names].map((name,i) => {
      if (!/^(?:[\w-]+\/)*[\w-]+\.png$/.test(name)) throw Error('Invalid PNG path '+name);
      const source = join('game',name), copy = join(dir,i+'.png');
      copyFileSync(source,copy);
      return {source,copy};
    });
    console.log('Optimizing',files.length,'PNGs with OxiPNG compression level 12');
    try {
      execFileSync(program,['--nx','-f','0','--zc','12','-t','4','-q','-r',dir],{stdio:'inherit'});
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      throw Error('Install OxiPNG or ImageOptim, or set OXIPNG to the executable path.');
    }

    // Check the entire batch before replacing any of the original files.
    let saved = 0;
    for (const file of files) {
      const original = readFileSync(file.source);
      const result = recompressPng(original,readFileSync(file.copy));
      if (result.length < original.length) {
        saved += original.length - result.length;
        file.result = result;
      }
    }
    for (const {source,result} of files) if (result) writeFileSync(source,result);
    console.log('Verified all indexed scanlines. Saved', (saved/1048576).toFixed(2), 'MiB');
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  optimizePngs(JSON.parse(readFileSync('game/manifest.json','utf8')));
}
