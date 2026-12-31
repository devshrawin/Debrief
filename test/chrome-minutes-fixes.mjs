// Real Chrome: what the minutes page, its job and sharing did wrong before (start card presses, context notes, choices made
// while a job waits, voice names, "fix a name", sharing, stopping, deleting). A local server stands in for the language
// model and the speech service; the mail relay is faked in the page. Usage: node test/chrome-minutes-fixes.mjs
// Env: CHROME (browser path), SHOTS=<dir> to write screenshots.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderMinutes } from '../src/structured.js';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || '';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-fixes-'));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const asked = []; // the bodies of the model requests
let modelDelay = 0;
let sttMode = 'ok'; // ok | 401 | hang
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
    if (req.url.includes('transcriptions')) {
      if (sttMode === 'hang') return;
      if (sttMode === '401') return res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'Invalid API key' } }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ text: 'Recovered words.' }));
    }
    asked.push(body);
    if (modelDelay) await new Promise((r) => setTimeout(r, modelDelay));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '## Summary\nWe agreed to ship on Friday.' } }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
const problems = [];
let buf = '';
inp.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the mail relay, faked in the page: __skip lists the addresses the script refuses
const PRELUDE = `window.__relay = []; window.__skip = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://script.google.com/')) return realFetch(url, opts);
    const body = JSON.parse(opts.body); window.__relay.push(body);
    const ok = (l) => String(l || '').split(',').filter((a) => a && !window.__skip.includes(a));
    return new Response(JSON.stringify({ ok: true, to: ok(body.to).join(',') || 'me@acme.com', cc: ok(body.cc), bcc: ok(body.bcc), skipped: window.__skip }), { status: 200 });
  };`;
let current = null;
async function openPage(url) {
  if (current) await send('Target.closeTarget', { targetId: current }).catch(() => {});
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  current = targetId === opts?.targetId ? null : targetId;
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: PRELUDE }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(1300);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        const v = await evaluate(expr);
        if (v) return v;
      } catch {}
      await sleep(100);
    }
    return false;
  };
  const s = (method, params) => send(method, params, sessionId);
  const shot = async (name) => {
    if (!SHOTS) return;
    const r = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  return { targetId, evaluate, waitFor, s, shot, reload: async () => (await s('Page.reload', {}), await sleep(1300)) };
}
let opts = null;
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};

