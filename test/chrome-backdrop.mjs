// The glass look in real Chrome: the background moves, follows its setting and stands still when asked; text on every page keeps
// its contrast over any frame; the list beside the minutes and the control bar on the live page work.
// Needs a build and a graphics chip (without one the still colours stay, and only that is checked).
// Usage: CHROME=/path/to/chrome node test/chrome-backdrop.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PALETTES } from '../src/backdroppalette.js';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-back-'));
const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
async function open(page, { width = 1280, height = 800, media = [] } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, s);
  await send('Emulation.setEmulatedMedia', { features: media }, s);
  // contrast is read from the CSS colours, which a glass pane takes over: measured here without it
  await send('Page.enable', {}, s);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('db.glass', 'off')" }, s);
  await send('Page.navigate', { url: `chrome-extension://${ext}/${page}` }, s);
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  await sleep(1400);
  // a corner with nothing but background in it
  const corner = async () => (await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: height - 220, width: 150, height: 200, scale: 1 } }, s)).data;
  return { ev, s, corner, close: () => send('Target.closeTarget', { targetId }) };
}

const now = Date.now();
const base = { segments: [{ t: 1, src: 'me', text: 'hello there' }, { t: 9, src: 'others', text: 'the second line' }], errors: [], url: 'https://meet.google.com/a' };
const md = '# Pilot\n\n## Summary\n- Depot 7 gets a second link [00:01]\n\n## Action Items\n| # | Action | Owner | Due |\n|---|---|---|---|\n| 1 | Order the link | Priya Nair | 30 Dec |';
const data = {
  'meeting:m1': { ...base, id: 'm1', title: 'Vendor call', startedAt: now - 3600e3, endedAt: now - 1800e3, mom: '' },
  'meeting:m2': { ...base, id: 'm2', title: 'Pilot <b>review</b>', startedAt: now - 4 * 864e5, endedAt: now - 4 * 864e5 + 3e6, attendees: ['Priya Nair'], mom: md, emailedAt: now, items: { actions: [{ id: 'a', text: 'Order link', owner: 'Priya', status: 'open' }] } },
  'meeting:m3': { ...base, id: 'm3', title: 'Being recorded', startedAt: now - 60e3, endedAt: null },
  meetingIds: ['m1', 'm2', 'm3'],
};
const setup = await open('options.html');
await setup.ev(`chrome.storage.local.set(${JSON.stringify({ ...data, uiTheme: 'light' })})`);
const store = (o) => setup.ev(`chrome.storage.local.set(${JSON.stringify(o)})`);

