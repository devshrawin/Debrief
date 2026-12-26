// The real service worker run against a fake chrome API (see bg-harness.mjs).
import assert from 'node:assert/strict';
const { send, state } = await import('./bg-harness.mjs');
// meetings are stored as META plus chunks (src/meetingstore.js): read them back assembled, the way the product does
const { getMeeting } = await import('../src/store.js');
const stored = (id) => getMeeting(id);

let passed = 0;
async function test(name, fn) {
  try {
    state.mem.local = {};
    state.mem.session = {};
    state.created.length = 0;
    for (const o of [state.badge, state.title, state.icon]) for (const k of Object.keys(o)) delete o[k];
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`);
    process.exitCode = 1;
  }
}

const OWN = { id: 'testid', url: 'chrome-extension://testid/popup.html' };
const OFFSCREEN = { id: 'testid', url: 'chrome-extension://testid/offscreen.html' };
const page = (tab, url = 'https://app.zoom.us/wc/1') => ({ id: 'testid', tab: { id: tab }, url });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (extra = {}) => {
  state.mem.session.rec = { recording: true, meetingId: 'mt', tabId: 7, startedAt: Date.now() - 5000, mic: true, micOn: true, micWanted: true, meetMuted: null, ...extra };
  state.mem.local['meeting:mt'] = { id: 'mt', title: 'T', startedAt: Date.now() - 5000, endedAt: null, segments: [], errors: [], mom: '' };
  state.mem.local.meetingIds = ['mt'];
};

await test('every handler the product needs is registered', async () => {
  for (const type of ['start', 'stop', 'mic', 'mic-refresh', 'meet-mute', 'whoami', 'level', 'meet-ended', 'dbg', 'segment', 'stt-error', 'usage', 'meet-snap', 'in-call', 'dismiss-alert', 'set-follow', 'pill-state', 'notice-result', 'presenting', 'nudge-dismiss', 'set-nudge', 'screen-note', 'live-state']) {
    const r = await send({ type }, type === 'whoami' ? page(3) : OWN);
    assert.notEqual(r, 'NO-HANDLER', `${type} has no handler`);
  }
});

await test('transcript segments from the recorder are saved in the meeting', async () => {
  live();
  assert.deepEqual(await send({ type: 'segment', meetingId: 'mt', seg: { t: 1, src: 'others', text: 'hello' } }, OFFSCREEN), { ok: true });
  await send({ type: 'segment', meetingId: 'mt', seg: { t: 2, src: 'me', text: 'hi' } }, OFFSCREEN);
  await send({ type: 'dbg', meetingId: 'mt', note: 'n' }, OFFSCREEN);
  const m = (await stored('mt'));
  assert.deepEqual(m.segments.map((s) => s.text), ['hello', 'hi']);
  assert.deepEqual(m.debug, ['n']);
});

await test('usage is counted and survives many concurrent messages', async () => {
  await Promise.all(Array.from({ length: 25 }, () => send({ type: 'usage', entry: { provider: 'gemini', model: 'm', kind: 'llm', req: 1 } }, OFFSCREEN)));
  const day = Object.values(state.mem.local.usage)[0];
  assert.equal(day['gemini|m|llm'].req, 25);
});

await test('a quota error raises one alert and a later segment clears it', async () => {
  live();
  await send({ type: 'stt-error', meetingId: 'mt', error: '[10s me] Gemini HTTP 429: quota, limit: 20, model: gemini-3.8-flash' }, OFFSCREEN);
  assert.equal(state.mem.session.rec.alert.kind, 'quota');
  assert.match((await stored('mt')).errors[0], /429/);
  await send({ type: 'segment', meetingId: 'mt', seg: { t: 5, src: 'others', text: 'ok' } }, OFFSCREEN);
  assert.equal(state.mem.session.rec.alert, null);
});

await test('end of the meeting from the recorded tab stops it; another tab cannot', async () => {
  live();
  assert.deepEqual(await send({ type: 'meet-ended' }, page(99)), { ok: false });
  assert.equal(state.mem.session.rec.recording, true);
  assert.deepEqual(await send({ type: 'meet-ended' }, page(7)), { ok: true });
  assert.equal(state.mem.session.rec.recording, false);
  assert.ok((await stored('mt')).endedAt);
  assert.equal(state.created.length, 1);
  assert.match(state.created[0].url, /mom\.html\?id=mt/);
  assert.equal(state.created[0].active, false, 'an automatic stop opens the minutes in the background');
});

await test('auto-stop can be switched off', async () => {
  live();
  state.mem.local.settings = { autoStop: false };
  assert.deepEqual(await send({ type: 'meet-ended' }, page(7)), { ok: false });
  assert.equal(state.mem.session.rec.recording, true);
});

await test('a page script cannot forge recorder messages, but may use its own', async () => {
  live();
  for (const type of ['segment', 'stt-error', 'usage', 'dbg', 'start']) {
    assert.equal(await send({ type, meetingId: 'mt', seg: { t: 1, text: 'FORGED' }, entry: { provider: 'x', kind: 'llm', req: 9 }, error: 'x', note: 'x' }, page(7)), 'NO-HANDLER', `${type} from a page must be ignored`);
  }
  assert.equal((await stored('mt')).segments.length, 0);
  assert.equal(state.mem.local.usage, undefined);
  assert.notEqual(await send({ type: 'in-call', on: true, site: 'Zoom' }, page(7)), 'NO-HANDLER');
  assert.equal(await send({ type: 'segment', meetingId: 'mt', seg: { t: 1, text: 'x' } }, { id: 'someone-else', url: 'chrome-extension://someone-else/x.html' }), 'NO-HANDLER', 'other extensions are ignored');
});

await test('silence: never ends a quiet lobby, ends a meeting that went quiet after sound', async () => {
  live();
  state.mem.session.quietSince = Date.now() - 20 * 60000;
  state.mem.session.heard = false;
  await send({ type: 'level', tab: 0.001, mic: null }, OFFSCREEN);
  assert.equal(state.mem.session.rec.recording, true, 'nothing was ever heard, so this is not a finished meeting');
  await send({ type: 'level', tab: 0.2, mic: null }, OFFSCREEN);
  assert.equal(state.mem.session.heard, true);
  state.mem.session.quietSince = Date.now() - 11 * 60000;
  await send({ type: 'level', tab: 0.001, mic: null }, OFFSCREEN);
  await wait(300);
  assert.equal(state.mem.session.rec.recording, false);
});

await test('mic switch and Meet mute arriving together both survive', async () => {
  live({ micWanted: true, meetMuted: false });
  state.mem.local.settings = { followMeetMute: true };
  await Promise.all([send({ type: 'meet-mute', muted: true }, page(7)), send({ type: 'mic', on: true }, OWN), send({ type: 'meet-mute', muted: true }, page(7))]);
  const rec = state.mem.session.rec;
  assert.equal(rec.meetMuted, true);
  assert.equal(rec.micWanted, true);
  assert.equal(rec.micOn, false, 'muted in the meeting, so the mic is paused');
  await send({ type: 'meet-mute', muted: false }, page(7));
  assert.equal(state.mem.session.rec.micOn, true);
});

await test('every change of Meet mute is written to the meeting log, and a silent microphone raises an alert', async () => {
  live({ micWanted: true, meetMuted: false });
  state.mem.local.settings = { followMeetMute: true };
  await send({ type: 'meet-mute', muted: true }, page(7));
  await send({ type: 'meet-mute', muted: false }, page(7));
  await send({ type: 'meet-mute', muted: null }, page(7));
  await new Promise((r) => setTimeout(r, 50));
  const dbg = ((await stored('mt')).debug || []).filter((x) => /^Meet mic/.test(x));
  assert.equal(dbg.length, 3, JSON.stringify(dbg));
  assert.match(dbg[0], /muted at \+\d+s; Debrief mic off/);
  assert.match(dbg[1], /unmuted.*Debrief mic on/);
  assert.match(dbg[2], /not detected/);
  live();
  await send({ type: 'mic-silent', meetingId: 'mt' }, OFFSCREEN);
  assert.equal(state.mem.session.rec.alert?.kind, 'mic');
});

await test('room mode: the microphone stays on when Meet says muted, and microphone pieces of speech are stored with their origin', async () => {
  live({ micWanted: true, meetMuted: false, room: true });
  state.mem.local.settings = { followMeetMute: true };
  await send({ type: 'meet-mute', muted: true }, page(7));
  assert.equal(state.mem.session.rec.micOn, true, 'in a room the mic is the meeting');
  live({ micWanted: true, meetMuted: false, room: false });
  state.mem.local.settings = { followMeetMute: true };
  await send({ type: 'meet-mute', muted: false }, page(7));
  await send({ type: 'meet-mute', muted: true }, page(7));
  assert.equal(state.mem.session.rec.micOn, false, 'outside room mode muting still pauses the mic');
  live();
  await send({ type: 'voice-seg', meetingId: 'mt', segs: [{ t0: 1, t1: 4, e: 'AAAA', s: 'm', extra: 'dropped' }, { t0: 5, t1: 8, e: 'BBBB' }] }, OFFSCREEN);
  const segs = (await stored('mt')).voiceSegs;
  assert.deepEqual(segs, [{ t0: 1, t1: 4, e: 'AAAA', s: 'm' }, { t0: 5, t1: 8, e: 'BBBB' }]);
});

await test('pause: pausing tells the recorder, shows the badge, notes the pause on the meeting and stops the silence safety net; resume undoes it', async () => {
  live({ micWanted: true });
  state.mem.local.settings = { autoStop: true, autoStopQuietMin: 1 };
  state.offLog.length = 0;
  const a = await send({ type: 'pause', on: true }, OWN);
  assert.equal(a.paused, true);
  assert.equal(state.mem.session.rec.paused, true);
  assert.deepEqual(state.offLog.filter((m) => m.type === 'pause').map((m) => m.on), [true]);
  assert.equal(state.badge.g, 'II');
  const during = (await stored('mt')).pauses;
  assert.equal(during.length, 1);
  assert.equal(during[0].to, null);
  // a long quiet stretch while paused never stops the recording
  state.mem.session.quietSince = Date.now() - 10 * 60000;
  state.mem.session.heard = true;
  await send({ type: 'level', tab: 0, mic: 0, ctx: 'running' }, OFFSCREEN);
  assert.equal(state.mem.session.rec.recording, true, 'paused is not silent');
  // pausing again does nothing, toggling resumes
  await send({ type: 'pause', on: true }, OWN);
  assert.equal((await stored('mt')).pauses.length, 1);
  const b = await send({ type: 'pause' }, OWN);
  assert.equal(b.paused, false);
  assert.equal(state.badge.g, 'REC');
  assert.equal(typeof (await stored('mt')).pauses[0].to, 'number');
  assert.deepEqual(state.offLog.filter((m) => m.type === 'pause').map((m) => m.on), [true, false]);
  // stopping while paused closes the pause
  await send({ type: 'pause', on: true }, OWN);
  await send({ type: 'stop' }, OWN);
  const last = (await stored('mt')).pauses.at(-1);
  assert.equal(typeof last.to, 'number');
});

await test('full screen: the window is taken full screen and given back, a page only undoes what Debrief did, and a pill-less user\'s own F11 is left alone', async () => {
  state.winState[7] = 'maximized';
  state.winLog.length = 0;
  const page = { id: 'testid', tab: { id: 7, windowId: 7 }, url: 'https://meet.google.com/abc-defg-hij' };
  assert.equal((await send({ type: 'window-fullscreen', on: true, auto: true }, page)).fullscreen, true);
  assert.equal(state.winState[7], 'fullscreen');
  await send({ type: 'window-fullscreen', on: true, auto: true }, page);
  assert.equal(state.winLog.length, 1, 'already full screen: nothing more to do');
  assert.equal((await send({ type: 'window-fullscreen', on: false, auto: true }, page)).fullscreen, false);
  assert.equal(state.winState[7], 'maximized', 'given back the way it was');
  // the user went full screen with F11 themselves: the page leaving its own full screen must not undo that
  state.winState[7] = 'fullscreen';
  state.winLog.length = 0;
  await send({ type: 'window-fullscreen', on: false, auto: true }, page);
  assert.equal(state.winState[7], 'fullscreen');
  assert.equal(state.winLog.length, 0);
  // the popup button or shortcut toggles whatever the state is
  await send({ type: 'window-fullscreen' }, OWN);
  assert.equal(state.winState[1], 'fullscreen', 'a normal window goes full screen');
  await send({ type: 'window-fullscreen' }, OWN);
  assert.equal(state.winState[1], 'normal', 'and comes back');
});

await test('a late message during stop cannot bring a stopped recording back', async () => {
  live();
  const stopping = send({ type: 'stop' }, OWN);
  const late = [send({ type: 'stt-error', meetingId: 'mt', error: 'Gemini HTTP 429 quota' }, OFFSCREEN), send({ type: 'mic', on: false }, OWN), send({ type: 'meet-mute', muted: true }, page(7)), send({ type: 'dismiss-alert' }, OWN)];
  await Promise.all([stopping, ...late]);
  await wait(200);
  assert.equal(state.mem.session.rec.recording, false);
  assert.equal(state.mem.session.rec.stopping, undefined, 'no half-stopped leftovers');
});

await test('pressing start twice does not start two recordings', async () => {
  const sttReady = { sttProvider: 'gemini', geminiKey: 'k', sttGeminiModel: 'm' };
  state.mem.local.settings = sttReady;
  const [a, b] = await Promise.all([send({ type: 'start', streamId: 's', tabId: 7, title: 'Meet - Sync - Google Meet', url: 'https://meet.google.com/abc-defg-hij' }, OWN), send({ type: 'start', streamId: 's', tabId: 7, title: 'x', url: 'https://meet.google.com/abc-defg-hij' }, OWN)]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.equal(state.mem.session.rec.recording, true);
  assert.equal(state.mem.session.rec.meetCode, 'abc-defg-hij');
  assert.equal(Object.keys(state.mem.local).filter((k) => k.startsWith('meeting:')).length, 1, 'only one meeting record');
  assert.equal((await stored(state.mem.session.rec.meetingId)).title, 'Sync');
});

await test('the page-facing state never carries keys', async () => {
  live();
  state.mem.local.settings = { geminiKey: 'SECRET-KEY-123', emailSecret: 'SECRET-RELAY', emailWebhook: 'https://script.google.com/macros/s/x/exec' };
  const r = await send({ type: 'pill-state' }, page(7));
  const text = JSON.stringify(r);
  assert.doesNotMatch(text, /SECRET-KEY|SECRET-RELAY|script\.google/);
});

await test('turning off follow-mute writes only that setting', async () => {
  state.mem.local.settings = { myName: 'Me' };
  live();
  await send({ type: 'set-follow', on: false }, page(7));
  assert.deepEqual(state.mem.local.settings, { myName: 'Me', followMeetMute: false });
});

await test('the amber call dot follows the page and is left alone while recording that tab', async () => {
  await send({ type: 'in-call', on: true, site: 'Zoom (web client)' }, page(5));
  assert.equal(state.badge[5], '●');
  await send({ type: 'in-call', on: false }, page(5));
  assert.equal(state.badge[5], undefined);
  live({ tabId: 5 });
  state.badge[5] = 'REC';
  await send({ type: 'in-call', on: true, site: 'Zoom' }, page(5));
  assert.equal(state.badge[5], 'REC');
});

await test('toolbar: call-on glows by swapping the icon, tooltip is the artboard text, and it stops cleanly', async () => {
  await send({ type: 'in-call', on: true, site: 'Zoom' }, page(5));
  assert.equal(state.title[5], 'A call is on. Click to record.');
  assert.equal(state.icon[5], 'icons/icon16-glow.png');
  await wait(700);
  assert.equal(state.icon[5], 'icons/icon16.png', 'swapped to the plain frame after 600 ms');
  await wait(600);
  assert.equal(state.icon[5], 'icons/icon16-glow.png', 'and back');
  await send({ type: 'in-call', on: false }, page(5));
  assert.equal(state.icon[5], 'icons/icon16.png');
  assert.equal(state.title[5], 'Debrief');
  assert.equal(state.badge[5], undefined);
  state.icon[5] = 'untouched';
  await wait(1300);
  assert.equal(state.icon[5], 'untouched', 'no timer is left running after the last glow stops');
});

await test('toolbar: "hide the recording icon" keeps the glow and the call/REC badge away, but a "!" still shows', async () => {
  const change = (v) => (globalThis.__changed || []).forEach((fn) => fn({ settings: { newValue: { hideRecIcon: v } } }, 'local'));
  change(true);
  await send({ type: 'in-call', on: true, site: 'Zoom' }, page(5));
  assert.notEqual(state.icon[5], 'icons/icon16-glow.png', 'no glow');
  assert.ok(!state.badge[5], 'no amber dot');
  await send({ type: 'in-call', on: false }, page(5));
  change(false);
  await send({ type: 'in-call', on: true, site: 'Zoom' }, page(5));
  assert.equal(state.icon[5], 'icons/icon16-glow.png', 'back on when the setting is off');
  await send({ type: 'in-call', on: false }, page(5));
});

await test('toolbar: recording ends the glow, shows REC with a live tooltip, ! on an alert, resets on stop', async () => {
  await send({ type: 'in-call', on: true, site: 'Meet' }, page(7));
  const r = await send({ type: 'start', streamId: 's', tabId: 7, title: 'Meet - Sync - Google Meet', url: 'https://meet.google.com/abc-defg-hij' }, OWN);
  assert.equal(r.ok, true);
  assert.equal(state.badge[7], 'REC');
  assert.equal(state.badge.g, 'REC');
  assert.match(state.title[7], /^Recording · 0:0\d$/);
  assert.equal(state.icon[7], 'icons/icon16.png', 'plain icon, glow ended');
  state.icon[7] = 'untouched';
  await wait(1300);
  assert.equal(state.icon[7], 'untouched', 'the glow timer stopped when recording started');
  const meetingId = state.mem.session.rec.meetingId;
  await send({ type: 'stt-error', meetingId, error: '[10s me] Gemini HTTP 429: quota, limit: 20, model: gemini-3.8-flash' }, OFFSCREEN);
  assert.equal(state.badge[7], '!');
  assert.equal(state.title[7], 'Debrief needs attention');
  await send({ type: 'segment', meetingId, seg: { t: 5, src: 'others', text: 'ok' } }, OFFSCREEN);
  assert.equal(state.badge[7], 'REC', 'attention clears when transcription resumes');
  await send({ type: 'stop' }, OWN);
  assert.equal(state.badge[7], undefined);
  assert.equal(state.badge.g, '');
  assert.equal(state.title[7], 'Debrief');
});

await test('voice learning always leaves a trace, and can be run again from the minutes page', async () => {
  const { pack } = await import('../src/voice/match.js');
  const vec = (k) => Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.37 + k) + 0.02 * Math.sin(i * k * 3.1));
  const segs = Array.from({ length: 14 }, (_, i) => ({ t0: i * 5, t1: i * 5 + 3.2, e: pack(vec(1 + (i % 3) * 0.001)) }));
  const meet = { id: 'lv', title: 'T', startedAt: Date.now() - 600000, endedAt: Date.now() - 1000, segments: [], errors: [], mom: '', captions: [], voiceSegs: segs };
  // learning was OFF when the meeting ended: the meeting says so
  state.mem.local.settings = { voiceLearn: false, schema: 2 };
  state.mem.local.schema = 2;
  state.mem.local['meeting:lv'] = { ...meet };
  state.mem.local.meetingIds = ['lv'];
  assert.deepEqual((await send({ type: 'learn-voices', id: 'lv' }, OWN)).off, true);
  assert.deepEqual((await stored('lv')).voiceLearn, { off: true });
  // it is on now: asking again learns from the stored pieces
  state.mem.local.settings = { voiceLearn: true, voiceSamples: true, schema: 2 };
  const r = await send({ type: 'learn-voices', id: 'lv' }, OWN);
  assert.equal(r.ok, true);
  const m = (await stored('lv'));
  assert.ok(m.voiceLearn.recurring, 'a report was written');
  assert.equal(m.voiceLearn.recurring.created.length, 1);
  assert.match(state.mem.local.voices[0].name, /^Unnamed voice 1$/);
  assert.deepEqual(state.mem.local.voices[0].learnedFrom, ['lv']);
  assert.ok(m.debug.some((x) => /voice learning: 1 new/.test(x)));
  // asking a third time does not make a second voice from the same pieces
  await send({ type: 'learn-voices', id: 'lv' }, OWN);
  assert.equal(state.mem.local.voices.length, 1);
  // a crash inside leaves the error on the meeting instead of nothing
  state.mem.local['meeting:lv'] = { ...meet };
  state.mem.local.voices = [];
  state.mem.local.voiceBlock = 'corrupt'; // a damaged list of blocked voices makes learning throw
  const bad = await send({ type: 'learn-voices', id: 'lv' }, OWN);
  assert.equal(bad.ok, false);
  assert.ok((await stored('lv')).voiceLearn.error);
  delete state.mem.local.voiceBlock;
});

await test('the recorder reports stretches with too little text and silent pieces; a page script cannot forge them', async () => {
  live();
  assert.notEqual(await send({ type: 'gap', meetingId: 'mt', gap: { t: 1247, dur: 150, src: 'mix', voicedSec: 120, chars: 40 } }, OFFSCREEN), 'NO-HANDLER');
  await send({ type: 'silence', meetingId: 'mt', t: 300, dur: 100 }, OFFSCREEN);
  await send({ type: 'silence', meetingId: 'mt', t: 400, dur: 100 }, OFFSCREEN);
  let m = (await stored('mt'));
  assert.deepEqual(m.gaps, [{ t: 1247, dur: 150, src: 'mix', voicedSec: 120, chars: 40 }]);
  assert.deepEqual(m.silences, [{ t: 300, dur: 100 }, { t: 400, dur: 100 }]);
  for (const type of ['gap', 'silence']) assert.equal(await send({ type, meetingId: 'mt', gap: { t: 1, dur: 1 }, t: 1, dur: 1 }, page(7)), 'NO-HANDLER', `${type} from a page must be ignored`);
  m = (await stored('mt'));
  assert.equal(m.gaps.length, 1);
  assert.equal(m.silences.length, 2);
});

await test('the list of silent pieces stops growing at 400 (a very long recording must not fill the store)', async () => {
  live();
  state.mem.local['meeting:mt'].silences = Array.from({ length: 400 }, (_, i) => ({ t: i, dur: 1 }));
  await send({ type: 'silence', meetingId: 'mt', t: 999, dur: 1 }, OFFSCREEN);
  assert.equal((await stored('mt')).silences.length, 400);
});

await test('notifications carry their icon as a full extension address (a relative one fails inside the service worker)', async () => {
  live();
  state.notes.length = 0;
  await send({ type: 'stt-error', meetingId: 'mt', error: '[10s me] Gemini HTTP 429: quota, limit: 20, model: gemini-3.8-flash' }, OFFSCREEN);
  await send({ type: 'notify', id: 'debrief-mail-x', title: 'Debrief: minutes emailed', message: 'The minutes were sent.' }, OFFSCREEN);
  assert.ok(state.notes.length >= 2, JSON.stringify(state.notes));
  for (const n of state.notes) {
    assert.equal(n.iconUrl, 'chrome-extension://testid/icons/icon128.png', JSON.stringify(n));
    assert.equal(n.type, 'basic');
    assert.ok(n.title && n.message);
  }
});

// ---- audit fixes: offscreen creation, one start time, a stranded recorder, orphans, the panel message ----
import 'fake-indexeddb/auto';
const BGM = await import('../src/background.js');
const START = { type: 'start', streamId: 'sid', tabId: 7, url: 'https://meet.google.com/abc-defg-hij', title: 'Weekly' };
// run fn with the chrome fake's offscreen parts replaced; everything is put back after
async function withOffscreen({ offscreenReply, contexts = () => [], create } = {}, fn) {
  const saved = { sm: chrome.runtime.sendMessage, gc: chrome.runtime.getContexts, cd: chrome.offscreen.createDocument, od: chrome.offscreen.closeDocument };
  const log = [];
  chrome.runtime.sendMessage = async (m) => {
    if (m.target === 'offscreen') {
      log.push(m);
      return offscreenReply ? offscreenReply(m) : m.type === 'start' ? { ok: true, mic: true } : { ok: true, micOn: m.on };
    }
  };
  chrome.runtime.getContexts = async () => contexts();
  if (create) chrome.offscreen.createDocument = create;
  try {
    return await fn(log);
  } finally {
    chrome.runtime.sendMessage = saved.sm;
    chrome.runtime.getContexts = saved.gc;
    chrome.offscreen.createDocument = saved.cd;
    chrome.offscreen.closeDocument = saved.od;
  }
}

await test('ensureOffscreen: many callers at once create the document once (a second createDocument would fail)', async () => {
  let made = 0;
  let open = false;
  await withOffscreen(
    {
      contexts: () => (open ? [{}] : []),
      create: async () => {
        if (made++ > 0 || open) throw new Error('Only a single offscreen document may be created.');
        await wait(40);
        open = true;
      },
    },
    async () => {
      await Promise.all([BGM.ensureOffscreen(), BGM.ensureOffscreen(), BGM.ensureOffscreen()]);
      await BGM.ensureOffscreen(); // later: it exists, nothing is created
    }
  );
  assert.equal(made, 1);
});

await test('ensureOffscreen: a failed creation is retried by the next caller, and one that lost a race to another document is not an error', async () => {
  let made = 0;
  await withOffscreen({ create: async () => (made++ === 0 ? Promise.reject(new Error('boom')) : undefined) }, async () => {
    await assert.rejects(BGM.ensureOffscreen(), /boom/);
    await BGM.ensureOffscreen();
  });
  assert.equal(made, 2);
  let open = false;
  await withOffscreen({ contexts: () => (open ? [{}] : []), create: async () => ((open = true), Promise.reject(new Error('Only a single offscreen document'))) }, async () => {
    await BGM.ensureOffscreen(); // the document is there after all
  });
});

await test('a start while a job already asked for the document: one createDocument, the recording starts', async () => {
  let made = 0;
  let open = false;
  await withOffscreen(
    {
      contexts: () => (open ? [{}] : []),
      create: async () => {
        if (made++ > 0) throw new Error('Only a single offscreen document may be created.');
        await wait(40);
        open = true;
      },
    },
    async () => {
      const job = BGM.ensureOffscreen(); // as resumeJobs does when the worker wakes
      const r = await send(START, OWN);
      await job;
      assert.equal(r.ok, true, JSON.stringify(r));
    }
  );
  assert.equal(made, 1);
});

await test('a start the recorder refuses leaves no meeting behind (it was written first, and is taken back)', async () => {
  const r = await withOffscreen({ offscreenReply: (m) => (m.type === 'start' ? { ok: false, error: 'No audio for this tab' } : { ok: true }) }, () => send(START, OWN));
  assert.equal(r.ok, false);
  assert.match(r.error, /No audio/);
  assert.deepEqual(state.mem.local.meetingIds || [], []);
  assert.deepEqual(Object.keys(state.mem.local).filter((k) => k.startsWith('meeting:')), []);
  assert.notEqual(state.mem.session.rec?.recording, true);
});

await test('a start that cannot even create the document fails cleanly too', async () => {
  const r = await withOffscreen({ create: async () => Promise.reject(new Error('no document')) }, () => send(START, OWN));
  assert.equal(r.ok, false);
  assert.match(r.error, /no document/);
  assert.deepEqual(state.mem.local.meetingIds || [], []);
});

await test('screen notes: a start that fails with the picture is tried once more for sound only, with a new stream id', async () => {
  state.mem.local.settings = { screenNotes: true };
  const real = chrome.runtime.sendMessage;
  const starts = [];
  chrome.runtime.sendMessage = async (m) => (m.target === 'offscreen' && m.type === 'start' ? (starts.push([m.streamId, m.settings.screenNotes]), m.settings.screenNotes ? { ok: false, error: 'Error starting tab capture' } : { ok: true, mic: true }) : real(m));
  try {
    assert.deepEqual(await send({ type: 'start', streamId: 'first', tabId: 7, title: 'T', url: 'https://meet.google.com/abc-defg-hij' }, OWN), { ok: true });
    assert.deepEqual(starts, [['first', true], ['sid', false]]);
    assert.match((await stored(state.mem.session.rec.meetingId)).debug.join(' '), /screen notes: could not capture the tab picture/);
    await send({ type: 'discard' }, OWN);
  } finally {
    chrome.runtime.sendMessage = real;
  }
});

await test('attendance: a later list with the same name moves "last seen"', async () => {
  live();
  for (const t of [1, 1800]) await send({ type: 'meet-snap', t, names: ['Priya Nair'] }, page(7));
  await send({ type: 'stop' }, OWN);
  assert.deepEqual((await stored('mt')).presence, { 'Priya Nair': [1, 1800, 2] });
});

await test('a lost microphone is said in the state and a notification; another meeting or a page script changes nothing', async () => {
  live();
  state.notes.length = 0;
  await send({ type: 'mic-lost', meetingId: 'other' }, OFFSCREEN);
  await send({ type: 'mic-lost', meetingId: 'mt' }, page(7));
  assert.equal(state.mem.session.rec.mic, true);
  assert.equal(state.notes.length, 0);
  await send({ type: 'mic-lost', meetingId: 'mt' }, OFFSCREEN);
  const r = state.mem.session.rec;
  assert.deepEqual([r.mic, r.micOn, r.recording], [false, false, true]);
  assert.match(r.micError, /disconnected/);
  assert.equal(state.notes.length, 1);
  assert.match(state.notes[0].message, /not your voice/);
});

await test('a room start without the microphone raises an alert; an online one does not', async () => {
  const real = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (m) => (m.target === 'offscreen' && m.type === 'start' ? { ok: true, mic: false, micError: 'x' } : real(m));
  try {
    for (const room of [true, false]) {
      state.notes.length = 0;
      await send({ type: 'start', streamId: 's', tabId: 7, title: 'T', url: 'https://example.com/', room }, OWN);
      await wait(30);
      assert.equal(state.mem.session.rec.alert?.kind, room ? 'mic' : undefined);
      assert.equal(state.notes.length, room ? 1 : 0);
      if (room) assert.equal(state.badge[7], '!');
      await send({ type: 'discard' }, OWN);
    }
  } finally {
    chrome.runtime.sendMessage = real;
  }
});

await test('toolbar: a tab where a call ended keeps no empty badge of its own, and its tooltip says Recording', async () => {
  await send({ type: 'in-call', on: true }, page(5));
  await send({ type: 'in-call', on: false }, page(5));
  await send({ type: 'start', streamId: 's', tabId: 7, title: 'T', url: 'https://meet.google.com/abc-defg-hij' }, OWN);
  assert.equal(state.badge.g, 'REC');
  assert.ok(!(5 in state.badge), 'tab 5 falls back to the global badge');
  assert.match(state.title[5], /^Recording/);
  await send({ type: 'discard' }, OWN);
  assert.equal(state.title[5], 'Debrief');
  state.mem.local.settings = { hideRecIcon: true };
  for (const fn of globalThis.__changed) fn({ settings: { newValue: { hideRecIcon: true } } }, 'local');
  await send({ type: 'start', streamId: 's', tabId: 7, title: 'T', url: 'https://meet.google.com/abc-defg-hij' }, OWN);
  assert.ok(Object.values(state.badge).every((b) => !b), JSON.stringify(state.badge));
  await send({ type: 'discard' }, OWN);
  for (const fn of globalThis.__changed) fn({ settings: { newValue: {} } }, 'local');
});

await test('the meeting ends when Stop is pressed, not when the last pieces are done; discard says so to the live page', async () => {
  const real = chrome.runtime.sendMessage;
  const pushed = [];
  chrome.runtime.sendMessage = async (m) => {
    if (m.target === 'live' && m.kind === 'state') pushed.push(m.item);
    if (m.target === 'offscreen' && m.type === 'stop') await wait(300);
    return real(m);
  };
  try {
    live();
    const at = Date.now();
    await send({ type: 'stop' }, OWN);
    assert.ok(Math.abs((await stored('mt')).endedAt - at) < 50, String((await stored('mt')).endedAt - at));
    assert.equal(pushed[0].stopping, true);
    assert.equal(pushed.at(-1).recording, false);
    live({ stopping: true, stoppedAt: at - 9000 }); // a worker restarted in the middle of a stop
    await send({ type: 'stop' }, OWN);
    assert.equal((await stored('mt')).endedAt, at - 9000);
    live();
    await send({ type: 'discard' }, OWN);
    assert.equal(pushed.at(-1).discarded, true);
  } finally {
    chrome.runtime.sendMessage = real;
  }
});

await test('one start time: the recorder\'s sample-clock origin is the meeting start, the state start and the base of the pauses', async () => {
  const t0 = Date.now() - 30000; // the recorder says its clock began 30 s ago (the voice model took that long to load)
  const r = await withOffscreen({ offscreenReply: (m) => (m.type === 'start' ? { ok: true, mic: true, t0 } : { ok: true }) }, async () => {
    const r = await send(START, OWN);
    assert.equal(r.ok, true, JSON.stringify(r));
    const id = state.mem.session.rec.meetingId;
    assert.equal(state.mem.session.rec.startedAt, t0);
    assert.equal((await stored(id)).startedAt, t0);
    await send({ type: 'pause', on: true }, OWN);
    const paused = (await stored(id)).pauses[0].from;
    assert.ok(Math.abs(paused - 30) <= 1, `pause started at ${paused}s of the recording`); // 30 s after the origin
    await wait(30);
    await send({ type: 'stop' }, OWN); // stopped while paused: the open pause ends with the meeting, on the same base
    const m = await stored(id);
    assert.ok(Math.abs(m.pauses[0].to - Math.round((m.endedAt - t0) / 1000)) <= 1, JSON.stringify(m.pauses));
    assert.ok(m.pauses[0].to >= m.pauses[0].from && m.pauses[0].to - m.pauses[0].from <= 2, JSON.stringify(m.pauses));
    return r;
  });
  assert.equal(r.ok, true);
});

await test('a recorder that gives no t0 (older document): the start is now, as before', async () => {
  const before = Date.now();
  await withOffscreen({}, () => send(START, OWN));
  const st = state.mem.session.rec;
  assert.ok(st.startedAt >= before && st.startedAt <= Date.now());
});

await test('discard tells the recorder to drop its kept audio and queued pieces, and deletes the meeting', async () => {
  await withOffscreen({}, async (log) => {
    await send(START, OWN);
    const id = state.mem.session.rec.meetingId;
    await send({ type: 'discard' }, OWN);
    assert.equal(log.filter((m) => m.type === 'stop').at(-1).discard, true);
    assert.equal(await stored(id), null);
  });
});

await test('a recorder left running by a worker that died (no state): it is stopped and its meeting ended, so the next start works', async () => {
  state.mem.local['meeting:mx'] = { id: 'mx', title: 'Lost', startedAt: Date.now() - 60000, endedAt: null, segments: [{ t: 1, src: 'others', text: 'hello' }], errors: [], mom: '' };
  state.mem.local.meetingIds = ['mx'];
  await withOffscreen({ contexts: () => [{}], offscreenReply: (m) => (m.type === 'job-count' ? { ok: true, count: 0, recording: true, meetingId: 'mx' } : { ok: true }) }, async (log) => {
    assert.equal(await BGM.reconcileOffscreen(), true);
    assert.ok(log.some((m) => m.type === 'stop'));
    assert.ok(log.some((m) => m.type === 'job-run' && m.id === 'mx'), 'its minutes are written from what was heard');
  });
  assert.ok((await stored('mx')).endedAt);
});

await test('a recorder the worker knows about (state says recording) is left alone; so is an idle document', async () => {
  live();
  await withOffscreen({ contexts: () => [{}], offscreenReply: () => ({ ok: true, count: 0, recording: true, meetingId: 'mt' }) }, async (log) => {
    assert.equal(await BGM.reconcileOffscreen(), false);
    assert.ok(!log.some((m) => m.type === 'stop'));
  });
  state.mem.session = {};
  await withOffscreen({ contexts: () => [{}], offscreenReply: () => ({ ok: true, count: 1, recording: false }) }, async (log) => {
    assert.equal(await BGM.reconcileOffscreen(), false);
    assert.ok(!log.some((m) => m.type === 'stop'));
  });
});

await test('a stop in progress is not an orphan: reconcile leaves it alone (no second stop, no early minutes job)', async () => {
  live();
  let seen = null;
  let stops = 0;
  await withOffscreen(
    {
      contexts: () => [{}],
      offscreenReply: async (m) => {
        if (m.type === 'job-count') return { ok: true, count: 0, recording: true, meetingId: 'mt' };
        if (m.type === 'stop') {
          stops++;
          if (stops === 1) seen = await BGM.reconcileOffscreen(); // the 3 s wake timer firing while the real stop is still draining
        }
        return { ok: true };
      },
    },
    async (log) => {
      await send({ type: 'stop' }, OWN);
      assert.equal(seen, false);
      assert.equal(stops, 1, 'only the real stop was sent');
      assert.equal(log.filter((m) => m.type === 'job-run').length, 1, 'the minutes job starts once, after the stop');
    },
  );
});

await test('a start meets a stranded recorder: it is stopped first, so there is no "Already recording"', async () => {
  let recording = true;
  const r = await withOffscreen(
    {
      contexts: () => [{}],
      offscreenReply: (m) => {
        if (m.type === 'job-count') return { ok: true, count: 0, recording, meetingId: null };
        if (m.type === 'stop') return (recording = false), { ok: true };
        if (m.type === 'start') return recording ? { ok: false, error: 'Already recording' } : { ok: true, mic: true };
        return { ok: true };
      },
    },
    () => send(START, OWN)
  );
  assert.equal(r.ok, true, JSON.stringify(r));
});

await test('orphans: kept audio of a meeting that no longer exists is purged even with keepAudioDays 0; a live one and the recording stay', async () => {
  const K = await import('../src/audiokeep.js');
  const b = (id, seq) => ({ meetingId: id, seq, t0: 0, dur: 30, blob: new Blob([new Uint8Array(10)]) });
  await K.putSeg(b('mt', 0)); // recording now
  await K.putSeg(b('kept1', 0));
  await K.putSeg(b('ghost', 0));
  await K.putSeg(b('ghost', 1));
  live(); // state: recording 'mt'
  state.mem.local.meetingIds = ['kept1'];
  state.mem.local.settings = { keepAudioDays: 0 };
  const n = await BGM.purgeKeptAudio(Date.now(), { force: true });
  assert.ok(n >= 2, String(n));
  assert.equal((await K.listSegs('ghost')).length, 0);
  assert.equal((await K.listSegs('kept1')).length, 1);
  assert.equal((await K.listSegs('mt')).length, 1, 'the recording in progress is never an orphan');
  // an unreadable meeting list judges nothing
  await K.putSeg(b('ghost2', 0));
  const real = chrome.storage.local.get;
  chrome.storage.local.get = async (k) => (k === 'meetingIds' ? Promise.reject(new Error('x')) : real(k));
  try {
    await BGM.purgeKeptAudio(Date.now(), { force: true });
  } finally {
    chrome.storage.local.get = real;
  }
  assert.equal((await K.listSegs('ghost2')).length, 1);
  for (const id of ['mt', 'kept1', 'ghost2']) await K.deleteAudio(id);
});

await test('panel-failed: needs our own id, a tab, and a panel this worker injected a moment ago; it is used up by the first message', async () => {
  const opened = [];
  const real = chrome.action.openPopup;
  chrome.action.openPopup = async (o) => void opened.push(o);
  try {
    const m = { target: 'bg', type: 'panel-failed' };
    const fire = async (sender) => {
      for (const l of (await import('./bg-harness.mjs')).listeners.message) l(m, sender, () => {});
      await wait(20);
    };
    const tab = { id: 7, windowId: 3 };
    await fire({ id: 'testid', tab, url: 'https://meet.google.com/x' }); // nothing was injected
    await fire({ id: 'someone-else', tab, url: 'https://meet.google.com/x' });
    await fire({ id: 'testid', url: 'chrome-extension://testid/popup.html' }); // no tab
    assert.deepEqual(opened, []);
    BGM.panelAsked.set(7, Date.now() - BGM.PANEL_WAIT_MS - 1000);
    await fire({ id: 'testid', tab, url: 'https://meet.google.com/x' }); // too long ago
    assert.deepEqual(opened, []);
    BGM.panelAsked.set(7, Date.now());
    await fire({ id: 'someone-else', tab, url: 'https://meet.google.com/x' });
    assert.deepEqual(opened, [], 'a foreign id does not use it up either');
    await fire({ id: 'testid', tab, url: 'https://meet.google.com/x' });
    assert.deepEqual(opened, [{ windowId: 3 }]);
    await fire({ id: 'testid', tab, url: 'https://meet.google.com/x' });
    assert.equal(opened.length, 1, 'used up');
  } finally {
    chrome.action.openPopup = real;
  }
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
