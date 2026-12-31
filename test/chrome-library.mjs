// The Meetings, Actions and Ask pages in real Chrome: focus, live updates, search messages, source links. The model is a
// stand-in for fetch; nothing leaves the machine. Needs a build. Usage: CHROME=/path/to/chrome node test/chrome-library.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(path.join(tmpdir(), 'debrief-lib-'));
const EXT = path.join(work, 'ext');
cpSync(path.resolve('extension'), EXT, { recursive: true, filter: (s) => !s.includes(path.join('extension', 'models')) });
const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${path.join(work, 'p')}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let id = 1;
let buf = '';
const waiting = new Map();
const errors = [];
proc.stdio[4].on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
    const m = JSON.parse(buf.slice(0, i));
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    waiting.get(m.id)?.(m.result ?? m.error);
  }
});
const send = (method, params = {}, sessionId) => new Promise((r) => { waiting.set(id, r); proc.stdio[3].write(`${JSON.stringify({ id: id++, method, params, sessionId })}\0`); });
const ext = (await send('Extensions.loadUnpacked', { path: EXT })).id;
await sleep(800);
async function open(page, { width = 1280, wait = 1300 } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, s);
  await send('Page.enable', {}, s);
  await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, s);
  await send('Page.navigate', { url: `chrome-extension://${ext}/${page}` }, s);
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  await sleep(wait);
  // SHOTS=<folder> keeps pictures of what was checked
  const shot = async (name) => { if (process.env.SHOTS) writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', {}, s)).data, 'base64')); };
  const size = (w) => send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false }, s);
  return { ev, shot, size, cdp: (method, params) => send(method, params, s), front: () => send('Target.activateTarget', { targetId }), close: () => send('Target.closeTarget', { targetId }) };
}

const now = Date.now();
const settings = { llmProvider: 'anthropic', anthropicModel: 'claude-3', anthropicKey: 'test-key', askExpand: false };
const base = { segments: [{ t: 1, src: 'me', text: 'hello' }], errors: [], url: 'https://meet.google.com/a' };
const at = (hoursAgo) => ({ startedAt: now - hoursAgo * 3600e3, endedAt: now - hoursAgo * 3600e3 + 1800e3 });
const store = await open('options.html');
const seed = (meetings) => store.ev(`(async () => { await chrome.storage.local.clear(); await chrome.storage.local.set(${JSON.stringify({ settings, ...Object.fromEntries(meetings.map((m) => [`meeting:${m.id}`, m])), meetingIds: meetings.map((m) => m.id) })}); })()`);
const patch = (mid, fields) => store.ev(`chrome.storage.local.get('meeting:${mid}').then((x) => chrome.storage.local.set({ 'meeting:${mid}': { ...x['meeting:${mid}'], ...${JSON.stringify(fields)} } }))`);
const drop = (mid) => store.ev(`chrome.storage.local.get('meetingIds').then(async (x) => { await chrome.storage.local.set({ meetingIds: x.meetingIds.filter((i) => i !== '${mid}') }); await chrome.storage.local.remove('meeting:${mid}'); })`);

