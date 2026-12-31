// Real Chrome: the page-size scale (compat.css body.ui-scale) follows the physical screen, not the viewport, and the Appearance
// "Page size" choice overrides it; the settings rail scrolls with a visible thin bar; settings search finds aliases, jumps to the
// page and says "No matches"; live.html keeps its fixed "New lines" button and sticky rail right under zoom.
// Usage: node test/chrome-uiscale.mjs   (SHOTS=<dir> also writes screenshots at 1280, 1920 and 2560)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const work = mkdtempSync(path.join(tmpdir(), 'debrief-uiscale-'));
const EXT = path.join(work, 'ext');
cpSync(path.resolve('extension'), EXT, { recursive: true, filter: (s) => !s.includes(path.join('extension', 'models')) });
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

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

// width x height is the window; screen is the physical screen in CSS px (what screen.width reports); dpr is the page ratio
// (0.8 = the browser zoomed out to 80%: the same window then spans 1.25x the CSS pixels).
async function openPage(pageName, { width, height = 900, screen = width, dpr = 1, size, query = '' }) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  await s('Runtime.enable');
  await s('Page.enable');
  await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false, screenWidth: screen, screenHeight: Math.round(screen * 0.5625) });
  const ev = async (x) => {
    const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval');
    return r.result.value;
  };
  await s('Page.navigate', { url: `chrome-extension://${extId}/options.html` });
  await sleep(700);
  await ev(`(async () => { localStorage.clear(); await chrome.storage.local.clear(); ${size ? `await chrome.storage.local.set({ uiSize: '${size}' });` : ''} })()`);
  await s('Page.navigate', { url: `chrome-extension://${extId}/${pageName}${query}` });
  await sleep(1300);
  const shot = async (name) => {
    if (!SHOTS) return;
    const r = await s('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  return { ev, s, shot, close: () => s('Target.closeTarget', { targetId }).catch(() => {}) };
}
const zoomOf = (p) => p.ev(`(async () => { for (let i = 0; i < 40 && !document.body; i++) await new Promise((r) => setTimeout(r, 100)); return parseFloat(getComputedStyle(document.body).getPropertyValue('--ui-zoom')); })()`);
const over = (p) => p.ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);

// 1. Auto follows the screen and never fights the browser zoom
const cases = [
  ['plain 1080p, maximised', { width: 1920, screen: 1920 }, 1],
  ['1080p, Chrome zoomed out to 80% (viewport 2400 css px)', { width: 2400, screen: 2400, dpr: 0.8 }, 1],
  ['1080p, Chrome zoomed in to 125%', { width: 1536, screen: 1536, dpr: 1.25 }, 1],
  ['1440p at 100%', { width: 2560, screen: 2560 }, 1.15],
  ['1440p, Chrome zoomed out to 80%', { width: 3200, screen: 3200, dpr: 0.8 }, 1],
  ['4K at 100%', { width: 3840, screen: 3840 }, 1.6],
  ['4K, small window', { width: 1200, screen: 3840 }, 1],
  ['4K, 150% OS scaling (ratio 1.5)', { width: 2560, screen: 2560, dpr: 1.5 }, 1],
];
for (const page of ['options.html', 'welcome.html', 'meetings.html', 'actions.html', 'ask.html', 'live.html']) {
  for (const [name, o, want] of cases) {
    const p = await openPage(page, o);
    const z = await zoomOf(p);
    check(`${page}: ${name}: zoom ${want}`, z === want, `got ${z}`);
    check(`${page}: ${name}: no sideways overflow`, (await over(p)) <= 0);
    await p.close();
  }
}

// 2. The Appearance choice overrides Auto
for (const [name, o, want] of [
  ['Smaller on 4K', { width: 3840, size: 'smaller' }, 1],
  ['Larger on 1080p', { width: 1920, size: 'larger' }, 1.25],
  ['Larger in a small window', { width: 1280, size: 'larger' }, 1],
  ['Larger on 4K', { width: 3840, size: 'larger' }, 1.9],
  ['Auto stays Auto', { width: 1920, size: 'auto' }, 1],
]) {
  const p = await openPage('options.html', o);
  check(`override: ${name}: zoom ${want}`, (await zoomOf(p)) === want, `got ${await zoomOf(p)}`);
  await p.close();
}
{
  const p = await openPage('options.html', { width: 1920, query: '#appearance' });
  const has = await p.ev(`[...document.querySelectorAll('#uiSize > button')].map((b) => b.dataset.v + ':' + b.getAttribute('aria-checked')).join()`);
  check('Appearance: Page size control defaults to Auto', has === 'auto:true,smaller:false,larger:false', has);
  await p.ev(`document.querySelector('#uiSize > [data-v="larger"]').click()`);
  await sleep(500);
  const st = await p.ev(`(async () => ({ stored: (await chrome.storage.local.get('uiSize')).uiSize, attr: document.documentElement.dataset.uiSize }))()`);
  check('Appearance: choosing Larger is stored and applied at once', st.stored === 'larger' && st.attr === 'larger' && (await zoomOf(p)) === 1.25, JSON.stringify(st));
  await p.close();
}

