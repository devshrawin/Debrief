// Player and transcript alignment: voice-labelled line times inside one long chunk (src/voice/match.js) and the player's next-segment rule.
import assert from 'node:assert/strict';
import * as V from '../src/voice/match.js';
import * as L from '../src/actionslogic.js';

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

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
const base = (k) => ((seed = 100 + k * 31), V.normalize(Float32Array.from({ length: 256 }, rnd)));
const near = (b) => V.normalize(Float32Array.from(b, (x) => x + (1.2 * rnd()) / 16));
const B = { 1: base(1), 2: base(2) };
const mk = (id, name, k) => {
  const w = Array.from({ length: 6 }, () => near(B[k]));
  return { id, name, centroid: V.pack(V.mean(w)), windows: w.map(V.pack) };
};
const people = [mk('a', 'Amal Raj', 1), mk('p', 'Priya Nair', 2)];

// one 120 s chunk (as Gemini sends), one sentence every 2 s; Amal speaks the first 60 s, Priya the rest; every segment carries the chunk length
const CHUNK = 120;
const build = (withK) => {
  const segments = [];
  for (let i = 0; i < 60; i++) segments.push({ t: i * 2, src: i >= 15 && i < 25 ? 'me' : 'others', text: `Line number ${i} is here.`, dur: CHUNK, c: 0, ...(withK ? { k: 'others@0' } : {}) });
  const voiceSegs = [];
  for (let t = 0; t < CHUNK; t += 4) voiceSegs.push({ t0: t, t1: t + 4, e: V.pack(near(B[t < 60 ? 1 : 2])) });
  return { id: 'm', segments, voiceSegs };
};
const meanErr = (lines) => {
  let sum = 0;
  let n = 0;
  for (const l of lines) {
    const m = /Line number (\d+)/.exec(l.text);
    if (!m) continue;
    sum += Math.abs(l.t - Number(m[1]) * 2);
    n++;
  }
  return sum / n;
};

for (const withK of [true, false]) {
  await test(`voice labelling keeps each line near its own time inside a long chunk (${withK ? 'with' : 'without'} piece ids)`, () => {
    const lines = V.labelTranscript(build(withK), people);
    assert.ok(lines.length > 1);
    const err = meanErr(lines);
    console.log(`     mean line-time error ${err.toFixed(2)} s`);
    assert.ok(err <= 2, `mean line-time error ${err.toFixed(1)} s`);
    assert.equal(lines[0].name, 'Amal Raj');
    assert.equal(lines.at(-1).name, 'Priya Nair');
    for (const l of lines) {
      const n = Number(/Line number (\d+)/.exec(l.text)?.[1]);
      if (Number.isNaN(n) || (n >= 15 && n < 25)) continue; // the me stretch is not labelled
      if (n >= 27 && n <= 33) continue; // within one voice window of the speaker change
      assert.equal(l.name, n < 30 ? 'Amal Raj' : 'Priya Nair', `line ${n} labelled ${l.name}`);
    }
  });
}

await test('nextSeg: a pause carries on with the segment after it, flagged as a gap', () => {
  const kept = [{ seq: 0, t0: 0, dur: 30 }, { seq: 1, t0: 90, dur: 30 }];
  assert.deepEqual(L.nextSeg(kept, kept[0]), { gap: true, seg: kept[1], offset: 0 });
  assert.equal(L.nextSeg(kept, kept[1]), null);
});

// kept audio is stamped on the transcript clock (samples), not the wall clock
const { startKeeping } = await import('../src/audiokeep.js');
await test('startKeeping with origin/now: t0 and dur follow the supplied clock, paused time included', async () => {
  let clock = 0; // ms on the transcript clock
  const saved = [];
  class Rec {
    start() {}
    stop() { setTimeout(() => { this.ondataavailable?.({ data: { size: 1 } }); this.onstop?.(); }, 0); }
  }
  const k = await startKeeping({ stream: {}, meetingId: 'x', Recorder: Rec, put: async (s) => void saved.push(s), now: () => clock, origin: 0, setTimer: () => 1, clearTimer: () => {} });
  clock = 10000; k.setPaused(true);
  clock = 25000; k.setPaused(false);
  clock = 40000; await k.stop();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(saved.map((s) => [s.t0, s.dur]), [[0, 10], [25, 15]]);
});

// ---- a segment's audio length can differ from its stretch of the transcript clock (a drifted sample clock) ----
await test('clockScale: wall/dur, 1 for old segments (no wall) and for nonsense', () => {
  assert.equal(L.clockScale({ t0: 0, dur: 20, wall: 30 }), 1.5);
  assert.equal(L.clockScale({ t0: 0, dur: 30 }), 1, 'a segment saved before wall existed');
  assert.equal(L.clockScale({ t0: 0, dur: 0, wall: 30 }), 1);
  assert.equal(L.clockScale({ t0: 0, dur: 30, wall: 0 }), 1);
  assert.equal(L.clockScale(null), 1);
  assert.equal(L.clockScale({ dur: 1, wall: 1000 }), 4, 'clamped');
});

await test('a seek in a drifted segment lands where the line is said, and the player clock maps back', () => {
  const seg = { seq: 3, t0: 100, dur: 20, wall: 30 }; // 30 s of audio cover 20 s of transcript clock
  assert.equal(L.toAudioSec(seg, 110), 15, 'halfway through the transcript stretch is halfway through the audio');
  assert.equal(L.toAudioSec(seg, 100), 0);
  assert.equal(L.toAudioSec(seg, 90), 0, 'before the segment: its start');
  assert.equal(L.toClockSec(seg, 15), 110);
  for (const t of [100, 103.3, 117, 120]) assert.ok(Math.abs(L.toClockSec(seg, L.toAudioSec(seg, t)) - t) < 1e-9);
  const old = { seq: 1, t0: 30, dur: 30 };
  assert.equal(L.toAudioSec(old, 42), 12, 'an old segment plays 1:1 as before');
  assert.equal(L.toClockSec(old, 12), 42);
});

await test('nextSeg still works on the transcript clock when segments carry wall', () => {
  const segs = [{ seq: 0, t0: 0, dur: 20, wall: 30 }, { seq: 1, t0: 20, dur: 20, wall: 31 }];
  const n = L.nextSeg(segs, segs[0]);
  assert.equal(n.seg.seq, 1);
  assert.equal(n.offset, 0);
  assert.equal(L.segFor(segs, 25).seq, 1);
});

console.log(`\n${passed} passed`);