// ---------------- Ask ----------------
// a stand-in for the model: each request takes the next plan ('503', 'break', or the words to stream)
const MOCK = `(() => {
  window.asked = [];
  window.plan = [];
  const real = window.fetch.bind(window);
  const enc = new TextEncoder();
  const ev = (o) => enc.encode('data: ' + JSON.stringify(o) + '\\n\\n');
  const delta = (text) => ev({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
  window.fetch = async (url, init) => {
    if (!String(url).startsWith('http')) return real(url, init);
    window.asked.push(String(init?.body || ''));
    const step = window.plan.shift() || 'fine';
    if (step === '503') return new Response('bad', { status: 503 });
    return new Response(new ReadableStream({ async start(c) {
      c.enqueue(ev({ type: 'message_start', message: { usage: { input_tokens: 5 } } }));
      if (step === 'break') { c.enqueue(delta('PART-ONE ')); c.enqueue(ev({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })); return c.close(); }
      c.enqueue(delta(step.replace(/^slow:/, '')));
      if (step.startsWith('slow:')) await new Promise((r) => setTimeout(r, 2500));
      c.enqueue(ev({ type: 'message_stop' }));
      c.close();
    } }), { status: 200 });
  };
})()`;
const askPage = async () => { const p = await open('ask.html'); await p.front(); await p.ev(MOCK); return p; };
const askNow = (p, q, ...steps) => p.ev(`(() => { window.plan.push(...${JSON.stringify(steps)}); const i = document.querySelector('#askBox input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
const answer = (p) => p.ev(`document.querySelector('.ask-a')?.textContent || ''`);
const count = (p) => p.ev(`document.getElementById('count').textContent`);
const scopeTo = (p, v) => p.ev(`(async () => { const s = document.getElementById('scope'); s.value = '${v}'; await s.onchange(); })()`);

const chunked = { id: 'm4', title: 'Chunked', ...at(9), mom: '', errors: [], parts: { segments: { first: 0, chunks: 1, size: 200 } } };
await seed([{ ...base, id: 'm1', title: '[Urgent] review', ...at(3), mom: '', segments: [{ t: 1, src: 'me', text: 'Opening words.' }, { t: 20.7, src: 'me', text: 'The budget was raised.' }, ...Array.from({ length: 60 }, (_, i) => ({ t: 30 + i * 9, src: 'others', text: `Line ${i} of the talk.` }))] }, { ...base, id: 'm2', title: 'Second', ...at(5), mom: '# two' }, { ...base, id: 'm3', title: 'Third', ...at(7), mom: '# three' }, chunked]);
await store.ev(`chrome.storage.local.set({ 'mp:m4:segments:0': [{ t: 1, src: 'me', text: 'First line.' }] })`);
let a = await askPage();
check('the privacy note says what is sent', await a.ev(`(() => { const t = document.querySelector('.privacy').textContent; return !t.includes('2 to 6') && t.includes('in full') && t.includes('up to 24'); })()`));
await scopeTo(a, 'pick');
await askNow(a, 'anything');
await sleep(500);
check('nothing ticked: the answer says so and no request is made', (await answer(a)).includes('No meeting is ticked') && (await a.ev(`window.asked.length`)) === 0 && (await a.ev(`document.querySelector('.ask-a').classList.contains('nomatch')`)), await answer(a));
await a.ev(`document.querySelector('#pickList input').click()`);
await sleep(300);
check('ticking a meeting counts it', /^1 meeting\b/.test(await count(a)) && (await count(a)).includes('1 picked'), await count(a));
check('a row in the pick list shows the start time', await a.ev(`/, \\d\\d:\\d\\d/.test(document.querySelector('#pickList .m').textContent)`));
await a.ev(`document.querySelector('#pickList input').click()`);
await sleep(300);
check('unticking takes it away', /^0 meetings/.test(await count(a)), await count(a));
await scopeTo(a, 'range');
await a.ev(`(async () => { document.getElementById('dateTo').value = '2001-01-01'; await document.getElementById('dateTo').onchange(); })()`);
await askNow(a, 'anything');
await sleep(500);
check('an empty range: the answer says so', (await answer(a)).includes('No meeting falls in that time') && (await a.ev(`window.asked.length`)) === 0, await answer(a));
await scopeTo(a, 'all');
await drop('m3');
await sleep(1200);
check('a meeting deleted elsewhere leaves the count', /^3 meetings/.test(await count(a)), await count(a));
await store.ev(`chrome.storage.local.set({ 'mp:m4:segments:0': [{ t: 1, src: 'me', text: 'First line.' }, { t: 9, src: 'me', text: 'A line added while recording.' }] })`);
await askNow(a, 'what was added');
await sleep(600);
check('a line added to a transcript chunk reaches the next question', await a.ev(`window.asked.at(-1).includes('A line added while recording.')`));
await a.close();

a = await askPage();
const label = await a.ev(`new Date(${now - 3 * 3600e3}).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })`);
await askNow(a, 'what about the budget', `It was raised [(Urgent) review, ${label}, 00:20] and noted [(Urgent) review, ${label}, minutes].`);
await sleep(800);
const chips = await a.ev(`[...document.querySelectorAll('.ask-a a.src')].map((x) => x.textContent)`);
const links = await a.ev(`[...document.querySelectorAll('.ask-srcs a')].map((x) => [x.textContent, x.getAttribute('href')])`);
check('a cited time stays on its chip; a citation without one is only the number', chips.length === 2 && /00:20$/.test(chips[0]) && /^\d$/.test(chips[1]) && !(await answer(a)).includes('[('), { chips, text: await answer(a) });
check('the sources link to the moment', links.some(([t, h]) => t === '00:20' && h === 'mom.html?id=m1&t=20'), links);
await a.shot('ask-times');
await a.size(360);
await sleep(400);
check('the time links fit a narrow window', await a.ev(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
await a.ev(`document.querySelector('.ask-a').scrollIntoView()`);
await a.shot('ask-times-360');
await a.close();

a = await askPage();
await askNow(a, 'busy', '503', '503', '503');
await sleep(600);
await a.ev(`[...document.querySelectorAll('.ask-row button')].find((b) => b.textContent === 'Stop').click()`);
await sleep(300);
check('Stop ends the wait before a retry at once', (await answer(a)) === 'Stopped.' && (await a.ev(`!document.querySelector('.ask-row .primary').disabled && window.asked.length === 1`)), await answer(a));
await a.ev(`(() => { window.plan.length = 0; })()`);
await askNow(a, 'broken', 'break', 'slow:PART-TWO ');
await sleep(5200);
check('a retry does not show the broken first attempt', (await answer(a)).includes('PART-TWO') && !(await answer(a)).includes('PART-ONE'), await answer(a));
await sleep(2500);
const before = await a.ev(`[window.asked.length, document.querySelectorAll('.ask-turn').length]`);
await a.ev(`(() => { const i = document.querySelector('#askBox input'); i.value = 'twice'; for (let k = 0; k < 2; k++) i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
await sleep(700);
const after = await a.ev(`[window.asked.length, document.querySelectorAll('.ask-turn').length]`);
check('two quick presses send one question', after[0] === before[0] + 1 && after[1] === before[1] + 1, { before, after });
await a.close();

for (const title of ['_Weekly_ sync', '~~Old~~ plan', 'a \\\\ b', 'www.acme.com review']) {
  await seed([{ ...base, id: 'm1', title, ...at(3), mom: '', segments: [{ t: 1, src: 'me', text: 'The budget was raised.' }] }]);
  a = await askPage();
  // the answer cites exactly the header that was sent, with a time added: the first answer only brings out the request
  await askNow(a, 'what about the budget', 'fine');
  await sleep(700);
  const header = await a.ev(`(() => { const text = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(text).join('\\n') : ''); return /\\[([^\\[\\]\\n]*\\d{4})\\]/.exec(text(JSON.parse(window.asked.at(-1)).messages))?.[1] || ''; })()`);
  await askNow(a, 'and the budget', `It was raised [${header}, 00:01].`);
  await sleep(800);
  const got = await a.ev(`(() => { const x = [...document.querySelectorAll('.ask-turn')].find((t) => t.textContent.includes('and the budget')).querySelector('.ask-a'); return [x.querySelectorAll(':scope > :not(.ask-src) a.src').length, [...x.querySelectorAll(':scope > p:not(.hint)')].map((e) => e.textContent).join()]; })()`);
  check(`a citation of "${title}" becomes a chip`, !!header && got[0] === 1 && !got[1].includes('['), { header, got });
  await a.close();
}

await seed([]);
a = await askPage();
await askNow(a, 'anything');
await sleep(500);
check('with no meetings at all the old answer stays', (await answer(a)).trim() === 'There are no meetings to search yet.' && (await a.ev(`window.asked.length`)) === 0, await answer(a));
await a.close();

// ---------------- the places links lead to ----------------
const items = { actions: [{ id: 'a1', text: 'Order the link', owner: 'Priya', status: 'open' }] };
const tail = Array.from({ length: 40 }, (_, i) => `- follow-up note ${i}`).join('\n');
const long = `# Notes\n\n${Array.from({ length: 60 }, (_, i) => `- point ${i} about the plan`).join('\n')}\n\n## Action Items\n\n| # | Action | Owner |\n|---|---|---|\n| 1 | Order the link | Priya |\n\n## Notes after\n\n${tail}\n`;
const talk = Array.from({ length: 80 }, (_, i) => ({ t: i * 10, src: 'others', text: `Line ${i} of the talk.` }));
await seed([{ ...base, id: 'm1', title: 'Long', ...at(3), mom: long, items, segments: talk }]);
let m = await open('mom.html?id=m1#actions', { wait: 2000 });
const top = () => m.ev(`(() => { const e = document.getElementById('actions'); return e && [e.getBoundingClientRect().top, innerHeight, document.activeElement === e]; })()`);
check('#actions scrolls to the action table', await m.ev(`(() => { const e = document.getElementById('actions'); const t = e?.getBoundingClientRect().top; return !!e && t >= 0 && t <= 250 && document.activeElement === e; })()`), await top());
await m.shot('mom-actions');
await m.close();
m = await open('mom.html?id=m1', { wait: 2000 });
check('without the hash the page stays at the top, on Minutes', await m.ev(`scrollY === 0 && !document.getElementById('momTab').classList.contains('hidden')`));
await m.close();
m = await open('mom.html?id=m1&t=200', { wait: 2000 });
check('?t= opens the transcript at that line', await m.ev(`(() => { const r = document.activeElement; const b = r.getBoundingClientRect(); return !document.getElementById('trTab').classList.contains('hidden') && r.classList.contains('tline') && r.textContent.includes('Line 20 ') && b.top >= 0 && b.bottom <= innerHeight; })()`), await m.ev(`document.activeElement.outerHTML.slice(0, 200)`));
await m.shot('mom-time');
await m.close();

// ---------------- Actions ----------------
const acts = (n, extra = {}) => ({ actions: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, text: `Task ${i}`, status: 'open', ...extra })) });
await seed([{ ...base, id: 'm1', title: 'One', ...at(3), mom: '# x', items: acts(6) }, { ...base, id: 'm2', title: 'Two', ...at(5), mom: '# y', items: acts(2) }]);
let p = await open('actions.html');
const n = () => p.ev(`[document.querySelectorAll('.ac-row').length, document.getElementById('counts').textContent]`);
await p.front();
await p.ev(`document.querySelector('.ac-row[data-key="m1/a1"] input').focus()`);
await patch('m2', { items: { actions: [{ id: 'a0', text: 'Task 0', status: 'done', doneAt: now }, { id: 'a1', text: 'Task 1', status: 'open' }] } });
await sleep(900);
check('an action ticked elsewhere leaves the list and the count', (await n())[0] === 7 && /^7 open/.test((await n())[1]), await n());
check('the focused box keeps the focus through an outside change', (await p.ev(`document.activeElement.closest('.ac-row')?.dataset.key`)) === 'm1/a1');
await drop('m2');
await sleep(900);
check('a meeting deleted elsewhere leaves the list', (await n())[0] === 6 && /^6 open/.test((await n())[1]), await n());
await p.ev(`document.querySelectorAll('.ac-row input').forEach((c) => c.click())`);
await sleep(1500);
check('six ticks at once are all saved', await p.ev(`chrome.storage.local.get('meeting:m1').then((x) => x['meeting:m1'].items.actions.every((a) => a.status === 'done'))`));
await p.close();