// 3. live.html: fixed button and sticky rail under zoom
for (const [name, o] of [['plain 1080p', { width: 1920 }], ['4K at 100%', { width: 3840, height: 1200 }], ['4K, Larger', { width: 3840, height: 1200, size: 'larger' }]]) {
  const p = await openPage('live.html', o);
  const z = await zoomOf(p);
  await p.ev(`for (const id of ['sumToggle', 'askToggle']) { const b = document.getElementById(id); if (b.getAttribute('aria-pressed') !== 'true') b.click(); }`);
  await p.ev(`(() => { document.getElementById('newLines').classList.remove('hidden'); const l = document.getElementById('log'); l.style.minHeight = '4000px'; window.scrollTo(0, 600); })()`);
  await sleep(300);
  const g = await p.ev(`(() => { const b = document.getElementById('newLines').getBoundingClientRect(), r = document.querySelector('.lv-side').getBoundingClientRect();
    return { bc: (b.left + b.right) / 2, bb: b.bottom, vw: innerWidth, vh: innerHeight, rt: r.top, pos: getComputedStyle(document.querySelector('.lv-side')).position }; })()`);
  check(`live ${name} (zoom ${z}): New lines is centred`, Math.abs(g.bc - g.vw / 2) < 3, JSON.stringify(g));
  check(`live ${name}: New lines sits 16 css px above the bottom`, Math.abs(g.vh - g.bb - 16 * z) < 3, JSON.stringify(g));
  check(`live ${name}: rail stays stuck near the top and in view`, g.pos === 'sticky' && g.rt > 0 && g.rt <= 80 * z + 2, JSON.stringify(g));
  await p.shot(`live-${o.width}`);
  await p.close();
}

// 4. The settings rail: 1280x800 shows a thin bar, reaches the foot, and the nav no longer spreads at 3200
{
  const p = await openPage('options.html', { width: 1280, height: 800 });
  const g = await p.ev(`(() => { const r = document.querySelector('.settings-rail > .rail-scroll'); const t = [...r.querySelectorAll('a')].find((a) => a.textContent.includes('Take the tour')); const cs = getComputedStyle(r);
    return { sh: r.scrollHeight, ch: r.clientHeight, bar: r.offsetWidth - r.clientWidth, sw: cs.scrollbarWidth, page: getComputedStyle(document.documentElement).scrollbarWidth, tourBelow: t.getBoundingClientRect().bottom > innerHeight }; })()`);
  check('rail 1280x800: content taller than the rail and scrolls', g.sh > g.ch, JSON.stringify(g));
  check('rail 1280x800: no scrollbar is drawn beside the rail', g.sw === 'none' && g.bar === 0, JSON.stringify(g));
  check('rail: the page itself keeps no scrollbar', g.page === 'none');
  await p.ev(`document.querySelector('.settings-rail > .rail-scroll').scrollTop = 9999`);
  const tour = await p.ev(`(() => { const t = [...document.querySelectorAll('.settings-rail a')].find((a) => a.textContent.includes('Take the tour')).getBoundingClientRect(); return t.bottom <= innerHeight && t.top >= 0; })()`);
  check('rail 1280x800: Take the tour can be scrolled into view', tour === true);
  await p.shot('options-1280');
  await p.close();
  for (const w of [1920, 2560]) {
    const q = await openPage('options.html', { width: w, height: 1100, screen: w });
    await q.shot(`options-${w}`);
    await q.close();
  }
  const big = await openPage('options.html', { width: 3200, height: 1800, screen: 3200 });
  const gap = await big.ev(`(() => { const nav = document.querySelector('.settings-rail .nav'); const gs = [...nav.children].map((c) => c.getBoundingClientRect()); const gaps = gs.slice(1).map((r, i) => r.top - gs[i].bottom); return Math.max(...gaps); })()`);
  check('rail 3200: gaps between nav groups stay small', gap <= 40, `max gap ${gap}`);
  await big.close();
}

// 5. Search
{
  const p = await openPage('options.html', { width: 1280, height: 900 });
  const type = async (q) => {
    await p.ev(`(() => { const i = document.getElementById('settingsSearch'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(150);
    return p.ev(`({ active: document.querySelector('.page.active').dataset.page, status: document.getElementById('searchStatus')?.textContent || '', statusHidden: document.getElementById('searchStatus')?.hidden, role: document.getElementById('searchStatus')?.getAttribute('role'), hits: document.querySelectorAll('.search-hit').length, shown: [...document.querySelectorAll('#nav a')].filter((a) => !a.classList.contains('hidden-by-search')).length })`);
  };
  let r = await type('zzzzqq');
  check('search: nothing found says "No matches" in a status region', r.status === 'No matches' && r.role === 'status' && !r.statusHidden && r.shown === 0, JSON.stringify(r));
  r = await type('consent');
  check('search "consent": opens Recording and marks the setting', r.active === 'recording' && r.hits >= 1 && r.status !== 'No matches', JSON.stringify(r));
  r = await type('auto-stop');
  check('search "auto-stop": opens Recording', r.active === 'recording' && r.hits >= 1, JSON.stringify(r));
  r = await type('notification');
  check('search "notification": finds a page and marks a setting', r.shown >= 1 && r.hits >= 1 && r.status !== 'No matches', JSON.stringify(r));
  r = await type('dark');
  check('search "dark": opens Appearance', r.active === 'appearance', JSON.stringify(r));
  r = await type('');
  check('search cleared: status hidden, no marks, every page listed again', r.statusHidden === true && r.hits === 0 && r.shown >= 11, JSON.stringify(r));
  await p.close();
}

proc.kill();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
