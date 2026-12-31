// The routes between pages in real Chrome: the Meetings page, the main menu, the popup's menu and the one Send box.
// Needs a build. Usage: CHROME=/path/to/chrome node test/chrome-meetings.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-meet-'));
const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
const base = { segments: [{ t: 1, src: 'me', text: 'hello' }], errors: [], url: 'https://meet.google.com/a' };
const meetings = {
  m1: { ...base, id: 'm1', title: 'Vendor call', startedAt: now - 3600e3, endedAt: now - 1800e3, mom: '' },
  m2: { ...base, id: 'm2', title: 'Pilot <b>review</b>', startedAt: now - 40 * 864e5, endedAt: now - 40 * 864e5 + 3e6, attendees: ['Priya Nair'], mom: '# Pilot\n\nDepot 7 gets a second link', emailedAt: now, items: { actions: [{ id: 'a', text: 'Order link', status: 'open' }] } },
};
const setup = await open('options.html');
await setup.ev(`chrome.storage.local.set(${JSON.stringify({ 'meeting:m1': meetings.m1, 'meeting:m2': meetings.m2, meetingIds: ['m1', 'm2'] })})`);

const p = await open('meetings.html');
const rows = () => p.ev(`[...document.querySelectorAll('.mt-row')].map((r) => [r.querySelector('.mt-title').textContent, r.querySelector('.badge').textContent, r.querySelector('.mt-open').getAttribute('href'), r.querySelector('.mt-acts')?.textContent || ''])`);
const type = (q) => p.ev(`(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(q)}; q.oninput(); })()`);
let r = await rows();
check('every meeting is listed with its state, its minutes and its open actions', JSON.stringify(r) === JSON.stringify([['Vendor call', 'No minutes yet', 'mom.html?id=m1', ''], ['Pilot <b>review</b>', 'Emailed to you', 'mom.html?id=m2', '1 open action']]), r);
check('without a key the page leads to the set-up', await p.ev(`!document.getElementById('setup').classList.contains('hidden')`));
await type('depot link');
check('search finds words inside the minutes and offers to ask them', (await rows()).length === 1 && (await p.ev(`document.getElementById('askRow').getAttribute('href')`)) === 'ask.html?q=depot%20link', await rows());
await type('');
await p.ev(`document.querySelector('[data-f=todo]').click()`);
check('"Needs you" keeps only meetings that wait for the person', (await rows()).map((x) => x[0]).join() === 'Vendor call', await rows());
await p.ev(`chrome.storage.session.set({ rec: { recording: true, meetingId: 'm1', tabId: 1, startedAt: Date.now() - 65000 } })`);
await sleep(700);
check('while recording, the top bar leads to the live transcript', await p.ev(`(() => { const c = document.getElementById('recChip'); return !c.classList.contains('hidden') && c.getAttribute('href') === 'live.html?id=m1' && /^Recording 0?1:0/.test(c.textContent.trim()); })()`), await p.ev(`document.getElementById('recChip').outerHTML`));
check('a meeting being recorded has no Delete', await p.ev(`!document.querySelector('.mt-row[data-id=m1] button')`));
await p.ev(`chrome.storage.session.remove('rec')`);
await sleep(500);
await p.ev(`document.querySelector('.mt-row[data-id=m1] .mt-del').click()`);
check('the first press on Delete only asks', (await p.ev(`document.activeElement.textContent`)) === 'Delete?' && (await p.ev(`chrome.storage.local.get('meetingIds').then((x) => x.meetingIds.length)`)) === 2);
await sleep(800); // a confirming press that follows at once does not count
await p.ev(`document.querySelector('.mt-sure').click()`);
await sleep(700);
check('the second press deletes that meeting only', (await rows()).map((x) => x[0]).join() === 'Pilot <b>review</b>', await rows());

for (const [page, on] of [['meetings.html', 'Meetings'], ['actions.html', 'Actions'], ['ask.html', 'Ask'], ['mom.html?id=m2', 'Meetings'], ['live.html', 'Meetings']]) {
  for (const width of [360, 1280]) {
    const q = await open(page, width);
    const m = await q.ev(`({ links: [...document.querySelectorAll('.mainnav a')].map((a) => a.textContent + ':' + a.getAttribute('href')).join(), on: document.querySelector('.mainnav [aria-current]')?.textContent, home: document.querySelector('.brand').getAttribute('href'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
    check(`${page} at ${width}: the same menu, the right item marked, no sideways scroll`, m.links === 'Meetings:meetings.html,Actions:actions.html,Ask:ask.html' && m.on === on && m.home === 'meetings.html' && m.over === 0, m);
    await q.close();
  }
}

const a = await open('ask.html?q=who%20owns%20the%20link');
check('a question from the Meetings page is filled in and not sent', await a.ev(`document.querySelector('#askBox input').value === 'who owns the link' && !document.querySelector('.ask-log').children.length`));
await a.close();

const m = await open('mom.html?id=m2');
const vis = (sel) => m.ev(`document.querySelector('${sel}').getBoundingClientRect().height > 0`);
check('the Send box is out of the way until it is asked for', !(await vis('#shareBox')));
await m.ev(`document.getElementById('tabTr').click(); document.getElementById('shareOpen').click()`);
check('Send opens from the Transcript tab too, with "me" and "others" in one place', (await vis('#mail')) && (await vis('#shareSend')) && (await vis('#mailTranscript')));
await m.ev(`document.querySelector('#exportMenu summary').click()`);
check('Export holds every download', (await vis('#dlTxt')) && (await vis('#dlJson')) && (await vis('#dlDoc')));
await m.ev(`document.querySelector('.mom-col').click()`);
check('a menu closes on a click elsewhere', !(await m.ev(`document.getElementById('exportMenu').open`)));
await m.close();

const pop = await open('popup.html', 380);
const pp = await pop.ev(`({ recent: document.querySelectorAll('#recent .item').length, nav: [...document.querySelectorAll('.popnav a')].map((x) => x.id).join(), n: document.getElementById('actionsN').textContent, over: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
check('the popup shows the latest meetings and leads to the three pages', pp.recent === 1 && pp.nav === 'openMeetings,openActions,askAll' && pp.n === '1' && pp.over <= 0, pp);

await send('Browser.close');
await Promise.race([new Promise((x) => proc.on('exit', x)), sleep(3000)]);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
