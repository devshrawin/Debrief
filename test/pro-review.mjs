// Regressions from the review of December 2026: each test failed before its fix. Pages run as real bundles in jsdom.
// Usage: node test/pro-review.mjs
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 6).join('\n     ')}`);
    process.exitCode = 1;
  }
};

// ---- a fake chrome with working storage events ----
function fakeChrome(local = {}) {
  const listeners = [];
  const sent = [];
  const area = (st) => ({
    get: async (k) => structuredClone(Object.fromEntries((k == null ? Object.keys(st) : [].concat(k)).filter((x) => x in st).map((x) => [x, st[x]]))),
    set: async (o) => {
      if (f.failSaves) throw new Error('disk full');
      const ch = {};
      for (const [k, v] of Object.entries(JSON.parse(JSON.stringify(o)))) {
        ch[k] = { oldValue: st[k], newValue: v };
        st[k] = v;
      }
      if (st === local) listeners.forEach((fn) => fn(ch, 'local'));
    },
    remove: async (k) => [].concat(k).forEach((x) => delete st[x]),
  });
  const f = { local, sent, failSaves: false, reply: () => null };
  f.chrome = {
    storage: { local: area(local), session: area({}), onChanged: { addListener: (fn) => listeners.push(fn) } },
    runtime: { id: 'x', getURL: (p) => `chrome-extension://x/${p}`, sendMessage: async (m) => (sent.push(m), f.reply(m) ?? { ok: true }), onMessage: { addListener() {} } },
    permissions: { contains: async () => true, request: async () => true },
    commands: { getAll: async () => [] },
  };
  return f;
}

