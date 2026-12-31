// Real Chrome: the minutes page must not fetch the 26 MB speaker model (models/*.onnx) just by opening a meeting.
// Usage: node test/chrome-lazymodel.mjs   Env: CHROME (browser path), VOICE=1 to seed a voice piece too
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-lazy-'));
const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
const requests = [];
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
    } else if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};
async function open(url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Network.enable', {}, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(4000);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { evaluate, close: () => send('Target.closeTarget', { targetId }) };
}

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  const opts = await open(`chrome-extension://${id}/options.html`);
  const now = Date.now();
  const m = { id: 'lz1', title: 'Plain meeting', startedAt: now - 3600000, endedAt: now - 1000, errors: [], emailedAt: 0, segments: [{ t: 1, src: 'others', text: 'Hello there.' }], mom: '# Plain meeting\n\nNothing special.', format: 'standard', ...(process.env.VOICE ? { voiceSegs: [{ t0: 1, t1: 2, e: [0.1, 0.2] }] } : {}) };
  await opts.evaluate(`chrome.storage.local.set({ settings: { voiceOn: true, voiceLearn: true, calendarLookup: false, emailAuto: false }, meetingIds: ['lz1'], 'meeting:lz1': ${JSON.stringify(m)} })`);
  await opts.close();
  requests.length = 0;
  const mom = await open(`chrome-extension://${id}/mom.html?id=lz1`);
  const rendered = await mom.evaluate(`document.getElementById('mom')?.textContent.includes('Nothing special')`);
  check('the minutes page rendered the seeded meeting', rendered === true);
  const onnx = requests.filter((u) => /\.onnx(\?|$)/.test(u));
  check('opening a meeting without voice pieces requests no .onnx model', onnx.length === 0, onnx.join(', '));
  await mom.close();
} catch (e) {
  console.log(`FAIL ${e.message}`);
  failed = true;
}
proc.kill();
await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
