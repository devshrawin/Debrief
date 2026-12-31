// Real Chrome: does the 16 kHz capture AudioContext keep up with the wall clock?
// Finding: when its only output is digital silence (worklet -> gain 0 -> destination), Chrome throttles the context after about
// 30 s to roughly 0.5-0.65x real time, so audio is lost and transcript times drift. offscreen.js now also connects a
// ConstantSourceNode (offset 1e-6) to the destination. This probe runs the OLD graph and the NEW graph side by side in an
// extension page for RUN_SEC seconds (default 45; the old one is reported, not asserted, since it depends on Chrome) and asserts that
// the new one tracks the wall clock. Slow (about a minute): keep it out of `npm test`.
// Usage: npm run build && node test/chrome-clock.mjs [seconds]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const RUN_SEC = Number(process.argv[2]) || 45;
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-clock-'));
const proc = spawn(CHROME, ['--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = proc.stdio[3];
const inp = proc.stdio[4];
let nextId = 1;
const pending = new Map();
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
    }
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failed = true;
};

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(800);
  const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${id}/offscreen.html` });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await sleep(1500);
  const expression = `(async () => {
    const SR = 16000;
    const make = async (fixed) => {
      const ctx = new AudioContext({ sampleRate: SR });
      await ctx.resume();
      const osc = ctx.createOscillator(); // stands in for the tab stream: something audible arrives
      osc.frequency.value = 220;
      const tap = ctx.createScriptProcessor(2048, 1, 1); // a stand-in for the worklet: it counts the samples it is given
      let samples = 0;
      tap.onaudioprocess = (e) => { samples += e.inputBuffer.length; };
      const mute = ctx.createGain();
      mute.gain.value = 0;
      osc.connect(tap).connect(mute).connect(ctx.destination);
      if (fixed) { const cs = ctx.createConstantSource(); cs.offset.value = 1e-6; cs.connect(ctx.destination); cs.start(); }
      osc.start();
      return { ctx, get samples() { return samples; }, wall0: performance.now(), t0: ctx.currentTime };
    };
    const old = await make(false);
    const fixed = await make(true);
    const rows = [];
    const sample = (g) => ({ wall: (performance.now() - g.wall0) / 1000, ctx: g.ctx.currentTime - g.t0, state: g.ctx.state, secs: g.samples / SR });
    for (let n = 0; n < ${RUN_SEC} / 5; n++) {
      await new Promise((r) => setTimeout(r, 5000));
      rows.push({ old: sample(old), fixed: sample(fixed) });
    }
    return rows;
  })()`;
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  const rows = r.result.value;
  for (const x of rows) console.log(`  wall ${x.fixed.wall.toFixed(1)}s  old: ctx ${x.old.ctx.toFixed(1)}s samples ${x.old.secs.toFixed(1)}s (${x.old.state})   fixed: ctx ${x.fixed.ctx.toFixed(1)}s samples ${x.fixed.secs.toFixed(1)}s (${x.fixed.state})`);
  const last = rows.at(-1);
  // the rate over the stretch after the first 25 s (the context starts about 2 s late, a constant offset that is not drift)
  const from = rows.find((x) => x.fixed.wall >= 25) || rows[0];
  const rate = (k) => (last[k].ctx - from[k].ctx) / (last[k].wall - from[k].wall);
  console.log(`  rate over the last ${(last.fixed.wall - from.fixed.wall).toFixed(0)}s: old graph ${rate('old').toFixed(2)}x, fixed graph ${rate('fixed').toFixed(2)}x`);
  check('the fixed graph runs at real time (currentTime rate within 3% of the wall clock)', Math.abs(rate('fixed') - 1) < 0.03, `${rate('fixed').toFixed(3)}x`);
  check('the fixed graph delivers the samples the clock says (within 3%)', Math.abs(last.fixed.secs / last.fixed.ctx - 1) < 0.03, `${(last.fixed.secs / last.fixed.ctx).toFixed(3)}`);
} catch (e) {
  console.log('FAIL', e.stack || e);
  failed = true;
} finally {
  proc.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
process.exit(failed ? 1 : 0);
