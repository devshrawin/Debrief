// A recording cut off by a browser crash or restart: the next service-worker start ends the meeting at the last moment
// something was heard or seen, and writes the minutes of a recent one.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
const { state, listeners } = await import('./bg-harness.mjs');
const { getMeeting } = await import('../src/store.js');
const { savePending } = await import('../src/audiostore.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rec = (id, ageMs, extra = {}) => ({ id, title: id, startedAt: Date.now() - ageMs, endedAt: null, segments: [{ t: 0, src: 'others', text: 'one', dur: 28 }, { t: 28, src: 'others', text: 'two', dur: 13 }], errors: [], mom: '', ...extra });
const DAY = 24 * 3600 * 1000;

await wait(3300); // the first worker's own start-up timer, on an empty store
const seeded = [
  rec('cut', 60000),
  rec('now', 60000),
  rec('old', 3 * DAY),
  rec('seen', 60000, { segments: [], presence: { Priya: [1, 50, 3] }, pauses: [{ from: 44, to: null }] }),
  rec('written', 60000, { mom: '## Summary\nby hand' }),
  rec('waiting', 3600000, { segments: [] }),
  rec('quiet', 3 * DAY, { silences: [{ t: 60, dur: 28 }], gaps: [{ t: 90, dur: 10 }] }),
];
await savePending({ meetingId: 'waiting', src: 'others', t: 1800, wav: new Blob([new Uint8Array(44 + 28 * 32000)]), error: 'x' });
for (const m of seeded) state.mem.local[`meeting:${m.id}`] = m;
state.mem.local.meetingIds = seeded.map((m) => m.id);
state.mem.session.rec = { recording: true, meetingId: 'now', tabId: 7, startedAt: seeded[1].startedAt };
state.offLog.length = 0;
listeners.message.length = 0;
await import('../src/background.js?restart=1');
await wait(3600);

const jobs = () => state.offLog.filter((m) => m.type === 'job-run').map((m) => m.id).sort();
const length = async (id) => {
  const m = await getMeeting(id);
  return m.endedAt && m.endedAt - m.startedAt;
};
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 6).join('\n     ')}`);
    process.exitCode = 1;
  }
}

await test('an interrupted meeting ends where the last piece ended, says why, and gets its minutes', async () => {
  assert.equal(await length('cut'), 41000);
  assert.match((await getMeeting('cut')).debug.join(' '), /recording was interrupted/);
  assert.ok(jobs().includes('cut'));
});
await test('with no transcript the last sighting and the open pause give the end, and the pause is closed there', async () => {
  assert.equal(await length('seen'), 50000);
  assert.deepEqual((await getMeeting('seen')).pauses, [{ from: 44, to: 50 }]);
});
await test('the meeting being recorded is left alone', async () => {
  assert.equal((await getMeeting('now')).endedAt, null);
});
await test('an old one only gets its end time, and one with minutes is not written again', async () => {
  assert.equal(await length('old'), 41000);
  assert.equal(await length('written'), 41000);
  assert.deepEqual(jobs(), ['cut', 'seen', 'waiting']);
});
await test('audio still waiting to be transcribed counts towards the end time', async () => {
  assert.equal(await length('waiting'), 1828000);
  assert.equal(jobs().filter((id) => id === 'waiting').length, 1);
});
await test('silences and missed stretches count too', async () => {
  assert.equal(await length('quiet'), 100000);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
