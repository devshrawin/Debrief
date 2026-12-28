// Kept recording (src/audiokeep.js) -> one MP3 file, made entirely on this computer.
// It works through the recording one 30 s piece at a time, so a long meeting never sits in memory as raw sound. The file runs on the
// transcript's clock: a stretch that was not kept (a pause) is silence, so [12:34] in the transcript is 12:34 in the MP3.

import { createEncoder } from 'wasm-media-encoders';
import { segRange, fitToClock } from './audiokeep.js';

export const MP3_RATE = 24000; // Hz: the kept recording is 24 kbit/s speech, a higher rate adds size and no detail
export const MP3_KBPS = 64;

const loadEncoder = async () => {
  const res = await fetch(chrome.runtime.getURL('vendor/mp3/mp3.wasm'));
  return createEncoder('audio/mpeg', await res.arrayBuffer());
};

async function decodeMono(blob) {
  const ctx = new OfflineAudioContext(1, 1, MP3_RATE); // decodeAudioData resamples to this rate
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const out = buf.getChannelData(0).slice();
  for (let c = 1; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i];
  }
  if (buf.numberOfChannels > 1) for (let i = 0; i < out.length; i++) out[i] /= buf.numberOfChannels;
  return out;
}

// segs: [{ t0, dur, wall, blob }]. Resolves to { blob, seconds, skipped }: `skipped` counts pieces that could not be read (silent in the file).
// Throws when there is nothing at all to write.
export async function encodeMp3(segs, { onProgress = () => {}, decode = decodeMono, makeEncoder = loadEncoder, sr = MP3_RATE } = {}) {
  const list = [...(segs || [])].sort((a, b) => a.t0 - b.t0);
  if (!list.length) throw new Error('No recording was kept for this meeting.');
  const enc = await makeEncoder();
  enc.configure({ sampleRate: sr, channels: 1, bitrate: MP3_KBPS });
  const parts = [];
  const push = (bytes) => bytes.length && parts.push(bytes.slice()); // the encoder reuses its buffer
  const quiet = new Float32Array(sr);
  let pos = 0; // samples written
  let skipped = 0;
  const silenceTo = (end) => {
    while (pos < end) {
      const n = Math.min(quiet.length, end - pos);
      push(enc.encode([quiet.subarray(0, n)]));
      pos += n;
    }
  };
  for (const [i, s] of list.entries()) {
    let pcm = null;
    try {
      pcm = fitToClock(await decode(s.blob), s);
    } catch {}
    if (pcm?.length) {
      const at = Math.max(0, Math.round(s.t0 * sr));
      silenceTo(at);
      const rest = pcm.subarray(Math.min(pos - at, pcm.length)); // pieces overlap for a moment where one takes over from the other
      for (let o = 0; o < rest.length; o += sr) push(enc.encode([rest.subarray(o, o + sr)]));
      pos += rest.length;
    } else skipped++;
    onProgress((i + 1) / list.length);
  }
  if (skipped === list.length) throw new Error('The kept recording could not be read.');
  push(enc.finalize());
  return { blob: new Blob(parts, { type: 'audio/mpeg' }), seconds: pos / sr, skipped };
}

export const recordingMp3 = async (meetingId, opts) => encodeMp3(await segRange(meetingId, 0, Infinity), opts);