const settings = { llmProvider: 'openai', askBeforeWrite: false, oaBase: `http://127.0.0.1:${PORT}/v1`, oaModel: 'fake', sttProvider: 'openai', sttBase: `http://127.0.0.1:${PORT}/v1`, sttModel: 'fake', minutesFormat: 'standard', minutesMode: 'quick', minutesEngine: 'classic', calendarLookup: false, emailAuto: false, voiceOn: false, voiceLearn: false, emailTo: 'me@acme.com', myOrgDomains: 'example.com', emailWebhook: 'https://script.google.com/macros/s/TEST/exec', emailSecret: 'test' };
const meeting = (id, extra = {}) => ({ id, title: `Meeting ${id}`, startedAt: Date.now() - 600000, endedAt: Date.now() - 1000, segments: [{ t: 3, src: 'me', text: 'Take the depots live.' }, { t: 65, src: 'others', text: 'Prya agreed to ship on Friday.' }], errors: [], mom: '', ...extra });

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  opts = await openPage(`chrome-extension://${id}/options.html`);
  current = null; // the settings page stays open: it reads and writes storage for the test
  const put = (m) => opts.evaluate(`(async () => { const { meetingIds = [] } = await chrome.storage.local.get('meetingIds'); await chrome.storage.local.set({ 'meeting:${m.id}': ${JSON.stringify(m)}, meetingIds: ['${m.id}', ...meetingIds] }); })()`);
  const stored = (key) => opts.evaluate(`chrome.storage.local.get('meeting:${key}').then((x) => x['meeting:${key}'])`);
  const ended = async (key, ms = 40000) => {
    for (let t = 0; t < ms; t += 300) {
      const m = await stored(key);
      if (['done', 'failed'].includes(m?.job?.state)) return m;
      await sleep(300);
    }
    return stored(key);
  };
  await opts.evaluate(`chrome.storage.local.set({ schema: 2, settings: ${JSON.stringify(settings)} })`);
  const page = async (m) => (await put(m), openPage(`chrome-extension://${id}/mom.html?id=${m.id}`));
  const cardUp = `!document.getElementById('startCard').classList.contains('hidden') && /Writing automatically/.test(document.getElementById('startCount').textContent)`;
  const rect = (p, sel) => p.evaluate(`(() => { const r = document.querySelector('${sel}'); r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  const press = async (p, sel) => {
    const { x, y } = await rect(p, sel);
    await p.s('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(150);
    await p.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const enter = async (p) => {
    await p.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await p.s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };

  // ---- the start card ----
  for (const [key, how, act] of [['a', 'a mouse press', (p) => press(p, '#startNow')], ['b', 'Enter', async (p) => (await p.evaluate(`document.getElementById('startNow').focus()`), await enter(p))]]) {
    const before = asked.length;
    const p = await page(meeting(`card${key}`));
    check(`the countdown card shows (${how})`, await p.waitFor(cardUp));
    await act(p);
    const m = await ended(`card${key}`, 15000);
    await sleep(1500);
    check(`${how} on "Write minutes" writes the minutes, once`, m.job?.state === 'done' && asked.length - before === 1, `${m.job?.state} held=${m.job?.held} calls=${asked.length - before}`);
  }
  {
    const before = asked.length;
    const p = await page(meeting('cardc'));
    await p.waitFor(cardUp);
    await press(p, '#fmtChange');
    await sleep(1000);
    const v = await p.evaluate(`({ card: !document.getElementById('startCard').classList.contains('hidden'), say: document.getElementById('startCount').textContent, focus: document.activeElement.closest('#fmtSwitch') ? 'fmt' : document.activeElement.tagName })`);
    check('"change" keeps the card, held, with focus on the format switch', v.card && v.say === 'Press the button when you are ready.' && v.focus === 'fmt', JSON.stringify(v));
    await sleep(33000);
    const m0 = await stored('cardc');
    check('a held job is not taken over by the open page after its heartbeat is old', m0.job.held && m0.job.state === 'queued' && asked.length === before, JSON.stringify(m0.job));
    await press(p, '#startNow');
    const m = await ended('cardc', 15000);
    check('"Write minutes" still works afterwards', m.job?.state === 'done' && asked.length - before === 1, m.job?.state);
  }

  // ---- other context ----
  {
    const before = asked.length;
    const p = await page(meeting('note'));
    await p.waitFor(cardUp);
    await p.evaluate(`document.getElementById('tabSp').click(); document.getElementById('notesBox').open = true; const n = document.getElementById('notes'); n.value = 'FALCONCTX'; n.dispatchEvent(new Event('input'));`);
    const m = await ended('note', 25000);
    check('notes typed during the countdown reach the model', m.job?.state === 'done' && asked.slice(before).join('').includes('FALCONCTX'));
    await p.evaluate(`{ const box = document.getElementById('notes'); box.value = 'Project Falcon'; box.dispatchEvent(new Event('change')); }`);
    await sleep(500);
    await p.reload();
    const v = await p.evaluate(`document.getElementById('notes').value`);
    check('notes are saved without pressing Write, and are there after a reload', (await stored('note')).notes === 'Project Falcon' && v === 'Project Falcon', v);
    await p.evaluate(`document.getElementById('tabSp').click(); document.getElementById('notesBox').open = true; const n2 = document.getElementById('notes'); n2.focus(); n2.select();`);
    await p.s('Input.insertText', { text: 'LASTWORDS' });
    await sleep(100);
    await p.reload();
    const last = await p.evaluate(`document.getElementById('notes').value`);
    check('the last words survive a reload within half a second', (await stored('note')).notes === 'LASTWORDS' && last === 'LASTWORDS', last);
    // nothing typed: neither loading nor leaving writes
    await opts.evaluate(`window.__writes = 0; window.__count = (c) => c['meeting:note'] && window.__writes++; chrome.storage.onChanged.addListener(window.__count);`);
    await p.reload();
    await sleep(800);
    const writes = await opts.evaluate(`chrome.storage.onChanged.removeListener(window.__count), window.__writes`);
    check('loading and leaving the page without typing writes nothing', writes === 0, `writes=${writes}`);
  }

  // ---- while a rewrite runs; sharing ----
  {
    let p = await page(meeting('share', { mom: '# Old minutes', decided: true }));
    modelDelay = 4000;
    await p.evaluate(`document.getElementById('shareBox').open = true; document.getElementById('shareTo').value = 'a@example.com'; document.getElementById('gen').click()`);
    await p.waitFor(`!document.getElementById('abort').classList.contains('hidden')`);
    const busy = await p.evaluate(`(() => { document.getElementById('shareSend').click(); return { share: document.getElementById('shareSend').disabled, fmt: [...document.querySelectorAll('#fmtSwitch button')].every((b) => b.disabled), type: document.getElementById('typeSel').disabled }; })()`);
    await sleep(500);
    check('during a rewrite Share, the format buttons and the type select are disabled, and nothing is sent', busy.share && busy.fmt && busy.type && (await p.evaluate('__relay.length')) === 0, JSON.stringify(busy));
    await ended('share', 15000);
    modelDelay = 0;
    check('and they are enabled again afterwards', await p.waitFor(`!document.getElementById('shareSend').disabled && [...document.querySelectorAll('#fmtSwitch button')].every((b) => !b.disabled) && !document.getElementById('typeSel').disabled`));
    await p.evaluate(`document.getElementById('shareTo').value = 'a@example.com, notanemail'; document.getElementById('shareSend').click()`);
    await sleep(500);
    const bad = await p.evaluate(`({ n: __relay.length, say: document.getElementById('shareStatus').textContent })`);
    check('a mistyped address is named and nothing is sent', bad.n === 0 && /Check this address: notanemail\./.test(bad.say), JSON.stringify(bad));
    await p.evaluate(`__skip = ['z@example.com']; document.getElementById('shareTo').value = 'z@example.com'; document.getElementById('shareSend').click()`);
    await p.waitFor(`/Not allowed by your script/.test(document.getElementById('shareStatus').textContent)`);
    await p.reload();
    const say = await p.evaluate(`document.getElementById('shareStatus').textContent`);
    check('a share that reached nobody still says so after a reload, and is not "Shared"', /Not allowed by your script/.test(say) && !(await stored('share')).sharedAt, say);
    const pl = await openPage(`chrome-extension://${id}/meetings.html`);
    await pl.waitFor(`/Meeting share/.test(document.body.innerText)`);
    const list = await pl.evaluate(`document.body.innerText`);
    check('and the Meetings page does not show it as "Shared"', /Meeting share/.test(list) && !/\bShared\b/.test(list), list.slice(0, 300));
    p = await openPage(`chrome-extension://${id}/mom.html?id=share`);
    await p.evaluate(`document.getElementById('shareBox').open = true; document.getElementById('shareTo').value = 'a@example.com, notanemail'; document.getElementById('shareSend').click()`);
    await p.evaluate(`document.getElementById('shareTo').value = 'Bob <bob@example.com>; c@example.com'; document.getElementById('shareSend').click()`);
    await p.waitFor(`__relay.length === 1`);
    check('"Name <address>" entries are sent to', (await p.evaluate('__relay[0].to')) === 'bob@example.com,c@example.com' && !!(await p.waitFor(`/Shared with bob/.test(document.getElementById('shareStatus').textContent)`)));
    await p.evaluate(`__relay.length = 0; document.getElementById('shareTo').value = 'Doe, John <john@acme.com>; "Roe, Jane" <jane@acme.com>, Poe, Ann <ann@acme.com>; c@example.com'; document.getElementById('shareSend').click()`);
    const sure = await p.waitFor(`document.querySelector('dialog[open] h2')?.textContent`, 3000);
    if (sure) await p.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Send').click()`);
    await p.waitFor(`__relay.length === 1`, 4000);
    const sentTo = await p.evaluate(`__relay[0]?.to || document.getElementById('shareStatus').textContent`);
    check('"Surname, First <address>" pasted from a mail program is sent to', sentTo === 'john@acme.com,jane@acme.com,ann@acme.com,c@example.com', sentTo);

    // held-back addresses that the script then refuses
    p = await page(meeting('held', { mom: '# M', decided: true, shareHeld: ['a@example.com', 'z@example.com'] }));
    const share = `document.getElementById('shareHeldNow').click(); document.getElementById('shareSend').click(); (async () => { for (let i = 0; i < 30; i++) { const b = [...document.querySelectorAll('dialog[open] button')].find((x) => x.textContent === 'Send'); if (b) return b.click(); await new Promise((r) => setTimeout(r, 100)); } })()`;
    const said = `document.getElementById('shareStatus').textContent`;
    await p.evaluate(`__skip = ['z@example.com']; ${share}`);
    await p.waitFor(`__relay.length === 1 && !document.getElementById('shareSend').hasAttribute('aria-disabled')`);
    const now = await p.evaluate(said);
    check('a refused held address says why right after Share', /Not allowed by your script: z@example\.com/.test(now), now);
    await p.reload();
    const later = await p.evaluate(said);
    check('and after a reload, and stays held', /Not allowed by your script: z@example\.com/.test(later) && JSON.stringify((await stored('held')).shareHeld) === '["z@example.com"]', later);
    await p.evaluate(share);
    await p.waitFor(`/Shared with z@/.test(${said})`);
    const done = await p.evaluate(said);
    check('once the script allows it, nothing stays held', done === 'Shared with z@example.com ✓' && !(await stored('held')).shareHeld.length, done);

    const p2 = await page(meeting('nomom', { decided: true, job: { state: 'failed', error: 'x' } }));
    check('with no minutes Share is disabled', await p2.evaluate(`document.getElementById('shareSend').disabled`));
  }

  // ---- voice names ----
  {
    const voices = [1, 2, 3].map((n) => ({ id: `v${n}`, name: `Unnamed voice ${n}`, auto: true, learnedFrom: ['voices'], windows: [], centroid: '' }));
    await opts.evaluate(`chrome.storage.local.set({ voices: ${JSON.stringify(voices)}, settings: ${JSON.stringify({ ...settings, voiceLearn: true })} })`);
    const p = await page(meeting('voices', { mom: '# M', decided: true }));
    await p.evaluate(`document.getElementById('tabSp').click()`);
    await p.waitFor(`document.querySelectorAll('#nameList input').length === 3`);
    const values = `[...document.querySelectorAll('#nameList input')].map((i) => i.value)`;
    await p.evaluate(`document.querySelectorAll('#nameList input').forEach((i, n) => (i.value = ['Ann', 'Ben', 'Cal'][n])); document.querySelector('#nameList .tinted').click()`);
    await p.waitFor(`document.querySelectorAll('#nameList input').length === 2`);
    check('saving one voice name keeps the names typed for the others', JSON.stringify(await p.evaluate(values)) === '["Ben","Cal"]', JSON.stringify(await p.evaluate(values)));
    await p.evaluate(`document.querySelectorAll('#nameList input')[1].focus()`);
    await opts.evaluate(`chrome.storage.local.set({ settings: ${JSON.stringify({ ...settings, voiceLearn: true, myName: 'Zed' })} })`);
    await sleep(800);
    check('an unrelated settings change keeps them, and the focus', JSON.stringify(await p.evaluate(values)) === '["Ben","Cal"]' && (await p.evaluate(`document.activeElement.value`)) === 'Cal');
    const look = await p.evaluate(`(() => { const b = document.querySelector('#nameList .tinted'); const s = getComputedStyle(b); return { h: b.getBoundingClientRect().height, r: parseFloat(s.borderTopLeftRadius) }; })()`);
    check('"Save name" is a proper button (32 px, pill)', look.h >= 32 && look.r >= 16, JSON.stringify(look));
    await p.shot('voices');
    await opts.evaluate(`chrome.storage.local.set({ voices: [], settings: ${JSON.stringify(settings)} })`);
  }

  // ---- fix a name everywhere ----
  {
    const items = { overview: 'o', summary: [], topics: [], decisions: [{ text: 'Prya owns the depots', at: '' }], risks: [], questions: [], next: [], actions: [{ id: 'a1', text: 'Take the depots live', owner: 'Prya', due: 'Not stated', at: '', quote: '', status: 'open' }, { id: 'a2', text: 'Send notes', owner: 'Prya', due: 'Not stated', at: '', quote: '', status: 'done' }] };
    const m = meeting('fix', { items, decided: true });
    m.mom = renderMinutes(items, { meeting: m, attendees: ['Prya'] });
    const p = await page(m);
    const ticks = `[...document.querySelectorAll('#mom .act-tick, #mom td.act-cell input')].filter((x) => x.matches('input')).map((x) => x.checked)`;
    await p.waitFor(`document.querySelectorAll('#mom td.act-cell input').length === 2`);
    const before = JSON.stringify(await p.evaluate(ticks));
    const fix = async (a, b) => {
      await p.evaluate(`document.getElementById('fixMsg').textContent = ''; document.getElementById('fixWrong').value = '${a}'; document.getElementById('fixRight').value = '${b}'; document.getElementById('fixRemember').checked = false; document.getElementById('fixApply').click()`);
      return p.waitFor(`document.getElementById('fixMsg').textContent`);
    };
    await fix('depots', 'Depotz');
    await fix('Prya', 'Priya');
    await sleep(500);
    const s = await stored('fix');
    check('the tick boxes and their states survive a fix', JSON.stringify(await p.evaluate(ticks)) === before, JSON.stringify(await p.evaluate(ticks)));
    check('actions and decisions are fixed, ids and statuses are not touched', !/Prya|depots/.test(JSON.stringify([s.items, s.mom])) && s.items.actions[0].text === 'Take the Depotz live' && s.items.actions[0].owner === 'Priya' && s.items.actions.map((a) => `${a.id}${a.status}`).join() === 'a1open,a2done', JSON.stringify(s.items));
    const none = await fix('Zebulon', 'Zed');
    check('a word that is not there is reported as not found', none === '"Zebulon" was not found in this meeting.', none);
    const pa = await openPage(`chrome-extension://${id}/actions.html`);
    check('the Actions page shows the right name', !!(await pa.waitFor(`/Priya/.test(document.body.innerText) && !/Prya/.test(document.body.innerText)`)));
  }

  // ---- transcript tip, problems, the read-again dialog ----
  {
    const p = await page(meeting('look', { mom: '# M', decided: true, errors: ['speech service said 500'], gaps: [{ t: 10, dur: 18, voicedSec: 15, chars: 0 }] }));
    await p.evaluate(`document.getElementById('tabTr').click()`);
    await p.waitFor(`!document.getElementById('keepHint').classList.contains('hidden')`);
    await p.evaluate(`document.getElementById('keepHintX').click(); document.querySelector('#transcript .who.pick').click(); document.querySelector('.nm-form input').value = 'Ann'; document.querySelector('.nm-form').requestSubmit()`);
    await sleep(600);
    check('"Dismiss" on the tip stays after a line is named', await p.evaluate(`document.getElementById('keepHint').classList.contains('hidden')`));
    await p.reload();
    check('and the tip is back on the next visit', await p.evaluate(`!document.getElementById('keepHint').classList.contains('hidden')`));
    for (const theme of ['light', 'dark']) {
      await p.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await sleep(300);
      const v = await p.evaluate(`(() => { const e = document.getElementById('errors'); const s = getComputedStyle(e); const probe = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'background: var(--warn-soft)' })); const want = getComputedStyle(probe).backgroundColor; probe.remove(); return { bg: s.backgroundColor, want, pad: parseFloat(s.paddingTop), shown: s.display !== 'none' }; })()`);
      check(`transcription problems are a padded banner (${theme})`, v.shown && v.bg !== 'rgba(0, 0, 0, 0)' && v.pad > 0, JSON.stringify(v));
      await p.shot(`banner-${theme}`);
    }
    const p2 = await page(meeting('clean', { mom: '# M', decided: true }));
    check('with no problems the banner is not displayed', await p2.evaluate(`getComputedStyle(document.getElementById('errors')).display === 'none'`));
  }

  // ---- delete while recording ----
  {
    const p = await page(meeting('rec', { mom: '# M', decided: true }));
    await opts.evaluate(`chrome.storage.session.set({ rec: { recording: true, meetingId: 'rec' } })`);
    await p.evaluate(`document.getElementById('del').click()`);
    const say = await p.waitFor(`document.querySelector('dialog[open] h2')?.textContent`);
    check('the meeting being recorded cannot be deleted', say === 'This meeting is being recorded' && !!(await stored('rec')), String(say));
    await p.evaluate(`document.querySelector('dialog[open] button').click()`);
    await opts.evaluate(`chrome.storage.session.remove('rec')`);
    await p.evaluate(`document.getElementById('del').click()`);
    await p.waitFor(`document.querySelector('dialog[open] h2')?.textContent === 'Delete this meeting?'`);
    await p.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Delete meeting').click()`);
    await sleep(1000);
    check('with no recording, delete works as before', !(await stored('rec')));
  }

  // ---- audio that failed ----
  const addPiece = (key) => opts.evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('debrief', 1); r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'id', autoIncrement: true }).createIndex('meetingId', 'meetingId'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res) => { const t = db.transaction('pending', 'readwrite'); t.objectStore('pending').add({ meetingId: '${key}', t: 90, src: 'others', wav: new Blob([new Uint8Array(32044)], { type: 'audio/wav' }), error: 'Failed to fetch', savedAt: Date.now() }); t.oncomplete = res; });
    db.close();
  })()`);
  {
    sttMode = '401';
    await addPiece('pend');
    const p = await page(meeting('pend', { mom: '# M', decided: true }));
    await sleep(1500);
    const v = await p.evaluate(`({ box: !document.getElementById('pendingBox').classList.contains('hidden'), say: document.getElementById('genStatus').textContent })`);
    check('a retry that fails shows the pending box and does not claim recovery', v.box && !/recovered/i.test(v.say), JSON.stringify(v));
    sttMode = 'ok';
    await p.reload();
    check('a retry that works says so and hides the box', !!(await p.waitFor(`/Missing audio was recovered/.test(document.getElementById('genStatus').textContent) && document.getElementById('pendingBox').classList.contains('hidden')`)));
  }
  {
    sttMode = 'hang';
    await addPiece('stop');
    const p = await page(meeting('stop', { job: { state: 'failed', error: 'x' }, decided: true }));
    await p.evaluate(`document.getElementById('failRetry').click()`);
    check('while failed audio is transcribed the status says so', !!(await p.waitFor(`/Transcribing the audio/.test(document.getElementById('genStatus').textContent)`, 6000)), await p.evaluate(`document.getElementById('genStatus').textContent`));
    const t0 = Date.now();
    await p.evaluate(`document.getElementById('abort').click()`);
    const m = await ended('stop', 6000);
    check('Stop ends it in under 2 s', m.job?.state === 'failed' && m.job.aborted && Date.now() - t0 < 2000, `${m.job?.state} after ${Date.now() - t0} ms`);
    sttMode = 'ok';
  }

  // ---- the page follows a job that ends while it is open ----
  {
    const p = await page(meeting('open', { endedAt: null, decided: true }));
    const meta = `document.getElementById('meta').textContent`;
    check('an open page of a meeting being recorded says "in progress"', !!(await p.waitFor(`/in progress/.test(${meta})`)), await p.evaluate(meta));
    await p.evaluate(`{ const t = document.getElementById('title'); t.focus(); t.value = 'Half typed ti'; }`);
    await opts.evaluate(`(async () => { const k = 'meeting:open'; const m = (await chrome.storage.local.get(k))[k]; await chrome.storage.local.set({ [k]: { ...m, endedAt: m.startedAt + 600000 } }); await chrome.runtime.sendMessage({ target: 'bg', type: 'job-run', id: 'open' }); })()`);
    const m = await ended('open', 25000);
    await p.waitFor(`/^Done/.test(document.getElementById('genStatus').textContent)`);
    const v = await p.evaluate(`({ meta: ${meta}, title: document.getElementById('title').value })`);
    check('when the minutes are written the header shows the duration, without a reload', m.job?.state === 'done' && /10 min/.test(v.meta) && !/in progress/.test(v.meta), JSON.stringify(v));
    check('a title being typed when the job ends is kept', v.title === 'Half typed ti', v.title);
  }

  // ---- audio still waiting when the job ends ----
  {
    const box = `!document.getElementById('pendingBox').classList.contains('hidden')`;
    sttMode = '401';
    await addPiece('wait1');
    const p = await page(meeting('wait1', { segments: [], decided: true }));
    const m = await ended('wait1', 25000);
    check('a job that could not transcribe anything shows the retry box', m.job?.state === 'failed' && !!(await p.waitFor(box)), m.job?.state);
    await p.reload();
    check('and it is there after a reload, with the red box naming the error', !!(await p.waitFor(`${box} && /401/.test(document.getElementById('failText').textContent)`)));
    sttMode = 'ok';
    await p.evaluate(`document.getElementById('retry').click()`);
    await p.waitFor(`/Press Write minutes/.test(document.getElementById('genStatus').textContent)`);
    const v = await p.evaluate(`({ say: document.getElementById('genStatus').textContent, box: ${box}, fail: !document.getElementById('failBox').classList.contains('hidden') })`);
    check('a retry then stores the line, clears the red box and says to press Write minutes', (await p.evaluate(`document.body.textContent.includes('Recovered words.')`)) && v.say === 'Transcript recovered. Press Write minutes.' && !v.box && !v.fail, JSON.stringify(v));

    sttMode = '401';
    await addPiece('wait2');
    const p2 = await page(meeting('wait2', { decided: true }));
    const m2 = await ended('wait2', 25000);
    check('minutes written with a piece missing show the retry box without a reload', m2.job?.state === 'done' && !!(await p2.waitFor(box)), m2.job?.state);
    sttMode = 'ok';
    await p2.evaluate(`document.getElementById('retry').click()`);
    check('and a successful retry hides it', !!(await p2.waitFor(`document.getElementById('pendingBox').classList.contains('hidden') && /Press Rewrite minutes/.test(document.getElementById('genStatus').textContent)`)));
  }

  // ---- nobody spoke ----
  {
    await opts.evaluate(`(async () => { const all = await chrome.storage.local.get(null); await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('meeting'))); })()`);
    await put(meeting('silent', { segments: [] }));
    await opts.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'job-run', id: 'silent' })`);
    const m = await ended('silent', 15000);
    const p = await openPage(`chrome-extension://${id}/meetings.html`);
    await p.waitFor(`/No speech heard/.test(document.body.innerText)`);
    const v = await p.evaluate(`({ text: document.body.innerText, n: document.getElementById('todoN').textContent.trim() })`);
    check('a meeting where nobody spoke reads "No speech heard" and does not need you', m.job?.empty && /No speech heard/.test(v.text) && !/Minutes failed/.test(v.text) && (v.n === '' || v.n === '0'), `todo=${v.n}`);
  }
  check('no page threw', !problems.length, problems.join(' | ').slice(0, 300));
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  proc.kill();
  server.close();
  server.closeAllConnections?.();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
