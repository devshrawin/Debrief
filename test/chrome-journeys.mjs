// Real Chrome: the minutes editor (saving, leaving the page, Preview), printing, the menus and dialogs of the minutes page.
// Nothing leaves the machine: no model, mail or speech service is set up. Usage: node test/chrome-journeys.mjs
// Env: CHROME (browser path), SHOTS=<dir> to write screenshots into that folder.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as A from '../src/orgtemplate.js';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || '';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-journeys-'));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
const problems = [];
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
    } else if (msg.method === 'Runtime.exceptionThrown') problems.push(`exception: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
    else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') problems.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openPage(url, { width = 1280, height = 900, scheme = 'light', wait = 1500 } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(wait);
  const evaluate = async (expression, gesture = false) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        const v = await evaluate(expr);
        if (v) return v;
      } catch {}
      await sleep(150);
    }
    return false;
  };
  const resize = (w, h = 900) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
  const media = (features, media = '') => send('Emulation.setEmulatedMedia', { media, features }, sessionId);
  const shot = async (name, { full = false } = {}) => {
    if (!SHOTS) return;
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full }, sessionId);
    writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const close = () => send('Target.closeTarget', { targetId });
  return { targetId, sessionId, evaluate, waitFor, resize, media, shot, close };
}
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};

// ---- the data ----
const NOW = Date.now();
// headings without a blank line under them, as the writer produces them: the editor tidies this when it writes it back
const MOM = '# Fare system weekly sync\n## Summary\n- 140 of 180 validators.\n- Go live after the second link is tested.\n## Action Items\n| Action | Owner | Due |\n|---|---|---|\n| Send the plan to every depot | Priya Nair | 30 Oct 2026 |\n';
const facts = A.buildFacts({ meeting: { id: 't', title: 'Weekly sync', url: '', startedAt: NOW - 3600000, endedAt: NOW, invited: [], segments: [], errors: [] }, settings: {}, dir: [], presence: {} });
const TEMPLATE = A.composeMarkdown({ facts, prose: A.guardProse(A.parseModelOutput('## Agenda\n- Budget.\n\n## Discussion\n| Topic | Discussion / Decision Points | Responsibility |\n|---|---|---|\n| Budget | Point one. | Priya |\n\n## Action Items\n| Action Item | Responsibility |\n|---|---|\n| Send file. | Priya |'), A.knownParties({ facts, meeting: { title: 'Weekly sync' }, dir: [] })), review: [] });
const meeting = (id, extra = {}) => ({ id, title: 'Fare system weekly sync', startedAt: NOW - 3600000, endedAt: NOW - 1000, errors: [], emailedAt: 0, mom: MOM, model: 'fake', format: 'standard', decided: true, job: { state: 'done', beat: 1 }, segments: [{ t: 1, src: 'others', text: 'Hello there.' }, { t: 9, src: 'others', text: 'Second line.' }], ...extra });
const settings = { minutesFormat: 'standard', askBeforeWrite: false, calendarLookup: false, emailAuto: false, voiceOn: false, myName: 'Amal Raj' };

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  const URL_ = (p) => `chrome-extension://${id}/${p}`;
  const opts = await openPage(URL_('options.html'), { wait: 1200 });
  const seed = async (...list) => {
    const rec = { settings, meetingIds: list.map((m) => m.id) };
    for (const m of list) rec[`meeting:${m.id}`] = m;
    await opts.evaluate(`(async () => { const all = await chrome.storage.local.get(null); await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('meeting') || k.startsWith('mp:'))); await chrome.storage.local.set(${JSON.stringify(rec)}); })()`);
  };
  const stored = (mid) => opts.evaluate(`chrome.storage.local.get('meeting:${mid}').then((r) => r['meeting:${mid}'] || null)`);
  const open = async (mid, o) => {
    await seed(meeting(mid, o?.extra));
    const p = await openPage(URL_(`mom.html?id=${mid}`), o);
    await p.waitFor(`document.querySelector('#mom h1, #mom .amx')`);
    return p;
  };
  const click = (p, sel) => p.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`, true);
  const tab = (p, v) => click(p, `#edTabs button[data-v="${v}"]`);
  const set = (p, sel, expr) => p.evaluate(`(() => { const f = ${sel}; f.focus(); f.value = ${expr}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const point = `document.querySelector('#edBlocks .ed-list .ed-f')`;
  const addLine = (p, line) => set(p, `document.getElementById('mdEdit')`, `f.value + ${JSON.stringify(line)}`);
  const key = async (p, name, extra = {}) => {
    const k = { Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, Tab: { code: 'Tab', windowsVirtualKeyCode: 9 }, Escape: { code: 'Escape', windowsVirtualKeyCode: 27 } }[name];
    const { text, ...rest } = k;
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, ...k, ...extra }, p.sessionId);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, ...rest }, p.sessionId);
    await sleep(120);
  };
  const focused = (p) => p.evaluate(`(() => { const a = document.activeElement; return a === document.body ? 'BODY' : (a.id || a.textContent.trim().slice(0, 40) || a.tagName); })()`);

  // ===== the editor: what is typed is what is shown and kept =====
  let p = await open('e1');
  await click(p, '#edit');
  await click(p, '#edit');
  await sleep(400);
  let m = await stored('e1');
  const noEdit = () => p.evaluate(`({ chips: document.getElementById('chips').textContent, status: document.getElementById('mailStatus').textContent })`);
  let ui = await noEdit();
  check('Edit then Done with nothing typed changes nothing', m.mom === MOM && !m.editedAt && !/Edited by you/.test(ui.chips) && ui.status === '', JSON.stringify({ ui, editedAt: m.editedAt }));
  await click(p, '#edit');
  await tab(p, 'preview');
  await tab(p, 'text');
  await tab(p, 'edit');
  await click(p, '#edit');
  await sleep(400);
  m = await stored('e1');
  ui = await noEdit();
  check('looking at Preview and Text without typing changes nothing either', m.mom === MOM && !m.editedAt && ui.status === '', JSON.stringify(ui));
  await click(p, '#edit');
  await tab(p, 'text');
  await addLine(p, '\n## Extra\n- typed in text tab\n');
  await sleep(1000);
  await tab(p, 'preview');
  check('the Preview after the Text view shows what was typed there', await p.evaluate(`document.getElementById('mdPreview').textContent.includes('typed in text tab')`));
  await click(p, '#edit');
  await sleep(400);
  m = await stored('e1');
  ui = await noEdit();
  check('Done keeps it, stored and on screen, and marks the minutes as edited', m.mom.includes('typed in text tab') && !!m.editedAt && /Edited by you/.test(ui.chips) && /^Saved/.test(ui.status) && (await p.evaluate(`document.getElementById('mom').textContent.includes('typed in text tab')`)), JSON.stringify(ui));
  await click(p, '#edit');
  await tab(p, 'text');
  await addLine(p, '\n- one more\n');
  await tab(p, 'edit');
  check('after a hand edit of the text, Undo is offered', await p.evaluate(`!document.getElementById('edUndo').disabled`));
  await p.close();

  // ===== leaving the page right after typing =====
  for (const view of ['edit', 'text']) {
    p = await open(`l-${view}`);
    await click(p, '#edit');
    if (view === 'text') {
      await tab(p, 'text');
      await addLine(p, '\nQUICKWORD\n');
    } else await set(p, point, `'QUICKWORD ' + f.value`);
    await sleep(100);
    await p.evaluate(`location.href = 'meetings.html'`);
    await sleep(1200);
    m = await stored(`l-${view}`);
    check(`leaving 100 ms after typing keeps the text (${view} view)`, m.mom.includes('QUICKWORD') && !!m.editedAt, JSON.stringify(m.mom.slice(0, 90)));
    await p.close();
  }
  p = await open('l-hidden');
  await click(p, '#edit');
  await set(p, point, `'HIDDENWORD ' + f.value`);
  await p.evaluate(`(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
  await sleep(150);
  check('hiding the page saves at once, without waiting for the autosave', (await stored('l-hidden')).mom.includes('HIDDENWORD'));
  await set(p, point, `'BLURWORD ' + f.value`);
  await p.evaluate(`document.activeElement.blur()`);
  await sleep(150);
  check('leaving the field saves at once', (await stored('l-hidden')).mom.includes('BLURWORD'));
  await p.close();
  // ===== typed and taken back, or added and left empty: not an edit =====
  const untouched = async (q, mid, name) => {
    await click(q, '#edit');
    await sleep(500);
    const got = await stored(mid);
    const seen = await q.evaluate(`({ chips: document.getElementById('chips').textContent, status: document.getElementById('mailStatus').textContent })`);
    check(name, got.mom === MOM && !got.editedAt && !/Edited by you/.test(seen.chips) && seen.status === '', JSON.stringify({ seen, editedAt: got.editedAt, mom: got.mom.slice(0, 90) }));
  };
  for (const [mid, view] of [['un-edit', 'edit'], ['un-text', 'text']]) {
    p = await open(mid);
    await click(p, '#edit');
    if (view === 'text') {
      await tab(p, 'text');
      await set(p, `document.getElementById('mdEdit')`, `f.value + 'abc'`);
      await set(p, `document.getElementById('mdEdit')`, `f.value.slice(0, -3)`);
    } else {
      await set(p, point, `'abc'`);
      await click(p, '#edUndo');
    }
    await untouched(p, mid, `typing and ${view === 'text' ? 'deleting it again (Text view)' : 'Undo before any save'} is not an edit`);
    await p.close();
  }
  p = await open('un-empty');
  await click(p, '#edit');
  await click(p, '#edBlocks .ed-list + .ed-add');
  await sleep(900);
  await untouched(p, 'un-empty', 'adding an empty point is not an edit');
  await p.close();
  p = await open('un-saved');
  await click(p, '#edit');
  await set(p, point, `'abc'`);
  await sleep(1000);
  const autosaved = (await stored('un-saved')).mom.includes('- abc');
  await click(p, '#edUndo');
  await click(p, '#edit');
  await sleep(500);
  m = await stored('un-saved');
  check('undoing a change that was already autosaved writes the undone text', autosaved && m.mom.includes('140 of 180 validators') && !m.mom.includes('- abc') && !!m.editedAt, JSON.stringify(m.mom.slice(0, 90)));
  await p.close();

  // ===== notes, title and attendees: leaving right after typing keeps them =====
  const typedBoxes = [['notes', (x) => x.notes], ['title', (x) => x.title], ['attendees', (x) => (x.attendees || []).join(' ')]];
  for (const [field, read] of typedBoxes) {
    for (const how of ['leaving the page', 'closing the tab']) {
      const mid = `box-${field}-${how[0]}`;
      p = await open(mid);
      await set(p, `document.getElementById('${field}')`, `'ZQWORD'`);
      await sleep(100);
      if (how === 'leaving the page') await p.evaluate(`location.href = 'meetings.html'`);
      else await p.close();
      await sleep(1200);
      m = await stored(mid);
      check(`${how} 100 ms after typing keeps the ${field}`, String(read(m)).includes('ZQWORD'), JSON.stringify(read(m)));
      if (how === 'leaving the page') await p.close();
    }
  }
  const kept = { notes: 'Old note', attendees: ['Priya Nair', 'Ravi'] };
  p = await open('box-none', { extra: kept });
  await p.evaluate(`location.href = 'meetings.html'`);
  await sleep(1200);
  m = await stored('box-none');
  check('leaving without typing changes neither notes, title nor attendees', m.notes === kept.notes && m.title === 'Fare system weekly sync' && JSON.stringify(m.attendees) === JSON.stringify(kept.attendees), JSON.stringify([m.notes, m.title, m.attendees]));
  await p.close();

  // ===== printing =====
  p = await open('pr');
  await p.evaluate(`window.print = () => (window.__seen = document.getElementById('mom').getClientRects().length > 0)`);
  for (const t of ['tabSp', 'tabTr']) {
    await click(p, `#${t}`);
    await p.evaluate(`window.__seen = null`);
    await click(p, '#print');
    check(`Print / PDF from the ${t === 'tabSp' ? 'Speakers' : 'Transcript'} tab prints the minutes`, (await p.evaluate(`window.__seen`)) === true);
  }
  // dark theme on paper
  const contrast = `(() => { const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; return ['#title', '#meta span', '#mom h2', '#mom li', '#mom th', '#mom td'].map((s) => [s, Math.round(105 / (lum(getComputedStyle(document.querySelector(s)).color) + 0.05)) / 100]); })()`;
  const screenColour = () => p.evaluate(`getComputedStyle(document.querySelector('#mom li')).color`);
  await click(p, '#tabMom');
  for (const how of ['chosen', 'from the computer']) {
    await p.evaluate(how === 'chosen' ? `document.documentElement.dataset.theme = 'dark'` : `delete document.documentElement.dataset.theme`);
    const features = [{ name: 'prefers-color-scheme', value: how === 'chosen' ? 'light' : 'dark' }];
    await p.media(features);
    await sleep(300);
    const onScreen = await screenColour();
    await p.media(features, 'print');
    await sleep(300);
    const c = await p.evaluate(contrast);
    check(`dark theme (${how}): the screen stays light on dark, paper gets dark text`, onScreen === 'rgb(242, 246, 250)' && c.every((x) => x[1] >= 4.5), JSON.stringify({ onScreen, c }));
    await p.media(features);
  }
  await p.close();

  // ===== the organisation template on paper: one page, no page title beside the document's own =====
  const headRects = (q) => q.evaluate(`[document.querySelector('.page-head').getClientRects().length, document.querySelector('#title').getClientRects().length, document.querySelector('#meta').getClientRects().length]`);
  p = await open('pr-tpl', { extra: { mom: TEMPLATE, format: 'template' } });
  const { data } = await send('Page.printToPDF', { preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, printBackground: true }, p.sessionId);
  const pdf = Buffer.from(data, 'base64');
  if (SHOTS) writeFileSync(path.join(SHOTS, 'template.pdf'), pdf);
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  check('template minutes print as one A4 page', pages === 1, `${pages} pages`);
  await p.media([], 'print');
  await sleep(300);
  check('on paper the template carries its own title: the page title is left out', (await headRects(p))[0] === 0, JSON.stringify(await headRects(p)));
  const corner = await p.evaluate(`(() => { const s = getComputedStyle(document.getElementById('mom')); return [s.borderTopLeftRadius, s.overflowX]; })()`);
  check('on paper the template is neither rounded nor clipped', corner[0] === '0px' && corner[1] === 'visible', JSON.stringify(corner));
  await click(p, '#tabTr');
  await sleep(300);
  check('printing the Transcript tab of a template meeting keeps the title', (await headRects(p)).every((n) => n > 0), JSON.stringify(await headRects(p)));
  await p.close();
  p = await open('pr-std');
  await p.media([], 'print');
  await sleep(300);
  check('standard minutes still print with their title and date', (await headRects(p)).every((n) => n > 0), JSON.stringify(await headRects(p)));
  await p.close();

  // ===== the Preview looks like the minutes; the editor's add buttons keep their words =====
  for (const [mid, mom] of [['v-std', MOM], ['v-tpl', TEMPLATE]]) {
    for (const width of [1280, 360]) {
      p = await open(mid, { width, extra: { mom } });
      const measure = (root) => p.evaluate(`(() => { const r = document.getElementById('${root}'); const s = (sel, k) => { const e = r.querySelector(sel); return e ? getComputedStyle(e)[k] : ''; }; const li = r.querySelector('ul > li'); return { pad: getComputedStyle(r).paddingLeft, ul: s('ul', 'paddingLeft'), h2: s('h2', 'fontSize') + ' ' + s('h2', 'color'), inset: li ? li.getBoundingClientRect().left - 22 - r.getBoundingClientRect().left : 99, over: document.documentElement.scrollWidth - innerWidth }; })()`);
      const page = await measure('mom');
      await p.shot(`${mid}-page-${width}`);
      await click(p, '#edit');
      await tab(p, 'preview');
      await sleep(400);
      const prev = await measure('mdPreview');
      check(`Preview matches the finished page (${mid === 'v-std' ? 'standard' : 'template'}, ${width} px)`, prev.pad === page.pad && prev.ul === page.ul && prev.h2 === page.h2 && prev.inset >= (mid === 'v-std' ? 16 : 0) && prev.over <= 0, JSON.stringify({ page, prev }));
      await p.shot(`${mid}-preview-${width}`, { full: true });
      await p.close();
    }
  }
  for (const scheme of ['light', 'dark']) {
    p = await open('h', { scheme });
    await click(p, '#edit');
    await send('DOM.enable', {}, p.sessionId);
    await send('CSS.enable', {}, p.sessionId);
    const { root } = await send('DOM.getDocument', {}, p.sessionId);
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '.ed-add' }, p.sessionId);
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] }, p.sessionId);
    await sleep(400);
    const c = await p.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.ed-add')); return [s.color, s.backgroundColor]; })()`);
    const rgb = (x) => (x.startsWith('color(') ? x.match(/[\d.]+/g).map((v, i) => (i < 3 ? v * 255 : +v)) : x.match(/[\d.]+/g).map(Number));
    const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [lum(rgb(c[0])), lum(rgb(c[1]))].sort((x, y) => y - x);
    check(`an add button pointed at stays readable (${scheme})`, (a + 0.05) / (b + 0.05) >= 4.5 && (rgb(c[1])[3] ?? 1) === 1, JSON.stringify(c));
    await p.close();
  }

  // ===== menus stay inside the window =====
  p = await open('mn');
  for (const width of [360, 390, 400, 480, 760, 1280]) {
    await p.resize(width);
    await sleep(200);
    for (const menu of ['exportMenu', 'moreMenu']) {
      await click(p, `#${menu} > summary`);
      await sleep(150);
      const r = await p.evaluate(`(() => { const l = document.querySelector('#${menu} .menu-list'); const r = l.getBoundingClientRect(); const hit = [...l.querySelectorAll('button')].filter((b) => b.getClientRects().length).every((b) => { const q = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)); }); return { l: r.left, r: r.right, w: innerWidth, sw: document.documentElement.scrollWidth, hit }; })()`);
      check(`the ${menu} list is inside a ${width} px window and every item can be pressed`, r.l >= 0 && r.r <= r.w && r.sw <= r.w && r.hit, JSON.stringify(r));
      await p.shot(`${menu}-${width}`);
      await click(p, `#${menu} > summary`);
      await sleep(100);
    }
  }
  await p.resize(1280);

  // ===== focus: menus, the Send box, naming a line, removing a point =====
  const openMenus = () => p.evaluate(`document.querySelectorAll('details.menu[open]').length`);
  await p.evaluate(`document.querySelector('#exportMenu > summary').click(); [...document.querySelectorAll('#exportMenu .menu-list button')].filter((b) => b.getClientRects().length && !b.disabled).at(-1).focus()`);
  await key(p, 'Tab');
  check('tabbing past the last item closes the menu', (await openMenus()) === 0 && (await focused(p)) !== 'BODY', await focused(p));
  await p.evaluate(`document.querySelector('#exportMenu > summary').focus()`);
  await key(p, 'Enter');
  await key(p, 'Tab');
  await key(p, 'Escape');
  check('Escape still closes a menu and returns to its button', (await openMenus()) === 0 && (await p.evaluate(`document.activeElement === document.querySelector('#exportMenu > summary')`)));
  await click(p, '#shareOpen');
  await p.evaluate(`document.querySelector('#shareBox > summary').focus()`);
  await key(p, 'Enter');
  await sleep(200);
  check('closing the Send box moves the focus to the button that opens it', (await focused(p)) === 'shareOpen', await focused(p));
  await click(p, '#tabTr');
  const chip = `document.querySelectorAll('#transcript .who.pick')[1]`;
  const onChip = () => p.evaluate(`document.activeElement === ${chip}`);
  await click(p, '#transcript .tline ~ .tline .who.pick');
  await p.evaluate(`[...document.querySelectorAll('.namemenu button, .namemenu input')].at(-1).focus()`);
  await key(p, 'Tab');
  check('tabbing past the end of the name menu closes it and returns to the label', !(await p.evaluate(`!!document.querySelector('.namemenu')`)) && (await onChip()), await focused(p));
  await click(p, '#transcript .tline ~ .tline .who.pick');
  await p.evaluate(`[...document.querySelectorAll('.namemenu .nm-list button')].find((b) => b.textContent === 'Amal Raj').click()`);
  await sleep(500);
  check('after picking a name the focus is on that line\'s label', (await onChip()) && (await p.evaluate(`${chip}.textContent`)) === 'Amal Raj', await focused(p));
  await click(p, '#tabMom');
  await click(p, '#edit');
  await click(p, '#edBlocks .ed-list .ed-x');
  check('removing a point keeps the focus in the list', (await p.evaluate(`document.activeElement.value`)) === 'Go live after the second link is tested.', await focused(p));
  await p.close();

  // ===== one way to write a meeting's time =====
  for (const locale of ['en-IN', 'en-GB']) {
    await seed(meeting('t1'), meeting('t2', { startedAt: NOW - 90000000, endedAt: NOW - 89000000 }));
    const times = [];
    for (const page of ['mom.html?id=t1', 'meetings.html']) {
      const q = await openPage('about:blank', { wait: 100 });
      await send('Emulation.setLocaleOverride', { locale }, q.sessionId);
      await send('Page.navigate', { url: URL_(page) }, q.sessionId);
      await sleep(1500);
      const want = await q.evaluate(`new Date(${NOW - 3600000}).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })`);
      if (page !== 'meetings.html') { await q.evaluate(`document.querySelector('.mainnav a[href="meetings.html"]').click()`); await sleep(500); }
      const texts = page === 'meetings.html' ? await q.evaluate(`[...document.querySelectorAll('.mt-meta')].map((e) => e.textContent)`) : await q.evaluate(`[document.querySelector('#meta span').textContent, document.querySelector('#navItems [aria-current] .m').textContent]`);
      times.push({ want, ok: texts.length > 0 && texts.slice(0, page === 'meetings.html' ? 1 : 2).every((x) => x.includes(want)), texts });
      await send('Emulation.setLocaleOverride', {}, q.sessionId);
      await q.close();
    }
    check(`the list at the side, the title and the Meetings page write the same time (${locale})`, times.every((x) => x.ok) && times[0].want === times[1].want, JSON.stringify(times));
  }

  // ===== deleting: a held key must not confirm =====
  p = await open('del');
  const dialog = () => p.evaluate(`!!document.querySelector('dialog.dbmodal')`);
  await p.evaluate(`document.querySelector('#moreMenu > summary').click(); document.getElementById('del').focus()`);
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter }, p.sessionId);
  for (let i = 0; i < 5; i++) await send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: true, ...enter }, p.sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, p.sessionId);
  await sleep(600);
  check('holding Enter on "Delete meeting" deletes nothing', !!(await stored('del')) && (await p.evaluate(`location.pathname`)) === '/mom.html');
  for (let i = 0; i < 30 && !(await dialog()); i++) await sleep(100);
  check('and asks once, not once per repeat of the key', (await p.evaluate(`document.querySelectorAll('dialog.dbmodal').length`)) === 1);
  await key(p, 'Escape');
  await p.evaluate(`document.querySelector('#moreMenu > summary').click(); document.getElementById('del').focus()`);
  await key(p, 'Enter');
  for (let i = 0; i < 30 && !(await dialog()); i++) await sleep(100);
  check('the delete question starts on Cancel', (await dialog()) && (await focused(p)) === 'Cancel', await focused(p));
  await p.shot('delete-dialog');
  await key(p, 'Escape');
  check('Escape on it returns the focus to the More button', !(await dialog()) && (await p.evaluate(`document.activeElement === document.querySelector('#moreMenu > summary')`)), await focused(p));
  await p.evaluate(`document.querySelector('#moreMenu > summary').click(); document.getElementById('del').click()`, true);
  await sleep(200);
  await p.evaluate(`[...document.querySelectorAll('dialog.dbmodal button')].find((b) => b.textContent === 'Delete meeting').click()`, true);
  await sleep(800);
  check('pressing "Delete meeting" in the question still deletes', !(await stored('del')));

  check('no errors on any page', !problems.length, problems.join(' | ').slice(0, 600));
} catch (e) {
  console.log(`FAIL ${e.stack}`);
  failed = true;
} finally {
  proc.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);
