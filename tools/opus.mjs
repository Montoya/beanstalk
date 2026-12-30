import { spawnSync } from 'node:child_process';

// The two source formats are unsigned 8-bit mono and signed 16-bit CD stereo.
// Opus has a 48 kHz timebase. Keep the original frame count in the manifest.
export function encodeOpus(samples, channels, sampleRate) {
  const stereo = channels === 2;
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  const result = spawnSync(ffmpeg, [
    '-nostdin', '-loglevel', 'error',
    '-f', stereo ? 's16le' : 'u8', '-ar', String(sampleRate), '-ac', String(channels),
    '-i', 'pipe:0', '-map_metadata', '-1', '-ar', '48000',
    '-c:a', 'libopus', '-application', 'audio', '-vbr', 'on', '-b:a', stereo ? '128k' : '32k',
    // Avoid a random Ogg serial number and encoder version on each rebuild.
    '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'ogg', 'pipe:1'
  ], {input:samples, maxBuffer:4*1024*1024});
  if (result.error?.code === 'ENOENT') {
    throw Error('The disc build needs FFmpeg with libopus. Put ffmpeg on PATH or set FFMPEG to its path.');
  }
  if (result.error) throw result.error;
  if (result.status !== 0 || result.stdout.toString('ascii',28,36) !== 'OpusHead') {
    throw Error('Could not encode Ogg Opus. '+result.stderr.toString().trim());
  }
  return result.stdout;
}
