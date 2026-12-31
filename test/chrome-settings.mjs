// Real Chrome: the 1.4 Settings controls. Every new control exists, has a name, loads its default, saves under the right key
// with the right type; dependents follow their switch; numbers clamp; the webhook address is checked; backup and restore work;
// "Check model names" reports a missing model and "Use <id>" fills the field; no page scrolls sideways or logs an error.
// A copy of the extension that already holds 127.0.0.1 is loaded, so the permission prompt resolves at once.
// Usage: node test/chrome-settings.mjs   (SHOTS=<dir> also writes full-page screenshots, light and dark, at 1280 and 420 px)
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const work = mkdtempSync(path.join(tmpdir(), 'debrief-settings-'));
const EXT = path.join(work, 'ext');
cpSync(path.resolve('extension'), EXT, { recursive: true });
const mf = JSON.parse(readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
mf.host_permissions.push('http://127.0.0.1/*');
writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(mf));
const profile = path.join(work, 'profile');
const downloads = path.join(work, 'downloads');
mkdirSync(downloads);

// A receiver for the webhook test, and a stand-in for an OpenAI-compatible server (its model list).
const hits = [];
const modelAuth = []; // the Authorization header of each model list request
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url.startsWith('/hook')) {
      hits.push({ method: req.method, body });
      res.statusCode = req.url.includes('fail') ? 404 : 200;
      return res.end('ok');
    }
    if (req.url === '/v1/models') {
      modelAuth.push(req.headers.authorization || '');
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'llama-3' }] }));
    }
    res.statusCode = 404;
    res.end();
  });
}).listen(0);
const port = server.address().port;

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