await seed([{ ...base, id: 'm1', title: 'One', ...at(3), mom: '# x', items: acts(2) }]);
p = await open('actions.html');
await p.front();
await p.ev(`(() => { const c = document.querySelector('.ac-row input'); c.focus(); c.click(); })()`);
await sleep(900);
await p.ev(`document.getElementById('undo').click()`);
await sleep(600);
check('after Undo the reopened action has the focus', (await p.ev(`document.activeElement.closest('.ac-row')?.dataset.key`)) === 'm1/a0', await p.ev(`document.activeElement.outerHTML`));
for (const i of [0, 1]) {
  await p.ev(`(() => { const c = document.querySelector('.ac-row input'); c.focus(); c.click(); })()`);
  await sleep(900);
}
check('after the last action the focus is in the search box', (await p.ev(`document.activeElement.id`)) === 'q', await p.ev(`document.activeElement.outerHTML.slice(0, 100)`));
const emptyText = () => p.ev(`document.querySelector('.ac-empty').textContent`);
check('all done: the page says to switch on Show done', (await emptyText()).includes('Switch on Show done'), await emptyText());
await patch('m1', { items: acts(1, { status: 'done', doneAt: now - 90 * 864e5 }) });
await sleep(900);
await p.ev(`document.getElementById('showDone').click()`);
check('all done long ago with Show done on: no advice to switch it on', (await emptyText()).includes('looks back 30 days') && !(await emptyText()).includes('Switch on'), await emptyText());
await patch('m1', { items: { actions: [] } });
await sleep(900);
check('no meeting had an action: the page does not claim they are done', (await emptyText()).includes('None of your meetings had an action'), await emptyText());
await p.close();

