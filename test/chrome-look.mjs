// Look and access in real Chrome: the top bar while recording, high-contrast and reduced-transparency settings, the popup's
// warnings, buttons and links, and what the popup says after a failed start. Needs a build. Screenshots go to $SHOTS if set.
// Usage: CHROME=/path/to/chrome node test/chrome-look.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-look-'));
let proc;
let send;
let ext;
let setup;
// one Chrome at a time; the profile (and so the seeded meetings) stays between starts
async function launch(flags = []) {
  proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let id = 1;
  let buf = '';
  const waiting = new Map();
  proc.stdio[4].on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m.result ?? m.error); }
  });
  const pipe = proc.stdio[3];
  send = (method, params = {}, sessionId) => new Promise((r) => { waiting.set(id, r); pipe.write(`${JSON.stringify({ id: id++, method, params, sessionId })}\0`); });
  ext = (await send('Extensions.loadUnpacked', { path: path.resolve('extension') })).id;
  await sleep(800);
}
async function quit() {
  const gone = new Promise((r) => proc.once('exit', r));
  send('Browser.close');
  await Promise.race([gone, sleep(5000)]);
  proc.kill();
}
await launch();
async function open(page, { width = 1280, height = 800, media = [], prelude = '' } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, s);
  const size = async (w, h = height) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, s); await sleep(250); };
  await size(width);
  await send('Emulation.setEmulatedMedia', { features: media }, s);
  if (prelude) await send('Page.addScriptToEvaluateOnNewDocument', { source: prelude }, s);
  await send('Page.navigate', { url: `chrome-extension://${ext}/${page}` }, s);
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, s); if (!r.result || r.exceptionDetails) throw new Error(`${page}: ${e.slice(0, 80)}: ${r.exceptionDetails?.exception?.description || JSON.stringify(r)}`); return r.result.value; };
  await sleep(1200);
  const shot = async (name) => { if (SHOTS) writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, s)).data, 'base64')); };
  const media2 = async (features) => { await send('Emulation.setEmulatedMedia', { features }, s); await sleep(250); };
  return { ev, s, size, shot, media: media2, close: () => send('Target.closeTarget', { targetId }) };
}
const style = (p, sel, prop, pseudo) => p.ev(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}), ${JSON.stringify(pseudo || null)}).getPropertyValue(${JSON.stringify(prop)})`);

const now = Date.now();
const meeting = (o) => ({ segments: [{ t: 1, src: 'me', text: 'hello there' }], errors: [], url: 'https://meet.google.com/abc-defg-hij', ...o });
setup = await open('options.html');
await setup.ev(`chrome.storage.local.set(${JSON.stringify({
  'meeting:m1': meeting({ id: 'm1', title: 'Vendor call', startedAt: now - 3600e3, endedAt: now - 1800e3, mom: '# Vendor call\n\n## Summary\n- Agreed' }),
  'meeting:m3': meeting({ id: 'm3', title: 'Being recorded', startedAt: now - 60e3, endedAt: null }),
  meetingIds: ['m1', 'm3'],
  uiTheme: 'light',
})})`);
const store = (o) => setup.ev(`chrome.storage.local.set(${JSON.stringify(o)})`);
const rec = (extra = {}) => setup.ev(`chrome.storage.session.set({ rec: ${JSON.stringify({ recording: true, meetingId: 'm3', tabId: 1, startedAt: now - 65000, mic: true, micOn: true, micWanted: true, ...extra })}, levels: { tab: .2, mic: .05, at: Date.now() } })`);
const noRec = () => setup.ev(`chrome.storage.session.remove(['rec', 'levels'])`);

// ---- the top bar: nothing overlaps while the recording chip shows
const bar = `(() => {
  const els = ['.topbar .brand', '.mainnav', '.recchip', '.topbar-actions .btn.icon'].map((s) => document.querySelector(s)).filter((e) => e && e.getBoundingClientRect().width);
  const r = els.map((e) => e.getBoundingClientRect());
  const bad = [];
  r.forEach((a, i) => { if (a.left < -0.5 || a.right > innerWidth + 0.5) bad.push('outside ' + els[i].className); r.forEach((b, j) => { if (j > i && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) bad.push(els[i].className + ' x ' + els[j].className); }); });
  if (document.documentElement.scrollWidth > innerWidth) bad.push('scrolls sideways');
  return { n: r.length, bad, brand: getComputedStyle(document.querySelector('.topbar .brand span')).display };
})()`;
for (const page of ['meetings.html', 'mom.html?id=m1']) {
  await noRec();
  const p = await open(page);
  await p.size(700);
  check(`${page}: without a recording a 700 px window keeps the name beside the mark`, (await p.ev(bar)).brand !== 'none');
  await rec();
  await sleep(400);
  for (const w of [360, 380, 420, 460, 480, 600, 660, 720, 780, 800, 1040]) {
    await p.size(w);
    const r = await p.ev(bar);
    check(`${page} ${w} px recording: logo, menu, chip and Settings are all clear of each other`, r.n === 4 && !r.bad.length, r);
    if (w === 360 || w === 660) await p.shot(`topbar-${page.split('.')[0]}-${w}`);
  }
  await p.close();
}
await noRec();

// ---- more contrast and less transparency
for (const [theme, scheme] of [['dark', 'light'], ['light', 'light'], ['auto', 'dark']]) {
  await store({ uiTheme: theme });
  const p = await open('meetings.html', { media: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-contrast', value: 'more' }] });
  const t = await p.ev(`(() => { const s = getComputedStyle(document.documentElement); const v = (n) => s.getPropertyValue(n).trim(); return { b: v('--border'), bs: v('--border-strong'), t2: v('--text-2'), t: v('--text') }; })()`);
  check(`more contrast, ${theme}/${scheme}: strong borders and full text colour`, t.b === t.bs && t.t2 === t.t, t);
  await p.close();
}
for (const theme of ['light', 'dark']) {
  await store({ uiTheme: theme });
  const p = await open('meetings.html');
  const before = await style(p, '.topbar', 'backdrop-filter', '::before');
  await p.media([{ name: 'prefers-reduced-transparency', value: 'reduce' }]);
  const after = await style(p, '.topbar', 'backdrop-filter', '::before');
  const bg = await style(p, '.topbar', 'background-color', '::before');
  check(`reduced transparency, ${theme}: the strip under the top bar is solid, not blurred`, /blur/.test(before) && after === 'none' && /^rgb\(/.test(bg), { before, after, bg });
  await p.close();
}

// ---- faint numbers in the dark theme
await store({ uiTheme: 'dark' });
const mom = await open('mom.html?id=m1');
await mom.ev(`document.getElementById('tabTr').click()`);
await sleep(400);
check('dark: the count on the selected Transcript tab has the full text colour', (await style(mom, '#trCount', 'color')) === (await style(mom, '#tabTr', 'color')));
await mom.close();
const tour = await open('welcome.html?restart=1');
const at = await tour.ev(`(() => { const b = [...document.querySelectorAll('.steps-nav button')].find((x) => !x.getAttribute('aria-current') && !x.classList.contains('isdone')); b.id = 'probe'; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }, tour.s);
await sleep(500);
check('dark: the number of a hovered tour step has the full text colour', (await style(tour, '#probe .num', 'color')) === (await style(tour, 'body', 'color')), [await style(tour, '#probe .num', 'color'), await style(tour, 'body', 'color')]);
await tour.close();
await store({ uiTheme: 'light' });

