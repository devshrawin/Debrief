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

const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${path.join(work, 'p')}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
  await sleep(900);
  await ev(`(async () => { localStorage.clear(); await chrome.storage.local.set(${JSON.stringify({ settings: { myName: 'Amal' }, 'meeting:k1': meeting, meetingIds: ['k1'] })}); })()`);
  await s('Page.navigate', { url: `chrome-extension://${extId}/mom.html?id=k1` });
  await sleep(1800);
  const click = async (sel) => {
    const r = await ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(250);
  };
  const key = async (k, code, vk) => {
    for (const type of ['keyDown', 'keyUp']) await s('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' ? { text: k === 'Enter' ? String.fromCharCode(13) : k } : {}) });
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

// default state by viewport, no overflow either way
for (const width of [360, 768, 1280, 1920]) {
  const p = await openPage(width);
  const wide = width >= 1040;
  let st = await state(p);
  check(`${width}: default ${wide ? 'open' : 'closed'}`, st.closed === !wide && st.railShown === wide, JSON.stringify(st));
  check(`${width}: no sideways overflow`, st.over === 0);
  if (!wide) await p.click('#askLink');
  st = await state(p);
  check(`${width}: open state shows the rail`, st.railShown && !st.closed && st.exp === 'true' && st.href.endsWith('mom.html'));
  const colOpen = st.col;
  check(`${width}: no overflow when open`, st.over === 0);
  await p.click('#askRailClose');
  st = await state(p);
  check(`${width}: X closes, focus goes to Ask link`, st.closed && !st.railShown && st.active === 'askLink' && st.stored === 'closed' && st.exp === 'false');
  check(`${width}: no overflow when closed`, st.over === 0);
  if (wide) check(`${width}: column widens when closed`, st.col > colOpen + 200, `${colOpen} -> ${st.col}`);
  else check(`${width}: column still fits`, st.col <= width);
  await p.click('#askLink');
  st = await state(p);
  check(`${width}: header Ask reopens, stays on page, focuses input`, !st.closed && st.railShown && st.href.endsWith('mom.html') && /^(INPUT|TEXTAREA)$/.test(st.active), JSON.stringify(st));
  await p.close();
}

// persistence and keyboard at 1280
{
  const p = await openPage(1280);
  await p.click('#askRailClose');
  await p.reload();
  let st = await state(p);
  check('closed choice survives a reload', st.closed && !st.railShown, JSON.stringify(st));
  await p.click('#askLink');
  await p.reload();
  st = await state(p);
  check('open choice survives a reload', !st.closed && st.railShown, JSON.stringify(st));
  for (const [k, code, vk, label] of [['Enter', 'Enter', 13, 'Enter'], [' ', 'Space', 32, 'Space']]) {
    await p.ev(`(() => { const w = document.querySelector('.with-rail'); if (w.classList.contains('rail-closed')) document.getElementById('askLink').click(); document.getElementById('askRailClose').focus(); })()`);
    await sleep(200);
    const reach = await p.ev('document.activeElement.id');
    await p.key(k, code, vk);
    st = await state(p);
    check(`keyboard: X focusable, ${label} closes and focus returns to Ask link`, reach === 'askRailClose' && st.closed && st.active === 'askLink', JSON.stringify(st));
  }
  check('X is in the tab order', await p.ev(`(() => { const x = document.getElementById('askRailClose'); return x.tabIndex === 0 && !x.disabled; })()`));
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