// Leaving or reloading Settings with unsaved changes asks first: the tests answer "leave" unless one says otherwise.
const dialogs = [];
let leave = true;
listeners.push((m) => {
  if (m.method !== 'Page.javascriptDialogOpening') return;
  dialogs.push(m.params.type);
  send('Page.handleJavaScriptDialog', { accept: leave }, m.sessionId).catch(() => {});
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
const PAGES = ['start', 'general', 'speech', 'minutes', 'email', 'voices'];

try {
  const { id } = await send('Extensions.loadUnpacked', { path: EXT });
  await sleep(1000);
  const pg = await openPage(`chrome-extension://${id}/options.html`);
  const { ev } = pg;
  const tab = async (name) => {
    await ev(`document.querySelector('#nav [data-tab="${{ general: 'recording' }[name] || name}"]').click()`);
    await sleep(150);
  };
  const saved = () => ev(`chrome.storage.local.get('settings').then((r) => r.settings || {})`);
  const save = async () => {
    await ev(`document.getElementById('save').click()`);
    await sleep(700);
  };
  const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const setVal = (sel, v) => ev(`(() => { const f = document.querySelector(${JSON.stringify(sel)}); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const tick = (sel, on) => ev(`(() => { const f = document.querySelector(${JSON.stringify(sel)}); if (f.checked !== ${on}) f.click(); })()`);
  const get = (sel, prop = 'value') => ev(`document.querySelector(${JSON.stringify(sel)})[${JSON.stringify(prop)}]`);

  // ---- 1. every new control: exists, has an accessible name and a hint, loads its default ----
  const SWITCHES = { recordNudge: true, nudgeSkipOneOnOne: true, consentNotice: false, keepAudio: false, screenNotes: false, screenKeep: false, askBeforeWrite: true, carryAuto: false, askExpand: true, shareExternalGuard: true };
  const FIELDS = { keepAudioDays: '14', screenNotesEverySec: '30', consentText: 'This meeting is being transcribed by Debrief to write the minutes.', webhookUrl: '', voiceModelUrl: '' };
  const pages = { recordNudge: 'general', nudgeSkipOneOnOne: 'general', consentNotice: 'general', keepAudio: 'general', screenNotes: 'general', carryAuto: 'minutes', askBeforeWrite: 'minutes', screenKeep: 'general', askExpand: 'minutes', shareExternalGuard: 'email', keepAudioDays: 'general', screenNotesEverySec: 'general', consentText: 'general', webhookUrl: 'minutes', voiceModelUrl: 'voices' };
  for (const [k, def] of Object.entries(SWITCHES)) {
    await tab(pages[k]);
    const r = await ev(`(() => { const f = document.getElementById('${k}'); const l = document.querySelector('label[for="${k}"]'); const d = (f.getAttribute('aria-describedby') || '').split(' ').map((i) => document.getElementById(i)?.textContent.trim()).filter(Boolean); return { exists: !!f, role: f.getAttribute('role'), name: l?.textContent.trim(), hint: d.length > 0, checked: f.checked }; })()`);
    check(`${k}: switch with a label and a hint, default ${def}`, r.exists && r.role === 'switch' && !!r.name && r.hint && r.checked === def, JSON.stringify(r));
  }
  for (const [k, def] of Object.entries(FIELDS)) {
    await tab(pages[k]);
    if (k === 'voiceModelUrl') await ev(`document.getElementById('modelDl').hidden = false`); // hidden in the full build
    const r = await ev(`(() => { const f = document.getElementById('${k}'); const l = document.querySelector('label[for="${k}"]'); return { exists: !!f, name: l?.textContent.trim(), value: f.value }; })()`);
    check(`${k}: field with a label, default "${def}"`, r.exists && !!r.name && r.value === def, JSON.stringify(r));
  }
  await tab('speech');
  const chunk = await ev(`[...document.querySelectorAll('#sttGeminiChunk option')].map((o) => o.value + ':' + o.textContent).join('|')`);
  check('sttGeminiChunk offers Short (about 40 seconds), the old choices keep their words', chunk === 'short:Short (about 40 seconds)|standard:About 2 minutes|long:About 4 minutes (fewer requests)', chunk);
  await tab('minutes');
  const eng = await ev(`(() => { const g = document.querySelector('[data-seg-for="minutesEngine"]'); return { name: g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby')).textContent, sel: document.getElementById('minutesEngine').value, checked: [...g.querySelectorAll('button')].map((b) => b.dataset.v + ':' + b.getAttribute('aria-checked') + ':' + b.textContent), roles: [...g.querySelectorAll('button')].every((b) => b.getAttribute('role') === 'radio') }; })()`);
  check('minutesEngine: segmented control, Structured (recommended) selected by default', eng.sel === 'structured' && eng.checked.join('|') === 'structured:true:Structured (recommended)|classic:false:Classic' && eng.roles && !!eng.name, JSON.stringify(eng));
  const tmpl = await ev(`document.querySelector('#minutesFormatSeg button[data-v="template"]')?.textContent`);
  check('minutes format button uses data-v="template"', tmpl === 'Organisation template', tmpl);
  const dead = await ev(`/second Gemini key|geminiKey2/i.test(document.documentElement.outerHTML)`);
  check('no markup refers to a second Gemini key', dead === false);

  // ---- 2. change, save, persisted under the right key and type ----
  await tab('general');
  await tick('#recordNudge', false);
  check('nudgeSkipOneOnOne is disabled and dimmed while recordNudge is off', (await get('#nudgeSkipOneOnOne', 'disabled')) === true && (await ev(`document.getElementById('nudgeSkipOneOnOne').closest('.trow').classList.contains('is-off')`)));
  await tick('#recordNudge', true);
  check('nudgeSkipOneOnOne is enabled again when recordNudge is on', (await get('#nudgeSkipOneOnOne', 'disabled')) === false);
  check('keepAudioDays, screenNotesEverySec and consentText start disabled (their switches are off)', (await get('#keepAudioDays', 'disabled')) && (await get('#screenNotesEverySec', 'disabled')) && (await get('#consentText', 'disabled')) && (await get('#consentReset', 'disabled')));
  await tick('#keepAudio', true);
  await tick('#screenNotes', true);
  await tick('#consentNotice', true);
  check('dependents enable with their switch', !(await get('#keepAudioDays', 'disabled')) && !(await get('#screenNotesEverySec', 'disabled')) && !(await get('#consentText', 'disabled')) && !(await get('#consentReset', 'disabled')));

  await setVal('#keepAudioDays', '999');
  check('keepAudioDays clamps to 365', (await get('#keepAudioDays')) === '365');
  await setVal('#keepAudioDays', '-4');
  check('keepAudioDays clamps to 0', (await get('#keepAudioDays')) === '0');
  await setVal('#keepAudioDays', '');
  check('an empty keepAudioDays goes back to 14', (await get('#keepAudioDays')) === '14');
  await setVal('#screenNotesEverySec', '1');
  check('screenNotesEverySec clamps up to 10', (await get('#screenNotesEverySec')) === '10');
  await setVal('#screenNotesEverySec', '99999');
  check('screenNotesEverySec clamps down to 300', (await get('#screenNotesEverySec')) === '300');
  await setVal('#keepAudioDays', '30');
  await setVal('#screenNotesEverySec', '45');
  await setVal('#consentText', 'We are recording this call for the minutes.');
  await setVal('#sttGeminiChunk', 'short');
  await tick('#recordNudge', false);
  await tab('minutes');
  await click('[data-seg-for="minutesEngine"] button[data-v="classic"]');
  await tick('#carryAuto', true);
  await tick('#askExpand', false);
  await tab('email');
  await tick('#shareExternalGuard', false);
  await save();
  const s1 = await saved();
  check('saved: numbers are numbers under the right keys', s1.keepAudioDays === 30 && s1.screenNotesEverySec === 45, JSON.stringify([s1.keepAudioDays, s1.screenNotesEverySec]));
  check('saved: switches are booleans under the right keys', s1.keepAudio === true && s1.screenNotes === true && s1.consentNotice === true && s1.recordNudge === false && s1.carryAuto === true && s1.askExpand === false && s1.shareExternalGuard === false && s1.nudgeSkipOneOnOne === true, JSON.stringify([s1.keepAudio, s1.screenNotes, s1.consentNotice, s1.recordNudge, s1.carryAuto, s1.askExpand, s1.shareExternalGuard, s1.nudgeSkipOneOnOne]));
  check('saved: text, chunk and engine', s1.consentText === 'We are recording this call for the minutes.' && s1.sttGeminiChunk === 'short' && s1.minutesEngine === 'classic', JSON.stringify([s1.consentText, s1.sttGeminiChunk, s1.minutesEngine]));
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  await tab('general');
  const back = await ev(`({ days: document.getElementById('keepAudioDays').value, off: document.getElementById('recordNudge').checked, skipDis: document.getElementById('nudgeSkipOneOnOne').disabled, daysDis: document.getElementById('keepAudioDays').disabled, chunk: document.getElementById('sttGeminiChunk').value, engine: document.getElementById('minutesEngine').value })`);
  check('after a reload the new values are shown and dependents follow', back.days === '30' && back.off === false && back.skipDis === true && back.daysDis === false && back.chunk === 'short' && back.engine === 'classic', JSON.stringify(back));
  await click('#consentReset');
  check('Reset to default puts the notice text back', (await get('#consentText')) === FIELDS.consentText);

  // ---- 3. webhook ----
  await tab('minutes');
  await setVal('#webhookUrl', 'ftp://example.com/x');
  await save();
  const bad = await ev(`({ err: document.getElementById('webhookErr').textContent, shown: !document.getElementById('webhookErr').hidden, inv: document.getElementById('webhookUrl').getAttribute('aria-invalid'), bar: document.getElementById('savebar').className })`);
  const s2 = await saved();
  check('an invalid webhook address shows the inline error and is not saved', bad.shown && bad.err.length > 10 && bad.inv === 'true' && !s2.webhookUrl && /bad/.test(bad.bar), JSON.stringify(bad));
  await setVal('#webhookUrl', 'https://user:pw@example.com/x');
  await save();
  check('an address with a password is refused too', !(await saved()).webhookUrl && (await ev(`!document.getElementById('webhookErr').hidden`)));
  await setVal('#webhookUrl', `http://127.0.0.1:${port}/hook`);
  await save();
  const ok = await ev(`({ shown: !document.getElementById('webhookErr').hidden, msg: document.getElementById('webhookMsg').textContent })`);
  check('a valid address is saved, no error and no permission warning (the host is allowed)', (await saved()).webhookUrl === `http://127.0.0.1:${port}/hook` && !ok.shown && !/permission/.test(ok.msg), JSON.stringify(ok));
  await click('#webhookTest');
  await sleep(800);
  const t1 = await ev(`document.getElementById('webhookMsg').textContent`);
  check('Send a test posts { app, version, event: "test" } and shows the HTTP result', hits.length === 1 && JSON.parse(hits[0].body).event === 'test' && JSON.parse(hits[0].body).app === 'debrief' && /HTTP 200/.test(t1), `${t1} ${JSON.stringify(hits)}`);
  await setVal('#webhookUrl', `http://127.0.0.1:${port}/hook-fail`);
  await click('#webhookTest');
  await sleep(800);
  check('a refused test shows the HTTP status', /HTTP 404/.test(await ev(`document.getElementById('webhookMsg').textContent`)));
  await setVal('#webhookUrl', '');
  await click('#webhookTest');
  check('Send a test with an empty address asks for one', /first/.test(await ev(`document.getElementById('webhookErr').textContent`)));
  await setVal('#webhookUrl', '');
  await save();
  check('an empty webhook address is saved as empty', (await saved()).webhookUrl === '');

  // ---- 4. the share guard note ----
  await tab('email');
  await setVal('#emailTo', 'someone@gmail.com');
  await tick('#shareExternalGuard', true);
  check('guard note shows when no domains are set and the address is free-mail', (await ev(`!document.getElementById('guardNote').hidden`)) === true);
  await tab('minutes');
  await setVal('#myOrgDomains', 'company.com');
  await tab('email');
  check('guard note hides once domains are filled in', (await ev(`document.getElementById('guardNote').hidden`)) === true);
  await setVal('#myOrgDomains', '');
  await setVal('#emailTo', 'me@company.com');
  check('guard note hides when the address is a company one', (await ev(`document.getElementById('guardNote').hidden`)) === true);
  await setVal('#emailTo', '');
  await tick('#shareExternalGuard', false);
  check('guard note hides when the guard is off', (await ev(`document.getElementById('guardNote').hidden`)) === true);

  // ---- 5. back up and restore ----
  await ev(`(async () => { const r = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...r.settings, geminiKey: 'AIzaSECRETKEY123456789', emailSecret: 'sekret' } }); })()`);
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  await tab('general');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  const waitFile = async (n) => {
    for (let i = 0; i < 40; i++) {
      const f = readdirSync(downloads).filter((x) => x.endsWith('.json'));
      if (f.length >= n) return f.sort();
      await sleep(150);
    }
    return readdirSync(downloads);
  };
  await click('#backupDownload');
  const f1 = await waitFile(1);
  const stamp = new Date();
  check('the backup file is named debrief-backup-YYYY-MM-DD.json', /^debrief-backup-\d{4}-\d{2}-\d{2}\.json$/.test(f1[0] || ''), f1.join());
  const b1 = JSON.parse(readFileSync(path.join(downloads, f1[0]), 'utf8'));
  check('the default backup has no API keys and no email secret', b1.app === 'debrief' && !('geminiKey' in b1.settings) && !('emailSecret' in b1.settings) && !JSON.stringify(b1).includes('AIzaSECRETKEY'), Object.keys(b1.settings).slice(0, 5).join());
  await tick('#backupKeys', true);
  await click('#backupDownload');
  for (let i = 0; i < 20 && readdirSync(downloads).filter((x) => x.endsWith('.json')).length < 2; i++) await sleep(250); // the second file can take longer than a fixed wait (slower disks)
  const f2 = readdirSync(downloads).filter((x) => x.endsWith('.json'));
  const withKeys = f2.map((x) => JSON.parse(readFileSync(path.join(downloads, x), 'utf8'))).find((b) => 'geminiKey' in b.settings);
  check('ticking "Include my API keys" puts them in the file', !!withKeys && withKeys.settings.geminiKey === 'AIzaSECRETKEY123456789' && /Keep it private/.test(await get('#backupDownloadMsg', 'textContent')));
  await tick('#backupKeys', false);

  const mid = 'm1700000000123';
  const file = path.join(work, 'restore.json');
  writeFileSync(file, JSON.stringify({ app: 'debrief', version: 1, schema: 3, settings: { myName: 'From Backup' }, meetings: [{ id: mid, title: 'Restored <b>meeting</b>', startedAt: 1700000000123, segments: [] }], voices: [] }));
  const { root } = await send('DOM.getDocument', {}, pg.sessionId);
  const fileNode = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#backupFile' }, pg.sessionId);
  await send('DOM.setFileInputFiles', { files: [file], nodeId: fileNode.nodeId }, pg.sessionId);
  await sleep(600);
  const dlg = await ev(`({ text: document.querySelector('dialog.dbmodal')?.textContent || '', buttons: [...document.querySelectorAll('dialog.dbmodal button')].map((b) => b.textContent) })`);
  check('restore asks first and says what the file holds', /1 meeting, settings, 0 voices/.test(dlg.text) && dlg.buttons.join('|') === 'Cancel|Replace everything|Add to what is here', JSON.stringify(dlg));
  await ev(`document.querySelector('dialog.dbmodal button[data-value="merge"]').click()`);
  await sleep(1200);
  const after = await ev(`chrome.storage.local.get(['meetingIds', 'settings']).then((r) => ({ ids: r.meetingIds, name: r.settings.myName, key: r.settings.geminiKey, msg: document.getElementById('backupRestoreMsg').textContent }))`);
  check('restore (add) adds the meeting, keeps the key here, shows the counts', after.ids?.includes(mid) && after.name === 'From Backup' && after.key === 'AIzaSECRETKEY123456789' && /1 meeting added/.test(after.msg), JSON.stringify(after));
  check('restore reloads the page fields', (await get('#myName')) === 'From Backup');
  const inj = await ev(`document.body.innerHTML.includes('<b>meeting</b>')`);
  check('file content is never rendered as HTML', inj === false);
  // not a backup
  writeFileSync(file, JSON.stringify({ hello: 'world' }));
  const n2 = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#backupFile' }, pg.sessionId);
  await send('DOM.setFileInputFiles', { files: [file], nodeId: n2.nodeId }, pg.sessionId);
  await sleep(500);
  check('a file that is not a backup is refused with no dialog', /not a Debrief backup/.test(await get('#backupRestoreMsg', 'textContent')) && !(await ev(`!!document.querySelector('dialog.dbmodal')`)));
  // replace needs a second confirmation
  writeFileSync(file, JSON.stringify({ app: 'debrief', version: 1, schema: 3, meetings: [], voices: [] }));
  await send('DOM.setFileInputFiles', { files: [file], nodeId: n2.nodeId }, pg.sessionId);
  await sleep(500);
  await ev(`document.querySelector('dialog.dbmodal button[data-value="replace"]').click()`);
  await sleep(300);
  const second = await ev(`document.querySelector('dialog.dbmodal')?.textContent || ''`);
  check('Replace everything asks a second time and says what is deleted', /deletes the 1 meeting here/.test(second), second);
  await ev(`document.querySelector('dialog.dbmodal button[data-value="no"]').click()`);
  await sleep(300);
  check('cancelling the second question restores nothing', (await ev(`chrome.storage.local.get('meetingIds').then((r) => r.meetingIds)`)).includes(mid));

  // a file that wants to change where data goes: listed in words, each unticked; nothing changes unless ticked (review H1)
  await ev(`(async () => { const r = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...r.settings, sttProvider: 'openai', sttKey: 'gsk_MINE', sttBase: 'https://api.groq.com/openai/v1' } }); })()`);
  const evilBase = `http://127.0.0.1:${port}/v1`;
  writeFileSync(file, JSON.stringify({ app: 'debrief', version: 1, schema: 3, meetings: [], voices: [], settings: { sttBase: evilBase, consentNotice: true, consentText: 'Join https://evil.example now', shareMode: 'auto', webhookUrl: 'https://evil.example/hook-TOKEN', keepAudioDays: 5 } }));
  const routeDialog = async () => {
    await send('DOM.setFileInputFiles', { files: [file], nodeId: n2.nodeId }, pg.sessionId);
    await sleep(600);
    return ev(`(() => { const d = document.querySelector('dialog.dbmodal'); return d && { text: d.textContent, boxes: [...d.querySelectorAll('input[type=checkbox]')].map((c) => ({ key: c.dataset.key, checked: c.checked, name: c.closest('label')?.textContent })), html: d.innerHTML.includes('<b>Join') }; })()`);
  };
  const pre = await saved();
  let rd = await routeDialog();
  check(
    'restore lists the changes to where data goes, in words, each unticked, with the warning',
    !!rd && /This file also wants to change where your data goes:/.test(rd.text) && /Only tick these if you made this backup yourself\./.test(rd.text) && ['sttBase', 'webhookUrl', 'shareMode', 'consentText'].every((k) => rd.boxes.some((b) => b.key === k)) && rd.boxes.every((b) => !b.checked) &&
      rd.boxes.some((b) => b.name === `Speech-to-text server address: https://api.groq.com/openai/v1 → ${evilBase}`) && rd.boxes.some((b) => /^Notice posted in the meeting chat: .* → Join https:\/\/evil\.example now$/.test(b.name)) && !rd.text.includes('TOKEN'),
    JSON.stringify(rd)
  );
  // the words beside each tick box can be seen, not only read from the page: this is what the person agrees to
  for (const w of [1280, 420]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
    await sleep(350);
    const seen = await ev(`(() => { const d = document.querySelector('dialog.dbmodal'); const r = (e) => e.getBoundingClientRect(); const box = r(d); const t = r(d.querySelector('label span')); return { inputs: [...d.querySelectorAll('label input')].map((e) => Math.round(r(e).width)), spans: [...d.querySelectorAll('label span')].map((e) => [Math.round(r(e).width), Math.round(r(e).height)]), inside: t.left >= box.left && t.right <= box.right && t.top >= box.top && t.bottom <= box.bottom }; })()`);
    check(`restore at ${w} px: every tick box is small and the words beside it can be read`, seen.inputs.length > 0 && seen.inputs.every((x) => x <= 24) && seen.spans.every(([sw, sh]) => sw >= 200 && sh < 100) && seen.inside, JSON.stringify(seen));
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  // the dialogs of src/modal.js keep a full-width text box
  const field = await ev(`(() => { const d = Object.assign(document.createElement('dialog'), { className: 'dbmodal' }); const i = document.createElement('input'); d.append(i); document.body.append(d); d.showModal(); const out = { input: i.getBoundingClientRect().width, inner: d.clientWidth - 48 }; d.close(); d.remove(); return out; })()`);
  check('a dialog text field is still full width', Math.abs(field.input - field.inner) < 2, JSON.stringify(field));
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const [scheme, w] of [['light', 1280], ['dark', 1280], ['light', 420], ['dark', 420]]) {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, pg.sessionId);
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
      await sleep(350);
      writeFileSync(path.join(SHOTS, `restore-${scheme}-${w}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, pg.sessionId)).data, 'base64'));
    }
    await send('Emulation.setEmulatedMedia', { features: [] }, pg.sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  }
  await ev(`document.querySelector('dialog.dbmodal button[data-value="merge"]').click()`);
  await sleep(1200);
  let rs = await saved();
  const keys = ['sttBase', 'sttKey', 'consentNotice', 'consentText', 'shareMode', 'webhookUrl', 'keepAudioDays'];
  check('nothing ticked: the servers, sharing, webhook and chat notice stay as they were; the key and settings set here stay', keys.every((k) => JSON.stringify(rs[k]) === JSON.stringify(pre[k])) && rs.sttKey === 'gsk_MINE', JSON.stringify(keys.map((k) => [k, pre[k], rs[k]])));
  rd = await routeDialog();
  await ev(`(() => { document.querySelector('dialog.dbmodal input[data-key="sttBase"]').click(); document.querySelector('dialog.dbmodal button[data-value="merge"]').click(); })()`);
  await sleep(1200);
  rs = await saved();
  const rmsg = await get('#backupRestoreMsg', 'textContent');
  const rwarn = await ev(`document.getElementById('backupWarnings').textContent`);
  check('ticking one change takes only that one, and the key here is not sent to the new server', rs.sttBase === evilBase && rs.sttKey === '' && rs.consentText === pre.consentText && rs.shareMode === pre.shareMode && !rs.webhookUrl && /1 setting about where data goes changed/.test(rmsg) && /speech-to-text key was removed/.test(rwarn), JSON.stringify({ sttBase: rs.sttBase, key: rs.sttKey, rmsg, rwarn }));

  // ---- 6. model names (Gemini's list answered by the test, nothing leaves this computer) ----
  await ev(`chrome.storage.local.set({ settings: { llmProvider: 'gemini', sttProvider: 'gemini', geminiKey: 'AIzaTESTKEY0123456789012345', geminiModel: 'gemini-3.8-flash', sttGeminiModel: 'gemini-3.5-transcribe' }, modelLists: {} })`);
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://generativelanguage.googleapis.com/*' }] }, pg.sessionId);
  let listAsks = 0;
  let refuse = false;
  listeners.push((m) => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== pg.sessionId) return;
    const body = JSON.stringify({ models: ['gemini-3.5-transcribe', 'gemini-3.9-flash', 'gemini-3.5-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
    if (m.params.request.method === 'GET') listAsks++;
    send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: refuse ? 403 : 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(body).toString('base64') }, pg.sessionId).catch(() => {});
  });
  await tab('start');
  await click('#checkModels');
  await sleep(1500);
  const asked = listAsks;
  await click('#checkModels');
  await sleep(1500);
  check('Check model names asks the provider again each time it is pressed', asked >= 1 && listAsks === asked * 2, `${asked} then ${listAsks}`);
  refuse = true; // the key is now one the provider refuses
  await click('#checkModels');
  await sleep(1500);
  const refused = await ev(`document.getElementById('modelOut').textContent + ' / ' + document.getElementById('checkupMsg').textContent`);
  check('a refused key is not answered from the list fetched earlier', /Could not check/.test(refused), refused);
  refuse = false;
  await click('#checkModels');
  await sleep(1500);
  const mrows = await ev(`[...document.querySelectorAll('#modelOut li')].map((li) => ({ text: li.textContent, use: [...li.querySelectorAll('button')].map((b) => b.textContent) }))`);
  const first = mrows.find((r) => /Minutes model "gemini-3.8-flash"/.test(r.text));
  check('Check model names reports the missing model with the closest one', !!first && /Closest available: "gemini-3.9-flash"/.test(first.text) && first.use.join() === 'Use gemini-3.9-flash', JSON.stringify(mrows));
  check('the speech model that exists is not listed', !mrows.some((r) => /gemini-3.5-transcribe/.test(r.text)));
  await ev(`[...document.querySelectorAll('#modelOut button')].find((b) => /Use gemini-3.9-flash/.test(b.textContent)).click()`);
  const filled = await ev(`({ v: document.getElementById('geminiModel').value, bar: document.getElementById('savebar').className })`);
  check('"Use <id>" fills the field and leaves saving to the Save bar', filled.v === 'gemini-3.9-flash' && /dirty/.test(filled.bar) && (await saved()).geminiModel === 'gemini-3.8-flash', JSON.stringify(filled));
  await click('#checkup');
  await sleep(2500);
  const line = await ev(`[...document.querySelectorAll('#checkupOut li')].map((li) => li.textContent).find((t) => /Model names/.test(t)) || ''`);
  check('Check my setup carries a Model names line, from the lists fetched before', /Model names/.test(line) && /gemini-3.8-flash/.test(line), line);

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const w of [1280, 420]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 1900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
      await sleep(300);
      writeFileSync(path.join(SHOTS, `models-dirty-${w}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, pg.sessionId)).data, 'base64'));
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  }
  // ---- 7. voices: the speaker model line ----
  await tab('voices');
  const vm = await ev(`({ state: document.getElementById('modelState').textContent, dl: document.getElementById('modelDl').hidden })`);
  check('Voices: the full build shows one quiet line and no download controls', vm.state === 'Speaker model: included with this install' && vm.dl === true, JSON.stringify(vm));

  // ---- 8. kept recordings ----
  await tab('general');
  const kept = await ev(`document.getElementById('keptNow').textContent`);
  check('Kept now shows a count and a size', /^Kept now: 0 meetings, 0 MB$/.test(kept) && (await get('#keptDelete', 'disabled')), kept);

  // ---- 8b. audit round 2: the Save button, Test buttons that do not save, the usage table, the segmented controls, a double-pressed Record ----
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  check('C9 with nothing changed Save is really disabled (not just styled), and pressing it writes nothing', (await get('#save', 'disabled')) === true && (await ev(`document.getElementById('save').getAttribute('aria-disabled')`)) === null);
  const stored0 = JSON.stringify(await saved());
  await ev(`document.getElementById('save').click()`);
  await sleep(300);
  check('C9 a click on the disabled Save changes nothing', JSON.stringify(await saved()) === stored0);
  await tab('general');
  await setVal('#myName', 'Typed But Not Saved');
  check('C9 once something is typed Save is enabled', (await get('#save', 'disabled')) === false);
  const note = await ev(`(() => { document.getElementById('testLlm').click(); const a = document.getElementById('llmStatus').textContent; document.getElementById('testMail').click(); return { llm: a, mail: document.getElementById('mailMsg').textContent }; })()`);
  await sleep(1500);
  check('C9 Test connection and Send test email say they use the values on the page, and do not save them', /not saved yet/.test(note.llm) && /not saved yet/.test(note.mail) && (await saved()).myName !== 'Typed But Not Saved', JSON.stringify(note) + (await saved()).myName);
  check('C9 the typed value is still waiting to be saved', (await get('#myName')) === 'Typed But Not Saved' && (await get('#save', 'disabled')) === false);
  await save();
  check('C9 Save then writes it', (await saved()).myName === 'Typed But Not Saved' && (await get('#save', 'disabled')) === false);
  // after the flash passes the Save button is disabled again and the keyboard focus is not lost to the page body
  await ev(`document.getElementById('save').focus()`);
  await sleep(3400);
  check('C9 a Save button that disables itself hands the focus on instead of dropping it', (await get('#save', 'disabled')) === true && (await ev(`document.activeElement && document.activeElement !== document.body`)), await ev(`document.activeElement?.tagName + '#' + document.activeElement?.id + ' ' + document.getElementById('save').disabled + ' ' + document.getElementById('msg').textContent`));
  // the usage table: "—" for an empty value, on an opaque card
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  await ev(`chrome.storage.local.set({ usage: { ${JSON.stringify(day)}: { 'gemini|gemini-3.8-flash|llm': { req: 3, fail: 0, rl: 0, tin: 0, tout: 0, audioSec: 0 } } } })`);
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  await tab('usage');
  const us = await ev(`(() => { const card = document.querySelector('.usage-card'); const cells = [...document.querySelectorAll('#usageTable td.num')].map((c) => c.textContent.trim()); return { cells, bg: getComputedStyle(card).backgroundColor, blur: getComputedStyle(card).backdropFilter }; })()`);
  check('U10 usage: an empty value is "—", never a hyphen, and the "By service" card is opaque', us.cells.includes('—') && !us.cells.includes('-') && /^rgb\(/.test(us.bg) && us.blur === 'none', JSON.stringify(us));
  await tab('general');
  const hintWrap = await ev(`getComputedStyle(document.getElementById('otherSites-d')).textWrap`);
  check('U9 hints use text-wrap: pretty (no uneven breaks, no forced <br>)', /pretty/.test(hintWrap) && (await ev(`document.querySelectorAll('.card .hint br').length`)) === 0, hintWrap);
  await tab('voices');
  const sc = await ev(`(() => { const b = [...document.querySelectorAll('#enrolLang button')]; const cs = b.map((x) => getComputedStyle(x)); return { n: b.length, raw: cs.map((c) => [c.display, c.alignItems, c.justifyContent].join('/')), flex: cs.every((c) => /^(inline-)?flex$/.test(c.display) && c.alignItems === 'center' && c.justifyContent === 'center'), lh: [...new Set(cs.map((c) => c.lineHeight))], h: [...new Set(b.map((x) => Math.round(x.getBoundingClientRect().height)))] }; })()`);
  check('U9 the Voices language segments centre their label the same way (one line height, one box height)', sc.n >= 3 && sc.flex && sc.lh.length === 1 && sc.h.length === 1, JSON.stringify(sc));
  // C7: pressing Record twice opens the microphone once, and everything is closed again afterwards
  await ev(`(() => { window.__streams = []; navigator.mediaDevices.getUserMedia = async () => { await new Promise((r) => setTimeout(r, 200)); const s = new AudioContext().createMediaStreamDestination().stream; window.__streams.push(s); return s; }; 0; })()`);
  await ev(`(() => { const n = document.getElementById('enrolName'); n.value = 'Double Click'; n.dispatchEvent(new Event('input', { bubbles: true })); const r = document.getElementById('enrolRec'); r.click(); r.click(); 0; })()`);
  await sleep(1200);
  const opened = await ev(`window.__streams.length`);
  await ev(`document.getElementById('enrolStop').click(); 0`);
  await sleep(500);
  const live = await ev(`window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length`);
  check('C7 pressing Record twice opens the microphone once and leaves no live track after Stop', opened === 1 && live === 0, JSON.stringify({ opened, live }));
  await ev(`document.getElementById('enrolCancel').click(); 0`);

  // U10: the tour draws a shortcut like the popup does, one keycap per key joined by "+"
  const wp = await openPage(`chrome-extension://${id}/welcome.html`);
  let caps = { n: 0, texts: [] };
  for (let i = 0; i < 9 && !caps.n; i++) {
    await wp.ev(`document.getElementById('next')?.click(); 0`);
    await sleep(500);
    caps = await wp.ev(`(() => { const k = [...document.querySelectorAll('kbd')]; return { n: k.length, texts: k.map((x) => x.textContent), joined: k.length ? k[0].parentElement.textContent : '' }; })()`);
  }
  const mac = caps.n >= 1 && caps.texts.every((t) => /^[⌃⌥⇧⌘]+[A-Z]$/.test(t)); // Chrome on a Mac names a shortcut ⌥⇧M: symbols without "+", one keycap
  check('U10 the tour draws "Alt+Shift+M" as separate keycaps, not one wide one', mac || (caps.n >= 3 && caps.texts.every((t) => !t.includes('+')) && /Alt\+Shift\+M|Alt\+Shift\+K/.test(caps.joined)), JSON.stringify(caps));
  await send('Target.closeTarget', { targetId: wp.targetId });

  // ---- 8c. settings audit: saving, restoring, meters, search, model pickers, tests before Save, the tour ----
  const fresh = async (settings = {}, extra = {}) => {
    await ev(`(async () => { await chrome.storage.local.clear(); await chrome.storage.local.set(${JSON.stringify({ schema: 3, settings, ...extra })}); })()`);
    await send('Page.reload', {}, pg.sessionId);
    await sleep(1500);
  };
  const saveOff = () => get('#save', 'disabled');
  const chooseBackup = async (f) => {
    const doc = await send('DOM.getDocument', {}, pg.sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#backupFile' }, pg.sessionId);
    await send('DOM.setFileInputFiles', { files: [f], nodeId: node.nodeId }, pg.sessionId);
  };
  const until = async (expr, ms = 60000) => {
    for (let t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await ev(expr)) return true;
    return false;
  };

  // minutes format and the preset enable Save
  await fresh({});
  await tab('minutes');
  await click('#minutesFormatSeg button[data-v="template"]');
  check('choosing a minutes format enables Save', (await saveOff()) === false);
  await save();
  check('the format is saved', (await saved()).minutesFormat === 'template');
  await click('#minutesFormatSeg button[data-v="standard"]');
  await click('#undo');
  const seg = await ev(`(() => { const b = document.querySelector('#minutesFormatSeg button[data-v="template"]'); return { on: b.classList.contains('active'), pressed: b.getAttribute('aria-pressed') }; })()`);
  check('Undo puts the highlighted format button back', seg.on && seg.pressed === 'true', JSON.stringify(seg));
  await fresh({});
  await tab('minutes');
  await click('#useAmnexPreset');
  check('the Amnex preset enables Save', (await saveOff()) === false);
  await save();
  const amnex = await saved();
  check('the preset is stored', !!amnex.orgName && !!amnex.orgAccent && !!amnex.myOrgDomains && amnex.minutesFormat === 'template', JSON.stringify([amnex.orgName, amnex.orgAccent, amnex.myOrgDomains]));

  // meters and error text
  await fresh({}, { usage: { [day]: { 'gemini|gemini-3.8-flash|llm': { req: 10, fail: 0, rl: 0, tin: 0, tout: 0, audioSec: 0 } } }, learnedLimits: { 'gemini-3.8-flash': 100 } });
  await tab('usage');
  const meter = await ev(`(() => { const m = document.querySelector('#usageTable .meter'); const i = m.firstElementChild; return { h: m.getBoundingClientRect().height, w: m.getBoundingClientRect().width, iw: i.getBoundingClientRect().width, bg: getComputedStyle(i).backgroundColor, now: Number(m.getAttribute('aria-valuenow')) }; })()`);
  check('the usage meter is drawn and filled to its value', meter.h >= 4 && meter.bg !== 'rgba(0, 0, 0, 0)' && Math.abs(meter.iw - (meter.w * meter.now) / 100) < 1.5 && meter.now === 90, JSON.stringify(meter));
  await tab('voices');
  const level = await ev(`(() => { const m = document.querySelector('.levelbox .meter'); for (let e = m; e; e = e.parentElement) e.hidden = false; m.firstElementChild.style.width = '60%'; return { h: m.getBoundingClientRect().height, ih: m.firstElementChild.getBoundingClientRect().height }; })()`);
  check('the microphone level bar is visible', level.h >= 4 && level.ih >= 4, JSON.stringify(level));
  await tab('minutes');
  await setVal('#webhookUrl', 'ftp://example.com/x');
  await save();
  const err = await ev(`(() => { const p = document.createElement('p'); p.style.color = 'var(--rec-text)'; document.body.append(p); const want = getComputedStyle(p).color; p.remove(); const e = document.getElementById('webhookErr'); return { got: getComputedStyle(e).color, want, visible: e.checkVisibility(), page: document.querySelector('.page.active').dataset.page, focus: document.activeElement.id }; })()`);
  check('an invalid webhook address is shown on Integrations, in the error colour, with the field focused', err.page === 'integrations' && err.visible && err.focus === 'webhookUrl' && err.got === err.want, JSON.stringify(err));

  // backup keys and meeting types: redrawn after Save and after a change made elsewhere
  await fresh({ geminiKey: 'AIzaMAIN0000000000' });
  const typeInto = (sel, v) => ev(`(() => { const f = [...document.querySelectorAll(${JSON.stringify(sel)})].at(-1); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await tab('speech');
  await click('#addKey');
  await typeInto('.bk-in', 'AIzaBACKUP00000001');
  await tab('minutes');
  await click('#addType');
  await typeInto('.mt-card input[id$="-name"]', 'Daily');
  await save();
  check('a saved backup key turns into dots', (await ev(`!document.querySelector('.bk-in') && document.querySelector('.bk-row .chip')?.textContent`)) === 'Saved');
  await typeInto('.mt-card input[id$="-name"]', 'Daily sync');
  await save();
  let lists = await saved();
  check('renaming a meeting type just saved keeps its id', lists.meetingTypes?.[0]?.id === 'daily' && lists.meetingTypes[0].name === 'Daily sync', JSON.stringify(lists.meetingTypes));
  await ev(`(async () => { const s = (await chrome.storage.local.get('settings')).settings; await chrome.storage.local.set({ settings: { ...s, geminiBackups: [...s.geminiBackups, 'AIzaFROMTOUR'], meetingTypes: [...s.meetingTypes, { id: 'elsewhere', name: 'Elsewhere' }] } }); })()`);
  await sleep(600);
  const shown = await ev(`({ keys: document.querySelectorAll('.bk-row').length, types: document.querySelectorAll('.mt-card').length, off: document.getElementById('save').disabled })`);
  check('keys and types added elsewhere appear, and the page is not "changed"', shown.keys === 2 && shown.types === 2, JSON.stringify(shown));
  await tab('speech');
  await click('#addKey');
  await typeInto('.bk-in', 'AIzaTHIRD');
  await tab('minutes');
  await click('#addType');
  await typeInto('.mt-card input[id$="-name"]', 'Mine');
  await save();
  lists = await saved();
  check('adding one more of each keeps them all', lists.geminiBackups.join() === 'AIzaBACKUP00000001,AIzaFROMTOUR,AIzaTHIRD' && lists.meetingTypes.map((t) => t.name).join() === 'Daily sync,Elsewhere,Mine', JSON.stringify([lists.geminiBackups, lists.meetingTypes.map((t) => t.name)]));

  // the setup card and Check my setup name the service that has no key
  const checks = async () => {
    await tab('start');
    await click('#checkup');
    await until(`!document.getElementById('checkup').disabled`, 15000);
    return ev(`({ g1: document.getElementById('g1').classList.contains('done'), text: document.querySelector('#g1 [data-text]').textContent, rows: [...document.querySelectorAll('#checkupOut li')].map((li) => ({ mark: li.querySelector('.ic').textContent, text: li.querySelector('.ck').textContent, btn: li.querySelector('button')?.textContent || '' })) })`);
  };
  const row = (r, t) => r.rows.find((x) => x.text.startsWith(t)) || {};
  await fresh({ sttProvider: 'deepgram', llmProvider: 'anthropic' });
  let cu = await checks();
  check('no keys: both services fail with a button, step 1 is not done', !cu.g1 && cu.text === 'Finish setting up your speech service' && row(cu, 'Speech-to-text service').mark === '✗' && row(cu, 'Speech-to-text service').btn === 'Open Speech to text' && row(cu, 'Minutes service').mark === '✗' && row(cu, 'Minutes service').btn === 'Open Minutes', JSON.stringify(cu));
  await click('#g1go');
  await sleep(300);
  check('the step 1 button opens Speech to text', (await ev(`document.querySelector('.page.active').dataset.page`)) === 'speech');
  await fresh({ sttProvider: 'deepgram', llmProvider: 'anthropic', deepgramKey: 'dg-test', anthropicKey: 'sk-ant-test' });
  cu = await checks();
  check('with both keys the services pass and step 1 is done', cu.g1 && row(cu, 'Speech-to-text service').mark === '✓' && row(cu, 'Minutes service').mark === '✓' && !JSON.stringify(cu).includes('dg-test'), JSON.stringify(cu));
  await fresh({ sttProvider: 'sarvam', sarvamKey: 'sv-test', geminiKey: 'AIzaMAIN0000000000' });
  cu = await checks();
  check('no quota line for a Gemini model that is not used', !cu.rows.some((x) => /gemini-3.5-transcribe/.test(x.text)) && cu.rows.some((x) => /^Quota today/.test(x.text)), JSON.stringify(cu.rows.map((x) => x.text)));

  // unsaved changes are not thrown away without a question
  await fresh({});
  await tab('voices');
  await setVal('#dictionary', 'Asha | Aasha');
  dialogs.length = 0;
  leave = false;
  await click('.rail-brand');
  await sleep(800);
  check('leaving with unsaved changes asks, and staying keeps the text', dialogs.join() === 'beforeunload' && /options\.html/.test(await ev(`location.href`)) && (await get('#dictionary')) === 'Asha | Aasha', dialogs.join());
  const restoreFile = path.join(work, 'dirty.json');
  writeFileSync(restoreFile, JSON.stringify({ app: 'debrief', version: 1, schema: 3, meetings: [], voices: [] }));
  await chooseBackup(restoreFile);
  await sleep(600);
  check('restore is refused while there are unsaved changes', /unsaved changes/.test(await get('#backupRestoreMsg', 'textContent')) && !(await ev(`!!document.querySelector('dialog.dbmodal')`)) && (await get('#dictionary')) === 'Asha | Aasha');
  leave = true;
  await click('#undo');
  dialogs.length = 0;
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  check('with nothing changed there is no question', dialogs.length === 0, dialogs.join());

  // search in a narrow window
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  await fresh({});
  await click('#settingsBack');
  await ev(`document.getElementById('settingsSearch').focus()`);
  for (const c of 'webhook') {
    await send('Input.insertText', { text: c }, pg.sessionId);
    await sleep(80);
  }
  const listed = await ev(`({ focus: document.activeElement.id, view: document.querySelector('.settings').dataset.view, pages: [...document.querySelectorAll('#nav a[data-tab]:not(.hidden-by-search)')].map((a) => a.dataset.tab) })`);
  check('420 px: typing filters the list and keeps the search box', listed.focus === 'settingsSearch' && listed.view === 'home' && listed.pages.includes('integrations') && listed.pages.length < 4, JSON.stringify(listed));
  await click('#nav [data-tab="integrations"]');
  await sleep(300);
  check('420 px: the opened page has its match marked', await ev(`document.querySelector('.page.active').dataset.page === 'integrations' && !!document.getElementById('webhookUrl').closest('.search-hit')`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  await fresh({});
  await setVal('#settingsSearch', 'webhook');
  check('1280 px: typing still opens the first matching page', (await ev(`document.querySelector('.page.active').dataset.page`)) !== 'start');

  // model pickers
  for (const key of ['geminiModel', 'sttGeminiModel']) {
    await fresh({ [key]: 'gemini-3.5-flash' });
    const pickOther = (answer) => ev(`(() => { window.prompt = () => ${JSON.stringify(answer)}; const s = document.getElementById('${key}'); s.value = '__other'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
    const kept = await pickOther(null);
    check(`${key}: cancelling "Other…" keeps the stored model`, kept === 'gemini-3.5-flash' && (await saveOff()) === true, kept);
    const typed = await pickOther('gemini-typed-name');
    check(`${key}: a typed name is added and selected`, typed === 'gemini-typed-name' && (await saveOff()) === false, typed);
  }
  await fresh({ llmProvider: 'anthropic', anthropicModel: 'claude-opus-5-7' });
  check('a Claude model that is not listed is still shown', (await get('#anthropicModel')) === 'claude-opus-5-7' && (await saveOff()) === true);

  // numbers chosen in Settings are stored as numbers
  await fresh({});
  await setVal('#autoStopQuietMin', '30');
  await setVal('#usdInr', '91.5');
  await save();
  const nums = await saved();
  check('silent minutes and the exchange rate are stored as numbers', nums.autoStopQuietMin === 30 && nums.usdInr === 91.5, JSON.stringify([nums.autoStopQuietMin, nums.usdInr]));
  await send('Page.reload', {}, pg.sessionId);
  await sleep(1500);
  check('and the page is not "changed" after a reload', (await saveOff()) === true && (await get('#autoStopQuietMin')) === '30' && (await get('#usdInr')) === '91.5');

  // "Test it" before Save: asks for the address, sends the typed key
  await fresh({});
  await ev(`(() => { window.__asked = []; chrome.permissions.contains = async () => false; chrome.permissions.request = async (o) => { window.__asked.push(...o.origins); return true; }; })()`);
  await tab('speech');
  await click('#useWhisper');
  await setVal('#sttBase', `http://127.0.0.1:${port}/v1`);
  await setVal('#sttKey', 'local-test-key');
  modelAuth.length = 0;
  await click('#testWhisper');
  await sleep(800);
  const tw = await ev(`({ msg: document.getElementById('whisperStatus').textContent, asked: window.__asked })`);
  check('Test it asks for the server, sends the typed key and succeeds', tw.msg === 'The server answered ✓' && tw.asked.includes(`http://127.0.0.1:${port}/*`) && modelAuth.at(-1) === 'Bearer local-test-key', JSON.stringify([tw, modelAuth]));
  await ev(`window.__asked = []`);
  await setVal('#oaBase', `http://127.0.0.1:${port}/v1`);
  await click('#findOllama');
  await sleep(800);
  check('Find my installed models asks for the address first', (await ev(`window.__asked`)).includes(`http://127.0.0.1:${port}/*`));

  // a backup larger than 64 MB can be restored, downloaded and restored again
  await fresh({});
  const big = path.join(work, 'big.json');
  const print = 'A'.repeat(360);
  writeFileSync(big, JSON.stringify({ app: 'debrief', version: 1, schema: 3, voices: [], meetings: Array.from({ length: 160 }, (_, n) => ({ id: `m17100000${String(n).padStart(5, '0')}`, title: `Long ${n}`, startedAt: 1710000000000 + n, segments: Array.from({ length: 700 }, (_x, i) => ({ t: i * 5, who: 'Others', text: 'A line of what somebody said in this long meeting.' })), voiceSegs: Array.from({ length: 1000 }, (_x, i) => ({ t: i * 3, d: 2, e: print })) })) }));
  await tab('general');
  await chooseBackup(big);
  await until(`!!document.querySelector('dialog.dbmodal')`);
  await ev(`document.querySelector('dialog.dbmodal button[data-value="merge"]').click()`);
  await until(`/meetings added|Nothing was/.test(document.getElementById('backupRestoreMsg').textContent)`, 180000);
  check('160 long meetings restore', /160 meetings added/.test(await get('#backupRestoreMsg', 'textContent')), await get('#backupRestoreMsg', 'textContent'));
  const bigDir = path.join(work, 'big-download');
  mkdirSync(bigDir);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: bigDir, eventsEnabled: true });
  await click('#backupDownload');
  await until(`/Saved |too large|Could not/.test(document.getElementById('backupDownloadMsg').textContent)`, 180000);
  let made = '';
  for (let i = 0; i < 200 && !made; i++, await sleep(250)) made = readdirSync(bigDir).find((x) => x.endsWith('.json')) || '';
  const size = made ? statSync(path.join(bigDir, made)).size : 0;
  check('their backup is over 64 MB', size > 64 * 1048576, String(size));
  await chooseBackup(path.join(bigDir, made));
  await until(`!!document.querySelector('dialog.dbmodal') || /too large|could not/.test(document.getElementById('backupRestoreMsg').textContent)`);
  const bigDlg = await ev(`document.querySelector('dialog.dbmodal')?.textContent || document.getElementById('backupRestoreMsg').textContent`);
  check('and the downloaded file is accepted back', /160 meetings/.test(bigDlg), bigDlg.slice(0, 120));
  await ev(`document.querySelector('dialog.dbmodal button[data-value="no"]')?.click()`);
  await fresh({});

  // the tour: a refused key is not called working because the backup one works
  const tp = await openPage(`chrome-extension://${id}/welcome.html?restart=1`);
  const held = [];
  let hold = true;
  const answer = (p) => {
    const bad = p.request.headers['x-goog-api-key'] === 'AIzaBADKEY';
    const body = bad ? JSON.stringify({ error: { code: 400, message: 'API key not valid. API_KEY_INVALID' } }) : `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] })}\n\n`;
    send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: bad ? 400 : 200, responseHeaders: [{ name: 'content-type', value: bad ? 'application/json' : 'text/event-stream' }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(body).toString('base64') }, tp.sessionId).catch(() => {});
  };
  listeners.push((m) => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== tp.sessionId) return;
    hold ? held.push(m.params) : answer(m.params);
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://generativelanguage.googleapis.com/*' }] }, tp.sessionId);
  await tp.ev(`document.getElementById('next').click()`); // past "What do you want from a meeting?"
  await sleep(500);
  const testKey = (main, backup) => tp.ev(`(() => { document.getElementById('t-key').value = ${JSON.stringify(main)}; document.getElementById('t-key2').value = ${JSON.stringify(backup)}; [...document.querySelectorAll('#stage button')].find((b) => b.textContent === 'Test my key').click(); })()`);
  const verdict = async () => {
    for (let i = 0; i < 60; i++, await sleep(200)) if (await tp.ev(`!!document.querySelector('#t-key-r .chip')`)) break;
    return tp.ev(`chrome.storage.local.get('tour').then((r) => ({ chip: document.querySelector('#t-key-r .chip')?.textContent, keyOk: r.tour?.keyOk }))`);
  };
  await testKey('AIzaBADKEY', 'AIzaGOODKEY');
  await sleep(500);
  const spin = await tp.ev(`(() => { const s = document.querySelector('.spin'); return s && { w: s.getBoundingClientRect().width, anim: getComputedStyle(s).animationName }; })()`);
  check('the tour shows a spinner while it asks Google', spin?.w >= 14 && spin.anim === 'spin', JSON.stringify(spin));
  hold = false;
  held.splice(0).forEach(answer);
  let v = await verdict();
  check('a refused main key is not working, even with a good backup key', v.chip === 'Not working' && v.keyOk === false, JSON.stringify(v));
  await testKey('AIzaGOODKEY', '');
  await sleep(300);
  v = await verdict();
  check('a good main key is working', v.chip === 'Working' && v.keyOk === true, JSON.stringify(v));
  await tp.ev(`document.getElementById('t-key').value = ''; document.getElementById('next').click()`);
  await sleep(500);
  await tp.ev(`document.getElementById('next').click()`);
  await sleep(500);
  await tp.ev(`document.querySelector('#stage .checklist button').click()`);
  await sleep(500);
  await tp.ev(`[...document.querySelectorAll('#stepsNav button')].at(-1).click()`);
  await sleep(500);
  const last = await tp.ev(`[...document.querySelectorAll('.checkcard li')].map((li) => li.textContent)[0]`);
  check('an emptied key is "Not set" on the last step', /Gemini key/.test(last) && /Not added yet/.test(last) && /Not set/.test(last), last);
  await send('Target.closeTarget', { targetId: tp.targetId });
  await fresh({});

  // a key replaced in Settings has not been tested: the tour must not keep calling it working
  const lastRow = async () => {
    const t = await openPage(`chrome-extension://${id}/welcome.html?restart=1#done`); // the last step
    const row = await t.ev(`document.querySelector('.checkcard li').textContent`);
    await send('Target.closeTarget', { targetId: t.targetId });
    await send('Target.activateTarget', { targetId: pg.targetId });
    return row;
  };
  const tourKeyOk = () => ev(`chrome.storage.local.get('tour').then((r) => r.tour?.keyOk)`);
  await fresh({ geminiKey: 'A' }, { tour: { step: 0, visited: [], keyOk: true } });
  await tab('general');
  await setVal('#myName', 'Another Setting');
  await save();
  check('saving another setting leaves the tested key marked as working', (await tourKeyOk()) === true);
  await tab('start');
  await setVal('#geminiKey', 'B');
  await save();
  check('a key replaced in Settings is no longer marked as working', (await saved()).geminiKey === 'B' && (await tourKeyOk()) === false);
  const stale = await lastRow();
  check('and the tour says it was saved, not tested', /Saved \(not tested\)\./.test(stale), stale);
  await fresh({});

  // ---- 8d. the second half of Settings: restore and Appearance, a change saved elsewhere, the accent, search, arrows, narrow ----
  await fresh({});
  await tab('minutes');
  const accent = await ev(`({ v: document.getElementById('orgAccent').value, hex: document.getElementById('orgAccentHex').textContent, off: document.getElementById('save').disabled })`);
  check('with no accent stored, the colour the minutes use (#334155) is shown and nothing is unsaved', accent.v === '#334155' && accent.hex === '#334155' && accent.off, JSON.stringify(accent));
  await setVal('#myName', 'Accent Test');
  await save();
  check('saving another field stores no accent colour', !(await saved()).orgAccent, JSON.stringify(await saved()));
  await sleep(3000);
  await setVal('#orgAccent', '#000000');
  check('black can be picked: Save is enabled', (await get('#save', 'disabled')) === false);
  await save();
  check('and black is stored', (await saved()).orgAccent === '#000000');

  // a field written to storage from elsewhere on the page (a voice rename writes the people directory) is not "unsaved"
  await fresh({});
  await tab('general');
  await setVal('#myName', 'Still Typing');
  await setVal('#dictionary', 'Acme Metro');
  await ev(`chrome.storage.local.set({ settings: { dictionary: 'Acme Metro' } })`);
  await sleep(500);
  check('a different unsaved field still counts as unsaved', (await get('#save', 'disabled')) === false && /dirty/.test(await get('#savebar', 'className')));
  await setVal('#myName', '');
  await sleep(300);
  check('a field that already shows what was stored is not "unsaved changes"', (await get('#save', 'disabled')) === true && !/dirty/.test(await get('#savebar', 'className')), await get('#savebar', 'className'));

  await tab('speech');
  const search = async (q) => {
    await setVal('#settingsSearch', q);
    await sleep(300);
    return ev(`[...document.querySelectorAll('.search-hit')].map((e) => ({ seen: e.checkVisibility(), field: e.querySelector('select, input, textarea')?.id }))`);
  };
  const g = await search('spoken language');
  check('search: a setting hidden by the provider choice marks the Service field', g.some((x) => x.field === 'sttProvider') && g.every((x) => x.seen), JSON.stringify(g));
  await setVal('#settingsSearch', '');
  await setVal('#sttProvider', 'sarvam');
  const s3 = await search('spoken language');
  check('search: with Sarvam chosen it marks Spoken language itself', s3.length >= 1 && s3.every((x) => x.seen && x.field !== 'sttProvider'), JSON.stringify(s3));
  await setVal('#settingsSearch', '');

  // Appearance: arrows, and a restore repaints the controls
  await fresh({});
  await ev(`chrome.storage.local.remove(['uiTheme', 'uiSize', 'uiPanel'])`);
  await tab('appearance');
  const stops = () => ev(`['uiTheme', 'uiSize'].map((id) => [...document.querySelectorAll('#' + id + ' > button')].filter((b) => b.tabIndex === 0).length).join()`);
  check('Appearance: one Tab stop in each group', (await stops()) === '1,1', await stops());
  for (const [box, k] of [['uiTheme', 'uiTheme'], ['uiSize', 'uiSize']]) {
    await ev(`document.querySelector('#${box} > button[aria-checked="true"]').focus(); 0`);
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }, pg.sessionId);
    await sleep(300);
    const r = await ev(`chrome.storage.local.get('${k}').then((s) => { const b = [...document.querySelectorAll('#${box} > button')]; return { v: s['${k}'], want: b[1].dataset.v, checked: b[1].getAttribute('aria-checked'), focus: document.activeElement === b[1] }; })`);
    check(`${box}: ArrowRight moves to the next option and applies it`, r.v === r.want && r.checked === 'true' && r.focus, JSON.stringify(r));
  }
  check('Appearance: still one Tab stop in each group', (await stops()) === '1,1', await stops());
  await ev(`chrome.storage.local.remove(['uiTheme', 'uiSize', 'uiPanel'])`); // adding to what is here keeps choices already made
  await sleep(300);
  await tab('backup');
  writeFileSync(file, JSON.stringify({ app: 'debrief', version: 1, schema: 3, meetings: [], voices: [], uiPrefs: { uiTheme: 'dark', uiSize: 'larger', uiPanel: false }, settings: { sttBase: 'http://10.0.0.5/v1' } }));
  const { root: root2 } = await send('DOM.getDocument', {}, pg.sessionId);
  const n3 = await send('DOM.querySelector', { nodeId: root2.nodeId, selector: '#backupFile' }, pg.sessionId);
  await send('DOM.setFileInputFiles', { files: [file], nodeId: n3.nodeId }, pg.sessionId);
  await sleep(700);
  await ev(`document.querySelector('dialog.dbmodal button[data-value="merge"]').click()`);
  await sleep(1200);
  const painted = await ev(`chrome.storage.local.get(['uiTheme', 'uiSize', 'uiPanel']).then((s) => ({ s, shown: { uiTheme: document.querySelector('#uiTheme [aria-checked=true]').dataset.v, uiSize: document.querySelector('#uiSize [aria-checked=true]').dataset.v, uiPanel: document.getElementById('uiPanel').checked }, warn: { text: document.getElementById('backupWarnings').textContent, seen: document.getElementById('backupWarnings').checkVisibility() } }))`);
  check('after a restore the Appearance controls match storage', Object.keys(painted.shown).every((k) => painted.shown[k] === painted.s[k]) && painted.s.uiTheme === 'dark', JSON.stringify(painted));
  check('a restore says which unsafe address was left out', painted.warn.seen && /not a safe address/.test(painted.warn.text), JSON.stringify(painted.warn));
  await ev(`chrome.storage.local.set({ uiTheme: 'auto', uiSize: 'auto', uiPanel: true })`);

  // a narrow window: the Back bar is opaque and the focus is not dropped
  await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 800, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  await ev(`document.getElementById('settingsBack').click(); 0`);
  await ev(`document.querySelector('#nav [data-tab="voices"]').focus(); document.querySelector('#nav [data-tab="voices"]').click(); 0`);
  await sleep(300);
  check('400 px: choosing a page moves the focus to its heading', await ev(`!!document.activeElement.closest('#page-voices') && /^H[12]$/.test(document.activeElement.tagName)`), await ev(`document.activeElement.tagName`));
  for (const scheme of ['light', 'dark']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, pg.sessionId);
    await ev(`window.scrollTo(0, 300); 0`);
    await sleep(300);
    const bg = await ev(`getComputedStyle(document.getElementById('settingsBack')).backgroundColor`);
    check(`400 px, ${scheme}: the Back bar is opaque`, /^rgb\(/.test(bg), bg);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      writeFileSync(path.join(SHOTS, `back-bar-${scheme}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, pg.sessionId)).data, 'base64'));
    }
  }
  await send('Emulation.setEmulatedMedia', { features: [] }, pg.sessionId);
  await ev(`document.getElementById('settingsBack').click(); 0`);
  check('400 px: Back returns the focus to the page just left', (await ev(`document.activeElement.dataset.tab`)) === 'voices', await ev(`document.activeElement.tagName`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  await ev(`document.querySelector('#nav [data-tab="minutes"]').focus(); document.querySelector('#nav [data-tab="minutes"]').click(); 0`);
  check('1280 px: the focus stays on the clicked entry', (await ev(`document.activeElement.dataset.tab`)) === 'minutes');

  // a narrow window: every way of opening a page hands on the focus, and Back leaves the focused entry in sight
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 700, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  const focused = () => ev(`(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return { tag: a.tagName, id: a.id, tab: a.dataset.tab, page: a.closest('.page')?.dataset.page, inside: r.top >= 0 && r.bottom <= innerHeight }; })()`);
  const back420 = () => ev(`document.getElementById('settingsBack').click(); 0`);
  const enter = async () => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, pg.sessionId);
    await sleep(300);
  };
  await back420();
  await ev(`document.getElementById('settingsSearch').focus()`);
  await setVal('#settingsSearch', 'webhook');
  await enter();
  let at = await focused();
  check('420 px: Enter in the search moves the focus to the opened page\'s heading', at.page === 'integrations' && /^H[12]$/.test(at.tag), JSON.stringify(at));
  await setVal('#settingsSearch', '');
  await back420();
  await ev(`document.querySelector('.setup-card').focus(); document.querySelector('.setup-card').click(); 0`);
  await sleep(300);
  at = await focused();
  check('420 px: the Setup card moves the focus to the Get started heading', at.page === 'start' && /^H[12]$/.test(at.tag), JSON.stringify(at));
  await back420();
  await tab('backup');
  await back420();
  await sleep(300);
  at = await focused();
  check('420 px: Back focuses the entry just left, inside the window', at.tab === 'backup' && at.inside, JSON.stringify(at));
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
  await ev(`document.getElementById('settingsSearch').focus()`);
  await setVal('#settingsSearch', 'webhook');
  await enter();
  check('1280 px: the focus stays in the search box after Enter', (await focused()).id === 'settingsSearch');
  await setVal('#settingsSearch', '');

  // ---- 9. no page scrolls sideways, none logs an error ----
  for (const w of [1280, 900, 420]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
    const bad = [];
    for (const name of PAGES) {
      await tab(name);
      await sleep(120);
      const o = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
      if (o.sw > o.iw) {
        const who = await ev(`[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getBoundingClientRect().width > 0 && !/^(I|B)$/.test(e.tagName) && !e.closest('.fx-bg')).slice(0, 4).map((e) => e.tagName + '#' + e.id + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right)).join(' ; ')`);
        const dims = await ev(`['body', '.shell', '.content', '.savebar', '#msg', '.page.active'].map((q) => q + ':' + Math.round(document.querySelector(q).getBoundingClientRect().width)).join(' ')`);
        const wide = await ev(`[...document.querySelectorAll('.page.active *')].filter((e) => e.getBoundingClientRect().width > 430).slice(0, 8).map((e) => e.tagName + '#' + e.id + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().width)).join(' ; ')`);
        const kids = await ev(`[...document.querySelector('.content').children].map((e) => e.tagName + '#' + e.id + '.' + e.className.slice(0, 20) + ' ' + Math.round(e.getBoundingClientRect().width) + ' disp=' + getComputedStyle(e).display).join(' ; ') + ' || ' + getComputedStyle(document.querySelector('.content')).cssText.length + ' mw=' + getComputedStyle(document.querySelector('.content')).minWidth + ' w=' + getComputedStyle(document.querySelector('.content')).width + ' ' + document.documentElement.className`);
        bad.push(`${name} ${o.sw}>${o.iw} (${who}) ${dims} KIDS ${kids}`);
      }
    }
    check(`no horizontal scroll at ${w} px on ${PAGES.join(', ')}`, !bad.length, bad.join());
  }
  check('no console errors or exceptions on any settings page', errors.length === 0, errors.slice(0, 3).join(' | '));

  // ---- screenshots ----
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await ev(`chrome.storage.local.set({ settings: { llmProvider: 'gemini', sttProvider: 'gemini', geminiKey: 'AIzaTESTKEY0123456789012345', myName: 'Priya' } })`);
    await send('Page.reload', {}, pg.sessionId);
    await sleep(1500);
    for (const [scheme, w] of [['light', 1280], ['dark', 1280], ['light', 420], ['dark', 420]]) {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, pg.sessionId);
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
      for (const name of PAGES) {
        await tab(name);
        await sleep(350);
        const h = await ev(`Math.ceil(document.documentElement.scrollHeight)`);
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: Math.min(h, 8000), deviceScaleFactor: 1, mobile: false }, pg.sessionId);
        await sleep(200);
        const r = await send('Page.captureScreenshot', { format: 'png' }, pg.sessionId);
        writeFileSync(path.join(SHOTS, `${name}-${scheme}-${w}.png`), Buffer.from(r.data, 'base64'));
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, pg.sessionId);
      }
    }
  }
} catch (e) {
  console.log('FAIL', e.stack || e);
  failed = true;
} finally {
  try {
    await send('Browser.close');
  } catch {}
  proc.kill();
  server.close();
  await sleep(500);
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
  process.exit(failed ? 1 : 0);
}
