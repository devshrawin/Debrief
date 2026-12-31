// Loads the unpacked extension into a throwaway headless Chrome profile over the CDP pipe,
// then opens each page and reports uncaught errors. Usage: node test/chrome-smoke.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXT = path.resolve('extension');
const profile = mkdtempSync(path.join(tmpdir(), 'debrief-'));

const proc = spawn(CHROME, [
  '--headless=new', '--disable-gpu' /* glass off: these drive the pages' own controls (chrome-kit.mjs covers the glass) */,
  '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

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
  if (m.method === 'Runtime.exceptionThrown') errors.push(`${m.sessionId?.slice(0, 6)} ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
});

async function openPage(url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(1500);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { targetId, sessionId, evaluate };
}

let failed = false;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
};

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  check('extension loads', !!id, id);
  check('extension id is pinned by manifest key', id === 'nckojmcchehoejdfklcmllhpekagiddo', id);
  await sleep(1000);

  const { targetInfos } = await send('Target.getTargets');
  const sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
  check('service worker running', !!sw, sw?.url);

  const opts = await openPage(`chrome-extension://${id}/options.html`);
  check('options renders', await opts.evaluate(`document.getElementById('sttProvider').value === 'gemini' && document.getElementById('llmProvider').value === 'gemini' && !document.getElementById('geminiSection').classList.contains('hidden') && !document.querySelector('[data-stt=gemini]').classList.contains('hidden') && document.querySelector('[data-stt=sarvam]').classList.contains('hidden')`));
  const preset = await opts.evaluate(`(() => { const g = (i) => document.getElementById(i).value; const before = [g('orgName'), g('orgConfidential'), g('minutesFormat')]; document.getElementById('useAmnexPreset').click(); return { before, after: [g('orgName'), g('orgConfidential'), g('orgAccent'), g('myOrgDomains'), g('minutesFormat')] }; })()`);
  check('Settings: generic by default, one click fills the Amnex preset', preset.before.join('|') === '||standard' && preset.after.join('|') === 'Amnex Infotechnologies|Amnex Infotechnologies Pvt Ltd | Confidential|#0c2461|amnex.com|template', JSON.stringify(preset));
  await opts.evaluate(`(() => { for (const i of ['orgName', 'orgConfidential', 'myOrgDomains']) document.getElementById(i).value = ''; document.getElementById('minutesFormat').value = 'standard'; })()`);
  await opts.evaluate(`(() => { const s = document.getElementById('llmProvider'); s.value = 'anthropic'; s.onchange(); const t = document.getElementById('sttProvider'); t.value = 'deepgram'; t.onchange(); })()`);
  check('options switches provider fields', await opts.evaluate(`!document.querySelector('[data-llm=anthropic]').classList.contains('hidden') && document.querySelector('[data-llm=gemini]').classList.contains('hidden')`));

  // Save settings and seed a finished meeting, as the service worker would after a recording.
  await opts.evaluate(`(async () => {
    document.getElementById('myName').value = 'Sam';
    document.getElementById('sttProvider').value = 'gemini';
    document.getElementById('llmProvider').value = 'gemini';
    document.getElementById('geminiKey').value = 'AIzaDummyKeyForTest';
    for (const id of ['myName', 'sttProvider', 'llmProvider', 'geminiKey']) { document.getElementById(id).dispatchEvent(new Event('input', { bubbles: true })); document.getElementById(id).dispatchEvent(new Event('change', { bubbles: true })); }
    const { settings: before } = await chrome.storage.local.get('settings');
    return true;
  })()`);
  await opts.evaluate(`document.getElementById('save').click()`);
  await sleep(500);
  const saved = await opts.evaluate(`chrome.storage.local.get('settings').then(r => r.settings)`);
  check('settings save', saved?.myName === 'Sam' && saved?.geminiKey === 'AIzaDummyKeyForTest' && saved?.llmProvider === 'gemini' && saved?.sttGeminiModel === 'gemini-3.5-transcribe', JSON.stringify({ myName: saved?.myName, llm: saved?.llmProvider }));

  await opts.evaluate(`(async () => {
    const m = { id: 'mtest', title: 'Weekly sync', url: 'https://meet.google.com/abc-defg-hij', startedAt: Date.now() - 42*60000, endedAt: Date.now(),
      segments: [{ t: 3, src: 'me', text: 'Chaliye shuru karte hain.' }, { t: 65, src: 'others', text: 'Rahul, कल तक deployment हो जाएगा?' }],
      errors: [], mom: '# Weekly sync\\n\\n## Action Items\\n| # | Action | Owner | Due |\\n|---|---|---|---|\\n| 1 | Deploy | Rahul | Tomorrow |\\n\\n<img src=x onerror=alert(1)>', stt: 'sarvam' };
    await chrome.storage.local.set({ 'meeting:mtest': m, meetingIds: ['mtest'] });
  })()`);

  // A chunk that failed during the meeting, stored the way the offscreen document stores it.
  await opts.evaluate(`new Promise((resolve, reject) => {
    const req = indexedDB.open('debrief', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('pending', { keyPath: 'id', autoIncrement: true }).createIndex('meetingId', 'meetingId');
    req.onsuccess = () => {
      const tx = req.result.transaction('pending', 'readwrite');
      tx.objectStore('pending').add({ meetingId: 'mtest', src: 'others', t: 120, wav: new Blob([new Uint8Array(44 + 32000 * 90)], { type: 'audio/wav' }), error: 'Gemini HTTP 503', savedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    };
  })`);

  const mom = await openPage(`chrome-extension://${id}/mom.html?id=mtest`);
  for (let i = 0; i < 40 && (await mom.evaluate(`document.getElementById('pendingText').textContent.startsWith('Transcribing')`)); i++) await sleep(500);
  check('failed audio is retried on open and stays queued when retry fails', await mom.evaluate(`!document.getElementById('pendingBox').classList.contains('hidden') && document.getElementById('pendingText').textContent.includes('1 audio piece (~1.5 min) still not transcribed. Last error: Gemini HTTP 400')`), await mom.evaluate(`document.getElementById('pendingText').textContent`));
  check('MOM page renders markdown table', await mom.evaluate(`document.querySelectorAll('#mom table td').length === 4`));
  check('raw HTML from model is escaped', await mom.evaluate(`!document.querySelector('#mom img') && document.getElementById('mom').textContent.includes('<img')`));
  check('transcript shows speakers in order', await mom.evaluate(`[...document.querySelectorAll('.tline .who')].map(e => e.textContent).join(',') === 'Sam,Others'`));
  check('title field populated', await mom.evaluate(`document.getElementById('title').value === 'Weekly sync'`));

  // Generate with a bogus key: must surface the auth error in the UI rather than hang or crash.
  await mom.evaluate(`document.getElementById('gen').click()`);
  let status = '';
  for (let i = 0; i < 20 && !/Failed|Done/.test(status); i++) {
    await sleep(500);
    status = await mom.evaluate(`document.getElementById('genStatus').textContent`);
  }
  check('generate with bad key reports Gemini auth error', /Failed: Gemini HTTP (400|401|403)/.test(status), status.slice(0, 120));
  check('existing MOM kept after failed generate', await mom.evaluate(`document.querySelectorAll('#mom table td').length === 4`));

  const popup = await openPage(`chrome-extension://${id}/popup.html`);
  const cmds = await popup.evaluate(`chrome.commands.getAll()`);
  check('start/stop shortcut registered', cmds.some((c) => c.name === 'toggle-recording'), JSON.stringify(cmds.map((c) => [c.name, c.shortcut])));
  check('popup shows brand and icon', await popup.evaluate(`!!document.querySelector('h1.brand debrief-logo')?.shadowRoot?.querySelector('svg') && document.querySelector('h1.brand').textContent.includes('Debrief')`));
  if (process.env.SHOTS) {
    const fs = await import('node:fs');
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 520, deviceScaleFactor: 2, mobile: false }, popup.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/popup.png`, Buffer.from((await send('Page.captureScreenshot', {}, popup.sessionId)).data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false }, mom.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/mom.png`, Buffer.from((await send('Page.captureScreenshot', {}, mom.sessionId)).data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false }, opts.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/options.png`, Buffer.from((await send('Page.captureScreenshot', {}, opts.sessionId)).data, 'base64'));
  }
  check('popup renders idle state', await popup.evaluate(`document.getElementById('statusText').textContent === 'Idle' && !document.getElementById('start').classList.contains('hidden')`));
  check('popup lists recent meeting', await popup.evaluate(`document.getElementById('recent').textContent.includes('Weekly sync')`));

  // Offscreen document boots and answers messages (it can't capture a tab headlessly without a user gesture).
  const r = await popup.evaluate(`(async () => {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'test' });
    return chrome.runtime.sendMessage({ target: 'offscreen', type: 'mic', on: true });
  })()`);
  check('offscreen document loads and responds', r?.ok === true, JSON.stringify(r));
  const bad = await popup.evaluate(`chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId: 'bogus', settings: {}, meetingId: 'x' })`);
  check('offscreen start with invalid stream fails cleanly', bad?.ok === false && !!bad.error, bad?.error);

  // Mic follows Meet's mute button: wiring through the service worker (offscreen has no live capture here).
  const mic = await popup.evaluate(`(async () => {
    await chrome.storage.session.set({ rec: { recording: true, meetingId: 'x', tabId: 1, startedAt: Date.now(), mic: true, micOn: true, micWanted: true, meetMuted: null } });
    const send = (m) => chrome.runtime.sendMessage({ target: 'bg', ...m });
    const out = {};
    out.muted = await send({ type: 'meet-mute', muted: true });
    out.afterMute = (await chrome.storage.session.get('rec')).rec;
    out.who = await send({ type: 'whoami' });
    await chrome.storage.session.set({ rec: { recording: false } });
    return out;
  })()`);
  check('Meet mute pauses my mic but keeps the wish', mic.muted?.ok === true && mic.afterMute.micOn === false && mic.afterMute.micWanted === true && mic.afterMute.meetMuted === true, JSON.stringify(mic.afterMute));
  check('whoami answers', mic.who?.ok === true);

  // On-page pill: run the content script inside an extension page and drive it like Meet would.
  const pillRes = await opts.evaluate(`(async () => {
    const send = (m) => chrome.runtime.sendMessage({ target: 'bg', ...m });
    const cur = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...cur, pillOnPage: true } });
    const { tabId } = await send({ type: 'whoami' });
    await chrome.storage.session.set({ rec: { recording: true, meetingId: 'x', tabId, startedAt: Date.now() - 65000, mic: true, micOn: true, micWanted: true, meetMuted: false } });
    await chrome.storage.session.set({ levels: { tab: 0.12, mic: 0.05, ctx: 'running', at: Date.now() } });
    await new Promise((res) => { const sc = document.createElement('script'); sc.src = chrome.runtime.getURL('dist/pill.js'); sc.onload = res; document.head.append(sc); });
    await new Promise((r) => setTimeout(r, 1600));
    const host = document.querySelector('[data-debrief]');
    const root = host.__debriefRoot;
    const out = { shown: host.style.display !== 'none', time: root.querySelector('.time').textContent, mic: root.querySelector('.mic').textContent.trim() };
    // the panel opens on click only: hovering does nothing, a click outside closes it
    const wrapEl = root.querySelector('.wrap');
    const panelEl = root.querySelector('.panel');
    wrapEl.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 300));
    out.hoverClosed = panelEl.classList.contains('hidden');
    const pillEl = root.querySelector('.pill');
    const press = () => { pillEl.dispatchEvent(new PointerEvent('pointerdown', { clientX: 5, clientY: 5, pointerId: 1, bubbles: true })); pillEl.dispatchEvent(new PointerEvent('pointerup', { clientX: 5, clientY: 5, pointerId: 1, bubbles: true })); };
    press();
    await new Promise((r) => setTimeout(r, 300));
    out.clickOpens = !panelEl.classList.contains('hidden');
    out.catchesClicks = getComputedStyle(pillEl).pointerEvents === 'auto' && getComputedStyle(document.querySelector('[data-debrief]')).pointerEvents === 'none'; // a real mouse reaches the pill (synthetic events skip this)
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    await new Promise((r) => setTimeout(r, 300));
    out.outsideCloses = panelEl.classList.contains('hidden');
    root.querySelector('.mic').click();
    await new Promise((r) => setTimeout(r, 800));
    out.after = root.querySelector('.mic').textContent.trim();
    out.state = (await chrome.storage.session.get('rec')).rec.micWanted;
    await chrome.storage.session.set({ rec: { recording: false } });
    return out;
  })()`);
  check('pill shows timer and mic state, click toggles mic, panel opens on click not hover, and a real click can reach it (draggable)', pillRes.catchesClicks && pillRes.hoverClosed && pillRes.clickOpens && pillRes.outsideCloses && pillRes.shown && /^01:0/.test(pillRes.time) && pillRes.mic === 'Mic on' && pillRes.after === 'Mic off' && pillRes.state === false, JSON.stringify(pillRes));

  // Screenshots of the recording UI (popup + on-page pill) with a quota alert showing.
  const alertRec = (tabId) => `chrome.storage.session.set({ rec: { recording: true, meetingId: 'mtest', tabId: ${tabId}, startedAt: Date.now() - 754000, mic: true, micOn: true, micWanted: true, meetMuted: false, alert: { kind: 'quota', title: 'API limit reached', detail: 'gemini-3.8-flash: free-tier limit used up, resets in about 18h. Debrief tries other models first; chunks that still fail are kept and retried from the MOM page.', at: Date.now(), notifiedAt: Date.now() } }, levels: { tab: 0.14, mic: 0.02, ctx: 'running', at: Date.now() } })`;
  const popupAlert = await popup.evaluate(`(async () => { await ${alertRec(1)}; await new Promise((r) => setTimeout(r, 1500)); return { alert: !document.getElementById('alert').classList.contains('hidden'), title: document.getElementById('alertTitle').textContent, live: !document.getElementById('live').classList.contains('hidden'), segs: document.getElementById('segInfo').textContent }; })()`);
  check('popup has a pause button while recording and the online/room switch when idle', await popup.evaluate(`!!document.getElementById('pause') && !!document.getElementById('fullscreen') && !!document.getElementById('modeSeg') && document.querySelectorAll('#modeSeg button').length === 2`));
  check('popup shows the API-limit alert and live meters', popupAlert.alert && /limit/i.test(popupAlert.title) && popupAlert.live, JSON.stringify(popupAlert));
  if (process.env.SHOTS) {
    const fs = await import('node:fs');
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: false }, popup.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/popup-recording.png`, Buffer.from((await send('Page.captureScreenshot', {}, popup.sessionId)).data, 'base64'));
    const tabId = await opts.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'whoami' }).then((r) => r.tabId)`);
    await opts.evaluate(`(async () => { await ${alertRec(tabId)}; await new Promise((r) => setTimeout(r, 1300)); document.querySelector('[data-debrief]').__debriefRoot.querySelector('.pill').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, bubbles: true })); document.querySelector('[data-debrief]').__debriefRoot.querySelector('.pill').dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true })); await new Promise((r) => setTimeout(r, 400)); })()`);
    await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 640, deviceScaleFactor: 2, mobile: false }, opts.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/pill.png`, Buffer.from((await send('Page.captureScreenshot', {}, opts.sessionId)).data, 'base64'));
  }
  await popup.evaluate(`chrome.storage.session.set({ rec: { recording: false } })`);

  check('options shows the email setup with the relay script', await opts.evaluate(`document.getElementById('emailWebhook') && document.getElementById('scriptText').textContent.includes('Debrief mail relay') && document.getElementById('testMail')`));
  const noSetup = await opts.evaluate(`(async () => { document.getElementById('emailWebhook').value = ''; document.getElementById('testMail').click(); await new Promise((r) => setTimeout(r, 800)); return document.getElementById('mailMsg').textContent; })()`);
  check('test email without setup explains what is missing', /Paste the Apps Script/.test(noSetup), noSetup);
  check('MOM page has an Email me button', await mom.evaluate(`!!document.getElementById('mail')`));

  // Auto-stop: Meet's end screen (reported by the page script) and the silence safety net.
  const stopTest = await opts.evaluate(`(async () => {
    const send = (m) => chrome.runtime.sendMessage({ target: 'bg', ...m });
    const { tabId } = await send({ type: 'whoami' });
    const live = (extra = {}) => chrome.storage.session.set({ rec: { recording: true, meetingId: 'mtest', tabId, startedAt: Date.now() - 60000, mic: false, micOn: false, meetCode: 'abc-defg-hij', ...extra } });
    const out = {};
    await live();
    await send({ type: 'meet-ended' });
    await new Promise((r) => setTimeout(r, 1500));
    out.afterEnd = (await chrome.storage.session.get('rec')).rec.recording;
    await live();
    await chrome.storage.session.set({ quietSince: Date.now() - 11 * 60000, heard: true });
    await send({ type: 'level', tab: 0.001, mic: null, ctx: 'running' });
    await new Promise((r) => setTimeout(r, 1500));
    out.afterQuiet = (await chrome.storage.session.get('rec')).rec.recording;
    await live();
    await chrome.storage.session.set({ quietSince: Date.now() - 11 * 60000, heard: true });
    await send({ type: 'level', tab: 0.2, mic: null, ctx: 'running' });
    await new Promise((r) => setTimeout(r, 800));
    out.afterLoud = (await chrome.storage.session.get('rec')).rec.recording;
    await chrome.storage.session.set({ rec: { recording: false } });
    const cur = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...cur, autoStop: false } });
    await live();
    out.disabled = await send({ type: 'meet-ended' });
    await new Promise((r) => setTimeout(r, 500));
    out.afterDisabled = (await chrome.storage.session.get('rec')).rec.recording;
    await chrome.storage.local.set({ settings: { ...cur, autoStop: true } });
    await chrome.storage.session.set({ rec: { recording: false } });
    return out;
  })()`);
  check('auto-stop: end screen stops, long silence stops, sound keeps going, setting off ignores', stopTest.afterEnd === false && stopTest.afterQuiet === false && stopTest.afterLoud === true && stopTest.afterDisabled === true, JSON.stringify(stopTest));

  // ---- Pro: usage page, dictionary + name tools on the MOM page, sharing box, detection check ----
  const proOpts = await opts.evaluate(`(async () => {
    const send = (m) => chrome.runtime.sendMessage({ target: 'bg', ...m });
    await send({ type: 'usage', entry: { provider: 'gemini', model: 'gemini-3.8-flash', kind: 'llm', req: 17, tin: 1200, tout: 300 } });
    await send({ type: 'usage', entry: { provider: 'gemini', model: 'gemini-3.8-flash', kind: 'llm', req: 1, fail: true, rl: true, learned: { model: 'gemini-3.8-flash', limit: 20 } } });
    await new Promise((r) => setTimeout(r, 600));
    document.querySelector('#nav [data-tab=usage]').click();
    await new Promise((r) => setTimeout(r, 400));
    const rows = [...document.querySelectorAll('#usageTable tbody tr')].map((r) => r.textContent);
    return { rows, totals: document.getElementById('usageTotals').textContent, active: document.getElementById('page-usage').classList.contains('active'),
      dict: !!document.getElementById('dictionary'), share: !!document.getElementById('shareList') && !!document.getElementById('copyScriptAllow'), local: !!document.getElementById('useOllama') && !!document.getElementById('useWhisper'), sites: !!document.getElementById('otherSites'), mode: !!document.getElementById('minutesMode') };
  })()`);
  check('usage page shows counted requests and the learned limit', proOpts.active && proOpts.rows.some((r) => /gemini . gemini-3.8-flash/.test(r) && /Minutes/.test(r) && /of 20/.test(r)) && /[0-9]+ requests/.test(proOpts.totals), JSON.stringify(proOpts));
  if (process.env.SHOTS) {
    const fs = await import('node:fs');
    await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1.5, mobile: false }, opts.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/usage.png`, Buffer.from((await send('Page.captureScreenshot', {}, opts.sessionId)).data, 'base64'));
  }
  check('settings has dictionary, sharing, local presets, other sites, minutes mode', proOpts.dict && proOpts.share && proOpts.local && proOpts.sites && proOpts.mode);
  check('usage table has a cost-if-paid column and total', proOpts.rows.length > 0 && /if this were paid: about ₹[0-9.,]+/i.test(proOpts.totals), proOpts.totals);

  // ---- Pro: naming this meeting's voices on the minutes page ----
  const named = await opts.evaluate(`(async () => {
    const fp = 'A'.repeat(342) + '==';
    const meeting = { id: 'nm1', title: 'Naming test', startedAt: Date.now() - 600000, endedAt: Date.now(), segments: [{ t: 0, dur: 20, src: 'others', text: 'We should freeze the fare table on the twenty fifth. Send the budget sheet by Friday.' }], errors: [], mom: '', voiceSegs: [0, 4, 8, 12, 16].map((t) => ({ t0: t, t1: t + 3.5, e: fp })), pauses: [{ from: 30, to: 95 }] };
    const voice = { id: 'av9', name: 'Unnamed voice 1', auto: true, ready: false, centroid: fp, windows: [fp], secs: 18, meetings: 1, learnedFrom: ['nm1'], created: Date.now() };
    const cur = (await chrome.storage.local.get(['meetingIds', 'settings'])).meetingIds || [];
    await chrome.storage.local.set({ 'meeting:nm1': meeting, meetingIds: ['nm1', ...cur], voices: [voice] });
    const st = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...st, voiceOn: true } });
    return true;
  })()`);
  const nameMom = await openPage(`chrome-extension://${id}/mom.html?id=nm1`);
  await new Promise((r) => setTimeout(r, 1500));
  const nb = await nameMom.evaluate(`(async () => {
    const out = { shown: !document.getElementById('nameBox').classList.contains('hidden'), rows: document.querySelectorAll('#nameList .namerow').length, note: document.getElementById('nameNote').textContent.slice(0, 60) };
    out.playHidden = [...document.querySelectorAll('#nameList .namerow button')].find((b) => /Play/.test(b.textContent))?.hidden;
    out.pauseRow = /Recording was paused from 00:30 to 01:35/.test(document.getElementById('transcript').textContent);
    const input = document.querySelector('#nameList .namerow input');
    input.value = 'Alex Brown';
    [...document.querySelectorAll('#nameList .namerow button')].find((b) => /Save name/.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 900));
    const v = (await chrome.storage.local.get('voices')).voices[0];
    out.saved = v.name === 'Alex Brown' && v.confirmed === true;
    out.hidden = document.getElementById('nameBox').classList.contains('hidden');
    return out;
  })()`);
  check('minutes page: unnamed voices of this meeting can be named at once, a pause shows in the transcript', named && nb.shown && nb.rows === 1 && nb.playHidden === true && nb.pauseRow && nb.saved && nb.hidden, JSON.stringify(nb));
  await opts.evaluate(`chrome.storage.local.remove(['meeting:nm1', 'voices']).then(async () => { const ids = (await chrome.storage.local.get('meetingIds')).meetingIds || []; await chrome.storage.local.set({ meetingIds: ids.filter((x) => x !== 'nm1') }); })`);

  await opts.evaluate(`chrome.storage.local.get('settings').then((r) => chrome.storage.local.set({ settings: { ...r.settings, askBeforeWrite: false } }))`); // the countdown below
  // ---- Pro: the choices offered when a recording stops ----
  await opts.evaluate(`(async () => {
    const meeting = { id: 'sc1', title: 'Start card test', startedAt: Date.now() - 900000, endedAt: Date.now() - 1000, segments: [{ t: 0, dur: 30, src: 'others', text: 'We agreed to ship on Friday.' }], errors: [], mom: '' };
    const ids = (await chrome.storage.local.get('meetingIds')).meetingIds || [];
    await chrome.storage.local.set({ 'meeting:sc1': meeting, meetingIds: ['sc1', ...ids] });
  })()`);
  const scPage = await openPage(`chrome-extension://${id}/mom.html?id=sc1`);
  await new Promise((r) => setTimeout(r, 1500));
  const sc = await scPage.evaluate(`(async () => {
    const out = { shown: !document.getElementById('startCard').classList.contains('hidden'), count: document.getElementById('startCount').textContent };
    out.text0 = document.getElementById('fmtText').textContent;
    out.noDuplicates = !document.getElementById('fmtSeg') && !document.getElementById('chkMine') && !document.getElementById('chkShare');
    document.getElementById('fmtChange').click();
    out.focus = document.activeElement?.closest('#fmtSwitch') ? 'switch' : document.activeElement?.id;
    document.querySelector('#fmtSwitch button[data-v="template"]').click();
    document.getElementById('shareTranscript').click();
    await new Promise((r) => setTimeout(r, 700));
    const m = (await chrome.storage.local.get('meeting:sc1'))['meeting:sc1'];
    out.saved = m.format === 'template' && m.transcriptShare === true;
    out.stopped = /ready/i.test(document.getElementById('startCount').textContent) || out.count !== document.getElementById('startCount').textContent;
    out.pressed = [...document.querySelectorAll('#fmtSwitch button')].map((b) => b.getAttribute('aria-checked'));
    out.text1 = document.getElementById('fmtText').textContent;
    out.label = document.getElementById('gen').textContent;
    return out;
  })()`);
  check('stopping a recording offers the minutes format and transcript sharing before the minutes are written', sc.shown && /Writing automatically/.test(sc.count) && sc.saved && sc.pressed.join() === 'true,false' && sc.noDuplicates && sc.focus === 'switch' && /standard/.test(sc.text0) && /template/i.test(sc.text1) && sc.label === 'Write minutes', JSON.stringify(sc));
  await opts.evaluate(`chrome.storage.local.remove(['meeting:sc1']).then(async () => { const ids = (await chrome.storage.local.get('meetingIds')).meetingIds || []; await chrome.storage.local.set({ meetingIds: ids.filter((x) => x !== 'sc1') }); })`);

  // ---- Pro: the setup check ----
  const chk = await opts.evaluate(`(async () => {
    document.querySelector('#nav [data-tab=start]').click();
    document.getElementById('checkup').click();
    await new Promise((r) => setTimeout(r, 2500));
    return { out: document.getElementById('checkupOut').textContent, msg: document.getElementById('checkupMsg').textContent, copy: !document.getElementById('checkupCopy').hidden };
  })()`);
  check('setup check lists keys, quota, microphone, voices and the last meeting without printing a key', /Gemini key/.test(chk.out) && /Voice recognition/.test(chk.out) && /Speaker model file: present/.test(chk.out) && !/AIza|sk-ant/.test(chk.out) && chk.copy, JSON.stringify(chk).slice(0, 600));

  // ---- Pro: the Voices page (no microphone in headless Chrome, so recording itself is not driven here) ----
  const vui = await opts.evaluate(`(async () => {
    const fp = 'A'.repeat(344);
    const people = [{ id: 'v1', name: 'Amal Raj', lang: 'en', centroid: fp, windows: [fp], secs: 21, created: Date.now() }, { id: 'v2', name: 'Priya Nair', lang: 'ml', langs: ['ml'], centroid: fp, windows: [fp], secs: 19, created: Date.now() }];
    await chrome.storage.local.set({ voices: people, 'meeting:vtest': { id: 'vtest', segments: [], voiceSegs: [{ t0: 0, t1: 2, e: fp }], voiceModel: 'x' }, meetingIds: ['vtest'] });
    document.querySelector('#nav [data-tab=voices]').click();
    await new Promise((r) => setTimeout(r, 500));
    const out = {
      page: document.getElementById('page-voices').classList.contains('active'),
      rows: [...document.querySelectorAll('#voiceList .voice-row')].map((r) => r.textContent),
      toggle: !!document.getElementById('voiceOn') && !!document.getElementById('voiceLearn') && !!document.getElementById('unnamedCard'), privacy: /never uploaded/.test(document.getElementById('page-voices').textContent) && /256 numbers/.test(document.getElementById('page-voices').textContent),
      promptEn: document.getElementById('enrolPrompt').textContent.length > 100,
    };
    document.querySelector('#enrolLang button[data-lang=ml]').click();
    out.promptMl = /[\u0D00-\u0D7F]/.test(document.getElementById('enrolPrompt').textContent);
    out.emptyHidden = document.getElementById('voiceEmpty').hidden;
    // recording without a name is refused with a message, not a crash
    document.getElementById('enrolRec').click();
    await new Promise((r) => setTimeout(r, 300));
    out.needName = /name first/i.test(document.getElementById('enrolMsg').textContent);
    // deleting a learned voice works, with and without "never learn again"
    const real0 = 'A'.repeat(342) + '==';
    await chrome.storage.local.set({ voices: [...(await chrome.storage.local.get('voices')).voices, { id: 'au1', name: 'Unnamed voice 1', auto: true, ready: false, centroid: real0, windows: [real0], secs: 20, meetings: 1, created: Date.now() }] });
    await new Promise((r) => setTimeout(r, 400));
    const press = async (label) => { await new Promise((r) => setTimeout(r, 150)); const b = [...document.querySelectorAll('dialog.dbmodal button')].find((x) => x.textContent === label); if (!b) throw new Error('no dialog button ' + label); b.click(); await new Promise((r) => setTimeout(r, 400)); };
    const row = [...document.querySelectorAll('#voiceList .voice-row')].find((r) => /Unnamed voice 1/.test(r.textContent));
    out.autoRow = !!row;
    [...row.querySelectorAll('button')].find((b) => b.textContent === 'Delete').click();
    await press('Delete and never learn it again');
    const st = await chrome.storage.local.get(['voices', 'voiceBlock']);
    out.autoDeleted = !st.voices.some((v) => v.id === 'au1') && (st.voiceBlock || []).length === 1;
    await chrome.storage.local.remove('voiceBlock');
    // a sample for an unnamed voice shows a Play button, and goes when the voice is named or deleted
    const dbOpen = () => new Promise((res, rej) => { const r = indexedDB.open('debrief-voice', 1); r.onupgradeneeded = () => { r.result.createObjectStore('pieces'); r.result.createObjectStore('samples'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const idb = async (store, mode, fn) => { const db = await dbOpen(); return new Promise((res, rej) => { const t = db.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => { db.close(); res(q && q.result); }; t.onerror = () => rej(t.error); }); };
    await chrome.storage.local.set({ voices: [...(await chrome.storage.local.get('voices')).voices, { id: 'an1', name: 'Unnamed voice 7', auto: true, ready: false, centroid: real0, windows: [real0], secs: 30, meetings: 1, created: Date.now() }] });
    await idb('samples', 'readwrite', (s) => s.put(new Blob([new Uint8Array(100)], { type: 'audio/wav' }), 'an1'));
    await chrome.storage.local.set({ voices: (await chrome.storage.local.get('voices')).voices.map((v) => v) });
    await new Promise((r) => setTimeout(r, 600));
    const anRow = () => [...document.querySelectorAll('#voiceList .voice-row')].find((r) => /Unnamed voice 7/.test(r.textContent));
    out.playShown = !![...anRow().querySelectorAll('button')].find((b) => /Play sample/.test(b.textContent) && !b.hidden);
    [...anRow().querySelectorAll('button')].find((b) => b.textContent === 'Delete').click();
    await press('Delete and never learn it again');
    await new Promise((r) => setTimeout(r, 300));
    out.sampleGone = (await idb('samples', 'readonly', (s) => s.get('an1'))) === undefined;
    await chrome.storage.local.remove('voiceBlock');
    // importing a shared file adds the person; a broken file is refused with a reason
    const real = 'A'.repeat(342) + '==';
    const good = JSON.stringify({ format: 'debrief-voices', version: 1, model: 'wespeaker-resnet34-lm', people: [{ name: 'Imported One', lang: 'hi', centroid: real, windows: [real] }] });
    const inp = document.getElementById('voiceImportFile');
    const feed = async (text) => { const dt = new DataTransfer(); dt.items.add(new File([text], 'v.json', { type: 'application/json' })); inp.files = dt.files; inp.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 500)); };
    await feed(good);
    out.imported = (await chrome.storage.local.get('voices')).voices.some((p) => p.name === 'Imported One') && /Imported 1 new/.test(document.getElementById('voiceShareMsg').textContent);
    await feed('not json');
    out.refused = /not a Debrief voices file/.test(document.getElementById('voiceShareMsg').textContent);
    document.getElementById('voiceForget').click();
    await press('Forget all voices');
    const after = await chrome.storage.local.get(['voices', 'meeting:vtest']);
    // said on the page where the button is, and the "never learn again" row is up to date
    document.querySelector('#nav [data-tab="backup"]').click();
    const said = document.getElementById('voiceForgetMsg');
    out.saidThere = said.checkVisibility() && said.textContent.startsWith('All voices forgotten') && document.getElementById('voiceBlockedRow').hidden;
    out.forgot = after.voices === undefined && after['meeting:vtest'].voiceSegs === undefined;
    out.listEmpty = document.querySelectorAll('#voiceList .voice-row').length === 0;
    await chrome.storage.local.remove(['meeting:vtest']);
    await chrome.storage.local.set({ meetingIds: [] });
    return out;
  })()`);
  check('voices page: list, enrolment prompts in both languages, privacy text, name required, forget-all wipes voices and meeting fingerprints', vui.page && vui.rows.length === 2 && /Amal Raj/.test(vui.rows[0]) && /Malayalam/.test(vui.rows[1]) && vui.toggle && vui.privacy && vui.promptEn && vui.promptMl && vui.emptyHidden && vui.needName && vui.autoRow && vui.autoDeleted && vui.playShown && vui.sampleGone && vui.imported && vui.refused && vui.forgot && vui.saidThere && vui.listEmpty, JSON.stringify(vui));

  const popupWarn = await popup.evaluate(`(async () => { await new Promise((r) => setTimeout(r, 300)); location.reload(); })()`);
  await sleep(1500);
  check('popup warns when a model is near its daily limit', await popup.evaluate(`!document.getElementById('usageWarn').classList.contains('hidden') && /gemini-3.8-flash: [0-9]+ of 20/.test(document.getElementById('usageWarnText').textContent)`));

  // MOM page: attendee-aware names, fix-everywhere tool, share box
  await mom.evaluate(`(async () => { location.reload(); })()`);
  await sleep(1500);
  const momPro = await mom.evaluate(`(async () => {
    const q = (id) => document.getElementById(id);
    q('attendees').value = ['Ryan Vale', 'Amal Raj'].join(String.fromCharCode(10));
    q('attendees').dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 300));
    const shareBox = !!q('shareBox') && !!q('shareSend');
    q('fixWrong').value = 'deployment';
    q('fixRight').value = 'rollout';
    q('fixRemember').checked = true;
    q('fixApply').click();
    await new Promise((r) => setTimeout(r, 600));
    const meeting = await (async (id) => { const k = 'meeting:' + id; const m = (await chrome.storage.local.get(k))[k]; if (!m) return m; for (const [l, p] of Object.entries(m.parts || {})) { const keys = Array.from({ length: p.chunks }, (_, i) => 'mp:' + id + ':' + l + ':' + (p.first + i)); const r = await chrome.storage.local.get(keys); m[l] = keys.flatMap((x) => r[x] || []); } return m; })('mtest'); // the lists are kept in chunks next to the record (src/meetingstore.js)
    const settings = (await chrome.storage.local.get('settings')).settings;
    return { shareBox, attendees: meeting.attendees, seg: meeting.segments[1].text, dict: settings.dictionary, msg: q('fixMsg').textContent, shown: q('transcript').textContent };
  })()`);
  check('MOM page: attendees saved, fix-a-name replaces everywhere and is remembered', momPro.shareBox && momPro.attendees?.[1] === 'Amal Raj' && /rollout/.test(momPro.seg) && /rollout \| deployment/.test(momPro.dict) && /rollout/.test(momPro.shown), JSON.stringify(momPro));

  // Page-reader check (the popup link) answers from a content script
  const diag = await opts.evaluate(`chrome.runtime.sendMessage({ target: 'bg', type: 'pill-state' }).then((r) => ({ ok: r.ok, captionMode: r.captionMode, hasRec: !!r.rec }))`);
  check('pill-state carries the caption mode', diag.ok && diag.captionMode === 'read', JSON.stringify(diag));

  // ---- first-run tour ----
  const tour = await openPage(`chrome-extension://${id}/welcome.html?restart=1`);
  await sleep(800);
  // step 1 asks what you want from a meeting; 'minutes' is chosen already, so Next goes on to the key
  const t00 = await tour.evaluate(`document.querySelector('#stage h1').textContent`);
  check('tour starts by asking minutes or recording', /What do you want/i.test(t00), t00);
  await tour.evaluate(`document.getElementById('next').click()`);
  await sleep(800);
  const t0 = await tour.evaluate(`({ h1: document.querySelector('#stage h1').textContent, nav: document.querySelectorAll('#stepsNav button').length, next: document.getElementById('next').textContent, back: document.getElementById('back').style.visibility })`);
  check('first run is two steps and a ready page: key, microphone, ready', /Gemini key/i.test(t0.h1) && t0.nav === 4 && t0.next === 'Next' && t0.back !== 'hidden', JSON.stringify(t0));
  if (process.env.SHOTS) {
    const fs = await import('node:fs');
    await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 760, deviceScaleFactor: 1.4, mobile: false }, tour.sessionId);
    fs.writeFileSync(`${process.env.SHOTS}/tour-welcome.png`, Buffer.from((await send('Page.captureScreenshot', {}, tour.sessionId)).data, 'base64'));
    await tour.evaluate(`document.querySelectorAll('#stepsNav button')[2].click()`);
    await sleep(500);
    fs.writeFileSync(`${process.env.SHOTS}/tour-record.png`, Buffer.from((await send('Page.captureScreenshot', {}, tour.sessionId)).data, 'base64'));
    await tour.evaluate(`document.querySelectorAll('#stepsNav button')[0].click()`);
    await sleep(300);
  }
  const t1 = await tour.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { key: document.querySelector('#stage h1').textContent };
    // skipping works: Skip goes on without testing anything, Back returns
    document.getElementById('skip').click();
    await wait(300);
    out.skipped = document.querySelector('#stage h1').textContent;
    document.getElementById('back').click();
    await wait(300);
    document.getElementById('t-key').value = 'AIzaNotARealKey';
    [...document.querySelectorAll('#stage button')].find((b) => /Test my key/.test(b.textContent)).click();
    await wait(4500);
    out.status = document.querySelector('#stage .status').textContent;
    document.getElementById('next').click();
    await wait(300);
    out.mic = document.querySelector('#stage h1').textContent;
    document.getElementById('next').click();
    await wait(300);
    out.ready = document.querySelector('#stage h1').textContent;
    out.navReady = document.querySelectorAll('#stepsNav button').length;
    out.readyNext = document.getElementById('next').textContent;
    out.moreItems = document.querySelectorAll('#stage ul[aria-label="More to set up"] li').length;
    [...document.querySelectorAll('#stage ul[aria-label="More to set up"] button')][0].click();
    await wait(300);
    out.you = document.querySelector('#stage h1').textContent;
    out.navMore = document.querySelectorAll('#stepsNav button').length;
    document.getElementById('t-name').value = 'Tour Tester';
    document.querySelector('#t-langs input[data-lang=ml]').click();
    document.querySelector('#t-langs input[data-lang=ta]').click();
    document.getElementById('next').click();
    await wait(500);
    out.names = document.querySelector('#stage h1').textContent;
    document.getElementById('t-dict').value = 'Amal | Aman';
    document.querySelectorAll('#stepsNav button')[12].click();
    await wait(600);
    const settings = (await chrome.storage.local.get('settings')).settings;
    out.saved = { name: settings.myName, lang: settings.meetingLanguages, dict: settings.dictionary, key: settings.geminiKey };
    out.done = document.querySelector('#stage h1').textContent;
    out.items = [...document.querySelectorAll('.checklist li')].map((l) => l.textContent.slice(0, 30));
    out.finish = document.getElementById('next').textContent;
    return out;
  })()`);
  check('tour: key test reports a clear failure for a bad key', /did not work|invalid|API key/i.test(t1.status), t1.status);
  check('tour: skip works, the ready page lists 7 optional set-ups, and opening one reveals the rest of the steps', /Gemini key/i.test(t1.key) && /microphone/i.test(t1.skipped) && /ready/i.test(t1.ready) && t1.navReady === 4 && t1.readyNext === 'Finish' && t1.moreItems === 7 && t1.navMore === 13, JSON.stringify([t1.key, t1.skipped, t1.ready, t1.navReady, t1.readyNext, t1.moreItems, t1.navMore]));
  check('tour: steps advance and answers are saved as you go', /Your microphone/.test(t1.mic) && /name and languages/i.test(t1.you) && /Teach Debrief your names/.test(t1.names) && t1.saved.name === 'Tour Tester' && JSON.stringify(t1.saved.lang) === JSON.stringify(['ml', 'ta']) && t1.saved.dict === 'Amal | Aman', JSON.stringify(t1));
  check('tour: the last step of the full tour shows a setup checklist and Finish', /ready/i.test(t1.done) && t1.items.length === 7 && t1.finish === 'Finish', JSON.stringify([t1.done, t1.items, t1.finish]));
  await opts.evaluate(`chrome.storage.local.get('settings').then((r) => chrome.storage.local.set({ settings: { ...r.settings, myName: 'Sam', meetingLanguages: [], dictionary: '' } }))`);
  const qx = await popup.evaluate(`(async () => { document.getElementById('quotaWarn').classList.remove('hidden'); document.getElementById('quotaWarnX').click(); await new Promise((r) => setTimeout(r, 200)); const r = { hidden: document.getElementById('quotaWarn').classList.contains('hidden'), saved: (await chrome.storage.local.get('quotaWarnHidden')).quotaWarnHidden }; await chrome.storage.local.remove('quotaWarnHidden'); return r; })()`);
  check('the quota warning has a close button that hides it and remembers', qx.hidden && qx.saved === true, JSON.stringify(qx));
  const why = await mom.evaluate(`({ text: document.getElementById('nameWhy').textContent, shown: !document.getElementById('nameWhy').classList.contains('hidden'), box: document.getElementById('nameBox').classList.contains('hidden') })`);
  check('a meeting with no learned voices says why there is nothing to play', why.shown && why.box && /Learn voices on its own/.test(why.text), JSON.stringify(why));
  check('popup links to the tour', await popup.evaluate(`!!document.getElementById('openTour') && !!document.getElementById('openTour1')`));

  // The amber "a call is on" dot comes from the page script on any supported site.
  const dot = await opts.evaluate(`(async () => {
    const send = (m) => chrome.runtime.sendMessage({ target: 'bg', ...m });
    const { tabId } = await send({ type: 'whoami' });
    await chrome.storage.session.set({ rec: { recording: false } });
    await send({ type: 'in-call', on: true, site: 'Zoom (web client)' });
    await new Promise((r) => setTimeout(r, 300));
    const on = await chrome.action.getBadgeText({ tabId });
    const title = await chrome.action.getTitle({ tabId });
    await send({ type: 'in-call', on: false });
    await new Promise((r) => setTimeout(r, 300));
    const off = await chrome.action.getBadgeText({ tabId });
    return { on, off, title };
  })()`);
  check('amber reminder dot shows during a call on any supported site and clears after', dot.on === '\u25cf' && dot.off === '' && dot.title === 'A call is on. Click to record.', JSON.stringify(dot));

  // ---- ask about the minutes ----
  const askPage = await openPage(`chrome-extension://${id}/ask.html`);
  await sleep(900);
  const ask1 = await askPage.evaluate(`({ box: !!document.querySelector('#askBox .ask-row input'), chips: document.querySelectorAll('#askBox .chipbtn').length, count: document.getElementById('count').textContent, scope: document.getElementById('scope').options.length })`);
  check('ask page lists the scope, suggestions and a question box', ask1.box && ask1.chips >= 3 && /meeting/.test(ask1.count) && ask1.scope === 5, JSON.stringify(ask1));
  const askScope = await askPage.evaluate(`(async () => {
    const sel = document.getElementById('scope');
    const out = {};
    sel.value = 'range'; sel.onchange(); await new Promise((r) => setTimeout(r, 300));
    out.rangeShown = !document.getElementById('rangeBox').hidden && document.getElementById('pickBox').hidden;
    document.getElementById('dateFrom').value = '2999-01-01'; document.getElementById('dateFrom').onchange(); await new Promise((r) => setTimeout(r, 300));
    out.futureCount = document.getElementById('count').textContent;
    sel.value = 'pick'; sel.onchange(); await new Promise((r) => setTimeout(r, 300));
    out.pickShown = !document.getElementById('pickBox').hidden && document.getElementById('rangeBox').hidden;
    out.hasList = !!document.getElementById('pickList');
    sel.value = 'all'; sel.onchange(); await new Promise((r) => setTimeout(r, 200));
    out.back = document.getElementById('pickBox').hidden && document.getElementById('rangeBox').hidden;
    return out;
  })()`);
  check('ask page: date range and pick-meetings controls show and hide, a future range finds nothing', askScope.rangeShown && askScope.pickShown && askScope.hasList && askScope.back && /^0 meetings/.test(askScope.futureCount), JSON.stringify(askScope));
  const askMom = await mom.evaluate(`({ box: !!document.querySelector('#askBox .ask-row input'), title: document.querySelector('#askBox h3')?.textContent })`);
  check('minutes page has an Ask about this meeting box', askMom.box && /Ask about this meeting/.test(askMom.title), JSON.stringify(askMom));
  const askNoKey = await askPage.evaluate(`(async () => {
    const cur = (await chrome.storage.local.get('settings')).settings;
    await chrome.storage.local.set({ settings: { ...cur, geminiKey: '' } });
    const input = document.querySelector('#askBox .ask-row input');
    input.value = 'what was decided?';
    document.querySelector('#askBox .ask-row button').click();
    await new Promise((r) => setTimeout(r, 600));
    const msg = document.querySelector('#askBox .hint').textContent;
    await chrome.storage.local.set({ settings: cur });
    return msg;
  })()`);
  check('asking without a configured model explains what to set up', /Settings/.test(askNoKey), askNoKey);
  check('popup has a link to Ask', await popup.evaluate(`!!document.getElementById('askAll')`));

  // ---- voice model in a real worker (WebAssembly under the extension's CSP) ----
  const ref = JSON.parse((await import('node:fs')).readFileSync(new URL('./fixtures/fbank-ref.json', import.meta.url), 'utf8'));
  const voice = await opts.evaluate(`(async () => {
    const w = new Worker(chrome.runtime.getURL('dist/worker.js'));
    const ask = (msg, transfer = []) => new Promise((res) => { w.onmessage = (e) => res(e.data); w.postMessage(msg, transfer); });
    const bytes = new Uint8Array(await (await fetch(chrome.runtime.getURL('models/wespeaker_resnet34_lm.onnx'))).arrayBuffer());
    const t0 = performance.now();
    const ready = await ask({ type: 'init', model: bytes, wasmPaths: chrome.runtime.getURL('vendor/ort/') }, [bytes.buffer]);
    const load = performance.now() - t0;
    const n = ${ref.samples};
    const pcm = new Float32Array(n);
    let st = 12345n;
    for (let i = 0; i < n; i++) {
      st = (st * 1103515245n + 12345n) & 0x7fffffffn;
      const noise = (Number(st) / 0x7fffffff) * 2 - 1;
      pcm[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / 16000) + 0.2 * Math.sin((2 * Math.PI * 1370 * i) / 16000) + 0.1 * Math.sin((2 * Math.PI * 3100 * i) / 16000) + 0.05 * noise;
    }
    const t1 = performance.now();
    const out = await ask({ id: 1, pcm }, [pcm.buffer]);
    const short = await ask({ id: 2, pcm: new Float32Array(4000) });
    w.terminate();
    return { ready: !!ready.ready, loadMs: Math.round(load), embedMs: Math.round(performance.now() - t1), emb: out.emb ? Array.from(out.emb) : null, err: out.error, shortNull: short.emb === null };
  })()`);
  const cosv = (a, b) => a.reduce((x, v, i) => x + v * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
  check('speaker model loads in a worker in Chrome and reproduces the reference fingerprint', voice.ready && voice.emb && cosv(voice.emb, ref.emb) > 0.995 && voice.shortNull, JSON.stringify({ ...voice, emb: voice.emb && cosv(voice.emb, ref.emb) }));

  check('no uncaught page errors', errors.filter((e) => !/40[013]|API key/i.test(e)).length === 0, errors.join(' | '));
} catch (e) {
  console.log('FAIL harness error:', e.message);
  failed = true;
} finally {
  proc.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
