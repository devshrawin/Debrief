// The MP3 of a kept recording (src/mp3.js): the real encoder with made-up sound in place of Chrome's decoder. chrome-mp3.mjs covers real recordings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncoder } from 'wasm-media-encoders';
import { encodeMp3, MP3_KBPS, MP3_RATE as SR } from '../src/mp3.js';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`);
    process.exitCode = 1;
  }
};
const wasm = readFileSync('node_modules/wasm-media-encoders/wasm/mp3.wasm');
const real = () => createEncoder('audio/mpeg', new Uint8Array(wasm));
const tone = (sec, v = 0.3) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => v * Math.sin((2 * Math.PI * 440 * i) / SR));
const decode = async (b) => {
  if (b === 'bad') throw new Error('cannot decode');
  return b;
};
const seg = (t0, dur, blob = tone(dur)) => ({ t0, dur, wall: dur, blob });
// a stand-in encoder that keeps the samples, to see what is placed where
const spy = () => {
  const got = [];
  return { got, make: async () => ({ configure() {}, encode: ([p]) => (got.push(...p), new Uint8Array(1)), finalize: () => new Uint8Array(0) }) };
};

await test('a real MP3 comes out, as long as the recording', async () => {
  const seen = [];
  const r = await encodeMp3([seg(3, 3), seg(0, 3)], { decode, makeEncoder: real, onProgress: (p) => seen.push(p) });
  const b = new Uint8Array(await r.blob.arrayBuffer());
  assert.equal(r.blob.type, 'audio/mpeg');
  assert.ok(b[0] === 0xff && (b[1] & 0xe0) === 0xe0, `starts with an MP3 frame: ${b.slice(0, 4)}`);
  assert.equal(r.seconds, 6);
  assert.ok(Math.abs((b.length * 8) / (MP3_KBPS * 1000) - 6) < 0.3, `${b.length} bytes`);
  assert.deepEqual(seen, [0.5, 1]);
});
await test('a pause is silence of the same length, so times match the transcript', async () => {
  const s = spy();
  const r = await encodeMp3([seg(0, 1, new Float32Array(SR).fill(0.5)), seg(4, 1, new Float32Array(SR).fill(0.25))], { decode, makeEncoder: s.make });
  assert.equal(r.seconds, 5);
  assert.equal(s.got[SR - 1], 0.5);
  assert.ok(s.got.slice(SR, 4 * SR).every((x) => x === 0));
  assert.equal(s.got[4 * SR], 0.25);
});
await test('the overlap where one piece takes over is not played twice', async () => {
  const s = spy();
  const r = await encodeMp3([seg(0, 2, new Float32Array(2 * SR).fill(0.5)), seg(1.9, 2, new Float32Array(2 * SR).fill(0.25))], { decode, makeEncoder: s.make });
  assert.ok(Math.abs(r.seconds - 3.9) < 1e-6);
});
await test('one unreadable piece is silent and counted; nothing readable is an error', async () => {
  const s = spy();
  const r = await encodeMp3([seg(0, 1), seg(1, 1, 'bad'), seg(2, 1)], { decode, makeEncoder: s.make });
  assert.equal(r.skipped, 1);
  assert.equal(r.seconds, 3);
  await assert.rejects(encodeMp3([seg(0, 1, 'bad')], { decode, makeEncoder: s.make }), /could not be read/);
  await assert.rejects(encodeMp3([], { decode, makeEncoder: s.make }), /No recording/);
});
console.log(`\n${passed} ok`);