const bundles = Object.fromEntries(
  await Promise.all(
    ['options', 'welcome', 'pill', 'live', 'mom'].map(async (n) => [
      n,
      (await esbuild.build({ entryPoints: [at(`src/${n}.js`)], bundle: true, format: 'iife', write: false, loader: { '.gs': 'text' }, logLevel: 'error' })).outputFiles[0].text,
    ])
  )
);
const windows = [];
function page(name, f, { html = true, query = '', url, setup } = {}) {
  const doc = html ? readFileSync(at(`extension/${name}.html`), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '') : '<!doctype html><body></body>';
  const w = new JSDOM(doc, { url: url || `https://ext.test/${name}.html${query}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() }).window;
  Object.assign(w, { chrome: f.chrome, structuredClone, matchMedia: () => ({ matches: false, addEventListener() {} }), scrollTo() {}, TextEncoder, TextDecoder, indexedDB: new IDBFactory(), IDBKeyRange });
  w.HTMLElement.prototype.scrollIntoView = () => {};
  Object.defineProperty(w.navigator, 'permissions', { value: { query: async () => ({ state: 'granted' }) } });
  setup?.(w);
  w.eval(bundles[name]);
  windows.push(w);
  return w;
}

// ---- modules under Node share this one storage ----
const node = fakeChrome();
const clear = () => Object.keys(node.local).forEach((k) => delete node.local[k]);
globalThis.chrome = node.chrome;
const tails = new Map(); // a queue per name, as Web Locks give in Chrome
Object.defineProperty(globalThis.navigator, 'locks', {
  configurable: true,
  value: { request: (n, fn) => { const p = (tails.get(n) || Promise.resolve()).then(() => fn()); tails.set(n, p.catch(() => {})); return p; } },
});
const store = await import('../src/store.js');
const meeting = (id, o = {}) => ({ id, title: id, startedAt: 1e12, endedAt: 1e12 + 1, segments: [], errors: [], captions: [], ...o });
const add = async (m) => {
  await store.editMeetingIds((l) => [m.id, ...l]);
  await store.saveMeeting(m);
};

// ---- 1. audio still waiting at Stop ----
await test('1 pieces not transcribed when Stop stops waiting are kept for the retry, once, and never sent twice', async () => {
  const shortWait = { name: 'short', setup: (b) => b.onLoad({ filter: /src[\\/]offscreen\.js$/ }, () => {
    const src = readFileSync(at('src/offscreen.js'), 'utf8');
    const contents = src.replace('POOL_DRAIN_MS = 120000', 'POOL_DRAIN_MS = 300');
    assert.notEqual(contents, src);
    return { contents, resolveDir: at('src') };
  }) };
  const code = (await esbuild.build({ entryPoints: [at('src/offscreen.js')], bundle: true, format: 'iife', write: false, plugins: [shortWait], logLevel: 'error' })).outputFiles[0].text;
  const out = [];
  let onMessage;
  const nodes = [];
  const track = { addEventListener() {}, readyState: 'live', enabled: true, stop() {} };
  const stream = { getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track] };
  const env = {
    chrome: { runtime: { onMessage: { addListener: (fn) => (onMessage = fn) }, sendMessage: async (m) => (out.push(m), { ok: true }), getURL: (p) => p } },
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    AudioWorkletNode: class { constructor() { this.port = {}; nodes.push(this); } connect(x) { return x; } },
    AudioContext: class {
      state = 'running'; destination = {}; audioWorklet = { addModule: async () => {} };
      async resume() {} async close() {}
      createMediaStreamSource() { return { connect: (n) => n }; }
      createGain() { return { gain: {}, connect: (x) => x }; }
      createMediaStreamDestination() { return { stream: {} }; }
    },
    Worker: class { postMessage() {} terminate() {} },
    fetch: async () => (await wait(900), Response.json({ text: 'we agreed to ship on friday' })),
  };
  new Function(...Object.keys(env), code)(...Object.values(env));
  const rpc = (m) => new Promise((r) => onMessage({ target: 'offscreen', ...m }, {}, r));
  const settings = { ...store.DEFAULTS, sttProvider: 'openai', sttBase: 'http://localhost:1/v1', sttModel: 'auto', captureMic: false };
  assert.equal((await rpc({ type: 'start', streamId: 's', settings, meetingId: 'slow' })).ok, true);
  for (let n = 0; n < (140 * 16000) / 2048; n++) nodes[0].port.onmessage({ data: Float32Array.from({ length: 2048 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 220 * (n * 2048 + i)) / 16000)) });
  await rpc({ type: 'stop' });
  const { listPending } = await import('../src/audiostore.js');
  const kept = await listPending('slow');
  assert.ok(kept.length >= 5, `${kept.length} pieces kept`);
  assert.ok(kept.every((p) => p.wav.size > 44));
  await wait(1200); // the requests that were under way answer now
  assert.equal((await listPending('slow')).length, kept.length);
  assert.equal(out.filter((m) => m.type === 'segment').length, 0, 'the retry brings these lines');
});

// ---- 2. restore ----
await test('2 a single exported meeting is refused as a backup, and nothing is deleted', async () => {
  clear();
  const { exportMeeting, exportAll, importAll, previewImport } = await import('../src/backup.js');
  for (const id of ['m1000000000001', 'm1000000000002']) await add(meeting(id));
  const one = JSON.parse(JSON.stringify(await exportMeeting('m1000000000001')));
  assert.equal((await previewImport(one)).ok, false);
  for (const mode of ['merge', 'replace']) await assert.rejects(importAll(one, { mode }), /one exported meeting/);
  await importAll({ app: 'debrief', version: 1, settings: {} }, { mode: 'replace' });
  assert.equal((await store.listMeetingMetas({ counts: [] })).length, 2, 'a file with settings only removes no meeting');
  assert.equal((await previewImport(JSON.parse(JSON.stringify(await exportAll())))).ok, true);
});

// ---- 3. Settings and changes from elsewhere ----
await test('3 an unsaved "share automatically" stays as the user left it; the tables follow outside changes', async () => {
  const f = fakeChrome({ schema: 3, settings: { shareMode: 'auto', shareList: 'a@x.com', peopleDirectory: 'Asha | | | Lead' } });
  const w = page('options', f);
  await wait(400);
  const $ = (i) => w.document.getElementById(i);
  $('shareAuto').checked = false;
  $('shareAuto').dispatchEvent(new w.Event('change', { bubbles: true }));
  await f.chrome.storage.local.set({ settings: { ...f.local.settings, followMeetMute: false, peopleDirectory: 'Asha | | | Lead\nBen | | | CTO' } });
  await wait(100);
  assert.equal($('shareAuto').checked, false);
  assert.deepEqual([...w.document.querySelectorAll('#dirTable input.c-name')].map((i) => i.value), ['Asha', 'Ben']);
  $('save').click();
  await wait(200);
  assert.equal(f.local.settings.shareMode, 'review');
});

// ---- 4 and 11. voices ----
const M = await import('../src/voice/match.js');
const { upsertPerson, addRecording } = await import('../src/voice/enrol.js');
const vec = (i) => { const v = new Float32Array(256); v[i] = 1; return v; };
const print = (i) => ({ centroid: M.pack(vec(i)), windows: [M.pack(vec(i))], speechSec: 20 });
await test('4 a re-recorded voice is matched by the new recording, also when an old cache was stored', async () => {
  clear();
  let list = upsertPerson([], { name: 'Asha', print: print(0) });
  M.classify(vec(0), list);
  list = upsertPerson(list, { id: list[0].id, name: 'Asha', print: print(1) });
  await store.saveVoices(list);
  assert.equal(M.classify(vec(1), await store.getVoices()).name, 'Asha');
  assert.ok(!M.classify(vec(0), await store.getVoices()).id);
  await chrome.storage.local.set({ voices: [{ ...list[0], _c: [...vec(0)], _w: [[...vec(0)]] }] });
  assert.equal(M.classify(vec(1), (await store.getSettings()).voices).name, 'Asha');
});
await test('11 a learned voice recorded by hand is used; a full re-recording is no longer a learned voice', async () => {
  const { usableVoices } = await import('../src/voice/learn.js');
  const learned = () => [{ id: 'a1', name: 'Ravi', auto: true, ready: false, centroid: M.pack(vec(0)), windows: [], secs: 20 }];
  const again = upsertPerson(learned(), { id: 'a1', name: 'Ravi', lang: 'en', print: print(1) });
  assert.equal(usableVoices(again).length, 1);
  assert.equal(again[0].auto, false, 'learning leaves recorded voices alone');
  assert.equal(usableVoices(addRecording(learned(), 'a1', { lang: 'ml', print: print(1) })).length, 1);
});

// ---- 6. the tour ----
const tourAt = (step) => ({ step, more: true, visited: [], keyOk: false });
await test('6 an old tour tab does not write its stale values over newer ones, and says when a save fails', async () => {
  const f = fakeChrome({ schema: 3, settings: { dictionary: 'Alex | Alix' }, tour: tourAt(4) });
  const w = page('welcome', f);
  await wait(300);
  const title = () => w.document.querySelector('#stage h1').textContent;
  assert.equal(title(), 'Teach Debrief your names');
  await f.chrome.storage.local.set({ settings: { ...f.local.settings, dictionary: 'Alex | Alix\nPriya | Pria' } });
  w.document.getElementById('t-dict').value = 'Alex | Alix';
  f.failSaves = true;
  w.document.getElementById('t-dict').value = 'New | Knew';
  w.document.getElementById('next').click();
  await wait(100);
  assert.equal(title(), 'Teach Debrief your names', 'stays on the step');
  assert.match(w.document.getElementById('saveError').textContent, /disk full/);
  f.failSaves = false;
  w.document.getElementById('t-dict').value = 'Alex | Alix';
  w.document.getElementById('next').click();
  await wait(100);
  assert.notEqual(title(), 'Teach Debrief your names');
  assert.equal(f.local.settings.dictionary, 'Alex | Alix\nPriya | Pria');
});

// ---- 7 and 14. the minutes page and the job ----
await test('7 un-linking the earlier meeting opens the actions this one had closed there', async () => {
  const now = Date.now();
  const action = { id: 'a1', task: 'send notes', owner: 'Me', status: 'done', doneBy: 'm2' };
  const done = { decided: true, job: { state: 'done' }, errors: [] };
  const f = fakeChrome({ schema: 3, settings: {}, meetingIds: ['m2', 'm1'],
    'meeting:m1': { id: 'm1', title: 'Sync', startedAt: now - 9e7, endedAt: now - 8e7, segments: [], mom: '## Summary\nx', items: { actions: [action] }, ...done },
    'meeting:m2': { id: 'm2', title: 'Sync', startedAt: now - 9e5, endedAt: now - 8e5, segments: [{ t: 1, src: 'me', text: 'hi' }], mom: '## Summary\ny', carriedFrom: { id: 'm1', title: 'Sync', startedAt: now - 9e7 }, ...done } });
  const w = page('mom', f, { query: '?id=m2' });
  await wait(900);
  [...w.document.querySelectorAll('button')].find((b) => /Stop reviewing them here/.test(b.textContent)).click();
  await wait(400);
  assert.equal(f.local['meeting:m1'].items.actions[0].status, 'open');
});
await test('14 a job resumed after the email says that the automatic share may not have happened, and sends nothing', async () => {
  clear();
  const { createJobRunner } = await import('../src/jobs.js');
  const mails = [];
  globalThis.fetch = async (u, i) => (mails.push(i.body), { status: 200, text: async () => '{"ok":true}' });
  node.local.settings = { llmProvider: 'gemini', geminiKey: 'k', geminiModel: 'm', emailAuto: true, emailWebhook: 'https://script.google.com/macros/s/abc/exec', emailSecret: 'x'.repeat(30), shareMode: 'auto', shareList: 'team@x.com', calendarLookup: false };
  await add(meeting('m1', { startedAt: Date.now() - 6e5, endedAt: Date.now() - 1000, segments: [{ t: 1, src: 'me', text: 'We ship on Friday.' }], shareTo: ['team@x.com'], mom: '## Summary\nx', decided: true, emailedAt: Date.now() - 5000, emailedTo: 'me@x.com', job: { state: 'emailing', beat: 1 } }));
  const r = createJobRunner({ getSettings: store.getSettings, getMeeting: store.getMeeting, saveMeeting: store.saveMeeting, generate: async () => '## Summary\nx', countdownMs: 20, beatMs: 5 });
  r.run('m1', { resume: true });
  await r.whenIdle();
  const m = await store.getMeeting('m1');
  assert.equal(m.job.state, 'done');
  assert.match(m.shareStatus, /may not have happened/);
  assert.equal(mails.length, 0);
});

// ---- 8. meeting types ----
await test('8 a meeting type matches words with punctuation, and only as written', async () => {
  const { matchType } = await import('../src/meetingtypes.js');
  for (const t of ['Q1.5 review', 'C++ guild', '1:1 (Ravi)', 'sync?']) assert.equal(matchType([{ name: 'X', match: t }], { title: t })?.name, 'X', t);
  assert.equal(matchType([{ name: 'X', match: 'Q1.5 review' }], { title: 'Q1x5 review' }), null);
});

// ---- 9. two retries at once ----
await test('9 two retries at once send a failed piece once and store its line once', async () => {
  clear();
  const { savePending } = await import('../src/audiostore.js');
  const { retryPendingAudio } = await import('../src/jobs.js');
  await add(meeting('r1'));
  await savePending({ meetingId: 'r1', src: 'others', t: 30, wav: new Blob([new Uint8Array(32044)]), error: 'x' });
  let calls = 0;
  const transcribeFn = async () => (calls++, await wait(30), 'we ship on friday');
  const copies = [await store.getMeeting('r1'), await store.getMeeting('r1')];
  await Promise.all(copies.map((m) => retryPendingAudio({ id: 'r1', meeting: m, settings: {}, transcribeFn })));
  assert.equal(calls, 1);
  assert.equal((await store.getMeeting('r1')).segments.length, 1);
  assert.deepEqual(copies.map((m) => m.segments.length), [1, 1], 'both callers hold the line');
});

// ---- 10. cooldowns ----
await test('10 new Gemini keys, saved anywhere, end the cooldowns of the old ones; other settings do not', async () => {
  clear();
  const G = await import('../src/gemini.js');
  await chrome.storage.local.set({ settings: { geminiKey: 'OLD' } });
  G.resetCooldowns();
  G.coolDown('gemini-3.8-flash', Date.now() + 36e5);
  await wait(10);
  await chrome.storage.local.set({ settings: { geminiKey: 'OLD', myName: 'Me' } });
  assert.equal(await G.isCooling('gemini-3.8-flash'), true);
  await chrome.storage.local.set({ settings: { geminiKey: 'NEW', myName: 'Me' } });
  await wait(10);
  assert.equal(await G.isCooling('gemini-3.8-flash'), false);
  assert.equal(node.local.modelCooldown, undefined);
});

// ---- 12. the pill, second recording ----
await test('12 a second recording in the same tab gets the participants again', async () => {
  const f = fakeChrome();
  let rec = { recording: true, tabId: 1, startedAt: Date.now(), meetingId: 'm1' };
  f.reply = (m) => (m.type === 'whoami' ? { tabId: 1 } : m.type === 'pill-state' ? { ok: true, rec, counts: { segs: 0, errs: 0 } } : null);
  page('pill', f, { html: false, url: 'https://meet.google.com/abc-defg-hij', setup: (w) => {
    w.document.body.innerHTML = '<button aria-label="Leave call"></button><div role="list" aria-label="Participants"><div role="listitem" aria-label="Asha Rao"></div><div role="listitem" aria-label="Ben Lee"></div></div>';
  } });
  const names = () => f.sent.filter((m) => m.type === 'meet-snap' && m.names).length;
  await wait(2300);
  assert.equal(names(), 1);
  rec = { ...rec, startedAt: Date.now(), meetingId: 'm2' };
  await wait(2300);
  assert.equal(names(), 2);
});

await test('12b an unchanged participant list is sent again after 15 s, not before (attendance "last seen")', async () => {
  const f = fakeChrome();
  const rec = { recording: true, tabId: 1, startedAt: 1e12, meetingId: 'm1' };
  f.reply = (m) => (m.type === 'whoami' ? { tabId: 1 } : m.type === 'pill-state' ? { ok: true, rec, counts: { segs: 0, errs: 0 } } : null);
  let now = rec.startedAt + 1000;
  page('pill', f, { html: false, url: 'https://meet.google.com/abc-defg-hij', setup: (w) => {
    w.Date.now = () => now;
    w.document.body.innerHTML = '<button aria-label="Leave call"></button><div role="list" aria-label="Participants"><div role="listitem" aria-label="Asha Rao"></div></div>';
  } });
  const snaps = () => f.sent.filter((m) => m.type === 'meet-snap' && m.names);
  await wait(2300);
  assert.equal(snaps().length, 1);
  now += 13000;
  await wait(1300);
  assert.equal(snaps().length, 1);
  now += 3000;
  await wait(1300);
  assert.equal(snaps().length, 2);
  assert.equal(snaps()[1].t, 17);
});

await test('12c the pill chip names a microphone alert, and a room without one is not called a recorded call', async () => {
  const f = fakeChrome();
  const rec = { recording: true, tabId: 1, startedAt: Date.now(), meetingId: 'm1', room: true, mic: false, alert: { kind: 'mic', title: 'The room is not being recorded', detail: 'd', at: 1 } };
  f.reply = (m) => (m.type === 'whoami' ? { tabId: 1 } : m.type === 'pill-state' ? { ok: true, rec, showPill: true, counts: { segs: 0, errs: 0 } } : null);
  const w = page('pill', f, { html: false, url: 'https://meet.google.com/abc-defg-hij' });
  await wait(2300);
  const root = w.document.querySelector('[data-debrief]').__debriefRoot;
  assert.equal(root.querySelector('.warn-chip').textContent, 'Mic');
  root.querySelector('.toggle').click();
  await wait(1300);
  assert.match(root.textContent, /nothing in the room is being recorded/);
});

// ---- 13 and 20. Ask ----
await test('13 ranking finds the right chunk across scripts and counts only what the question asks', async () => {
  const { rankChunks } = await import('../src/ask.js');
  const chunks = Array.from({ length: 400 }, (_, i) => ({ kind: 'transcript', text: `general talk about plan number ${i} and nothing else of note` }));
  chunks[250] = { kind: 'transcript', text: 'the vendor contract for the डिप्लॉय was signed' };
  assert.equal(rankChunks(chunks, 'who signed the vendor contract?')[0], chunks[250]);
  assert.equal(rankChunks(chunks, 'deploy')[0], chunks[250], 'found through the skeleton of the word');
});
await test('20 a saved answer keeps all its sources', () => {
  assert.match(readFileSync(at('src/askui.js'), 'utf8'), /sources: r\.sources,/);
});

// ---- 15. the speaker model ----
await test('15 a speaker model that cannot load rejects ready with the real error', async () => {
  const { createVoiceClient } = await import('../src/voice/client.js');
  globalThis.Worker = class { postMessage(m) { if (m.type === 'init') setTimeout(() => this.onmessage({ data: { id: m.id, error: 'bad model' } })); } terminate() {} };
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  await assert.rejects(Promise.race([createVoiceClient({ workerUrl: 'w', modelUrl: 'm' }).ready, wait(1000)]), /bad model/);
});

// ---- 16. the live page ----
await test('16 two late lines in one update each go to their own place', async () => {
  const seg = (t, text) => ({ t, src: 'others', text });
  const [a, b, c, d] = [seg(10, 'alpha opening remarks about budget'), seg(15, 'bravo we should hire two people'), seg(20, 'charlie the release slips a week'), seg(30, 'delta closing remarks about vendors')];
  const m = (segments) => ({ id: 'm1', title: 'T', startedAt: Date.now(), segments });
  const f = fakeChrome({ schema: 3, settings: {}, 'meeting:m1': m([a, d]) });
  f.reply = () => ({ ok: true, rec: { recording: true, meetingId: 'm1', startedAt: Date.now() } });
  const w = page('live', f, { query: '?id=m1' });
  await wait(400);
  await f.chrome.storage.local.set({ 'meeting:m1': m([a, b, c, d]) });
  await wait(5600); // the next poll
  assert.deepEqual([...w.document.querySelectorAll('#log .transcript-line time')].map((t) => t.textContent), ['00:10', '00:15', '00:20', '00:30']);
});

// ---- 17. time limits ----
await test('17 every transcription request carries a time limit, and one that never answers is not asked for ever', async () => {
  const { transcribe } = await import('../src/stt.js');
  const wav = new Blob([new Uint8Array(32044)]);
  const base = { ...store.DEFAULTS, sarvamKey: 'k', deepgramKey: 'k', sttBase: 'http://localhost:1/v1', sttModel: 'auto', geminiKey: 'k' };
  for (const sttProvider of ['sarvam', 'deepgram', 'openai', 'gemini']) {
    const signals = [];
    globalThis.fetch = async (_u, i) => {
      signals.push(i.signal);
      throw new DOMException('timed out', 'TimeoutError');
    };
    await assert.rejects(transcribe(wav, { ...base, sttProvider }), { name: 'TimeoutError' });
    assert.equal(signals.length, sttProvider === 'gemini' ? 4 : 2, sttProvider); // Gemini also asks one other model each time
    assert.ok(signals.every((s) => s instanceof AbortSignal), sttProvider);
  }
});

// ---- 18. re-read lines ----
await test('18 replacing lines keeps one that is stored at the same moment', async () => {
  clear();
  const { replaceLines } = await import('../src/actionslogic.js');
  await add(meeting('e1', { segments: [{ t: 10, src: 'me', text: 'old' }] }));
  await Promise.all([store.appendMeeting('e1', 'segments', [{ t: 90, src: 'me', text: 'late' }]), store.editMeetingList('e1', 'segments', (now) => replaceLines(now, 0, 30, [{ t: 10, src: 'me', text: 'new' }]))]);
  assert.deepEqual((await store.getMeeting('e1')).segments.map((s) => s.text), ['new', 'late']);
  assert.equal(await store.editMeetingList('gone', 'segments', (x) => x), false);
});

// ---- 19. addresses ----
await test('19 an address with an apostrophe is left out, never shortened to someone else', async () => {
  const { emailsIn } = await import('../src/recipients.js');
  assert.deepEqual(emailsIn("o'brien@acme.com, a@b.co; <c.d@e.com>"), ['a@b.co', 'c.d@e.com']);
});

windows.forEach((w) => w.close());
console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
