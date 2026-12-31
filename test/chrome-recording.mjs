// Real Chrome: recording's own dead ends. A meeting whose audio never reached the speech service can be transcribed from the
// minutes page with "Try again"; the popup's room warning, first-piece hint, shortcut hint and warning close buttons.
// Usage: node test/chrome-recording.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-rec-'));

let sttCalls = 0;
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  req.resume();
  req.on('end', () => {
    if (/transcriptions/.test(req.url)) {
      sttCalls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ text: 'We agreed to ship on Friday.' }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '## Summary\nShip on Friday.' } }] })}\n\ndata: [DONE]\n\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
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
    }
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function openPage(url, wait = 1500, prelude = '') {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  if (prelude) await send('Page.addScriptToEvaluateOnNewDocument', { source: prelude }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(wait);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { targetId, sessionId, evaluate };
}
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  const opts = await openPage(`chrome-extension://${id}/options.html`);
  const base = `http://127.0.0.1:${PORT}/v1`;
  await opts.evaluate(`(async () => {
    await chrome.storage.local.set({
      settings: { sttProvider: 'openai', sttBase: '${base}', sttModel: 'w', llmProvider: 'openai', askBeforeWrite: false, oaBase: '${base}', oaModel: 'fake', minutesFormat: 'standard', minutesMode: 'quick', minutesEngine: 'classic', calendarLookup: false, emailAuto: false },
      'meeting:off1': { id: 'off1', title: 'Offline', startedAt: Date.now() - 600000, endedAt: Date.now() - 500000, segments: [], errors: [], mom: '', job: { state: 'failed', error: 'The audio could not be transcribed yet (Failed to fetch).', beat: 1 } },
      meetingIds: ['off1'],
    });
    await new Promise((done, fail) => {
      const open = indexedDB.open('debrief');
      open.onsuccess = () => {
        const tx = open.result.transaction('pending', 'readwrite');
        tx.objectStore('pending').add({ meetingId: 'off1', src: 'others', t: 0, wav: new Blob([new Uint8Array(44 + 32000)]), error: 'Failed to fetch', savedAt: Date.now() });
        tx.oncomplete = done;
        tx.onerror = () => fail(tx.error);
      };
      open.onerror = () => fail(open.error);
    });
  })()`);
  const mom = await openPage(`chrome-extension://${id}/mom.html?id=off1`);
  const fail = await mom.evaluate(`[document.getElementById('failBox').classList.contains('hidden'), document.getElementById('failText').textContent]`);
  check('the failed meeting shows why, and does not claim a transcript is safe', fail[0] === false && /could not be transcribed/.test(fail[1]) && !/transcript is safe/.test(fail[1]), JSON.stringify(fail));
  await mom.evaluate(`document.getElementById('failRetry').click()`);
  let m;
  for (let i = 0; i < 30; i++) {
    m = await mom.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'store', op: 'getMeeting', id: 'off1' }).then((r) => r.value)`);
    if (m?.job?.state === 'done') break;
    await sleep(500);
  }
  await sleep(1000);
  check('"Try again" transcribes the kept audio and writes the minutes', sttCalls === 1 && m?.job?.state === 'done' && /Ship on Friday/.test(m.mom), JSON.stringify({ sttCalls, job: m?.job }));
  check('the minutes and the recovered line are on the page without a reload', await mom.evaluate(`/Ship on Friday/.test(document.getElementById('mom').textContent) && /We agreed to ship on Friday/.test(document.body.textContent)`));

  // ---- popup ----
  const usage = `{ [new Date(Date.now()).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })]: { 'gemini|gemini-3.8-flash|stt': { req: 19 } } }`;
  await opts.evaluate(`chrome.storage.session.set({ rec: { recording: true, meetingId: 'off1', tabId: 1, startedAt: Date.now() - 5000, room: true, mic: false, micOn: false, micError: 'x' } })`);
  await opts.evaluate(`chrome.storage.local.set({ 'meeting:off1': { id: 'off1', title: 'Offline', startedAt: Date.now() - 5000, segments: [], errors: [] } })`);
  const pop = await openPage(`chrome-extension://${id}/popup.html`, 2500);
  const warn = await pop.evaluate(`document.getElementById('micWarn').textContent`);
  check('a room without the microphone says nothing is being recorded', warn.startsWith('Nothing is being recorded'), warn);
  const first = await pop.evaluate(`document.getElementById('segInfo').textContent`);
  check('the first-piece time fits a service that cuts at 28 s', first.includes('after about 28 seconds.'), first);
  await opts.evaluate(`chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, sttProvider: 'gemini', geminiKey: 'k', sttGeminiChunk: 'long', sttGeminiModel: 'gemini-3.8-flash' } }))`);
  const long = await openPage(`chrome-extension://${id}/popup.html`, 2500);
  const longText = await long.evaluate(`document.getElementById('segInfo').textContent`);
  check('and "fewer requests" says 4 minutes', longText.includes('after about 4 minutes.'), longText);

  await opts.evaluate(`chrome.storage.session.set({ rec: { recording: false } })`);
  for (const [name, mic] of [['a set mic shortcut', '⌥⇧K'], ['no mic shortcut', '']]) {
    const stub = `chrome.commands.getAll = async () => [{ name: 'toggle-recording', shortcut: '⌥⇧M' }, { name: 'toggle-mic', shortcut: '${mic}' }];`;
    const p = await openPage(`chrome-extension://${id}/popup.html`, 2000, stub);
    const hint = await p.evaluate(`document.getElementById('start').title`);
    check(`the shortcut hint shows ${name}`, hint.includes('⌥⇧M') && (mic ? hint.includes('⌥⇧K mutes your mic') : !/mic/.test(hint)), hint);
  }

  // both allowance warnings and their close buttons
  await opts.evaluate(`chrome.storage.local.set({ usage: ${usage}, learnedLimits: {}, limitsFixed: true })`);
  await opts.evaluate(`chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, usageLimits: 'gemini-3.8-flash=20' } }))`);
  const w = await openPage(`chrome-extension://${id}/popup.html`, 2500);
  for (const [box, key] of [['usageWarn', 'usageWarnHiddenDay'], ['quotaWarn', 'quotaWarnHidden']]) {
    const x = await w.evaluate(`(async () => { const b = document.getElementById('${box}X'); const shown = !document.getElementById('${box}').classList.contains('hidden'); const r = b.getBoundingClientRect(); const shadow = getComputedStyle(b).boxShadow; b.click(); await new Promise((r) => setTimeout(r, 200)); return { shown, w: r.width, h: r.height, shadow, hidden: document.getElementById('${box}').classList.contains('hidden'), saved: !!(await chrome.storage.local.get('${key}'))['${key}'] }; })()`);
    check(`${box}: a 32 px close button with no shadow that hides the warning`, x.shown && x.w === 32 && x.h === 32 && x.shadow === 'none' && x.hidden && x.saved, JSON.stringify(x));
  }
} catch (e) {
  console.log('FAIL', e.stack);
  failed = true;
} finally {
  proc.kill();
  server.close();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
  process.exit(failed ? 1 : 0);
}