// ---- the drawing
const has = `!!document.querySelector('body > canvas.backdrop')`;
const m = await open('meetings.html');
const gpu = await m.ev(has);
console.log(gpu ? 'graphics chip: yes' : 'graphics chip: no, checking the still background only');
check('the still background is there underneath', /radial-gradient/.test(await m.ev(`getComputedStyle(document.documentElement).backgroundImage`)));
if (gpu) {
  const st = await m.ev(`(() => { const c = document.querySelector('canvas.backdrop'), s = getComputedStyle(c); return { z: s.zIndex, pe: s.pointerEvents, pos: s.position, hidden: c.getAttribute('aria-hidden'), hit: document.elementFromPoint(5, 700)?.tagName }; })()`);
  check('it lies behind the page, takes no clicks and is hidden from screen readers', st.z === '-1' && st.pe === 'none' && st.pos === 'fixed' && st.hidden === 'true' && st.hit !== 'CANVAS', st);
  // Calm, the default: a plain ground until the pointer moves; its ink is gone about a second later
  const a = await m.corner(); await sleep(900);
  check('Calm rests until the pointer moves', a === (await m.corner()));
  const draw = () => m.ev(`new Promise((r) => { let n = 0; const t = setInterval(() => { dispatchEvent(new MouseEvent('mousemove', { clientX: 10 + n * 6, clientY: innerHeight - 100 + (n % 5) * 8 })); if (++n > 25) { clearInterval(t); r(true); } }, 30); })`);
  await draw();
  check('the pointer leaves ink', a !== (await m.corner()));
  await sleep(2800);
  check('and it dissolves away', a === (await m.corner()));
  await store({ uiBackdrop: 'still' }); await sleep(700);
  const b = await m.corner(); await sleep(900);
  check('Still is one picture, at once and on open pages', b === (await m.corner()) && (await m.ev(has)));
  await store({ uiTheme: 'dark' }); await sleep(500);
  check('a still picture follows the theme', b !== (await m.corner()));
  await store({ uiTheme: 'light', uiBackdrop: 'calm' });
  await sleep(500);
  const fps = await m.ev(`new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t < 1500 ? requestAnimationFrame(f) : r(n / 1.5); }; f(); })`);
  check('the page stays smooth with it', fps > 40, fps);
  const quiet = await open('meetings.html', { media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const d = await quiet.corner(); await sleep(900);
  check('with reduced motion it stands still', d === (await quiet.corner()) && (await quiet.ev(has)));
  await quiet.close();
  const plain = await open('meetings.html', { media: [{ name: 'prefers-contrast', value: 'more' }] });
  check('with more contrast there is no drawing and the panes are solid', !(await plain.ev(has)) && /^rgb\(/.test(await plain.ev(`getComputedStyle(document.querySelector('.mt-list')).backgroundColor`)));
  await plain.close();
}
await m.close();
await setup.ev(`document.querySelector('#uiBackdrop [data-v=calm]').click()`);
await sleep(300);
check('the setting is saved', (await setup.ev(`chrome.storage.local.get('uiBackdrop').then((r) => r.uiBackdrop)`)) === 'calm' && (await setup.ev(`document.querySelector('#uiBackdrop [aria-checked=true]').dataset.v`)) === 'calm');

// ---- the meetings list behind the Meetings button
const w = await open('mom.html?id=m2', { width: 1440, height: 900 });
check('the list is closed until asked for', (await w.ev(`document.getElementById('navMenu').getBoundingClientRect().width`)) === 0);
await w.ev(`document.querySelector('.mainnav a[href="meetings.html"]').click()`);
await sleep(600);
const list = await w.ev(`({ shown: document.getElementById('navMenu').getBoundingClientRect().width, titles: [...document.querySelectorAll('#navItems .t')].map((e) => e.textContent), on: document.querySelector('#navItems [aria-current]')?.getAttribute('href') })`);
check('the Meetings button lists the meetings and marks this one', list.shown > 200 && list.titles.includes('Pilot <b>review</b>') && list.titles.length === 3 && list.on === 'mom.html?id=m2', list);
await w.ev(`(() => { const q = document.getElementById('navQ'); q.value = 'vendor'; q.oninput(); })()`);
check('its search narrows the list', (await w.ev(`[...document.querySelectorAll('#navItems .t')].map((e) => e.textContent).join()`)) === 'Vendor call');
await w.ev(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
check('Escape closes it', (await w.ev(`document.getElementById('navMenu').getBoundingClientRect().width`)) === 0);
await w.close();

// ---- the control bar on the live page
await setup.ev(`chrome.storage.session.set({ rec: { recording: true, meetingId: 'm3', tabId: 1, startedAt: Date.now() - 65000, mic: true, micOn: true, micWanted: true }, levels: { tab: .1, mic: .02, at: Date.now() } })`);
const lv = await open('live.html?id=m3');
const bar = await lv.ev(`(() => { const b = document.getElementById('liveBar'), r = b.getBoundingClientRect(); return { on: !b.classList.contains('hidden'), bottom: innerHeight - r.bottom, time: document.getElementById('lbTime').textContent, mic: document.getElementById('lbMic').textContent, bars: document.querySelectorAll('#lbWave i').length, last: document.querySelector('#lbWave i:last-child').style.transform }; })()`);
check('while this meeting is recorded the bar shows the time, the sound and the controls', bar.on && bar.bottom < 40 && /^0?1:0/.test(bar.time) && bar.mic === 'Mic on' && bar.bars === 32, bar);
const other = await open('live.html?id=m1');
check('another meeting has no controls for this recording', await other.ev(`document.getElementById('liveBar').classList.contains('hidden')`));
await other.close();

// ---- contrast of the text really on the pages, over every colour the background can take
const audit = (theme) => `(() => {
  const P = ${JSON.stringify(PALETTES)}[${JSON.stringify(theme)}];
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const px = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = (c) => { const f = c.map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const over = (t, u) => u.map((v, i) => t[i] * t[3] + v * (1 - t[3]));
  const frames = [P.ground, ...P.dyes].flatMap((c) => { const x = px(c).slice(0, 3); return [x, x.map((v) => v * P.shade)]; });
  const bad = new Map(); let n = 0;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement;
    if (!walk.currentNode.nodeValue.trim() || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('[disabled], [aria-disabled=true], .amx, option, script, style')) continue;
    const r = e.getBoundingClientRect(); if (r.width < 3 || r.height < 3) continue;
    const s = getComputedStyle(e), layers = [];
    for (let x = e; x && x !== document.documentElement; x = x.parentElement) { const c = px(getComputedStyle(x).backgroundColor); if (c[3] > 0) layers.unshift(c); if (getComputedStyle(x).position === 'fixed' && c[3] === 1) break; }
    const size = parseFloat(s.fontSize), need = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700) ? 3 : 4.5;
    n++;
    const ratio = Math.min(...frames.map((f) => { const bg = layers.reduce((u, t) => over(t, u), f), ink = over(px(s.color), bg); const [a, b] = [lum(ink), lum(bg)].sort((p, q) => q - p); return (a + .05) / (b + .05); }));
    if (ratio < need - .02) bad.set((e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + e.className) + ' ' + s.color, ratio.toFixed(2) + ' ' + walk.currentNode.nodeValue.trim().slice(0, 30));
  }
  return { n, bad: [...bad] };
})()`;
for (const theme of ['light', 'dark']) {
  await store({ uiTheme: theme });
  await Promise.all(['meetings.html', 'mom.html?id=m2', 'mom.html?id=m1', 'live.html?id=m3', 'actions.html', 'ask.html', 'options.html', 'options.html#appearance', 'welcome.html?restart=1', 'popup.html'].map(async (page) => {
    const p = await open(page, page.startsWith('popup') ? { width: 380, height: 600 } : {});
    if (page.includes('#')) await p.ev(`document.querySelector('[data-tab=appearance]').click()`);
    if (page.startsWith('options')) await p.ev(`document.querySelectorAll('.settings-page').forEach((e) => e.classList.add('active'))`);
    await p.ev(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`); // a button half way through a colour change is not a state
    const r = await p.ev(audit(theme));
    check(`${theme} ${page}: ${r.n} texts readable over any frame`, r.n > 5 && !r.bad.length, r.bad.slice(0, 12));
    await p.close();
  }));
}

proc.kill();
await sleep(300);
rmSync(profile, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'All backdrop checks passed');
process.exit(failed ? 1 : 0);
