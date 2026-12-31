// The MP3 download in real Chrome: tones recorded by a real MediaRecorder, stored as the recorder stores them, downloaded from the
// minutes page and decoded again. Also the popup's Keep the recording switch. Needs a build.
// Usage: CHROME=/path/to/chrome node test/chrome-mp3.mjs   (LONG=1 also times a one-hour recording; it records 30 s first)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-mp3-'));
const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let id = 1;
let buf = '';
const waiting = new Map();
proc.stdio[4].on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m.result ?? m.error); }
});
const send = (method, params = {}, sessionId) => new Promise((r) => { waiting.set(id, r); proc.stdio[3].write(`${JSON.stringify({ id: id++, method, params, sessionId })}\0`); });
const ext = (await send('Extensions.loadUnpacked', { path: path.resolve('extension') })).id;
await sleep(800);
async function open(page, width = 1280) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, s);
  await send('Page.navigate', { url: `chrome-extension://${ext}/${page}` }, s);
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  await sleep(1300);
  return { ev, close: () => send('Target.closeTarget', { targetId }) };
}


const now = Date.now();
const mtg = (id, title) => ({ id, title, startedAt: now - 36e5, endedAt: now, segments: [{ t: 1, src: 'me', text: 'hello' }], errors: [], url: 'https://meet.google.com/a', mom: '' });
const seconds = process.env.LONG ? 30 : 2;
const setup = await open('options.html');
await setup.ev(`chrome.storage.local.set(${JSON.stringify({ 'meeting:m1': mtg('m1', 'Kept'), 'meeting:m2': mtg('m2', 'Not kept'), 'meeting:m3': mtg('m3', 'Long'), meetingIds: ['m1', 'm2', 'm3'] })})`);
const made = await setup.ev(`(async () => {
  const clip = async (freq, sec) => {
    const ac = new AudioContext(); const o = ac.createOscillator(); o.frequency.value = freq; const d = ac.createMediaStreamDestination(); o.connect(d); o.start();
    const rec = new MediaRecorder(d.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 24000 }); const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
    const end = new Promise((r) => (rec.onstop = r)); rec.start(); await new Promise((r) => setTimeout(r, sec * 1000)); rec.stop(); await end; ac.close();
    return new Blob(chunks, { type: 'audio/webm' });
  };
  await clip(300, 0.5); // the first recorder of a fresh page sometimes yields only a header
  const db = await new Promise((res, rej) => { const r = indexedDB.open('debrief-audio', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('seg', { keyPath: ['meetingId', 'seq'] }); s.createIndex('meetingId', 'meetingId'); s.createIndex('savedAt', 'savedAt'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const put = (s) => new Promise((res, rej) => { const t = db.transaction('seg', 'readwrite'); t.objectStore('seg').put({ savedAt: Date.now(), ...s }); t.oncomplete = res; t.onerror = () => rej(t.error); });
  await put({ meetingId: 'm1', seq: 0, t0: 0, dur: 2, blob: await clip(400, 2) });
  await put({ meetingId: 'm1', seq: 1, t0: 5, dur: 2, blob: await clip(900, 2) }); // after a 3 s pause
  if (${seconds} > 2) { const b = await clip(500, 30); for (let i = 0; i < 120; i++) await put({ meetingId: 'm3', seq: i, t0: i * 30, dur: 30, blob: b }); }
  db.close(); return 'ok';
})()`);
check('test recordings were made', made === 'ok', made);

const catchFile = `(() => { const mk = URL.createObjectURL.bind(URL); const m = new Map(); window.__f = []; URL.createObjectURL = (b) => { const u = mk(b); m.set(u, b); return u; }; HTMLAnchorElement.prototype.click = function () { window.__f.push({ name: this.download, blob: m.get(this.href) }); }; })()`;
const until = async (p, e, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) if (await p.ev(e)) return true; return false; };
const m1 = await open('mom.html?id=m1');
await m1.ev(catchFile);
check('Recording is in the Export menu, minutes or not', await m1.ev(`(() => { document.getElementById('exportMenu').open = true; const b = document.getElementById('dlMp3'); return b.getBoundingClientRect().height > 0 && !b.disabled; })()`));
await m1.ev(`document.getElementById('dlMp3').click()`);
await until(m1, `window.__f.length > 0`);
const got = await m1.ev(`(async () => {
  const f = window.__f[0]; if (!f) return { status: document.getElementById('mp3Status').textContent };
  const b = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await f.blob.arrayBuffer()); const x = b.getChannelData(0);
  const at = (t) => { let z = 0, p = 0; const a = t * 24000; for (let i = a; i < a + 24000; i++) { if (x[i] < 0 && x[i + 1] >= 0) z++; p = Math.max(p, Math.abs(x[i])); } return { hz: z, peak: p }; };
  return { name: f.name, type: f.blob.type, sec: b.duration, a: at(0.5), gap: at(3), b: at(5.5), status: document.getElementById('mp3Status').textContent };
})()`);
check('the file is a playable MP3 named after the meeting', /^Recording Kept \d{4}-\d\d-\d\d\.mp3$/.test(got.name) && got.type === 'audio/mpeg' && Math.abs(got.sec - 7) < 0.5, got);
check('the right sound is at the right time and the pause is silent', Math.abs(got.a?.hz - 400) < 8 && Math.abs(got.b?.hz - 900) < 12 && got.a.peak > 0.2 && got.gap.peak < 0.01, got);
check('the page says it is done', got.status === 'MP3 downloaded.', got.status);
await m1.close();

const m2 = await open('mom.html?id=m2');
await m2.ev(catchFile);
await m2.ev(`document.getElementById('dlMp3').click()`);
check('without a recording it says why and offers to keep the next ones', await until(m2, `/No recording was kept/.test(document.body.innerText) && [...document.querySelectorAll('button')].some((b) => b.textContent === 'Keep recordings from now on')`, 4000));
await m2.ev(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Keep recordings from now on').click()`);
await sleep(500);
const keep = () => setup.ev(`chrome.storage.local.get('settings').then((x) => x.settings?.keepAudio)`);
check('that turns the setting on and downloads nothing', (await keep()) === true && (await m2.ev(`window.__f.length`)) === 0, await keep());
await m2.close();

const pop = await open('popup.html', 380);
check('the popup switch shows the setting', (await pop.ev(`document.getElementById('keepToggle').getAttribute('aria-checked')`)) === 'true');
await pop.ev(`document.getElementById('keepToggle').onclick()`);
await sleep(300);
check('and changes it', (await keep()) === false && (await pop.ev(`document.getElementById('keepToggle').getAttribute('aria-checked')`)) === 'false', await keep());

if (process.env.LONG) {
  const m3 = await open('mom.html?id=m3');
  await m3.ev(catchFile);
  const t = Date.now();
  await m3.ev(`document.getElementById('dlMp3').click()`);
  const ok = await until(m3, `window.__f.length > 0`, 120000);
  check('a one-hour recording is made', ok, await m3.ev(`document.getElementById('mp3Status').textContent`));
  console.log(`     one hour: ${((Date.now() - t) / 1000).toFixed(1)} s, ${((await m3.ev(`window.__f[0]?.blob.size`)) / 1e6).toFixed(1)} MB`);
}

await send('Browser.close');
await Promise.race([new Promise((x) => proc.on('exit', x)), sleep(3000)]);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
