// The sample's components in real Chrome with glass running: they stand in for the page's controls and act as they do.
// Needs a build and a GPU. Usage: CHROME=/path/to/chrome node test/chrome-kit.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-kit-'));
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
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, s);
const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
// the first page to draw a shader waits for the GPU to compile it: wait for what is wanted, not for a fixed time
const until = async (e, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await ev(e)) return true; return false; };
const open = async (page) => { await send('Page.navigate', { url: `chrome-extension://${ext}/${page}` }, s); await sleep(500); };
const press = async (selector) => {
  const p = await ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.checkVisibility()); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  if (!p) return false;
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }, s);
  return true;
};

const now = Date.now();
await open('options.html');
await ev(`chrome.storage.local.set(${JSON.stringify({ meetingIds: ['m1'], 'meeting:m1': { id: 'm1', title: 'Vendor call', startedAt: now - 3600e3, endedAt: now - 1800e3, errors: [], segments: [{ t: 1, src: 'me', text: 'hello' }], mom: '# Vendor call\n\n## Action Items\n| Action | Owner | Due | Done |\n|---|---|---|---|\n| Run the load test | Priya | | |\n', items: { actions: [{ task: 'Run the load test', owner: 'Priya' }] } } })})`);

await open('actions.html');
check('actions: the tab bar and the checkbox are the sample’s', await until(`!!document.querySelector('.lgk-tabs') && !!document.querySelector('.lgk-check')`), await ev(`document.body.innerHTML.slice(0, 300)`));
const before = await ev(`document.querySelector('input[data-lgk-src][type=checkbox]')?.checked`);
await sleep(1000);
await press('.lgk-check');
await sleep(1500);
const boxes = await ev(`[...document.querySelectorAll('input[type=checkbox]')].map((e) => [e.checked, (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || '').length])`);
check('one press on it changes the control once', boxes.some((b) => b[0] !== before), { before, boxes });
check('its name does not grow as it is redrawn', boxes.every((b) => b[1] < 200), boxes);

await open('meetings.html');
check('meetings: the state is a badge', await until(`!!document.querySelector('.lgk-badge') && !!window.dbModal`), null);
const ask = () => ev(`window.__a = 'waiting'; dbModal({ title: 'Delete?', text: 'x', input: null, select: null, buttons: [{ label: 'Keep it', value: 'no' }, { label: 'Delete', value: 'yes', danger: true }] }).then((a) => { window.__a = a; }); 1`);
await ask();
await sleep(1500);
check('a question opens on the safe choice, with a slider for the destructive one', await ev(`document.activeElement?.textContent === 'Keep it' && !!document.querySelector('[role=slider]')`), await ev(`document.activeElement?.outerHTML.slice(0, 200)`));
await press('[role=dialog] button, [role=alertdialog] button');
await until(`window.__a !== 'waiting'`, 5000);
check('the safe choice answers', (await ev(`window.__a?.value`)) === 'no', await ev(`window.__a`));

await open('mom.html?id=m1');
await until(`!!document.querySelector('.lgk-menu')`);
check('mom: the views are the sample’s tabs', await until(`!!document.querySelector('.lgk-seg [role=radio]')`), null);
await sleep(1500);
await ev(`[...document.querySelectorAll('.lgk-seg [role=radio]')].find((b) => b.textContent.includes('Speakers')).click()`);
check('choosing one shows that view', await until(`[...document.querySelectorAll('.tabs [role=tab]')].find((b) => b.textContent.includes('Speakers'))?.getAttribute('aria-selected') === 'true'`, 5000), await ev(`document.querySelector('.tabs')?.outerHTML.slice(0, 300)`));
await send('Emulation.setEmulatedMedia', { media: 'print' }, s);
await sleep(300);
check('on paper there is no glass', await ev(`[...document.querySelectorAll('.lgk, .orbs')].every((e) => getComputedStyle(e).display === 'none')`), null);

proc.kill();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
