// The pill in real Chrome: its details panel and the "Record this meeting?" card open inside the window wherever the pill sits,
// and opening them does not move the pill. Needs a build. Usage: CHROME=/path/to/chrome node test/chrome-pill.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const W = 1280;
const H = 657;
let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(path.join(tmpdir(), 'debrief-pill-'));
const js = readFileSync(new URL('../extension/dist/pill.js', import.meta.url), 'utf8').replace(/<\/script/g, '<\\/script');
const page = (rec, extra, title) => `<!doctype html><meta charset=utf-8><title>${title}</title><body style="margin:0;height:100vh"><button aria-label="Mute"></button><button aria-label="Leave"></button><script>
window.chrome={runtime:{id:'x',onMessage:{addListener(){}},sendMessage:async m=>m.type==='whoami'?{tabId:1}:m.type==='pill-state'?{ok:true,otherSites:true,counts:{segs:3,errs:0},levels:{tab:.05,mic:.05,at:Date.now()},rec:${rec},${extra}}:{ok:true}}};
</script><script>${js}</script>`;
writeFileSync(path.join(work, 'rec.html'), page('{recording:true,tabId:1,startedAt:Date.now(),mic:true,micOn:true}', 'showPill:true', 'x'));
writeFileSync(path.join(work, 'nudge.html'), page('{recording:false}', "showPill:false,nudge:{on:true,skipOneOnOne:false,meetingTypes:[{name:'Cadence call',match:'cadence'}],dismissed:[]}", 'Cadence call'));

const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', `--user-data-dir=${path.join(work, 'p')}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let id = 1;
let buf = '';
const waiting = new Map();
proc.stdio[4].on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
    const m = JSON.parse(buf.slice(0, i));
    waiting.get(m.id)?.(m.result ?? m.error);
  }
});
const send = (method, params = {}, sessionId) => new Promise((r) => {
  waiting.set(id, r);
  proc.stdio[3].write(`${JSON.stringify({ id: id++, method, params, sessionId })}\0`);
});
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, s);
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true }, s)).result.value;
const root = "document.querySelector('[data-debrief]')?.__debriefRoot";
const box = (sel) => ev(`(()=>{const e=${root}?.querySelector('${sel}');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}})()`);
async function shown(sel) {
  for (let i = 0; i < 40; i++) {
    const b = await box(sel);
    if (b?.w) return b;
    await sleep(200);
  }
  return null;
}
const open = async (file, pos) => {
  await send('Page.navigate', { url: `file://${path.join(work, file)}` }, s);
  await sleep(300);
  await ev(pos ? `localStorage.setItem('debrief.pill.pos', '${JSON.stringify(pos)}')` : 'localStorage.clear()');
  await send('Page.reload', {}, s);
  await sleep(300);
};
const inside = (b) => !!b && b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H;

for (const [name, pos] of [['the default position', null], ['the bottom', { right: 18, bottom: 10 }], ['the middle', { right: 300, bottom: 310 }]]) {
  await open('rec.html', pos);
  const before = await shown('.pill');
  await ev(`${root}.querySelector('.toggle').click()`);
  await shown('.panel');
  await sleep(400); // the opening animation
  const panel = await box('.panel');
  check(`the panel opens inside the window from ${name}`, inside(panel), panel);
  check(`the pill stays where it is at ${name}`, JSON.stringify(await box('.pill')) === JSON.stringify(before), { before, after: await box('.pill') });
  if (pos && name !== 'the bottom') continue;
  await open('nudge.html', pos);
  await shown('.alertbox');
  await sleep(400);
  const card = await box('.alertbox');
  check(`the reminder card opens inside the window from ${name}`, inside(card), card);
}
// ---- the card on a light page brings its own surface, and every button shows where the keyboard is
const tab = async () => {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, s);
  return ev(`(()=>{const e=${root}?.activeElement;if(!e)return null;const c=getComputedStyle(e);return {name:e.textContent.trim()||e.getAttribute('aria-label')||e.className,ring:(c.outlineStyle!=='none'&&parseFloat(c.outlineWidth)>=2)||c.boxShadow!=='none'}})()`);
};
const tabAll = async (what) => {
  const seen = new Map();
  for (let i = 0; i < 16; i++) {
    const f = await tab();
    if (f) seen.set(f.name, f.ring);
  }
  check(`${what}: every button reached by Tab shows a focus ring`, seen.size > 1 && [...seen.values()].every(Boolean), [...seen]);
  return [...seen.keys()];
};
await open('rec.html', null);
await shown('.pill');
await ev(`${root}.querySelector('.toggle').click()`);
await shown('.panel');
const inPanel = await tabAll('the open panel');
check('the panel tour included Stop and Discard', inPanel.some((n) => /Stop/.test(n)) && inPanel.some((n) => /Discard/.test(n)), inPanel);
await open('nudge.html', null);
await shown('.alertbox');
await ev(`document.body.style.background = '#fff'`);
await sleep(400);
const paint = await ev(`(()=>{const c=getComputedStyle(${root}.querySelector('.alertbox'));return {bg:c.backgroundImage+' '+c.backgroundColor,p:getComputedStyle(${root}.querySelector('.alertbox p')).color}})()`);
const lum = (rgb) => rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
// see-through glass: the text is measured against the worst case behind it, a white page dimmed by the card's brightness(.7)
const under = [22, 36, 58].map((v) => v * 0.78 + 255 * 0.7 * 0.22);
const ratio = (lum(paint.p.match(/\d+/g).slice(0, 3).map(Number)) + 0.05) / (lum(under) + 0.05);
check('on a white page the glass card stays dark enough and its text is readable', /rgba\(22, 36, 58, 0\.78\)/.test(paint.bg) && ratio >= 4.5, { paint, ratio });
if (process.env.SHOTS) writeFileSync(path.join(process.env.SHOTS, 'pill-card-white.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, s)).data, 'base64'));
const inCard = await tabAll('the reminder card');
check('the card tour included both its buttons', inCard.includes('Not now') && inCard.includes("Don't remind me"), inCard);

proc.kill();
await sleep(300);
rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