// ---- forced colours (high contrast): on and off differ, the current page and the meters show
// Chrome's own switch really forces the colours; emulating the media query only makes it match
await quit();
await launch(['--force-high-contrast']);
setup = await open('options.html');
const sw = (p, sel, on) => p.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e.tagName === 'INPUT') e.checked = ${on}; else e.setAttribute('aria-checked', '${on}'); return [getComputedStyle(e).backgroundColor, getComputedStyle(e, '::after').backgroundColor]; })()`);
const still = `document.head.append(Object.assign(document.createElement('style'), { textContent: '*, *::after { transition: none !important }' }))`;
const addSw = `document.body.prepend(Object.assign(document.createElement('button'), { id: 'probeSw', className: 'sw' }))`;
for (const [page, sel] of [['options.html#recording', '#captureMic'], ['popup.html', '#keepToggle'], ['ask.html', '#probeSw'], ['welcome.html?restart=1', '#probeSw']]) {
  const p = await open(page, { width: page === 'popup.html' ? 380 : 1280 });
  await p.ev(still);
  if (!(await p.ev(`matchMedia('(forced-colors: active)').matches`))) check(`forced colours are on for ${page}`, false);
  if (sel === '#probeSw') await p.ev(addSw);
  const off = await sw(p, sel, false);
  const on = await sw(p, sel, true);
  check(`forced colours, ${page}: a switch looks different on and off`, off[0] !== on[0] && on[0] !== on[1] && off[0] !== off[1], { off, on });
  if (page.startsWith('options')) {
    check('forced colours: the current settings page is outlined', (await style(p, '.nav a[aria-current="page"]', 'outline-style')) === 'solid');
    await sw(p, '#followMeetMute', false);
    await p.shot('forced-options');
  }
  await p.close();
}
await rec();
const fp = await open('popup.html', { width: 380 });
const fill = await style(fp, '#lvTab', 'background-color');
const track = await fp.ev(`getComputedStyle(document.getElementById('lvTab').parentElement).backgroundColor`);
check('forced colours: the popup meter fill stands out from its track', fill !== track && !/, 0\)$/.test(fill), { fill, track });
await fp.shot('forced-popup');
await fp.close();
const fl = await open('live.html?id=m3');
check('forced colours: the current menu entry is outlined and the sound bars are drawn', (await style(fl, '.mainnav a[aria-current]', 'outline-style')) === 'solid' && !/, 0\)$/.test(await style(fl, '#lbWave i', 'background-color')));
await fl.shot('forced-live');
await quit();
await launch();
setup = await open('options.html');
await rec();
const live2 = await open('live.html?id=m3');

// ---- a button whose label says the state has no pressed state as well
for (const paused of [false, true]) {
  await rec({ paused, micWanted: !paused });
  await sleep(1300);
  const p = await open('popup.html', { width: 380 });
  const a = await p.ev(`[document.getElementById('pause').textContent, document.getElementById('pause').hasAttribute('aria-pressed')]`);
  const b = await live2.ev(`[document.getElementById('lbMic').textContent, document.getElementById('lbMic').hasAttribute('aria-pressed')]`);
  check(`${paused ? 'paused, mic off' : 'recording, mic on'}: the Pause and Mic buttons are not toggle buttons`, a[0] === (paused ? 'Resume recording' : 'Pause recording') && !a[1] && b[0] === (paused ? 'Mic off' : 'Mic on') && !b[1], { a, b });
  await p.shot(`popup-rec-${paused ? 'paused' : 'on'}`);
  await p.close();
}
await live2.close();

// ---- the alert's link goes to where that service's key is
for (const [provider, label, tab] of [['gemini', 'Add a backup key', 'start'], ['deepgram', 'Check the key in Settings', 'speech']]) {
  await rec({ alert: { kind: 'key', provider, title: 'API key rejected', detail: 'x', at: now, notifiedAt: now } });
  const p = await open('popup.html', { width: 380 });
  const said = await p.ev(`document.getElementById('alertAction').textContent`);
  const had = new Set((await send('Target.getTargets')).targetInfos.map((t) => t.targetId)); // the seeding tab is a settings page too
  await p.ev(`document.getElementById('alertAction').click()`);
  await sleep(1200);
  const made = (await send('Target.getTargets')).targetInfos.find((t) => !had.has(t.targetId) && t.url === `chrome-extension://${ext}/options.html#${tab}`);
  let shown = null;
  if (made) {
    const { sessionId } = await send('Target.attachToTarget', { targetId: made.targetId, flatten: true });
    shown = (await send('Runtime.evaluate', { expression: `document.querySelector('.page.active')?.dataset.page`, returnByValue: true }, sessionId)).result.value;
    await send('Target.closeTarget', { targetId: made.targetId });
  }
  check(`${provider} key alert: "${label}" opens the ${tab} page`, said === label && shown === tab, { said, shown });
  await p.close();
}
await noRec();

