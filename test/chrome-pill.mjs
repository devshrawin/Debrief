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

const proc = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${path.join(work, 'p')}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
proc.kill();
await sleep(300);
rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
