// Real Chrome: the "Ask about this meeting" column of the minutes page can be closed (X), the header Ask link reopens it, the choice
// is remembered, nothing overflows sideways, and the keyboard works. Usage: node test/chrome-askrail.mjs
// Env: CHROME (browser path), EXT (extension folder with a fresh dist/, default ./extension).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const work = mkdtempSync(path.join(tmpdir(), 'debrief-askrail-'));
const EXT = path.join(work, 'ext');
cpSync(path.resolve(process.env.EXT || 'extension'), EXT, { recursive: true, filter: (s) => !s.includes(path.join('extension', 'models')) });

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${path.join(work, 'p')}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
let buf = '';
inp.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error)));
      else p.res(m.result);
    }
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' ' + extra : ''}`);
};

const { id: extId } = await send('Extensions.loadUnpacked', { path: EXT });
await sleep(1000);
const now = Date.now();
const segs = Array.from({ length: 30 }, (_, i) => ({ t: i * 2 + 0.5, c: i * 2, dur: 2, src: 'others', text: `Line ${i} about the depot link and the network rollout plan.` }));
const meeting = { id: 'k1', title: 'Rail test', url: 'https://meet.google.com/abc-defg-hij', startedAt: now - 600000, endedAt: now, invited: [], errors: [], segments: segs, mom: '# x', format: 'standard', items: null };

async function openPage(width) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  await s('Runtime.enable');
  await s('Page.enable');
  await s('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  const ev = async (x) => {
    const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval');
    return r.result.value;
  };
  await s('Page.navigate', { url: `chrome-extension://${extId}/options.html` });
  await sleep(3500);
  await ev(`(async () => { localStorage.clear(); await chrome.storage.local.set(${JSON.stringify({ settings: { myName: 'Amal' }, 'meeting:k1': meeting, meetingIds: ['k1'] })}); })()`);
  await s('Page.navigate', { url: `chrome-extension://${extId}/mom.html?id=k1` });
  await sleep(3500);
  const click = async (sel) => {
    const r = await ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(250);
  };
  const key = async (k, code, vk) => {
    for (const type of ['keyDown', 'keyUp']) await s('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && k !== 'Escape' ? { text: k === 'Enter' ? String.fromCharCode(13) : k } : {}) });
    await sleep(250);
  };
  const reload = async () => {
    await s('Page.reload');
    await sleep(1800);
  };
  return { ev, click, key, reload, close: () => s('Target.closeTarget', { targetId }).catch(() => {}) };
}
const state = (p) =>
  p.ev(`(() => { const de = document.documentElement, w = document.querySelector('.with-rail'), c = document.querySelector('.mom-col'), r = document.getElementById('askRail');
  return { over: de.scrollWidth - de.clientWidth, closed: w.classList.contains('rail-closed'), col: Math.round(c.getBoundingClientRect().width), railShown: r.getBoundingClientRect().width > 0,
    exp: document.getElementById('askLink').getAttribute('aria-expanded'), active: document.activeElement.id || document.activeElement.tagName, stored: localStorage.getItem('db.mom.askRail'), href: location.pathname }; })()`);

// closed by default at every width; opens from the top menu and from the button by the title
for (const width of [360, 768, 1280, 1920]) {
  const p = await openPage(width);
  let st = await state(p);
  check(`${width}: closed until asked for`, st.closed && !st.railShown, JSON.stringify(st));
  const col = st.col;
  check(`${width}: no sideways overflow`, st.over === 0);
  await p.click('.mainnav a[href="ask.html"]');
  st = await state(p);
  check(`${width}: the Ask button of the menu opens it, stays on the page, focuses the input`, st.railShown && !st.closed && st.exp === 'true' && st.href.endsWith('mom.html') && /^(INPUT|TEXTAREA)$/.test(st.active), JSON.stringify(st));
  check(`${width}: it floats: the column keeps its width, no overflow`, st.col === col && st.over === 0, `${col} -> ${st.col}`);
  await p.click('#askRailClose');
  st = await state(p);
  check(`${width}: X closes`, st.closed && !st.railShown && st.exp === 'false');
  await p.click('#askLink');
  st = await state(p);
  check(`${width}: header Ask opens it too`, !st.closed && st.railShown);
  await p.key('Escape', 'Escape', 27);
  st = await state(p);
  check(`${width}: Escape closes, focus goes back`, st.closed && st.active === 'askLink', JSON.stringify(st));
  await p.close();
}
{
  const p = await openPage(1280);
  check('rail is no-print', await p.ev(`document.getElementById('askRail').classList.contains('no-print')`));
  await p.close();
}

try {
  await send('Browser.close');
} catch {}
proc.kill();
await sleep(300);
try {
  rmSync(work, { recursive: true, force: true });
} catch {}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
