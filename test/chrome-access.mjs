// Real Chrome: chrome.storage.local (API keys live there) is closed to content scripts, and everything that needs it still works.
// The worker sets storage.local.setAccessLevel('TRUSTED_CONTEXTS') at start. A fake Meet page (served through request interception)
// gets the real content script (pill.js); we then check: the worker, an extension page and the offscreen document read storage; a
// script in the content-script world cannot; the pill still works through messages (pill-state answers).
// Usage: npm run build && node test/chrome-access.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-access-'));
const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let hook = null;
let nextId = 1;
const pending = new Map();
let buf = '';
inp.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.method && hook) hook(msg);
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
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failed = true;
};
async function attach(targetId) {
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { sessionId, evaluate };
}

const MEET = 'https://meet.google.com/abc-defg-hij';
const html = `<!doctype html><html><body><h1>Fake Meet</h1><button aria-label="Turn off microphone (ctrl + d)" data-is-muted="false">Mic</button><button aria-label="Leave call">Leave</button></body></html>`;

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1200);
  const { targetInfos } = await send('Target.getTargets');
  const swInfo = targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
  check('service worker running', !!swInfo);
  const sw = await attach(swInfo.targetId);

  const page = await send('Target.createTarget', { url: `chrome-extension://${id}/popup.html` });
  const ext = await attach(page.targetId);
  await sleep(800);
  await ext.evaluate(`chrome.storage.local.set({ secretProbe: 'ok', schema: 2, settings: { geminiKey: 'SECRET-KEY', sttProvider: 'gemini', llmProvider: 'gemini', pillOnPage: true } })`);
  check('an extension page reads storage.local', (await ext.evaluate(`chrome.storage.local.get('secretProbe').then((r) => r.secretProbe)`)) === 'ok');
  check('the service worker reads storage.local', (await sw.evaluate(`chrome.storage.local.get('secretProbe').then((r) => r.secretProbe)`)) === 'ok');
  check('the service worker can answer a page with the settings it needs (pill-state)', (await ext.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'pill-state' }).then((r) => !!r?.ok && typeof r.follow === 'boolean')`)) === true);

  // the offscreen document has no chrome.storage at all: it reads settings through the worker
  await sw.evaluate(`chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'access-level probe' }).catch(() => {})`);
  await sleep(800);
  const { targetInfos: after } = await send('Target.getTargets');
  const off = after.find((t) => /offscreen\.html/.test(t.url) && t.type !== 'service_worker' && t.targetId !== page.targetId);
  if (off) {
    const o = await attach(off.targetId);
    check('the offscreen document (no storage API of its own) still gets its settings through the worker', (await o.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'store', op: 'settings' }).then((r) => !!r?.ok && r.value?.geminiKey === 'SECRET-KEY')`)) === true);
  } else check('the offscreen document is found', false, JSON.stringify(after.map((t) => [t.type, t.url.slice(0, 60)])));

  // the fake Meet page with the real content script
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://meet.google.com/*' }] }, sessionId);
  hook = (m) => {
    if (m.method === 'Fetch.requestPaused' && m.sessionId === sessionId) send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from(html).toString('base64') }, sessionId);
  };
  await send('Page.navigate', { url: MEET }, sessionId);
  await sleep(3000);
  const tabId = await ext.evaluate(`chrome.tabs.query({ url: 'https://meet.google.com/*' }).then((t) => t[0]?.id)`);
  check('the Meet tab was found', Number.isInteger(tabId), String(tabId));
  const inContentWorld = (fn) => ext.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: ${fn} }).then((x) => x[0].result)`);
  const read = await inContentWorld(`async () => { try { const r = await chrome.storage.local.get('secretProbe'); return { got: JSON.stringify(r) }; } catch (e) { return { error: String(e.message || e) }; } }`);
  check('a script in the content-script world cannot read storage.local', !!read.error || read.got === '{}', JSON.stringify(read));
  const via = await inContentWorld(`() => chrome.runtime.sendMessage({ target: 'bg', type: 'pill-state' }).then((r) => ({ ok: !!r?.ok, hasKey: JSON.stringify(r).includes('SECRET-KEY') }))`);
  check('the pill still gets its state through the worker, and no key is in it', via.ok === true && via.hasKey === false, JSON.stringify(via));
  const pill = await inContentWorld(`() => !!document.querySelector('[data-debrief]')`);
  check('the pill content script is running on the page', pill === true);
} catch (e) {
  console.log('FAIL', e.stack || e);
  failed = true;
} finally {
  proc.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
process.exit(failed ? 1 : 0);
