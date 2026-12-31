// Real Chrome: record mode with no key. The popup offers Start, a kept recording plays and downloads as MP3, nothing is requested online.
// Usage: node test/chrome-record-mode.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-recmode-'));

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

const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
  await opts.evaluate(`chrome.storage.local.set({ settings: { appMode: 'record' }, 'meeting:r1': { id: 'r1', recordOnly: true, title: 'Standup', startedAt: Date.now() - 60000, endedAt: Date.now() - 57000, segments: [], errors: [], mom: '' }, meetingIds: ['r1'] })`);
  // three seconds of tone, kept the way the recorder keeps it
  await opts.evaluate(`(async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    osc.connect(dest);
    osc.start();
    const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    await new Promise((r) => setTimeout(r, 3000));
    rec.stop();
    await done;
    const blob = new Blob(parts, { type: 'audio/webm' });
    await new Promise((ok, fail) => {
      const open = indexedDB.open('debrief-audio', 1);
      open.onupgradeneeded = () => { const s = open.result.createObjectStore('seg', { keyPath: ['meetingId', 'seq'] }); s.createIndex('meetingId', 'meetingId'); s.createIndex('savedAt', 'savedAt'); };
      open.onsuccess = () => { const tx = open.result.transaction('seg', 'readwrite'); tx.objectStore('seg').put({ meetingId: 'r1', seq: 0, take: 1, t0: 0, dur: 3, wall: 3, blob, savedAt: Date.now() }); tx.oncomplete = ok; tx.onerror = () => fail(tx.error); };
      open.onerror = () => fail(open.error);
    });
  })()`);
  // every request a page makes that leaves the extension is noted
  const watch = `chrome.tabs.query = async () => [{ id: 1, url: 'https://meet.google.com/abc-defg-hij' }]; window.__out = []; const f = window.fetch; window.fetch = (u, o) => { if (/^https?:/.test(String(u.url || u))) window.__out.push(String(u.url || u)); return f(u, o); };`;
  const pop = await openPage(`chrome-extension://${id}/popup.html`, 2500, watch);
  const p = await pop.evaluate(`({ setup: document.getElementById('setup').classList.contains('hidden'), start: !document.getElementById('start').disabled, keep: document.getElementById('keepRow').classList.contains('hidden'), chip: document.getElementById('modeChip').textContent, out: window.__out })`);
  check('record mode with no key: Start is enabled and nothing asks for a key', p.setup && p.start && p.keep && p.chip === 'Just the recording', JSON.stringify(p));
  const job = await opts.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'job-run', id: 'r1', force: true })`);
  check('minutes are refused for a recording-only meeting', job?.ok === false, JSON.stringify(job));
  const mom = await openPage(`chrome-extension://${id}/mom.html?id=r1`, 4000, watch);
  const m = await mom.evaluate(`(async () => { const a = document.getElementById('recDownload'); const bytes = a && !a.hidden ? (await (await fetch(a.href)).arrayBuffer()).byteLength : 0; return { bytes, name: a?.download, audio: !document.getElementById('recPlayer').hidden, out: window.__out }; })()`);
  check('the meeting page plays it and offers an MP3', m.audio && m.bytes > 1000 && /\.mp3$/.test(m.name), JSON.stringify(m));
  check('nothing was sent online', sttCalls === 0 && !p.out.length && !m.out.length, JSON.stringify([p.out, m.out]));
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
