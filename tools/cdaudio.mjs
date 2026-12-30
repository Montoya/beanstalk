import { openSync, readSync, closeSync, statSync } from 'node:fs';

// The supplied raw US 1.0 dump has no cue sheet. Its second and third
// tracks both start 40 stereo samples before a sector boundary. Keep
// the full distance between starts, including the silence after track 2.
// The only SCDAUDIO constructor in this game requests track 2 (10017cda).
export function creditsTrack(path) {
  const sector = 2352;
  if (statSync(path).size !== 161798 * sector) return null;
  const start = 155950 * sector - 40 * 4;
  const end = 160675 * sector - 40 * 4;
  const pcm = Buffer.alloc(end - start);
  const fd = openSync(path, 'r');
  try {
    if (readSync(fd, pcm, 0, pcm.length, start) !== pcm.length) throw Error('Truncated credits audio');
    return pcm;
  } finally {
    closeSync(fd);
  }
}