await seed([{ ...base, id: 'm1', title: 'One', ...at(3), mom: '# x', items: acts(2) }, { ...base, id: 'm2', title: 'Two', ...at(5), mom: '# y', items: acts(2) }]);
p = await open('actions.html');
await p.front();
const where = () => p.ev(`(() => { const e = document.activeElement; return e.id || e.closest('.ac-row')?.dataset.key || e.getAttribute('href') || e.tagName; })()`);
await p.ev(`document.querySelector('.ac-group h2 a[href="mom.html?id=m1#actions"]').focus()`);
await patch('m2', { title: 'Two again' });
await sleep(900);
check('a focused heading link keeps the focus through an outside change', (await where()) === 'mom.html?id=m1#actions' && (await p.ev(`document.getElementById('list').textContent.includes('Two again')`)), await where());
await p.ev(`document.querySelector('.ac-row[data-key="m2/a1"] input').focus(); document.dispatchEvent(new Event('visibilitychange'))`);
await sleep(600);
check('coming back to the tab keeps the focused box', (await where()) === 'm2/a1', await where());
await drop('m2');
await sleep(900);
check('when the focused action is deleted elsewhere the search box has the focus', (await where()) === 'q', await where());
await patch('m1', { title: 'One again' });
await sleep(900);
check('an outside change leaves the focus in the search box', (await where()) === 'q', await where());
await p.close();