// ---- the idle popup: the setup banner's buttons and the warnings' close buttons
await store({ settings: {} });
const pop = await open('popup.html', { width: 360, height: 640 });
const two = await pop.ev(`(() => { const [a, b] = ['openTour1', 'openSettings1'].map((i) => document.getElementById(i).getBoundingClientRect()); return { w: a.width, apart: a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top }; })()`);
check('360 px: the two setup buttons do not overlap', two.w > 0 && two.apart, two);
await pop.ev(`for (const i of ['quotaWarn', 'usageWarn']) document.getElementById(i).classList.remove('hidden')`);
await pop.shot('popup-warnings');
for (const i of ['quotaWarn', 'usageWarn']) {
  const x = await pop.ev(`(() => { const b = document.getElementById('${i}X'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, shadow: getComputedStyle(b).boxShadow }; })()`);
  await pop.ev(`document.getElementById('${i}X').click()`);
  await sleep(200);
  check(`${i}: the close button is at least 24 px square, flat, and hides the warning`, x.w >= 24 && x.h >= 24 && x.shadow === 'none' && (await pop.ev(`document.getElementById('${i}').classList.contains('hidden')`)), x);
}
await pop.close();

// ---- a start that fails after the first-time confirmation
await store({ settings: { geminiKey: 'test-key-not-real' } });
for (const [mic, expect] of [['Ctrl+Shift+U', true], ['', false]]) {
  await store({ settings: { geminiKey: 'test-key-not-real' } });
  const prelude = `(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async (o) => (o.active ? [{ id: 1, url: 'https://meet.google.com/abc-defg-hij', title: 't' }] : q(o)); chrome.tabCapture.getMediaStreamId = async () => { throw new Error('Requested device not found'); }; chrome.commands.getAll = async () => [{ name: 'toggle-recording', shortcut: 'Ctrl+Shift+Y' }, { name: 'toggle-mic', shortcut: '${mic}' }]; })()`;
  const p = await open('popup.html', { width: 380, prelude });
  await p.ev(`document.getElementById('start').click()`);
  await sleep(300);
  const first = await p.ev(`document.getElementById('startLabel').textContent`);
  await p.ev(`document.getElementById('start').click()`);
  await sleep(600);
  const r = await p.ev(`({ label: document.getElementById('startLabel').textContent, hint: document.getElementById('start').title, error: document.getElementById('error').textContent })`);
  check(`after a failed start the button and the hint are the usual ones (${expect ? 'mic shortcut set' : 'no mic shortcut'})`, /^I will tell/.test(first) && r.label === 'Start recording this tab' && /Requested device/.test(r.error) && r.hint.includes('Ctrl+Shift+Y') && r.hint.includes('Ctrl+Shift+U') === expect && /mutes your mic/.test(r.hint) === expect, { first, ...r });
  await p.close();
}

await quit();
await sleep(300);
rmSync(profile, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'All look checks passed');
process.exit(failed ? 1 : 0);
