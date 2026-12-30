// The minutes job: written and emailed by the background runner with no minutes tab open, finishing even if the viewer
// goes away, resuming after a restart with exactly one email, and one job however often the page is opened.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';

const mem = {};
globalThis.chrome = {
  storage: {
    local: {
      get: async (keys) => {
        const list = keys == null ? Object.keys(mem) : Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => k in mem).map((k) => [k, JSON.parse(JSON.stringify(mem[k]))]));
      },
      set: async (o) => Object.assign(mem, JSON.parse(JSON.stringify(o))),
      remove: async (k) => [].concat(k).forEach((x) => delete mem[x]),
    },
  },
};
const { createJobRunner, stuckJobs, isActive } = await import('../src/jobs.js');
const { getMeeting, getSettings, saveMeeting } = await import('../src/store.js');

let passed = 0;
async function test(name, fn) {
  try {
    for (const k of Object.keys(mem)) delete mem[k];
    sent.length = 0;
    hooks.length = 0;
    hookAnswer = () => ({ status: 200 });
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split("\n").slice(0, 14).join('\n     ')}`);
    process.exitCode = 1;
  }
}

const sent = [];
const hooks = []; // webhook calls: [url, init]
let hookAnswer = () => ({ status: 200 });
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('script.google.com')) {
    hooks.push([String(url), init]);
    return hookAnswer(init);
  }
  sent.push(JSON.parse(init.body));
  return { status: 200, text: async () => JSON.stringify({ ok: true, to: String(JSON.parse(init.body).to || 'me@x.com') }) };
};

const SETTINGS = {
  askBeforeWrite: false, carryAuto: true, llmProvider: 'gemini', geminiKey: 'k', geminiModel: 'm', minutesFormat: 'standard', minutesMode: 'quick', minutesEngine: 'classic', calendarLookup: false,
  emailAuto: true, emailWebhook: 'https://script.google.com/macros/s/abc/exec', emailSecret: 'x'.repeat(30),
};
const seed = (extra = {}) => {
  mem.settings = SETTINGS;
  mem['meeting:m1'] = { id: 'm1', title: 'Sync', startedAt: Date.now() - 600000, endedAt: Date.now() - 1000, segments: [{ t: 1, src: 'others', text: 'We agreed to ship on Friday.' }, { t: 20, src: 'me', text: 'I will send the notes.' }], errors: [], mom: '', ...extra };
  mem.meetingIds = ['m1'];
};
let calls = 0;
const generate = async ({ onText }) => {
  calls++;
  const text = '## Summary\nShip on Friday.\n\n## Action items\n- Send notes';
  onText?.(text);
  return text;
};
const runner = (extra = {}) => createJobRunner({ getSettings, getMeeting, saveMeeting, generate, countdownMs: 20, beatMs: 5, ...extra });

await test('the meeting ends, no minutes tab is ever opened, and the minutes and the email still happen', async () => {
  seed();
  calls = 0;
  const r = runner();
  assert.deepEqual(r.run('m1'), { ok: true, started: true });
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.match(m.mom, /Ship on Friday/);
  assert.equal(m.job.state, 'done');
  assert.ok(m.emailedAt, 'emailed');
  assert.equal(sent.length, 1);
  assert.equal(calls, 1);
});

await test('the viewer going away mid-generation does not stop the job', async () => {
  seed();
  let heard = 0;
  const r = runner({ emit: () => { heard++; if (heard > 2) throw new Error('the minutes tab was closed'); } });
  r.run('m1');
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.equal(m.job.state, 'done');
  assert.ok(m.mom && m.emailedAt);
  assert.equal(sent.length, 1);
});

await test('opening the page twice (or three times) is one job and one email', async () => {
  seed();
  calls = 0;
  const r = runner();
  const a = r.run('m1');
  const b = r.run('m1');
  const c = r.run('m1', { force: true });
  assert.deepEqual([a.started, b.running, c.running], [true, true, true]);
  await r.whenIdle();
  assert.equal(calls, 1);
  assert.equal(sent.length, 1);
  assert.equal(r.count(), 0);
});

await test('after a restart the job resumes, with exactly one email', async () => {
  // died while writing: the beat is old
  seed({ job: { state: 'writing', beat: Date.now() - 120000 }, decided: true });
  calls = 0;
  const found = stuckJobs([await getMeeting('m1')]);
  assert.deepEqual(found, ['m1']);
  const r = runner();
  r.run('m1', { resume: true });
  await r.whenIdle();
  let m = await getMeeting('m1');
  assert.equal(m.job.state, 'done');
  assert.equal(sent.length, 1);
  // a second restart finds nothing to do and a repeated resume sends nothing more
  assert.deepEqual(stuckJobs([m]), []);
  const r2 = runner();
  r2.run('m1', { resume: true });
  await r2.whenIdle();
  assert.equal(sent.length, 1, 'never emailed twice');
});

await test('died while emailing: the minutes are kept and only the email is sent', async () => {
  seed({ mom: '## Summary\nShip on Friday.', decided: true, job: { state: 'emailing', beat: 1 } });
  calls = 0;
  const r = runner();
  r.run('m1', { resume: true });
  await r.whenIdle();
  assert.equal(calls, 0, 'the minutes were not written again');
  assert.equal(sent.length, 1);
  assert.equal((await getMeeting('m1')).job.state, 'done');
});

await test('died between "sending" and "sent": no second email, the person is told', async () => {
  seed({ mom: '## Summary\nx', decided: true, emailSending: Date.now() - 90000, job: { state: 'emailing', beat: 1 } });
  const r = runner();
  r.run('m1', { resume: true });
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.equal(sent.length, 0);
  assert.equal(m.job.state, 'failed');
  assert.match(m.job.error, /may already have been sent/);
});

await test('touching the page during the countdown holds the job until Write minutes is pressed', async () => {
  seed();
  calls = 0;
  const r = runner({ countdownMs: 5000 });
  r.run('m1');
  await new Promise((res) => setTimeout(res, 30));
  assert.equal((await getMeeting('m1')).job.state, 'queued');
  assert.ok((await getMeeting('m1')).job.countdownEnd > Date.now());
  r.hold('m1');
  await r.whenIdle();
  const held = await getMeeting('m1');
  assert.deepEqual([held.job.state, held.job.held, calls, sent.length], ['queued', true, 0, 0]);
  assert.deepEqual(stuckJobs([{ ...held, job: { ...held.job, beat: 1 } }]), [], 'a held job is not picked up on restart');
  r.run('m1', { force: true });
  await r.whenIdle();
  const done = await getMeeting('m1');
  assert.deepEqual([done.job.state, calls, sent.length], ['done', 1, 1]);
});

await test('ask before writing: nothing is sent until Write minutes is pressed', async () => {
  seed();
  calls = 0;
  const r = runner({ getSettings: async () => ({ ...(await getSettings()), askBeforeWrite: true }) });
  r.run('m1');
  await r.whenIdle();
  const waiting = await getMeeting('m1');
  assert.deepEqual([waiting.job.state, waiting.job.held, calls, sent.length], ['queued', true, 0, 0]);
  r.run('m1', { force: true });
  await r.whenIdle();
  assert.deepEqual([(await getMeeting('m1')).job.state, calls], ['done', 1]);
});

await test('ask before writing: a job resumed before it was held still waits for Write minutes', async () => {
  for (const state of ['queued', 'transcribing-retry']) {
    seed({ job: { state, beat: 1 } });
    calls = 0;
    sent.length = 0;
    const r = runner({ getSettings: async () => ({ ...(await getSettings()), askBeforeWrite: true }) });
    r.run('m1', { resume: true });
    await r.whenIdle();
    const m = await getMeeting('m1');
    assert.deepEqual([m.job.state, m.job.held, calls, sent.length], ['queued', true, 0, 0], state);
  }
});

await test('Write minutes is saved before the missing-audio retry (pressed at the start or mid-job); a resume does not save it', async () => {
  const { savePending, deleteAllPending } = await import('../src/audiostore.js');
  await deleteAllPending('m1');
  for (const [id, opts, press, want] of [['a', { force: true }, false, true], ['b', {}, true, true], ['c', { resume: true }, false, undefined]]) {
    seed();
    mem['meeting:m1'].segments = [];
    await savePending({ meetingId: 'm1', t: 1, src: 'others', wav: new Blob([new Uint8Array(32044)]), error: 'x' });
    let atRetry, entered, go;
    const inRetry = new Promise((res) => (entered = res));
    const gate = new Promise((res) => (go = res));
    const r = runner({
      getSettings: async () => ({ ...(await getSettings()), askBeforeWrite: true }),
      transcribeFn: async () => { entered(); await gate; throw new Error('offline'); },
    });
    r.run('m1', opts);
    await inRetry;
    if (press) r.run('m1', { force: true });
    await new Promise((res) => setTimeout(res, 20));
    atRetry = (await getMeeting('m1')).decided;
    go();
    await r.whenIdle();
    await deleteAllPending('m1');
    assert.equal(atRetry, want, id);
  }
});

await test('a regenerate never emails again, and a failure is recorded on the meeting', async () => {
  seed({ emailedAt: Date.now(), emailedTo: 'me@x.com', mom: 'old', decided: true });
  const r = runner();
  r.run('m1', { force: true });
  await r.whenIdle();
  assert.equal(sent.length, 0);
  const bad = runner({ generate: async () => { throw Object.assign(new Error('Model said no'), { status: 400 }); } });
  bad.run('m1', { force: true });
  await bad.whenIdle();
  const m = await getMeeting('m1');
  assert.deepEqual([m.job.state, m.job.error], ['failed', 'Model said no']);
  assert.equal(isActive(m), false);
});

await test('only jobs that are active, not held and without a recent beat are resumed', () => {
  const now = 1_000_000;
  const mk = (id, job) => ({ id, job });
  const ids = stuckJobs([
    mk('a', { state: 'writing', beat: now - 60000 }),
    mk('b', { state: 'writing', beat: now - 5000 }),
    mk('c', { state: 'done', beat: 1 }),
    mk('d', { state: 'queued', held: true, beat: 1 }),
    mk('e', { state: 'emailing' }),
    mk('f', undefined),
    mk('g', { state: 'failed', beat: 1 }),
  ], now);
  assert.deepEqual(ids, ['a', 'e']);
});

// ---- the external-guest guard on automatic sharing ----
const sharing = (extra = {}) => ({ ...SETTINGS, shareMode: 'auto', shareList: 'a@co.com, x@other.com, y@third.com', emailTo: 'me@co.com', ...extra });
const notes = [];

await test('guard: automatic sharing sends to the organisation, holds outsiders, and the notification only counts them', async () => {
  seed();
  mem.settings = sharing();
  notes.length = 0;
  const r = runner({ notify: (n) => notes.push(n) });
  r.run('m1');
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.equal(m.job.state, 'done');
  assert.equal(sent.length, 2, 'the email to me and one share');
  assert.equal(sent[1].to, 'a@co.com');
  assert.ok(!JSON.stringify(sent[1]).includes('other.com'));
  assert.deepEqual(m.shareHeld, ['x@other.com', 'y@third.com']);
  assert.match(m.shareStatus, /^Not sent automatically to people outside your organisation: x@other\.com, y@third\.com\. Open the minutes and press Share to send to them\.$/);
  assert.match(notes[0].message, /2 people outside your organisation/);
  assert.ok(!/@/.test(notes[0].message + notes[0].title), 'no addresses in the notification');
});

await test('guard: switched off, or the organisation unknown, everyone is sent to and nothing is held', async () => {
  for (const extra of [{ shareExternalGuard: false, myOrgDomains: 'co.com' }, { emailTo: 'me@gmail.com' }]) {
    seed();
    mem.settings = sharing(extra);
    const r = runner();
    r.run('m1');
    await r.whenIdle();
    const m = await getMeeting('m1');
    assert.equal(sent.length, 2);
    assert.equal(sent[1].to, 'a@co.com,x@other.com,y@third.com');
    assert.equal(m.shareHeld, undefined);
    sent.length = 0;
  }
});

await test('guard: when everyone is outside, nothing is shared automatically and the job is still done', async () => {
  seed();
  mem.settings = sharing({ shareList: 'x@other.com' });
  const r = runner();
  r.run('m1');
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.deepEqual([m.job.state, sent.length, m.shareHeld], ['done', 1, ['x@other.com']]);
  assert.ok(!m.sharedAt);
});

// ---- the webhook ----
const hooked = (extra = {}) => ({ ...SETTINGS, webhookUrl: 'https://example.com/hook', ...extra });
const hookOpts = { webhook: { retryMs: 1, sleep: async () => {}, timeoutMs: 100 } };

await test('webhook: the minutes are posted once they are stored, on the first write and on a rewrite, and the time is recorded', async () => {
  seed();
  mem.settings = hooked();
  let r = runner(hookOpts);
  r.run('m1');
  await r.whenIdle();
  let m = await getMeeting('m1');
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0][0], 'https://example.com/hook');
  const body = JSON.parse(hooks[0][1].body);
  assert.match(body.minutesMarkdown, /Ship on Friday/);
  assert.ok(!JSON.stringify(body).includes('We agreed to ship'), 'no transcript');
  assert.ok(m.webhookAt && m.webhookError == null);
  assert.equal(m.job.state, 'done');
  r = runner(hookOpts);
  r.run('m1', { force: true });
  await r.whenIdle();
  assert.equal(hooks.length, 2);
});

await test('webhook: a failing webhook never fails the job, and the email is still sent', async () => {
  seed();
  mem.settings = hooked();
  hookAnswer = () => ({ status: 500 });
  const r = runner(hookOpts);
  r.run('m1');
  await r.whenIdle();
  const m = await getMeeting('m1');
  assert.equal(hooks.length, 2, 'one retry');
  assert.deepEqual([m.job.state, sent.length], ['done', 1]);
  assert.ok(m.emailedAt);
  assert.match(m.webhookError, /HTTP 500/);
  assert.ok(!m.webhookAt);
  hookAnswer = () => { throw new TypeError('Failed to fetch'); };
  const r2 = runner(hookOpts);
  r2.run('m1', { force: true });
  await r2.whenIdle();
  const m2 = await getMeeting('m1');
  assert.equal(m2.job.state, 'done');
  assert.match(m2.webhookError, /Could not reach the webhook/);
});

await test('webhook: not called when it is unset or invalid, nor when only the email is resumed', async () => {
  for (const url of ['', 'http://example.com/hook', 'https://u:p@example.com/h']) {
    seed();
    sent.length = 0;
    mem.settings = hooked({ webhookUrl: url });
    const r = runner(hookOpts);
    r.run('m1');
    await r.whenIdle();
    assert.equal(hooks.length, 0, url);
    assert.equal((await getMeeting('m1')).webhookError, undefined);
  }
  sent.length = 0;
  seed({ mom: '## Summary\nShip on Friday.', decided: true, job: { state: 'emailing', beat: 1 } });
  mem.settings = hooked();
  const r = runner(hookOpts);
  r.run('m1', { resume: true });
  await r.whenIdle();
  assert.deepEqual([hooks.length, sent.length], [0, 1]);
});

await test('webhook: no permission for the address means no call and a message that says what to do', async () => {
  seed();
  mem.settings = hooked();
  globalThis.chrome.permissions = { contains: async () => false };
  try {
    const r = runner(hookOpts);
    r.run('m1');
    await r.whenIdle();
  } finally {
    delete globalThis.chrome.permissions;
  }
  const m = await getMeeting('m1');
  assert.equal(hooks.length, 0);
  assert.equal(m.webhookError, 'Debrief has no permission for this address. Open Settings and save the webhook again.');
  assert.equal(m.job.state, 'done');
});

await test('webhook: a slow webhook does not hold up the email', async () => {
  seed();
  mem.settings = hooked();
  const order = [];
  hookAnswer = (init) => new Promise((res) => { order.push('hook-start'); setTimeout(() => (order.push('hook-end'), res({ status: 200 })), 60); });
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('script.google.com')) order.push('mail'); return real(u, i); };
  try {
    const r = runner(hookOpts);
    r.run('m1');
    await r.whenIdle();
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(order, ['hook-start', 'mail', 'hook-end']);
});

await test('nothing but failed audio: the job says it is kept, and a later run transcribes it and writes the minutes', async () => {
  seed({ segments: [] });
  const { savePending, listPending } = await import('../src/audiostore.js');
  await savePending({ meetingId: 'm1', src: 'others', t: 0, wav: new Blob([new Uint8Array(44 + 32000)]), error: 'Failed to fetch' });
  calls = 0;
  const down = runner({ transcribeFn: async () => { throw new Error('Failed to fetch'); } });
  down.run('m1', { force: true });
  await down.whenIdle();
  let m = await getMeeting('m1');
  assert.equal(m.job.state, 'failed');
  assert.match(m.job.error, /could not be transcribed yet \(Failed to fetch\)/);
  assert.equal((await listPending('m1')).length, 1);
  assert.equal(calls, 0);
  const up = runner({ transcribeFn: async () => 'We agreed to ship on Friday.' });
  up.run('m1', { force: true });
  await up.whenIdle();
  m = await getMeeting('m1');
  assert.equal(m.job.state, 'done');
  assert.deepEqual(m.segments.map((x) => [x.text, x.recovered]), [['We agreed to ship on Friday.', true]]);
  assert.match(m.mom, /Ship on Friday/);
  assert.equal((await listPending('m1')).length, 0);
});

// ---- audit fixes: the minutes job ----
await test('hold() followed at once by Write minutes is exactly one write', async () => {
  for (const wait of [30, 0]) {
    seed();
    calls = 0;
    const r = runner({ countdownMs: 5000 });
    r.run('m1');
    if (wait) await new Promise((res) => setTimeout(res, wait)); // held during the countdown, and before it began
    r.hold('m1');
    r.run('m1', { force: true });
    await r.whenIdle();
    const m = await getMeeting('m1');
    assert.deepEqual([m.job.state, calls], ['done', 1], `wait ${wait}`);
    assert.equal(r.count(), 0);
  }
});

await test('Write minutes arriving while the held job is ending is not lost, and no idle is reported in between', async () => {
  seed();
  calls = 0;
  const idle = [];
  let r;
  const answers = [];
  r = runner({ countdownMs: 5000, onIdle: (n) => idle.push(n), emit: (m) => { if (m.job?.held && !answers.length) answers.push(r.run('m1', { force: true })); } });
  r.run('m1');
  await new Promise((res) => setTimeout(res, 30));
  r.hold('m1');
  await r.whenIdle();
  assert.deepEqual(answers, [{ ok: true, started: true }]);
  assert.deepEqual([(await getMeeting('m1')).job.state, calls, idle], ['done', 1, [0]]);
});

const { patchMeeting } = await import('../src/store.js');
await test('a change made during the countdown is used: the format and the notes', async () => {
  seed();
  const asked = [];
  const r = runner({ countdownMs: 60, generate: async (o) => (asked.push(`${o.system}\n${o.user}`), generate(o)) });
  r.run('m1');
  await new Promise((res) => setTimeout(res, 20));
  await patchMeeting('m1', { format: 'template', notes: 'FALCONCTX' });
  await r.whenIdle();
  assert.match(asked[0], /FALCONCTX/);
  const plain = [];
  seed();
  const r2 = runner({ generate: async (o) => (plain.push(o.system), generate(o)) });
  r2.run('m1');
  await r2.whenIdle();
  assert.notEqual(asked[0].split('\n')[0] + asked[0].length, plain[0], 'sanity');
  assert.ok(!asked[0].startsWith(plain[0]), 'the organisation template prompt, not the standard one');
});

await test('title and "no transcript" chosen while the minutes are written are what is sent, to me and to others', async () => {
  seed({ transcriptMine: true, transcriptShare: true });
  mem.settings = { ...SETTINGS, emailTranscript: true, shareMode: 'auto', shareList: 'a@co.com', emailTo: 'me@co.com' };
  const r = runner({ generate: async (o) => { await patchMeeting('m1', { title: 'Renamed call', transcriptMine: false, transcriptShare: false }); return generate(o); } });
  r.run('m1');
  await r.whenIdle();
  assert.equal(sent.length, 2);
  for (const s of sent) {
    assert.match(s.subject, /Renamed call/);
    assert.ok(!JSON.stringify(s).includes('Transcript Sync') && !JSON.stringify(s).includes('Transcript Renamed'), 'no transcript file');
  }
});

await test('Stop while failed audio is transcribed again ends at once, and the piece is kept', async () => {
  const { savePending, listPending, deletePending } = await import('../src/audiostore.js');
  seed();
  await savePending({ meetingId: 'm1', t: 40, src: 'others', wav: new Blob([new Uint8Array(32044)]), error: '503' });
  const r = runner({ transcribeFn: () => new Promise(() => {}) });
  r.run('m1', { force: true });
  await new Promise((res) => setTimeout(res, 50));
  assert.equal((await getMeeting('m1')).job.state, 'transcribing-retry');
  const from = Date.now();
  r.abort('m1');
  await r.whenIdle();
  assert.ok(Date.now() - from < 100, `${Date.now() - from} ms`);
  const m = await getMeeting('m1');
  assert.deepEqual([m.job.state, m.job.aborted, m.job.error], ['failed', true, 'Stopped.']);
  const left = await listPending('m1');
  assert.equal(left.length, 1);
  for (const p of left) await deletePending(p.id);
});

await test('Stop takes back "Write minutes": with ask-before-write on, the next run waits and calls no model', async () => {
  seed();
  mem.settings = { ...SETTINGS, askBeforeWrite: true };
  let n = 0, entered;
  const writing = new Promise((res) => (entered = res));
  const r = runner({
    generate: ({ signal }) => new Promise((_res, rej) => { n++; entered(); signal.addEventListener('abort', () => rej(new DOMException('Stopped', 'AbortError'))); }),
  });
  r.run('m1', { force: true });
  await writing;
  r.abort('m1');
  await r.whenIdle();
  let m = await getMeeting('m1');
  assert.deepEqual([m.job.state, m.job.aborted, m.decided], ['failed', true, false]);
  r.run('m1');
  await r.whenIdle();
  m = await getMeeting('m1');
  assert.deepEqual([m.job.state, m.job.held, n], ['queued', true, 1]);
});

await test('nobody spoke: marked empty (not a failure to act on), and a later run clears the mark', async () => {
  const { meetingStatus } = await import('../src/meetingslogic.js');
  seed({ segments: [] });
  const r = runner();
  r.run('m1', { force: true });
  await r.whenIdle();
  let m = await getMeeting('m1');
  assert.equal(m.job.empty, true);
  assert.deepEqual(meetingStatus(m), { key: 'empty', label: 'No speech heard', tone: '' });
  assert.equal(meetingStatus({ ...m, job: { state: 'failed', error: 'x' } }).todo, true);
  await patchMeeting('m1', { segments: [{ t: 1, src: 'me', text: 'Ship it.' }] });
  r.run('m1', { force: true });
  await r.whenIdle();
  m = await getMeeting('m1');
  assert.ok(m.job.state === 'done' && !m.job.empty);
});

await test('a share that reached nobody is not "shared"; a partly refused one keeps the refused held', async () => {
  const { shareMinutes } = await import('../src/jobs.js');
  const real = globalThis.fetch;
  let answer;
  globalThis.fetch = async () => ({ status: 200, text: async () => JSON.stringify(answer) });
  try {
    const share = async (list) => {
      const meeting = await getMeeting('m1');
      return shareMinutes({ meeting, settings: SETTINGS, list, how: 'to', patch: (f) => patchMeeting('m1', f), ctxFor: () => ({}) });
    };
    seed({ mom: 'x', shareHeld: ['z@other.com', 'y@other.com'] });
    answer = { ok: true, to: 'me@acme.com', cc: [], bcc: [], skipped: ['Z@other.com'] }; // what Code.gs says when it refuses everyone
    await share(['z@other.com']);
    let m = await getMeeting('m1');
    assert.deepEqual([m.sharedAt, m.sharedTo, m.shareHeld], [undefined, undefined, ['z@other.com', 'y@other.com']]);
    seed({ mom: 'x' });
    await share(['z@other.com']);
    m = await getMeeting('m1');
    assert.match(m.shareStatus, /Not allowed by your script: Z@other\.com/);
    seed({ mom: 'x', shareHeld: ['z@other.com', 'y@other.com'] });
    answer = { ok: true, to: 'y@other.com', skipped: ['z@other.com'] };
    await share(['z@other.com', 'y@other.com']);
    m = await getMeeting('m1');
    assert.ok(m.sharedAt);
    assert.deepEqual([m.sharedTo, m.shareHeld], [['y@other.com'], ['z@other.com']]);
    assert.match(m.shareStatus, /Sent to y@other\.com\. Not allowed by your script: z@other\.com/, 'the reason is kept, not only "held back"');
    answer = { ok: true, to: 'me@acme.com', cc: [], bcc: [], skipped: ['z@other.com'] };
    await share(['z@other.com']);
    m = await getMeeting('m1');
    assert.equal(m.sharedTo[0], 'y@other.com');
    assert.match(m.shareStatus, /Sent to nobody\. Not allowed by your script/);
    // the owner's own address counts when it was typed as a recipient
    seed({ mom: 'x' });
    answer = { ok: true, to: ' Me@acme.com', skipped: ['z@other.com'] };
    await share(['me@acme.com', 'z@other.com']);
    assert.deepEqual((await getMeeting('m1')).sharedTo, ['Me@acme.com']);
    // once the script allows the held one, nothing stays held or said
    seed({ mom: 'x', shareHeld: ['z@other.com'], shareStatus: 'Not allowed by your script: z@other.com' });
    answer = { ok: true, to: 'z@other.com', cc: [], bcc: [], skipped: [] };
    await share(['z@other.com']);
    m = await getMeeting('m1');
    assert.deepEqual([m.shareHeld, m.shareStatus, m.sharedTo], [[], '', ['z@other.com']]);
  } finally {
    globalThis.fetch = real;
  }
});

await test('a fix made by hand reaches the structured items, but no id, status or date', async () => {
  const { replaceInItems } = await import('../src/dictionary.js');
  const items = { actions: [{ id: 'Prya', owner: 'Prya', text: 'Prya sends notes', due: 'Prya', status: 'Prya', at: 3 }], decisions: [{ text: 'Prya owns it' }] };
  const out = replaceInItems(items, 'Prya', 'Priya');
  assert.deepEqual(out, { actions: [{ id: 'Prya', owner: 'Priya', text: 'Priya sends notes', due: 'Prya', status: 'Prya', at: 3 }], decisions: [{ text: 'Priya owns it' }] });
  assert.equal(items.actions[0].owner, 'Prya', 'a copy');
});

console.log(`\n${passed} passed`);