// ---------------- Meetings ----------------
await seed([{ ...base, id: 'm1', title: 'Vendor call', ...at(1), mom: '' }, { ...base, id: 'm2', title: 'Plain ready', ...at(2), mom: '# ok' }]);
p = await open('meetings.html');
await p.front();
const type = (q) => p.ev(`(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(q)}; q.oninput(); })()`);
const found = () => p.ev(`document.getElementById('found').textContent`);
await type('plain');
await sleep(800);
check('one match is announced', (await found()) === '1 meeting found', await found());
await type('zzzz');
await sleep(800);
check('no match is announced', (await found()) === 'No meeting found', await found());
await type('');
check('a cleared search says nothing', (await found()) === '');
await p.ev(`document.querySelector('[data-f=todo]').click()`);
await type('plain');
check('a match hidden by "Needs you" is pointed out', (await p.ev(`document.getElementById('list').textContent`)).includes('Choose All'), await p.ev(`document.getElementById('list').textContent`));
await p.ev(`document.querySelector('[data-f=all]').click()`);
check('All shows it', (await p.ev(`document.querySelectorAll('.mt-row').length`)) === 1);
await p.ev(`document.querySelector('[data-f=todo]').click()`);
await sleep(800);
check('the result text follows the filter', (await found()) === 'No meeting found', await found());
await p.ev(`document.querySelector('[data-f=all]').click()`);
await sleep(800);
check('and says what All shows', (await found()) === '1 meeting found', await found());
await type('');
await p.ev(`document.querySelector('[data-f=todo]').click()`);
await sleep(800);
check('with no search, changing the filter says nothing', (await found()) === '', await found());
await p.ev(`document.querySelector('[data-f=all]').click()`);
await type('plain');
await type('zzzz');
const enter = (composing) => p.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: ${composing} }))`);
await enter(true);
await sleep(500);
check('Enter that accepts a typed word stays on the page', (await p.ev(`location.pathname`)) === '/meetings.html');
await type('');
await p.ev(`document.querySelector('.mt-row[data-id=m1] .mt-del').focus(); document.activeElement.click()`);
await sleep(4600);
check('when the Delete question times out the focus stays on that row', await p.ev(`document.activeElement.matches('.mt-row[data-id=m1] .mt-del')`), await p.ev(`document.activeElement.outerHTML.slice(0, 120)`));
await p.ev(`document.querySelector('.mt-row[data-id=m1] .mt-del').click(); document.getElementById('q').focus()`);
await sleep(4600);
check('a time-out does not take the focus from the search box', (await p.ev(`document.activeElement.id`)) === 'q');
await p.ev(`document.querySelector('.mt-row[data-id=m2] .mt-open').focus()`);
await patch('m1', { title: 'Vendor call 2' });
await sleep(800);
check('a redraw keeps the focus on the same title link', await p.ev(`document.activeElement.matches('.mt-row[data-id=m2] .mt-open') && document.querySelector('.mt-title').textContent === 'Vendor call 2'`), await p.ev(`document.activeElement.outerHTML.slice(0, 120)`));
await p.ev(`(() => { const D = Date; window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + 864e5])); } static now() { return D.now() + 864e5; } }; })()`);
const head = () => p.ev(`document.querySelector('.mt-group h2').textContent`);
const was = await head();
await p.ev(`document.dispatchEvent(new Event('visibilitychange'))`);
await sleep(600);
// the seeded meetings started an hour or two ago, which can be before midnight
check('past midnight the day headings move on', (await head()) !== was && !(await head()).includes('Today'), { was, now: await head() });
await enter(false);
await sleep(300);
await type('zzzz');
await enter(false);
await sleep(900);
check('a plain Enter with no match asks', (await p.ev(`location.pathname + location.search`)) === '/ask.html?q=zzzz', await p.ev(`location.href`));
await p.close();

await seed([{ ...base, id: 'm1', title: 'Only', ...at(1), mom: '# ok' }]);
p = await open('meetings.html');
const clear = () => p.ev(`(() => { document.getElementById('clearAll').click(); return document.getElementById('clearAll').textContent; })()`);
check('delete all with one meeting', (await clear()).startsWith('Click again to delete 1 meeting. This'));
await p.close();
await seed(Array.from({ length: 5 }, (_, i) => ({ ...base, id: `m${i}`, title: `M${i}`, ...at(i + 1), mom: '# ok' })));
await store.ev(`chrome.storage.session.set({ rec: { recording: true, meetingId: 'm0', tabId: 1, startedAt: Date.now() } })`);
p = await open('meetings.html');
const text = await clear();
check('delete all while recording says what is kept', text.includes('all 4 meetings') && text.includes('is kept'), text);
await sleep(800);
await clear();
await sleep(1500);
check('and keeps it', (await p.ev(`chrome.storage.local.get('meetingIds').then((x) => x.meetingIds.join())`)) === 'm0');
await sleep(500);
check('with only the recording left there is no Delete all', await p.ev(`document.getElementById('clearAll').classList.contains('hidden')`));
await p.close();
await store.ev(`chrome.storage.session.remove('rec')`);

await seed([{ ...base, id: 'm1', title: 'Good', ...at(1), mom: '# ok' }, { id: 'm2', title: 'Damaged', startedAt: now - 7200e3, endedAt: 'x', attendees: 'Bob', mom: { a: 1 }, segments: [], errors: [] }]);
p = await open('meetings.html');
const titles = () => p.ev(`[...document.querySelectorAll('.mt-title')].map((x) => x.textContent).join()`);
check('a damaged stored record does not take the list down', (await titles()) === 'Good,Damaged' && !(await p.ev(`document.getElementById('list').textContent.includes('NaN')`)), await p.ev(`document.getElementById('list').textContent`));
await p.ev(`document.querySelector('.mt-row[data-id=m2] .mt-del').click()`);
await sleep(800);
await p.ev(`document.querySelector('.mt-sure').click()`);
await sleep(800);
check('and can be deleted', (await titles()) === 'Good', await titles());
await p.close();

// real clicks and keys: one double-click or held key must not both ask and confirm
await seed(Array.from({ length: 4 }, (_, i) => ({ ...base, id: `m${i}`, title: `M${i}`, ...at(i + 1), mom: '# ok' })));
p = await open('meetings.html');
await p.front();
const left = () => p.ev(`chrome.storage.local.get('meetingIds').then((x) => x.meetingIds.length)`);
const spot = (sel) => p.ev(`(() => { const e = document.querySelector('${sel}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const press = async (at, clickCount) => {
  for (const type of ['mousePressed', 'mouseReleased']) await p.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
};
const double = async (sel) => { const xy = await spot(sel); await press(xy, 1); await sleep(120); await press(xy, 2); await sleep(700); };
const enterKey = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
const hold = async (sel) => {
  await p.ev(`document.querySelector('${sel}').focus()`);
  await p.cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...enterKey, text: '\r' });
  for (let i = 0; i < 30; i++) { await sleep(50); await p.cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...enterKey, text: '\r', autoRepeat: true }); }
  await p.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...enterKey });
  await sleep(500);
};
const question = () => p.ev(`[document.querySelector('.mt-sure')?.textContent || '', document.getElementById('clearAll').textContent]`);
await double('.mt-row[data-id=m1] .mt-del');
check('a double-click on a row Delete only asks', (await left()) === 4 && (await question())[0] === 'Delete?', [await left(), await question()]);
await sleep(300);
await press(await spot('.mt-sure'), 1);
await sleep(700);
check('a second press a second later deletes', (await left()) === 3, await left());
await double('#clearAll');
check('a double-click on Delete all only asks', (await left()) === 3 && (await question())[1].startsWith('Click again'), [await left(), await question()]);
await sleep(5000);
check('and unanswered, the question goes away', (await question())[1] === 'Delete all meetings', await question());
await hold('.mt-row[data-id=m2] .mt-del');
check('a held Enter on a row Delete deletes nothing', (await left()) === 3 && (await question())[0] === 'Delete?', [await left(), await question()]);
await sleep(3000);
check('and unanswered, that question goes away too', (await question())[0] === '', await question());
await hold('#clearAll');
check('a held Enter on Delete all deletes nothing', (await left()) === 3 && (await question())[1].startsWith('Click again'), [await left(), await question()]);
await press(await spot('#clearAll'), 1);
await sleep(1200);
check('a second press on Delete all then deletes', (await left()) === 0, await left());
await p.close();

check('no page threw an error', !errors.length, errors);
await send('Browser.close');
await Promise.race([new Promise((x) => proc.on('exit', x)), sleep(3000)]);
try { rmSync(work, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
