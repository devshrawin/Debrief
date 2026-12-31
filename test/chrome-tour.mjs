// Real Chrome: the first-run tour (nothing typed is lost, a reload resumes, no false "ready", step names, a narrow window),
// "Check my setup" in the lite build (no speaker model in the folder), and the keyboard in every group of choices.
// Usage: node test/chrome-tour.mjs   (SHOTS=<dir> also writes screenshots)
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const work = mkdtempSync(path.join(tmpdir(), 'debrief-tour-'));
const EXT = path.join(work, 'ext');
cpSync(path.resolve('extension'), EXT, { recursive: true });
rmSync(path.join(EXT, 'models', 'wespeaker_resnet34_lm.onnx'), { force: true }); // as scripts/zip.mjs pack-lite leaves it
const profile = path.join(work, 'profile');

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
const listeners = [];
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
    } else listeners.forEach((l) => l(msg));
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
listeners.push((m) => {
  if (m.method === 'Runtime.exceptionThrown') errors.push(`${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
});

let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};

async function openPage(url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(1500);
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { targetId, sessionId, ev };
}

const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => {
  if (!SHOTS) return;
  writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, pg.sessionId)).data, 'base64'));
};

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  const url = (p) => `chrome-extension://${id}/${p}`;
  const opts = await openPage(url('options.html'));
  const stored = (k) => opts.ev(`chrome.storage.local.get('${k}').then((r) => r['${k}'])`);
  const setSettings = (o) => opts.ev(`chrome.storage.local.set({ settings: ${JSON.stringify(o)} })`);
  const reload = async (pg) => { await send('Page.reload', {}, pg.sessionId); await sleep(1200); };
  const h1 = (pg) => pg.ev(`document.querySelector('#stage h1').textContent`);
  const press = async (pg, selectorExpr) => { await pg.ev(`(${selectorExpr}).click(); 0`); await sleep(400); };
  const next = (pg) => press(pg, `document.getElementById('next')`);
  const skip = (pg) => press(pg, `document.getElementById('skip')`);
  const nav = (pg) => pg.ev(`[...document.querySelectorAll('#stepsNav button')].map((b) => ({ done: b.classList.contains('isdone'), text: b.textContent }))`);
  const row = (pg, title) => pg.ev(`(() => { const li = [...document.querySelectorAll('#stage ul[aria-label="More to set up"] li')].find((l) => l.querySelector('strong').textContent === '${title}'); return li.querySelector('.sub').textContent + ' | ' + li.querySelector('button').textContent; })()`);

  // ---- no key: no tick, not "ready" ----
  const tour = await openPage(url('welcome.html?restart=1'));
  check('?restart=1 is taken out of the address once it has been used', (await tour.ev(`location.search`)) === '');
  check('step 1 asks what is wanted from a meeting', (await h1(tour)) === 'What do you want from a meeting?', await h1(tour));
  await next(tour);
  await skip(tour);
  const n1 = await nav(tour);
  check('a key step passed without a key has no tick', !n1[1].done && !/done/.test(n1[1].text), JSON.stringify(n1[1]));
  await skip(tour);
  check('without a key the third step does not say "You are ready"', (await h1(tour)) === 'One thing left', await h1(tour));
  const add = await tour.ev(`(() => { const b = [...document.querySelectorAll('#stage button')].find((x) => x.textContent === 'Add the key'); return b && { primary: b.classList.contains('primary'), primaries: [...document.querySelectorAll('.btn.primary')].filter((x) => x.checkVisibility()).length }; })()`);
  check('it offers "Add the key" as the one primary button', !!add && add.primary && add.primaries === 1, JSON.stringify(add));
  check('Calendar is not "set up" without the email script', (await row(tour, 'Calendar')) === 'Needs the email script first. | Set up', await row(tour, 'Calendar'));
  await shot(tour, 'tour-no-key');

  // ---- every step button has a name ----
  await send('Accessibility.enable', {}, tour.sessionId);
  const { nodes } = await send('Accessibility.getFullAXTree', {}, tour.sessionId);
  const names = nodes.filter((x) => x.role?.value === 'button' && /^Step \d/.test(x.name?.value || '')).map((x) => x.name.value);
  const unnamed = await tour.ev(`[...document.querySelectorAll('#stepsNav button')].filter((b) => !b.getAttribute('aria-label')).length`);
  check('every step button has an accessible name, one is the current step', names.length === 4 && unnamed === 0 && (await tour.ev(`document.querySelectorAll('#stepsNav [aria-current=step]').length`)) === 1, JSON.stringify(names));

  await press(tour, `[...document.querySelectorAll('#stage button')].find((x) => x.textContent === 'Add the key')`);
  check('"Add the key" goes to the key step', /Gemini key/.test(await h1(tour)));

  // ---- narrow window: the bottom bar is one row ----
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 700, deviceScaleFactor: 1, mobile: false }, tour.sessionId);
  for (let step = 1; step <= 3; step++) {
    await sleep(300);
    const f = await tour.ev(`(() => { document.querySelectorAll('.foot canvas').forEach((c) => c.remove()); /* the glass spills past its button by design */ const f = document.querySelector('.foot').getBoundingClientRect(); const bs = [...document.querySelectorAll('.foot button')].filter((b) => b.checkVisibility({ visibilityProperty: true })); return { h: f.height, inside: bs.every((b) => { const r = b.getBoundingClientRect(); return r.left >= f.left - 0.5 && r.right <= f.right + 0.5 && b.scrollWidth <= b.clientWidth + 1; }), tops: [...new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2)))].length }; })()`);
    check(`360 px, step ${step}: the bottom bar is one row and nothing is cut off`, f.h <= 64 && f.inside && f.tops === 1, JSON.stringify(f));
    await shot(tour, `tour-360-step${step}`);
    if (step < 3) await next(tour);
  }
  await send('Emulation.clearDeviceMetricsOverride', {}, tour.sessionId);

  // ---- "Skip the tour" keeps what was typed ----
  await press(tour, `document.querySelectorAll('#stepsNav button')[1]`);
  await tour.ev(`document.getElementById('t-key').value = 'AIzaNotARealKey'; 0`);
  await tour.ev(`document.getElementById('skipAll').click(); 0`);
  await sleep(800);
  check('"Skip the tour" stores the key that was typed', (await stored('settings'))?.geminiKey === 'AIzaNotARealKey', JSON.stringify(await stored('settings')));

  // ---- with a key; a reload resumes, ?restart=1 starts again ----
  const t2 = await openPage(url('welcome.html?restart=1'));
  await next(t2);
  await next(t2);
  const n2 = await nav(t2);
  await next(t2);
  check('with a key the key step is ticked and the third step says "You are ready"', n2[1].done && (await h1(t2)) === 'You are ready', `${JSON.stringify(n2[1])} ${await h1(t2)}`);
  await press(t2, `[...document.querySelectorAll('#stage ul[aria-label="More to set up"] li')].find((l) => /^Email/.test(l.textContent)).querySelector('button')`);
  const email = await h1(t2);
  await reload(t2);
  check('a reload on the Email step shows the Email step again', /email/i.test(email) && (await h1(t2)) === email, `${email} / ${await h1(t2)}`);
  const t3 = await openPage(url('welcome.html?restart=1'));
  check('opening ?restart=1 again starts at step 1', /from a meeting/.test(await h1(t3)) && (await t3.ev(`document.getElementById('count').textContent`)) === 'Step 1 of 4', await h1(t3));

  // ---- "Just the recording": no key step ----
  await press(t3, `document.querySelector('#stage [data-mode=record]')`);
  const count = await t3.ev(`document.getElementById('count').textContent`);
  await next(t3);
  const second = await h1(t3);
  await next(t3);
  check('record only: microphone then ready, no key', count === 'Step 1 of 3' && second === 'Your microphone' && (await h1(t3)) === 'You are ready' && (await stored('settings'))?.appMode === 'record', `${count} / ${second} / ${await h1(t3)}`);
  await press(t3, `document.querySelectorAll('#stepsNav button')[0]`);
  await press(t3, `document.querySelector('#stage [data-mode=minutes]')`);

  // ---- lite build: "Check my setup" and the speaker model ----
  const modelRow = async () => {
    await reload(opts);
    await press(opts, `document.getElementById('checkup')`);
    for (let i = 0; i < 40 && !(await opts.ev(`[...document.querySelectorAll('#checkupOut li')].some((l) => /Speaker model file/.test(l.textContent))`)); i++) await sleep(150);
    return opts.ev(`(() => { const li = [...document.querySelectorAll('#checkupOut li')].find((l) => /Speaker model file/.test(l.textContent)); return li && { text: li.textContent, bad: li.textContent.includes('✗') || !!li.querySelector('.lv-bad'), buttons: [...li.querySelectorAll('button, a')].map((b) => b.textContent) }; })()`);
  };
  await setSettings({ voiceOn: false, voiceLearn: false });
  const off = await modelRow();
  check('lite build, voices off: a missing speaker model is not a problem', !!off && !off.bad && /only needed for voice recognition/.test(off.text), JSON.stringify(off));
  await setSettings({ voiceOn: true });
  const on = await modelRow();
  check('lite build, voices on: it is a problem, with a button to Voices', !!on && on.bad && on.buttons.includes('Open Voices'), JSON.stringify(on));
  await press(opts, `[...document.querySelectorAll('#checkupOut button, #checkupOut a')].find((b) => b.textContent === 'Open Voices')`);
  check('"Open Voices" opens the Voices page', (await opts.ev(`document.querySelector('.page.active').id`)) === 'page-voices');

  // ---- every group of choices: one Tab stop, the arrow keys move and choose, and wrap ----
  const at = Date.now() - 3600000;
  await opts.ev(`chrome.storage.local.set(${JSON.stringify({
    meetingIds: ['m1', 'm2'],
    'meeting:m1': { id: 'm1', title: 'Weekly sync', startedAt: at, endedAt: at + 600000, segments: [{ t: 1, src: 'me', text: 'hello' }], mom: '# Weekly sync\n\n## Summary\nDone.', items: { actions: [{ id: 'a1', text: 'Send the report', owner: 'Sam', due: '', status: 'open' }] } },
    'meeting:m2': { id: 'm2', title: 'No minutes', startedAt: at - 100000, endedAt: at - 90000, segments: [] },
  })})`);
  const key = async (pg, name, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }, pg.sessionId);
    await sleep(350);
  };
  const group = (pg, box) => pg.ev(`(() => { const b = [...document.querySelectorAll('${box} [role=radio]')]; return { n: b.length, stops: b.filter((x) => x.tabIndex === 0).length, checked: b.findIndex((x) => x.getAttribute('aria-checked') === 'true'), focus: b.indexOf(document.activeElement), stop: b.findIndex((x) => x.tabIndex === 0) }; })()`);
  const arrows = async (pg, box, label) => {
    const a = await group(pg, box);
    await pg.ev(`document.querySelectorAll('${box} [role=radio]')[${Math.max(0, a.checked)}].focus(); 0`);
    await key(pg, 'ArrowRight', 39);
    const b = await group(pg, box);
    const want = (Math.max(0, a.checked) + 1) % a.n;
    check(`${label}: one Tab stop, ArrowRight chooses the next option`, a.stops === 1 && a.stop === Math.max(0, a.checked) && b.checked === want && b.focus === want && b.stops === 1 && b.stop === want, JSON.stringify([a, b]));
    for (let i = 1; i < a.n; i++) await key(pg, 'ArrowRight', 39);
    const c = await group(pg, box);
    check(`${label}: it wraps at the end`, c.checked === Math.max(0, a.checked) && c.focus === c.checked, JSON.stringify(c));
  };
  const meet = await openPage(url('meetings.html'));
  await arrows(meet, '#filters', 'Meetings filter');
  const act = await openPage(url('actions.html'));
  await arrows(act, '#modes', 'Actions grouping');
  const mom = await openPage(url('mom.html?id=m1'));
  await arrows(mom, '#fmtSwitch', 'Minutes format');
  await press(mom, `document.getElementById('edit')`);
  await arrows(mom, '#edTabs', 'Minutes editor tabs');
  const pop = await openPage(url('popup.html'));
  await pop.ev(`const show = () => { const b = document.getElementById('modeBox'); if (b.classList.contains('hidden')) b.classList.remove('hidden'); }; new MutationObserver(show).observe(document.getElementById('modeBox'), { attributes: true }); show(); 0`); // hidden here: the "active tab" is the popup itself
  await arrows(pop, '#modeSeg', 'Popup meeting mode');

  check('no console errors or exceptions', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.log('FAIL', e.stack || e);
  failed = true;
} finally {
  try {
    await send('Browser.close');
  } catch {}
  proc.kill();
  await sleep(500);
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
  process.exit(failed ? 1 : 0);
}
