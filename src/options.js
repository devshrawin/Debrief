import { setSetting, DEFAULTS, getSettings, saveSettings, ensureEmailSecret, AMNEX_PRESET, normalizeFormat, listMeetingMetas, getState, sttReady, llmReady } from './store.js';
import { isLocalBase } from './local.js';
import { generate } from './llm.js';
import { sendMail, mailReady, parseAddresses, parseGroups, scriptWithAllowList, scriptWithSecret, allowListLines } from './mailer.js';
import scriptText from '../apps-script/Code.gs';
import { OLLAMA_BASE, WHISPER_BASE, listOllamaModels, ollamaContext, contextAdvice, explain } from './local.js';
import { learnAlias } from './dictionary.js';
import { LANGUAGES, chosenLanguages, minutesLanguageOptions, joinNames } from './languages.js';
import { initVoices } from './voices-ui.js';
import { runCheckup, checkupText } from './checkup.js';
import { summarize, parseLimits, parsePrices, estimateCost, paidCost, paidTotal, rupees, nextQuotaReset, istClock } from './usage.js';
import { modal } from './modal.js';
import { mountDirectoryTable } from './dirtable.js';
import { mountRecipients } from './recipients.js';
import { mountBackupKeys } from './backupkeys.js';
import { mountMeetingTypes } from './typesui.js';
import { normalizeTypes } from './meetingtypes.js';
import { NUMERIC, DEPENDENTS, clampNum, backupFileName, formatMB, plural, describeBackup, webhookTestBody, originPattern, guardCannotTell, modelFieldFor, MAX_BACKUP_BYTES } from './settingslogic.js';
import { radioKeys, arrowKeys } from './radiokeys.js';
import { validWebhook } from './webhook.js';
import { GENERIC_ACCENT } from './orgtemplate.js';
import { checkConfigured, clearListCache, summary as modelSummary } from './models.js';
import { exportAll, importAll, previewImport } from './backup.js';
import { totalKept, deleteAudio, purgeOld } from './audiokeep.js';
import { totalShots, purgeShots } from './shotstore.js';

const $ = (id) => document.getElementById(id);
const FIELDS = Object.keys(DEFAULTS);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

// ---- secrets ----
// A key that is already saved is never rendered: the field shows dots and a Replace button. `stored` holds the
// keys as last loaded or saved, so saving without touching a field writes nothing and cannot erase a stored key.
const SECRETS = ['geminiKey', 'sarvamKey', 'deepgramKey', 'sttKey', 'anthropicKey', 'oaKey'];
const stored = {};
const removed = new Set(); // "Remove" pressed: the key is deleted on the next save
const editing = new Set(); // "Replace" pressed: an empty field is open
const secretUi = {};

function secretValue(k) {
  const v = $(k).value.trim();
  return v || (removed.has(k) ? '' : stored[k] || '');
}

function renderSecret(k) {
  const u = secretUi[k];
  if (!u) return;
  const input = $(k);
  const has = !!stored[k] && !removed.has(k);
  const masked = has && !editing.has(k);
  u.mask.hidden = !masked;
  input.hidden = masked;
  u.replace.hidden = !masked;
  u.keep.hidden = !((has && editing.has(k)) || removed.has(k));
  u.keep.textContent = removed.has(k) ? 'Undo remove' : 'Keep current';
  u.remove.hidden = !(has && editing.has(k));
  u.note.hidden = false;
  u.note.replaceChildren();
  if (masked) u.note.append(el('span', { className: 'chip ok', textContent: 'Saved' }), 'On this computer only. Never shown again.');
  else if (removed.has(k)) u.note.append('The key will be removed when you press Save changes.');
  else if (has) u.note.append('Type the new key. Leave it empty, or press Escape, to keep the current one.');
  else u.note.hidden = true;
}

function renderSecrets() {
  SECRETS.forEach(renderSecret);
}

function initSecrets() {
  for (const k of SECRETS) {
    const input = $(k);
    if (!input) continue;
    const label = document.querySelector(`label[for="${k}"]`);
    if (label && !label.id) label.id = `${k}-lbl`;
    const name = label ? label.firstChild.textContent.trim() : 'key';
    const mask = el('div', { className: 'secret-mask', textContent: '••••••••••••' });
    mask.setAttribute('role', 'img');
    mask.setAttribute('aria-label', `${name}: saved, hidden`);
    const replace = el('button', { type: 'button', className: 'btn', textContent: 'Replace' });
    replace.setAttribute('aria-label', `Replace ${name.toLowerCase()}`);
    const keep = el('button', { type: 'button', className: 'btn ghost', textContent: 'Keep current' });
    const remove = el('button', { type: 'button', className: 'btn ghost', textContent: 'Remove' });
    remove.style.color = 'var(--rec-ink)';
    remove.setAttribute('aria-label', `Remove ${name.toLowerCase()}`);
    const note = el('p', { className: 'secret-note' });
    input.before(mask);
    input.after(replace, keep, remove, note);
    secretUi[k] = { mask, replace, keep, remove, note };
    replace.onclick = () => {
      editing.add(k);
      renderSecret(k);
      input.focus();
    };
    const revert = () => {
      removed.delete(k);
      editing.delete(k);
      input.value = '';
      renderSecret(k);
      replace.focus();
      updateDirty();
    };
    keep.onclick = revert;
    remove.onclick = () => {
      removed.add(k);
      editing.add(k);
      input.value = '';
      renderSecret(k);
      keep.focus();
      updateDirty();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && stored[k] && !input.hidden) {
        e.preventDefault();
        revert();
      }
    });
  }
}

// Empty a saved key on purpose (for example when switching to a local server that needs none).
function clearSecret(k) {
  $(k).value = '';
  if (stored[k]) {
    removed.add(k);
    editing.add(k);
  }
  renderSecret(k);
}

const backupKeys = mountBackupKeys($('moreKeys'), $('addKey'));
const meetingTypes = mountMeetingTypes($('meetingTypesList'), $('addType'));

// A model picker: the known models are options, a name saved earlier (or typed under "Other…") is added so it still shows.
const OTHER = '__other';
function modelOption(sel, value, label) {
  if ([...sel.options].some((o) => o.value === value)) return;
  const o = new Option(label || value, value);
  sel.insertBefore(o, sel.querySelector(`option[value="${OTHER}"]`));
}
for (const sel of document.querySelectorAll('select[data-models]')) {
  for (const pair of sel.dataset.models.split(';')) {
    const [value, label] = pair.split('|');
    sel.add(new Option(label, value));
  }
  sel.add(new Option('Other… (type a model name)', OTHER));
  sel._prev = sel.value; // the last real choice: cancelling "Other…" goes back to it
  sel.addEventListener('change', () => {
    if (sel.value !== OTHER) return void (sel._prev = sel.value);
    const name = (prompt('Model name, for example gemini-3.5-flash') || '').trim();
    if (name) {
      modelOption(sel, name);
      sel.value = name;
    } else sel.value = sel._prev;
    sel._prev = sel.value;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function setValue(f, v) {
  if ((f.dataset.models || f.id === 'anthropicModel') && v) modelOption(f, String(v));
  // a colour input shows #000000 for '': show what the minutes really use when none is set (GENERIC_ACCENT)
  f.value = f.type === 'color' && !v ? GENERIC_ACCENT : v;
  if (f.dataset.models) f._prev = f.value;
}

// A setting stored as a number (it is not clamped or rounded: the exchange rate has decimals).
const numberOr = (v, fallback) => (v.trim() === '' || !Number.isFinite(Number(v)) ? fallback : Number(v));

function read() {
  const s = {};
  for (const k of FIELDS) {
    const f = $(k);
    if (!f) continue;
    s[k] = SECRETS.includes(k) ? secretValue(k) : f.type === 'checkbox' ? f.checked : NUMERIC[k] ? clampNum(f.value, NUMERIC[k]) : typeof DEFAULTS[k] === 'number' ? numberOr(f.value, DEFAULTS[k]) : f.value.trim();
  }
  if (!s.consentText) s.consentText = DEFAULTS.consentText; // an empty notice would post nothing
  s.geminiBackups = backupKeys.value();
  s.meetingTypes = meetingTypes.value();
  s.shareMode = $('shareAuto').checked ? 'auto' : 'review';
  s.meetingLanguages = [...document.querySelectorAll('#langChips input:checked')].map((c) => c.dataset.lang);
  return s;
}

// The accent colour shows its value beside the swatch.
const showAccent = () => { const a = $('orgAccent'); if (a && $('orgAccentHex')) $('orgAccentHex').textContent = a.value.toUpperCase(); };
$('orgAccent')?.addEventListener('input', showAccent);

// Put values into the fields (page load, and Undo).
function fill(s) {
  for (const k of FIELDS) {
    const f = $(k);
    if (!f) continue;
    if (SECRETS.includes(k)) {
      stored[k] = s[k] || '';
      f.value = '';
    } else if (f.type === 'checkbox') f.checked = !!s[k];
    else setValue(f, s[k] ?? '');
  }
  $('peopleDirectory')?.dispatchEvent(new Event('dir-refresh')); // the people table shows the new text
  $('shareList')?.dispatchEvent(new Event('rec-refresh')); // and the recipients table
  backupKeys.set(s.geminiBackups);
  meetingTypes.set(s.meetingTypes);
  removed.clear();
  editing.clear();
  $('shareAuto').checked = s.shareMode === 'auto';
  renderSecrets();
  syncDeps();
  guardNote();
  showAccent();
}

// A field that follows a switch is disabled, and dimmed, while the switch is off.
function syncDeps() {
  for (const [dep, parent] of Object.entries(DEPENDENTS)) {
    const f = $(dep);
    const p = $(parent);
    if (!f || !p) continue;
    f.disabled = !p.checked;
    f.closest('.trow, .fld')?.classList.toggle('is-off', !p.checked);
    if (dep === 'consentText') $('consentReset').disabled = !p.checked;
  }
}
// Number boxes snap to their range when you leave them; an empty notice goes back to the default text.
function tidyFields(e) {
  const f = e.target;
  if (NUMERIC[f.id]) f.value = clampNum(f.value, NUMERIC[f.id]);
  else if (f.id === 'consentText' && !f.value.trim()) f.value = DEFAULTS.consentText;
}
$('consentText').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }); // a notice is one paragraph; Enter does not add a line
$('consentReset').onclick = () => {
  $('consentText').value = DEFAULTS.consentText;
  $('consentText').dispatchEvent(new Event('input', { bubbles: true }));
};
// The share guard can only tell who is outside once it has domains to compare with.
function guardNote() {
  $('guardNote').hidden = !guardCannotTell({ guard: $('shareExternalGuard').checked, myOrgDomains: $('myOrgDomains').value, emailTo: $('emailTo').value });
}
$('goDomains').onclick = (e) => {
  e.preventDefault();
  showTab('minutes');
  $('myOrgDomains').scrollIntoView({ block: 'center' });
  $('myOrgDomains').focus({ preventScroll: true });
};

// ---- segmented controls that drive a hidden <select> ----
const MODE_NOTE = {
  thorough: 'Finds every item first, writes the minutes, then checks that nothing was missed.',
  quick: 'One pass over the transcript. Lighter on a free quota; may miss small items in long meetings.',
};
function initSegs() {
  document.querySelectorAll('[data-seg-for]').forEach((box) => {
    const sel = $(box.dataset.segFor);
    const btns = [...box.querySelectorAll('button')];
    const sync = () => {
      btns.forEach((b) => {
        const on = b.dataset.v === sel.value;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      if (sel.id === 'minutesMode') $('minutesModeNote').textContent = MODE_NOTE[sel.value] || '';
    };
    const pick = (b) => {
      sel.value = b.dataset.v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    btns.forEach((b) => (b.onclick = () => pick(b)));
    radioKeys(box);
    sel.addEventListener('change', sync);
    box._sync = sync;
    sync();
  });
}
const syncSegs = () => document.querySelectorAll('[data-seg-for]').forEach((b) => b._sync());

// What the person wants from a meeting. Applies at once; record mode folds away everything about minutes.
function paintAppMode(mode) {
  const record = mode === 'record';
  document.documentElement.classList.toggle('record-mode', record);
  for (const b of document.querySelectorAll('#appModeSeg button')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  $('appModeHint').textContent = record ? 'Debrief keeps the sound of each meeting on this computer and sends nothing online. No key is needed.' : 'Debrief transcribes each meeting and writes the minutes with the services you choose.';
}
for (const b of document.querySelectorAll('#appModeSeg button')) b.onclick = async () => {
  paintAppMode(b.dataset.mode);
  await setSetting({ appMode: b.dataset.mode });
};
radioKeys($('appModeSeg'));
getSettings().then((s) => paintAppMode(s.appMode || 'minutes'));

// Left-hand navigation: one page at a time, remembered in the URL hash.
// Pages of earlier versions keep working as links: "general" is now Recording, and so on.
const OLD_TABS = { general: 'recording' };
function showTab(name) {
  name = OLD_TABS[name] || name;
  if (!document.getElementById(`page-${name}`)) name = 'start';
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  document.querySelectorAll('#nav [data-tab]').forEach((b) => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  // a narrow window shows the list of pages first, then one page with a Back link
  const shell = document.querySelector('.settings');
  const from = document.activeElement;
  if (shell) shell.dataset.view = 'page';
  // the list of pages has just gone (narrow window): the focus would fall to <body>, so hand it to the page's heading
  if (from?.closest('.settings-rail') && !from.checkVisibility()) {
    const h = document.querySelector(`#page-${name} h1, #page-${name} h2`);
    h?.setAttribute('tabindex', '-1');
    h?.focus({ preventScroll: true });
  }
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  window.scrollTo(0, 0);
}
document.querySelectorAll('#nav [data-tab], .setup-card[data-tab]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); showTab(b.dataset.tab); if (b.closest('#nav') && $('settingsSearch').value.trim()) runSearch(false); }));
$('settingsBack')?.addEventListener('click', (e) => {
  e.preventDefault();
  document.querySelector('.settings').dataset.view = 'home';
  history.replaceState(null, '', location.pathname);
  window.scrollTo(0, 0);
  document.querySelector('#nav [data-tab][aria-current=page]')?.focus(); // back where you came from, scrolled into view
});
// search: hides the pages (and groups) with no match, jumps to the first page that has one, marks the matching settings and says
// when nothing matches. Besides the visible text it reads data-keywords (aliases such as 'consent' or 'auto-stop'), on cards and rows.
const norm = (t) => String(t || '').toLowerCase().replace(/[-_]+/g, ' ');
const SEARCH_UNIT = '.trow, .fld, .card, .srow';
function runSearch(jump) {
  const input = $('settingsSearch');
  const q = norm(input?.value).trim();
  const links = [...document.querySelectorAll('#nav a[data-tab]')];
  document.querySelectorAll('.search-hit').forEach((el) => el.classList.remove('search-hit'));
  const hits = [];
  for (const a of links) {
    const pg = document.getElementById(`page-${a.dataset.tab}`);
    const keys = [...(pg?.querySelectorAll('[data-keywords]') || [])].map((e) => e.dataset.keywords).join(' ');
    const hit = !q || norm(`${a.textContent} ${pg?.textContent || ''} ${keys}`).includes(q);
    a.classList.toggle('hidden-by-search', !hit);
    if (q && hit) hits.push(a.dataset.tab);
  }
  document.querySelectorAll('#nav .nav-group').forEach((g) => g.classList.toggle('hidden-by-search', ![...g.querySelectorAll('a')].some((a) => !a.classList.contains('hidden-by-search'))));
  let st = $('searchStatus');
  if (!st) {
    st = document.createElement('p');
    st.id = 'searchStatus'; st.className = 'hint search-status'; st.setAttribute('role', 'status');
    $('nav').before(st);
  }
  st.textContent = q && !hits.length ? 'No matches' : q ? `${hits.length} ${hits.length === 1 ? 'page' : 'pages'} match` : '';
  st.hidden = !q;
  if (!q || !hits.length) return;
  // a narrow window showing the list of pages: typing only filters it (opening a page would hide the search box); Enter opens
  const listOnly = document.querySelector('.settings')?.dataset.view === 'home' && matchMedia('(max-width: 759px)').matches;
  if (listOnly && !jump) return;
  const cur = document.querySelector('.page.active')?.dataset.page;
  if (jump || !hits.includes(cur)) showTab(hits[0]);
  const page = document.getElementById(`page-${document.querySelector('.page.active')?.dataset.page}`);
  // mark the smallest settings that match on the open page, and bring the first one into view
  const marked = [];
  for (const el of page?.querySelectorAll(SEARCH_UNIT) || []) {
    if (!norm(`${el.textContent} ${el.dataset.keywords || ''}`).includes(q)) continue;
    if ([...el.querySelectorAll(SEARCH_UNIT)].some((c) => norm(`${c.textContent} ${c.dataset.keywords || ''}`).includes(q))) continue;
    // a setting of the provider that is not chosen is hidden: mark the choice that shows it instead
    const target = el.closest('[data-stt].hidden') ? $('sttProvider').closest('.fld') : el.closest('[data-llm].hidden') ? $('llmProvider').closest('.fld') : el;
    if (marked.includes(target) || !target.checkVisibility()) continue;
    target.classList.add('search-hit');
    marked.push(target);
  }
  marked[0]?.scrollIntoView({ block: 'center', behavior: 'auto' });
}
$('settingsSearch')?.addEventListener('input', () => runSearch(false));
$('settingsSearch')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(true); } });
// Appearance: the colour theme and the floating panel are saved at once, in their own keys
{
  const store = chrome.storage.local;
  const paintTheme = (v) => document.querySelectorAll('#uiTheme > button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === v)));
  const paintSize = (v) => document.querySelectorAll('#uiSize > button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === v)));
  document.querySelectorAll('#uiSize > button').forEach((b) => b.addEventListener('click', () => {
    paintSize(b.dataset.v);
    store.set({ uiSize: b.dataset.v }); // read by extension/uiscale.js on every full-tab page
  }));
  const paintAppearance = () => store.get(['uiTheme', 'uiPanel', 'uiSize']).then((r) => {
    paintTheme(r.uiTheme || 'auto');
    paintSize(r.uiSize || 'auto');
    if ($('uiPanel')) $('uiPanel').checked = r.uiPanel !== false;
  });
  paintAppearance();
  chrome.storage.onChanged.addListener((c, area) => { // a restore, or another tab
    if (area === 'local' && (c.uiTheme || c.uiSize || c.uiPanel)) paintAppearance();
  });
  document.querySelectorAll('#uiTheme > button').forEach((b) => b.addEventListener('click', () => {
    paintTheme(b.dataset.v);
    store.set({ uiTheme: b.dataset.v });
  }));
  $('uiPanel')?.addEventListener('change', (e) => store.set({ uiPanel: e.target.checked }));
  for (const id of ['uiTheme', 'uiSize']) radioKeys($(id));
}
document.querySelectorAll('[data-go]').forEach((a) => (a.onclick = () => showTab(a.dataset.go)));

// ---- learned names and suggested fixes ----
async function renderLearned() {
  const { learned } = await chrome.storage.local.get('learned');
  const names = Object.keys(learned?.names || {});
  $('learnedNames').textContent = names.length ? names.slice(-60).join(', ') : 'None yet. Names are learned from your meetings.';
  const pending = learned?.pending || [];
  $('pendingEmpty').classList.toggle('hidden', pending.length > 0);
  $('pendingList').replaceChildren(
    ...pending.map((p) => {
      const row = el('div', { className: 'prow' });
      const t = el('span', { className: 'who' }, el('b', { textContent: p.suggest }), ' was heard as ', el('b', { textContent: p.found }));
      const meta = el('span', { className: 'hint', textContent: `${p.count}× · ${p.meeting || 'a meeting'}` });
      const ok = el('button', { type: 'button', className: 'btn sm primary', textContent: 'Fix it from now on' });
      const no = el('button', { type: 'button', className: 'btn sm', textContent: 'Dismiss' });
      ok.onclick = async () => {
        $('dictionary').value = learnAlias($('dictionary').value, p.suggest, p.found);
        await save();
        await chrome.storage.local.set({ learned: { ...learned, pending: pending.filter((x) => x.id !== p.id) } });
      };
      no.onclick = async () => chrome.storage.local.set({ learned: { ...learned, pending: pending.filter((x) => x.id !== p.id), rejected: [...(learned.rejected || []), p.id] } });
      row.append(t, meta, ok, no);
      return row;
    })
  );
}
$('clearLearned').onclick = async () => {
  const { learned } = await chrome.storage.local.get('learned');
  await chrome.storage.local.set({ learned: { ...learned, names: {} } });
};
chrome.storage.onChanged.addListener((c) => {
  if (c.learned) renderLearned();
});

// ---- usage page ----
let usageDays = 1;
const fmtN = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const KIND = { stt: 'Speech to text', llm: 'Minutes', vision: 'Shared screen' };
const RANGE = { 1: 'today', 7: 'in the last 7 days', 30: 'in the last 30 days' };

async function renderUsage() {
  const { usage, learnedLimits = {} } = await chrome.storage.local.get(['usage', 'learnedLimits']);
  const settings = await getSettings();
  const typed = parseLimits($('usageLimits').value || settings.usageLimits);
  const limits = { ...learnedLimits, ...typed };
  const rows = summarize(usage, usageDays);
  const prices = parsePrices($('usagePrices').value || settings.usagePrices);
  const today = summarize(usage, 1);
  const table = $('usageTable');
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  [
    ['Service and model', ''],
    ['Used for', ''],
    ['Requests', 'num'],
    ['Failed', 'num'],
    ['Tokens in / out', 'num'],
    ['Audio', 'num'],
    ['Cost if paid', 'num'],
    [usageDays === 1 ? 'Left today' : '', ''],
  ].forEach(([h, cls]) => head.append(Object.assign(document.createElement('th'), { textContent: h, className: cls })));
  const labels = ['', 'Used for', 'Requests', 'Failed', 'Tokens in / out', 'Audio', 'Cost if paid', 'Left today']; // a narrow row stacks, and each value names its column
  const body = table.createTBody();
  if (!rows.length) {
    const r = body.insertRow();
    const c = r.insertCell();
    c.colSpan = 8;
    c.textContent = 'Nothing yet. Counts start with your next recording.';
    c.className = 'muted';
  }
  for (const r of rows) {
    const tr = body.insertRow();
    let col = 0;
    const cell = (t, cls) => { const c = Object.assign(tr.insertCell(), { textContent: t, className: cls || '' }); c.dataset.label = labels[++col]; return c; };
    const svc = tr.insertCell();
    svc.append(el('span', { className: 'svc', textContent: r.provider }));
    if (r.model && r.model !== '-') svc.append(el('span', { className: 'sr-only', textContent: ' · ' }), el('div', { className: 'hint', textContent: r.model }));
    cell(KIND[r.kind] || r.kind);
    cell(String(r.req), 'num');
    cell(r.fail ? `${r.fail}${r.rl ? ` (${r.rl} limit)` : ''}` : '0', `num${r.fail ? ' fail' : ''}`);
    cell(r.tin || r.tout ? `${fmtN(r.tin)} / ${fmtN(r.tout)}` : '—', 'num');
    cell(r.audioSec ? `${Math.round(r.audioSec / 60)} min` : '—', 'num');
    const paid = paidCost(r, prices);
    cell(paid.usd == null ? '—' : r.fail && !r.tin && !r.tout ? rupees(0, $('usdInr').value) : `${paid.assumed ? '~' : ''}${rupees(paid.usd, $('usdInr').value)}`, 'num cost');
    const left = tr.insertCell();
    left.className = 'usage-left';
    if (usageDays === 1) left.dataset.label = labels[7];
    const limit = limits[r.model];
    if (usageDays === 1 && limit) {
      const used = today.filter((x) => x.model === r.model).reduce((a, x) => a + x.req, 0);
      const remaining = Math.max(0, limit - used);
      const pct = Math.max(0, Math.min(100, Math.round((remaining / limit) * 100)));
      const meter = el('div', { className: 'meter' }, el('i', { className: pct === 0 ? 's' : pct <= 20 ? 'q' : '' }));
      meter.firstChild.style.width = `${pct}%`;
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', '100');
      meter.setAttribute('aria-valuenow', String(pct));
      meter.setAttribute('aria-label', `${r.model} left today`);
      left.append(el('div', { className: 'left-line' }, meter, el('span', { className: `hint${pct <= 20 ? ' low' : ''}`, textContent: `${remaining} of ${limit} left` })));
    } else if (usageDays === 1) left.append(el('span', { className: 'hint', textContent: 'No daily limit' }));
  }
  const reqs = rows.reduce((a, r) => a + r.req, 0);
  const audio = rows.filter((r) => r.kind === 'stt').reduce((a, r) => a + r.audioSec, 0);
  const cost = estimateCost(rows, prices);
  const paid = paidTotal(rows, prices);
  const tn = $('tildeNote');
  if (tn) tn.hidden = !table.textContent.includes('~'); // the note explains "~", so it shows only when a value has one
  $('usageTotals').replaceChildren(
    el('strong', { textContent: `Total ${RANGE[usageDays] || ''}`.trim() }),
    el('span', { textContent: `${reqs} request${reqs === 1 ? '' : 's'}` }),
    el('span', { textContent: `${Math.round(audio / 60)} min of audio transcribed` }),
    ...(cost != null ? [el('span', { textContent: `about ${rupees(cost, $('usdInr').value)} at your prices` })] : []),
    el('span', { className: 'paid', textContent: `If this were paid: about ${rupees(paid.usd, $('usdInr').value)}${paid.assumed ? ' (Gemini Flash list prices assumed where you set none)' : ''}${paid.unknown ? `, ${paid.unknown} line(s) unpriced` : ''}` }),
    el('span', { className: 'hint quota-note', textContent: `Daily quota resets at ${istClock(nextQuotaReset())} (midnight Pacific)` })
  );
}

const rangeBtns = [...document.querySelectorAll('#usageRange button')];
const pickRange = (b) => {
  usageDays = Number(b.dataset.days);
  rangeBtns.forEach((x) => {
    x.classList.toggle('active', x === b);
    x.setAttribute('aria-selected', String(x === b));
    x.tabIndex = x === b ? 0 : -1;
  });
  renderUsage();
};
rangeBtns.forEach((b) => {
  b.onclick = () => pickRange(b);
  b.tabIndex = b.classList.contains('active') ? 0 : -1;
});
arrowKeys(rangeBtns, pickRange);
$('usageReset').onclick = async () => {
  const r = await modal({ text: "Reset all usage counters? This only clears Debrief's own tally.", buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Reset counters', value: 'yes', danger: true }] });
  if (r?.value !== 'yes') return;
  await chrome.storage.local.remove(['usage', 'learnedLimits']);
  renderUsage();
};
$('usageLimits').addEventListener('input', renderUsage);
$('usagePrices').addEventListener('input', renderUsage);
$('usdInr').addEventListener('input', renderUsage);
chrome.storage.onChanged.addListener((c) => {
  if (c.usage || c.learnedLimits) renderUsage();
});

function showProviderFields() {
  document.querySelectorAll('[data-stt]').forEach((f) => f.classList.toggle('hidden', f.dataset.stt !== $('sttProvider').value));
  document.querySelectorAll('[data-llm]').forEach((f) => f.classList.toggle('hidden', f.dataset.llm !== $('llmProvider').value));
}

// Custom base URLs need a host permission so the extension can call them without CORS trouble.
async function requestOrigins(s) {
  const urls = [];
  if (s.sttProvider === 'openai') urls.push(s.sttBase);
  if (s.llmProvider === 'openai') urls.push(s.oaBase);
  const origins = [];
  for (const u of urls) {
    // Keys travel in the request, so anything that is not this computer must use https.
    if (u && !isLocalBase(u) && !/^https:\/\//i.test(u)) throw new Error(`Use an https address for ${u}. Only addresses on this computer may use http.`);
    try {
      origins.push(`${new URL(u).origin}/*`);
    } catch {
      throw new Error(`Invalid base URL: ${u}`);
    }
  }
  if (!origins.length || (await chrome.permissions.contains({ origins }))) return;
  if (!(await chrome.permissions.request({ origins }))) throw new Error('Permission for the custom endpoint was denied.');
}

// ---- languages: pick any number ----
function buildLanguageUi() {
  $('langChips').replaceChildren(
    ...LANGUAGES.map((l) => {
      const label = document.createElement('label');
      label.className = 'pick';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.lang = l.code;
      cb.onchange = langHint;
      label.append(cb, l.name);
      return label;
    })
  );
  $('momLanguage').replaceChildren(...minutesLanguageOptions().map((o) => Object.assign(document.createElement('option'), { value: o.value, textContent: o.label })));
}
function setLanguageCodes(codes) {
  const set = new Set(codes);
  document.querySelectorAll('#langChips input').forEach((c) => (c.checked = set.has(c.dataset.lang)));
  langHint();
}
function setLanguages(s) {
  setLanguageCodes((chosenLanguages(s) || []).map((l) => l.code));
}
function langHint() {
  const picked = LANGUAGES.filter((l) => document.querySelector(`#langChips input[data-lang="${l.code}"]`)?.checked);
  $('langHint').textContent = picked.length
    ? `Debrief will expect ${joinNames(picked)}, in any mix. Fewer choices give more accurate text.`
    : 'Nothing selected: automatic (Hindi, English and Malayalam are expected, and others are detected). Pick the languages your meetings really use for better accuracy.';
}

// Values as last loaded or saved. Only fields the user changed on this page are written, on top of the
// latest stored settings, so an old open tab can never wipe a change made somewhere else (a remembered
// name fix, the email secret, a mute switch).
let loaded = {};
let ready = false;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The settings as they stand on this page (only what was changed here, on top of what is stored), checked for a custom
// server's permission: what the Test buttons run against. Nothing is written.
async function onScreen() {
  if (!ready) throw new Error('The settings are still loading. Try again in a moment.');
  const vals = read();
  const out = { ...(await getSettings()) };
  for (const k of Object.keys(vals)) if (!same(vals[k], loaded[k])) out[k] = vals[k];
  await requestOrigins(out);
  return out;
}

async function save() {
  if (!ready) return null; // a click before the stored values are on the page would write empty fields over them
  const vals = read();
  if (vals.webhookUrl && !validWebhook(vals.webhookUrl)) throw new Error('The address for sending minutes is not valid.');
  const out = { ...(await getSettings()) };
  for (const k of Object.keys(vals)) if (!same(vals[k], loaded[k])) out[k] = vals[k];
  await requestOrigins(out);
  await saveSettings(out);
  loaded = vals;
  // the two lists are drawn from what was saved: a new key turns into dots, and a meeting type keeps its id when renamed
  if (same(backupKeys.value(), vals.geminiBackups)) backupKeys.set(vals.geminiBackups);
  if (same(meetingTypes.value(), vals.meetingTypes)) meetingTypes.set(vals.meetingTypes);
  // the tour calls a key "working" only once it has tested it; a different one saved here has not been
  if (vals.geminiKey !== stored.geminiKey) {
    const { tour } = await chrome.storage.local.get('tour');
    if (tour?.keyOk) await chrome.storage.local.set({ tour: { ...tour, keyOk: false } });
  }
  for (const k of SECRETS) if ($(k)) stored[k] = vals[k];
  removed.clear();
  editing.clear();
  for (const k of SECRETS) if ($(k)) $(k).value = '';
  renderSecrets();
  updateDirty();
  return out;
}

// ---- the sticky save bar: unsaved changes, Undo, Saved feedback ----
let flash = null;
let flashTimer = 0;
const isDirty = () => {
  if (!ready) return false;
  const v = read();
  return Object.keys(v).some((k) => !same(v[k], loaded[k]));
};
function updateDirty() {
  const bar = $('savebar');
  const dirty = isDirty();
  bar.classList.toggle('dirty', dirty && !flash);
  bar.classList.toggle('saved', flash?.kind === 'saved');
  bar.classList.toggle('bad', flash?.kind === 'bad');
  $('undo').hidden = !dirty;
  const off = !dirty && !flash?.kind;
  const sv = $('save');
  if (off && !sv.disabled && document.activeElement === sv) {
    // a disabled button cannot keep the focus: it moves to the page's own heading area
    const to = document.querySelector('.page.active h1') || document.querySelector('.content');
    if (to) {
      if (!to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1');
      to.focus({ preventScroll: true });
    }
  }
  sv.disabled = off;
  $('msg').textContent = flash ? flash.text : dirty ? 'You have unsaved changes' : 'All changes saved';
}
window.addEventListener('beforeunload', (e) => {
  if (!isDirty()) return;
  e.preventDefault();
  e.returnValue = '';
});
function showFlash(kind, text, ms) {
  flash = { kind, text };
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flash = null;
    updateDirty();
  }, ms);
  updateDirty();
}
function applyValues(v) {
  fill(v);
  setLanguageCodes(v.meetingLanguages || []);
  showProviderFields();
  syncSegs();
  fmtSeg();
  renderAllow();
  renderUsage();
}
document.querySelector('.content').addEventListener('input', () => {
  if (flash?.kind === 'saved') flash = null;
  syncDeps();
  guardNote();
  updateDirty();
});
document.querySelector('.content').addEventListener('change', (e) => {
  if (flash?.kind === 'saved') flash = null;
  tidyFields(e);
  syncDeps();
  guardNote();
  updateDirty();
});
$('undo').onclick = () => {
  applyValues(loaded);
  updateDirty();
  $('save').focus();
};

async function micStatus() {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    $('micStatus').textContent = p.state === 'granted' ? 'Microphone allowed ✓' : p.state === 'denied' ? 'Blocked in Chrome. Allow it in the address bar or Chrome settings.' : 'Not allowed yet';
    $('micStatus').classList.toggle('ok', p.state === 'granted');
  } catch {}
}

$('sttProvider').onchange = showProviderFields;
$('llmProvider').onchange = showProviderFields;

// ---- the address minutes are sent to ----
const webhookErr = (text) => {
  $('webhookErr').textContent = text;
  $('webhookErr').hidden = !text;
  $('webhookUrl').setAttribute('aria-invalid', String(!!text));
};
const webhookStatus = (text, kind = '') => {
  $('webhookMsg').textContent = text;
  $('webhookMsg').className = `status${kind ? ` ${kind}` : ''}`;
};
const NO_HOOK_PERMISSION = 'Debrief was not given permission for this address, so nothing will be sent.';
async function webhookPermitted() {
  const url = $('webhookUrl').value.trim();
  if (!url || !validWebhook(url)) return;
  let has = false;
  try {
    has = await chrome.permissions.contains({ origins: [originPattern(url)] });
  } catch {}
  webhookStatus(has ? '' : NO_HOOK_PERMISSION, has ? '' : 'warn');
}
$('webhookUrl').addEventListener('input', () => webhookErr(''));

$('save').onclick = async () => {
  // The permission prompt needs this click, so it is asked first: nothing before it waits.
  const hook = $('webhookUrl').value.trim();
  webhookErr('');
  if (hook && !validWebhook(hook)) {
    webhookErr('Use an https:// address with no user name or password. Only an address on this computer may use http://.');
    showTab('integrations');
    $('webhookUrl').focus();
    showFlash('bad', 'The address for sending minutes is not valid', 7000);
    return;
  }
  const asked = hook && (hook !== loaded.webhookUrl || hookAskPending) ? chrome.permissions.request({ origins: [originPattern(hook)] }).catch(() => false) : null;
  try {
    await save();
    if (asked) hookAskPending = !(await asked);
    showFlash('saved', 'Saved ✓', 3000);
    updateGuide();
    if (asked && !(await asked)) webhookStatus(NO_HOOK_PERMISSION, 'warn');
    else webhookPermitted();
  } catch (e) {
    showFlash('bad', e.message, 7000);
  }
};

$('webhookTest').onclick = async () => {
  const url = $('webhookUrl').value.trim();
  webhookErr('');
  if (!url || !validWebhook(url)) {
    webhookErr(url ? 'Use an https:// address with no user name or password. Only an address on this computer may use http://.' : 'Type the address first.');
    $('webhookUrl').focus();
    return;
  }
  const asked = chrome.permissions.request({ origins: [originPattern(url)] }).catch(() => false);
  webhookStatus('Sending…');
  if (!(await asked)) return webhookStatus(NO_HOOK_PERMISSION, 'warn');
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(webhookTestBody(url)), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
    webhookStatus(res.ok ? `Sent. The address answered HTTP ${res.status}.` : `The address answered HTTP ${res.status}.`, res.ok ? 'ok' : 'bad');
  } catch (e) {
    webhookStatus(`Could not reach the address (${String(e?.message || e).slice(0, 120)}).`, 'bad');
  }
};

$('grantMic').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
  } catch (e) {
    $('micStatus').textContent = `Not allowed: ${e.message}`;
    return;
  }
  micStatus();
  updateGuide();
};

// ---- local models ----
$('useOllama').onclick = () => {
  $('llmProvider').value = 'openai';
  showProviderFields();
  $('oaBase').value = OLLAMA_BASE;
  clearSecret('oaKey');
  $('localStatus').textContent = 'Set to Ollama (http://localhost:11434/v1). Press "Find my installed models" to pick one.';
  updateDirty();
};

$('findOllama').onclick = async () => {
  $('localStatus').textContent = 'Looking for Ollama…';
  const base = $('oaBase').value.trim() || OLLAMA_BASE;
  try {
    await requestOrigins({ llmProvider: 'openai', oaBase: base }); // asked before Save too, or the browser blocks the request
  } catch (e) {
    $('localStatus').textContent = e.message;
    return;
  }
  const r = await listOllamaModels(base);
  if (!r.ok) {
    $('ollamaPick').classList.add('hidden');
    $('localStatus').textContent = r.message;
    return;
  }
  const sel = $('ollamaModels');
  sel.replaceChildren(...r.models.map((m) => Object.assign(document.createElement('option'), { value: m.name, textContent: `${m.name}${m.sizeGB ? ` (${m.sizeGB} GB)` : ''}` })));
  if (r.models.some((m) => m.name === $('oaModel').value)) sel.value = $('oaModel').value;
  $('ollamaPick').classList.remove('hidden');
  const pick = async () => {
    $('oaBase').value = base;
    $('oaModel').value = sel.value;
    updateDirty();
    const ctx = await ollamaContext(sel.value, base);
    $('localStatus').textContent = `Using ${sel.value}. ${contextAdvice(ctx)}`;
  };
  sel.onchange = pick;
  await pick();
};

$('useWhisper').onclick = () => {
  $('sttProvider').value = 'openai';
  showProviderFields();
  $('sttBase').value = WHISPER_BASE;
  clearSecret('sttKey');
  $('whisperStatus').textContent = 'Set to http://localhost:8000/v1. Change the address if your server uses another port.';
  updateDirty();
};

$('testWhisper').onclick = async () => {
  $('whisperStatus').textContent = 'Testing…';
  const base = ($('sttBase').value.trim() || WHISPER_BASE).replace(/\/+$/, '');
  try {
    await requestOrigins({ sttProvider: 'openai', sttBase: base }); // asked before Save too, or the browser blocks the request
  } catch (e) {
    $('whisperStatus').textContent = e.message;
    return;
  }
  try {
    const key = secretValue('sttKey');
    const res = await fetch(`${base}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(6000) });
    $('whisperStatus').textContent = res.ok ? 'The server answered ✓' : explain(null, res.status, 'The server');
  } catch (e) {
    $('whisperStatus').textContent = explain(e, 0, 'the server');
  }
};

$('testLlm').onclick = async () => {
  $('llmStatus').textContent = isDirty() ? 'Testing the values on this page (not saved yet)…' : 'Testing…';
  try {
    const settings = await onScreen();
    const ping = (s) => generate({ settings: s, system: 'You are a connectivity test.', user: 'Reply with exactly: OK', onText: () => {} });
    // Test each Gemini key on its own so a dead backup key doesn't hide behind a working main key.
    const runs = [['Main', { ...settings, geminiBackups: [] }]];
    if (settings.llmProvider === 'gemini') {
      (settings.geminiBackups || []).filter(Boolean).forEach((k, i) => runs.push([`Backup ${i + 1}`, { ...settings, geminiKey: k, geminiBackups: [] }]));
    }
    const results = [];
    for (const [label, s] of runs) {
      try {
        const text = await ping(s);
        results.push(`${label}: works ✓ ("${text.trim().slice(0, 20)}")`);
      } catch (e) {
        results.push(`${label}: failed: ${e.message.slice(0, 150)}`);
      }
    }
    $('llmStatus').textContent = results.join(' · ');
  } catch (e) {
    $('llmStatus').textContent = `Failed: ${e.message}`;
  }
};

// Tick the getting-started steps as the settings fill in.
async function updateGuide() {
  const s = await getSettings();
  const mic = await navigator.permissions.query({ name: 'microphone' }).then((p) => p.state === 'granted').catch(() => false);
  const lacksGemini = !s.geminiKey && (s.sttProvider === 'gemini' || s.llmProvider === 'gemini');
  const langs = (chosenLanguages(s) || []).map((l) => l.name).join(', ');
  const done = { g1: sttReady(s) && llmReady(s), g2: mic, g3: !!s.myName, g4: mailReady(s) };
  const text = {
    g1: done.g1 ? (s.geminiKey ? 'Gemini key saved' : 'No Gemini key needed: you use other services') : lacksGemini ? 'Add your Gemini key' : `Finish setting up your ${sttReady(s) ? 'minutes' : 'speech'} service`,
    g2: done.g2 ? 'Microphone allowed' : 'Allow your microphone',
    g3: done.g3 ? `Name and languages: ${s.myName} · ${langs || 'automatic'}` : 'Set your name and languages',
    g4: done.g4 ? 'Email is set up' : 'Email the minutes to yourself',
  };
  for (const [id, ok] of Object.entries(done)) {
    const row = $(id);
    if (!row) continue;
    row.classList.toggle('done', ok);
    row.querySelector('.ic').textContent = ok ? '✓' : id.slice(1);
    row.querySelector('[data-text]').textContent = text[id];
    row.querySelector('[data-state]').textContent = ok ? 'Done. ' : 'Not done. ';
    const opt = row.querySelector('[data-opt]');
    if (opt) opt.hidden = ok;
  }
  const n = Object.values(done).filter(Boolean).length;
  // the setup card at the foot of the page list
  if ($('setupCount')) {
    $('setupCount').textContent = `${n} of 4 done`;
    $('setupFill').style.width = `${n * 25}%`;
    if ($('navStartBadge')) { $('navStartBadge').textContent = `${n} of 4`; $('navStartBadge').hidden = n === 4; }
    const next = ['g1', 'g2', 'g3', 'g4'].find((k) => !done[k]);
    $('setupNext').textContent = next ? `Next: ${text[next].replace(/^./, (c) => c.toLowerCase())}` : 'Everything is set up';
  }
  $('startLede').textContent = n === 4 ? 'Everything is set up. Debrief is ready to record your next meeting.' : `Four things make Debrief work. ${['None', 'One', 'Two', 'Three'][n]} ${n === 1 ? 'is' : 'are'} done.`;
}
$('g1go').onclick = async () => {
  const s = await getSettings();
  const lacksGemini = !s.geminiKey && (s.sttProvider === 'gemini' || s.llmProvider === 'gemini');
  if (!lacksGemini) return showTab(sttReady(s) ? 'minutes' : 'speech');
  showTab('start');
  const f = $('geminiKey');
  (f.hidden ? secretUi.geminiKey.replace : f).focus();
};

// People to allow in the script: default list plus every recurring-meeting list.
function allAllowed() {
  return parseAddresses([$('shareList').value, ...parseGroups($('shareGroups').value).map((g) => g.list.join(','))].join(','));
}
function renderAllow() {
  const l = allowListLines(allAllowed(), { domains: $('shareDomains').checked });
  $('allowLines').textContent = `const ALLOWED = ${l.allowed};\nconst ALLOWED_DOMAINS = ${l.domains};`;
}
['shareList', 'shareGroups'].forEach((id) => $(id).addEventListener('input', renderAllow));
$('shareDomains').addEventListener('change', renderAllow);
$('copyScriptAllow').onclick = async () => {
  await navigator.clipboard.writeText(scriptWithAllowList(scriptText, allAllowed(), { domains: $('shareDomains').checked, secret: await ensureEmailSecret() }));
  $('copyAllowMsg').textContent = 'Copied. Paste it over your script, save, then deploy a new version.';
  setTimeout(() => ($('copyAllowMsg').textContent = ''), 6000);
};

$('scriptText').textContent = scriptText;
$('copyScript').onclick = async () => {
  await navigator.clipboard.writeText(scriptWithSecret(scriptText, await ensureEmailSecret()));
  $('copyMsg').textContent = 'Copied ✓';
  setTimeout(() => ($('copyMsg').textContent = ''), 1500);
};

// ---- Check my setup ----
const LEVEL = { '✓': ['ok', 'Working'], '!': ['warn', 'Warning'], '✗': ['bad', 'Not working'] };
function renderChecks(rows) {
  $('checkupOut').replaceChildren(
    ...rows.map((r) => {
      const [cls, sr] = LEVEL[r.level] || LEVEL['!'];
      const ic = el('span', { className: `ic lv-${cls}`, textContent: r.level });
      ic.setAttribute('aria-label', sr);
      const name = el('b', {}, r.title, el('span', { className: 'sr-only', textContent: ': ' }));
      const body = el('div', { className: 'ck' }, name);
      if (r.detail) body.append(el('p', { className: 'hint', textContent: r.detail }));
      const li = el('li', {}, ic, body);
      if (r.go && r.level !== '✓') {
        const fix = el('button', { type: 'button', className: 'btn sm', textContent: r.fixText || 'Open settings' });
        fix.onclick = () => showTab(r.go);
        li.append(fix);
      }
      return li;
    })
  );
}
$('checkup').onclick = async () => {
  $('checkup').disabled = true;
  $('checkupMsg').textContent = 'Checking…';
  try {
    const rows = await runCheckup();
    const text = checkupText(rows);
    renderChecks(rows);
    $('checkupOut').hidden = false;
    $('checkupCopy').hidden = false;
    $('checkup').textContent = 'Check again';
    const bad = rows.filter((r) => r.level === '✗').length;
    const warn = rows.filter((r) => r.level === '!').length;
    const summary = bad ? `${bad} problem${bad === 1 ? '' : 's'}, ${warn} to look at` : warn ? `No problems, ${warn} to look at` : 'All good';
    $('checkupMsg').textContent = summary;
    $('checkupCopy').onclick = async () => {
      await navigator.clipboard.writeText(text);
      $('checkupMsg').textContent = `Copied ✓ ${summary}`;
    };
  } catch (e) {
    $('checkupMsg').textContent = `Could not check: ${e.message}`;
  } finally {
    $('checkup').disabled = false;
  }
};


// ---- Check model names: asks each provider whether the models chosen here still exist ----
function useModel(fieldId, id) {
  const f = $(fieldId);
  if (!f) return;
  if (f.tagName === 'SELECT') modelOption(f, id);
  f.value = id;
  if (f.tagName === 'SELECT') f._prev = id;
  f.dispatchEvent(new Event('input', { bubbles: true }));
}
const MODEL_ROLE = { speech: 'speech', minutes: 'minutes', fallback: 'backup' };
function renderModelFindings(findings) {
  const rows = [];
  for (const f of findings) {
    if (f.state === 'ok') continue;
    const li = el('li');
    const ic = el('span', { className: `ic lv-${f.state === 'missing' ? 'warn' : 'ok'}`, textContent: f.state === 'missing' ? '!' : 'i' });
    ic.setAttribute('aria-label', f.state === 'missing' ? 'Warning' : 'Could not check');
    const ck = el('div', { className: 'ck' });
    if (f.state === 'missing') {
      ck.append(el('p', { className: 'hint', textContent: modelSummary([f])[0] }));
      const field = f.role === 'fallback' ? '' : modelFieldFor(f);
      if (f.suggestion && field) {
        const use = el('button', { type: 'button', className: 'btn sm', textContent: `Use ${f.suggestion}` });
        use.setAttribute('aria-label', `Use ${f.suggestion} as the ${MODEL_ROLE[f.role]} model`);
        use.onclick = () => {
          useModel(field, f.suggestion);
          use.disabled = true;
          use.textContent = 'Filled in. Save to keep it';
        };
        ck.append(el('div', { className: 'btnrow' }, use));
      }
    } else ck.append(el('p', { className: 'hint', textContent: `Could not check the ${MODEL_ROLE[f.role]} model "${f.id}": ${String(f.detail || 'no answer').replace(/\.$/, '')}.` }));
    li.append(ic, ck);
    rows.push(li);
  }
  $('modelOut').replaceChildren(...rows);
  $('modelOut').hidden = !rows.length;
}
$('checkModels').onclick = async () => {
  $('checkModels').disabled = true;
  $('checkupMsg').textContent = 'Asking your providers for their model lists…';
  try {
    const s = { ...(await getSettings()), ...read() };
    await requestOrigins(s); // a custom server needs the same permission as when you save
    clearListCache(); // pressing the button asks again: the key may have changed since the list was fetched
    await chrome.storage.local.remove('modelLists');
    const findings = await checkConfigured(s);
    renderModelFindings(findings);
    const missing = findings.filter((f) => f.state === 'missing').length;
    const unknown = findings.filter((f) => f.state === 'unknown').length;
    $('checkupMsg').textContent = missing ? `${plural(missing, 'model name')} not found. Pick the closest one below, or fix the name.` : unknown && unknown === findings.length ? 'Could not check the model names.' : unknown ? 'All the model names that could be checked were found.' : findings.length ? 'All model names were found.' : 'No models to check yet.';
  } catch (e) {
    $('checkupMsg').textContent = `Could not check the model names: ${e.message}`;
  } finally {
    $('checkModels').disabled = false;
  }
};

// ---- kept recordings ----
async function renderKept() {
  try {
    const t = await totalKept();
    $('keptNow').textContent = `Kept now: ${plural(t.meetings, 'meeting')}, ${formatMB(t.bytes)}`;
    $('keptDelete').disabled = !t.meetings;
  } catch {
    $('keptNow').textContent = 'Kept now: could not be read.';
  }
}
$('keptDelete').onclick = async () => {
  const ok = await modal({ text: 'Delete all kept recordings? You will no longer be able to play back lines or read a stretch again. Transcripts and minutes are not touched. It cannot be undone.', buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Delete recordings', value: 'yes', danger: true }] });
  if (ok?.value !== 'yes') return;
  $('keptMsg').textContent = 'Deleting…';
  try {
    const live = await getState();
    const keep = live?.recording ? live.meetingId : null; // never pull audio out from under a recording in progress
    for (const m of await listMeetingMetas({ counts: [] })) if (m.id !== keep) await deleteAudio(m.id);
    if (!keep) await purgeOld(Number.MIN_VALUE); // anything left belongs to no meeting any more
    $('keptMsg').textContent = keep ? 'Deleted, except the recording in progress.' : 'Deleted.';
  } catch (e) {
    $('keptMsg').textContent = `Could not delete: ${e.message}`;
  }
  renderKept();
  renderShots();
};

// ---- kept screen pictures ----
async function renderShots() {
  try {
    const t = await totalShots();
    $('shotsNow').textContent = `Kept now: ${plural(t.count, 'picture')}, ${formatMB(t.bytes)}`;
    $('shotsDelete').disabled = !t.count;
  } catch {
    $('shotsNow').textContent = 'Kept now: could not be read.';
  }
}
$('shotsDelete').onclick = async () => {
  const ok = await modal({ text: 'Delete all kept screen pictures? The descriptions, transcripts and minutes are not touched. It cannot be undone.', buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Delete pictures', value: 'yes', danger: true }] });
  if (ok?.value !== 'yes') return;
  $('shotsMsg').textContent = 'Deleting…';
  try {
    const live = await getState();
    const keep = live?.recording ? live.meetingId : null; // the recording in progress keeps its pictures
    await purgeShots(new Set(keep ? [keep] : []));
    $('shotsMsg').textContent = keep ? 'Deleted, except those of the recording in progress.' : 'Deleted.';
  } catch (e) {
    $('shotsMsg').textContent = `Could not delete: ${e.message}`;
  }
  renderShots();
};

// ---- back up and restore ----
const backupMsg = (id, text, kind = '') => {
  $(id).textContent = text;
  $(id).className = `status${kind ? ` ${kind}` : ''}`;
};
$('backupDownload').onclick = async () => {
  backupMsg('backupDownloadMsg', 'Preparing…');
  try {
    const withKeys = $('backupKeys').checked;
    const data = await exportAll({ includeKeys: withKeys });
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    if (blob.size > MAX_BACKUP_BYTES) return backupMsg('backupDownloadMsg', 'This backup would be too large to restore. Delete some old meetings first.', 'bad');
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: backupFileName() });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    backupMsg('backupDownloadMsg', `Saved ${a.download}: ${plural(data.meetings.length, 'meeting')}.${withKeys ? ' It contains your keys. Keep it private.' : ''}`, withKeys ? 'warn' : 'ok');
  } catch (e) {
    backupMsg('backupDownloadMsg', `Could not make the backup: ${e.message}`, 'bad');
  }
};
$('backupRestore').onclick = () => $('backupFile').click();

// The restore question. Like modal(), plus the settings that would change where data goes, each with its own box,
// unticked. Resolves with { value: 'merge' | 'replace', accept: [keys] }, or null when cancelled. Text only, never HTML.
function restoreDialog(text, routing) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'dbmodal' });
    dlg.setAttribute('aria-labelledby', 'restoreTitle');
    dlg.setAttribute('aria-describedby', 'restoreText');
    dlg.append(el('h2', { id: 'restoreTitle', textContent: 'Restore from a backup' }));
    const lead = el('div', { id: 'restoreText', textContent: text });
    lead.style.cssText = 'white-space:pre-wrap;line-height:1.6;font-size:14.5px;color:var(--text)';
    dlg.append(lead);
    const boxes = [];
    if (routing.length) {
      const sec = el('div');
      sec.setAttribute('role', 'group');
      sec.setAttribute('aria-labelledby', 'restoreRouteHead');
      sec.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--separator)';
      const head = el('p', { id: 'restoreRouteHead', textContent: 'This file also wants to change where your data goes:' });
      head.style.cssText = 'margin:0;font-weight:600;font-size:14.5px;line-height:1.5';
      const warn = el('p', { className: 'hint', textContent: 'Only tick these if you made this backup yourself.' });
      warn.style.cssText = 'margin:4px 0 0';
      const list = el('div');
      list.style.cssText = 'margin-top:6px;max-height:min(40vh,320px);overflow:auto;overscroll-behavior:contain';
      for (const r of routing) {
        const cb = el('input', { type: 'checkbox', checked: false });
        cb.dataset.key = r.key;
        cb.style.cssText = 'margin:1px 0 0;flex:none';
        const words = el('span', {}, el('b', { textContent: r.label }), document.createTextNode(`: ${r.from} → ${r.to}`));
        words.style.cssText = 'min-width:0;overflow-wrap:anywhere;line-height:1.45';
        const row = el('label', {}, cb, words);
        row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:8px 0;font-weight:400;font-size:13.5px;cursor:pointer';
        list.append(row);
        boxes.push(cb);
      }
      sec.append(head, warn, list);
      dlg.append(sec);
    }
    const row = el('div', { className: 'dbbtns' });
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px';
    const done = (value) => {
      const out = value == null || value === 'no' ? null : { value, accept: boxes.filter((b) => b.checked).map((b) => b.dataset.key) };
      dlg.close();
      dlg.remove();
      resolve(out);
    };
    for (const b of [{ label: 'Cancel', value: 'no' }, { label: 'Replace everything', value: 'replace', danger: true }, { label: 'Add to what is here', value: 'merge', primary: true }]) {
      const btn = el('button', { type: 'button', className: `btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}`, textContent: b.label });
      btn.dataset.value = b.value;
      btn.onclick = () => done(b.value);
      row.append(btn);
    }
    dlg.append(row);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    row.querySelector('.primary').focus();
  });
}

// Addresses taken from a backup that still need Chrome's permission: Save asks for them (the prompt needs a click).
let hookAskPending = false;
const ASK_KEYS = ['sttBase', 'oaBase', 'webhookUrl'];

$('backupFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (isDirty()) return backupMsg('backupRestoreMsg', 'You have unsaved changes. Save or undo them first, then restore.', 'warn');
  $('backupWarnings').hidden = true;
  const fail = (t) => backupMsg('backupRestoreMsg', t, 'bad');
  if (file.size > MAX_BACKUP_BYTES) return fail('That file is too large to be a Debrief backup.');
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return fail('That file could not be read. Choose a backup made by Debrief.');
  }
  const info = describeBackup(data);
  if (!info) return fail('That file is not a Debrief backup.');
  const preview = await previewImport(data);
  if (!preview.ok) return fail(`Nothing was restored: ${preview.error}`);
  const has = [plural(preview.meetings, 'meeting'), preview.hasSettings ? 'settings' : 'no settings', plural(preview.voices, 'voice')].join(', ');
  const pick = await restoreDialog(`This backup has ${has}.\n\nAdd to what is here keeps your current meetings, keys and settings and adds what is new. Replace everything deletes your current meetings first.`, preview.routing);
  if (!pick) return backupMsg('backupRestoreMsg', 'Nothing was restored.');
  if (pick.value === 'replace') {
    const here = (await listMeetingMetas({ counts: [] })).length;
    const sure = await modal({ text: `Replace everything? This deletes the ${plural(here, 'meeting')} here now, with their transcripts and minutes, and puts the backup in their place. It cannot be undone.`, buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Delete and replace', value: 'yes', danger: true }] });
    if (sure?.value !== 'yes') return backupMsg('backupRestoreMsg', 'Nothing was restored.');
  }
  // Chrome's permission for a server or webhook address the person ticked: asked now, while the click still counts
  const origins = [...new Set(preview.routing.filter((r) => pick.accept.includes(r.key) && ASK_KEYS.includes(r.key) && r.origin).map((r) => r.origin))];
  const asked = origins.length ? chrome.permissions.request({ origins }).catch(() => false) : null;
  backupMsg('backupRestoreMsg', 'Restoring…');
  try {
    const r = await importAll(data, { mode: pick.value, acceptRouting: pick.accept });
    const bits = [`${plural(r.meetings.added, 'meeting')} added`];
    if (r.meetings.skipped) bits.push(`${r.meetings.skipped} already here`);
    bits.push(r.settingsApplied ? 'settings restored' : 'no settings');
    bits.push(plural(r.voices, 'voice') + ' added');
    if (r.routingApplied.length) bits.push(`${plural(r.routingApplied.length, 'setting')} about where data goes changed as you chose`);
    let kind = 'ok';
    let tail = '';
    const granted = asked ? await asked : true;
    if (!granted && r.origins.length) {
      kind = 'warn';
      tail = ` Chrome did not give Debrief permission for ${r.origins.map((o) => o.replace(/\/\*$/, '')).join(', ')} yet: press Save to be asked again.`;
      if (r.routingApplied.includes('webhookUrl')) hookAskPending = true;
    }
    backupMsg('backupRestoreMsg', `Restored: ${bits.join(', ')}.${tail}`, kind);
    const warnings = [...new Set([...preview.warnings, ...r.warnings])].slice(0, 8); // what was left out before asking, too
    $('backupWarnings').replaceChildren(...warnings.map((w) => el('li', { textContent: w })));
    $('backupWarnings').hidden = !warnings.length;
    const fresh = await getSettings();
    applyValues(fresh);
    loaded = read();
    fmtSeg();
    updateDirty();
    updateGuide();
    renderLearned();
    renderKept();
    renderShots();
  } catch (err) {
    fail(`Nothing was restored: ${err.message}`);
  }
};

$('testMail').onclick = async () => {
  $('mailMsg').textContent = isDirty() ? 'Sending a test with the values on this page (not saved yet)…' : 'Sending…';
  try {
    const s = await onScreen();
    if (!mailReady(s)) throw new Error(/\/dev(\?|$)/.test(s.emailWebhook || '') ? 'That is the test URL (ends in /dev). Use Deploy → New deployment, and paste the Web app URL that ends in /exec.' : 'Paste the Apps Script web app URL: https://script.google.com/…/exec (company accounts have /a/macros/yourcompany.com/ in it).');
    const r = await sendMail(
      {
        subject: 'Debrief test email',
        html: '<p>This is a test from <b>Debrief</b>. Your minutes will arrive like this.</p>',
        text: 'This is a test from Debrief. Your minutes will arrive like this.',
        attachments: [],
      },
      s
    );
    $('mailMsg').textContent = `Sent to ${r.to} ✓ Check your inbox.`;
  } catch (e) {
    $('mailMsg').textContent = `Failed: ${e.message}`;
  }
};

// Minutes format: a segmented control over a hidden field, read and saved like every other setting.
const fmtSeg = () => document.querySelectorAll('#minutesFormatSeg button').forEach((b) => {
  const on = b.dataset.v === normalizeFormat($('minutesFormat').value);
  b.classList.toggle('active', on);
  b.setAttribute('aria-pressed', String(on));
});
const formatChanged = () => $('minutesFormat').dispatchEvent(new Event('input', { bubbles: true })); // a hidden field: Save only notices an event
document.querySelectorAll('#minutesFormatSeg button').forEach((b) => (b.onclick = () => {
  $('minutesFormat').value = b.dataset.v;
  fmtSeg();
  formatChanged();
}));

// One click fills in the Amnex name, footer line, colour and domain, and picks the template. Nothing is Amnex by default.
$('useAmnexPreset').onclick = () => {
  for (const [k, v] of Object.entries(AMNEX_PRESET)) $(k).value = v;
  $('minutesFormat').value = 'template';
  fmtSeg();
  showAccent();
  formatChanged();
  $('presetMsg').textContent = 'Filled in. Press Save changes to keep it.';
};

(async () => {
  const s = await getSettings();
  buildLanguageUi();
  initSecrets();
  initSegs();
  mountDirectoryTable($('peopleDirectory'), $('dirTable'));
  $('goPeople')?.addEventListener('click', (e) => {
    e.preventDefault();
    showTab('voices');
    $('peopleCard')?.scrollIntoView({ block: 'start' });
  });
  mountRecipients($('recTable'), $('shareList'), $('shareGroups'));
  fill(s);
  setLanguages(s);
  fmtSeg();
  loaded = read();
  ready = true;
  showProviderFields();
  syncSegs();
  renderAllow();
  micStatus();
  updateGuide();
  renderUsage();
  renderLearned();
  renderKept();
  renderShots();
  webhookPermitted();
  syncDeps();
  guardNote();
  initVoices();
  updateDirty();
  showTab(location.hash.slice(1) || 'start');
})();

// Settings changed somewhere else (a minutes tab, the popup): show the new values in every field this page
// has not touched, so the page is never a stale picture of the real settings.
chrome.storage.onChanged.addListener(async (changes) => {
  if (!changes.settings || !ready) return;
  const fresh = await getSettings();
  for (const k of FIELDS) {
    const f = $(k);
    if (!f) continue;
    if (!same(read()[k], loaded[k])) {
      // the user is editing this one; but a field that already shows what was just stored is saved, not unsaved
      if (!SECRETS.includes(k) && (f.type === 'checkbox' ? f.checked === !!fresh[k] : f.value === String(fresh[k] ?? ''))) loaded[k] = read()[k];
      continue;
    }
    if (SECRETS.includes(k)) {
      stored[k] = fresh[k] || '';
      renderSecret(k);
    } else if (f.type === 'checkbox') f.checked = !!fresh[k];
    else {
      const was = f.value;
      setValue(f, fresh[k]);
      // the tables drawn over these two hidden textareas follow (only on a new value: a half-typed row is kept)
      if (f.value !== was && (k === 'peopleDirectory' || k === 'shareList')) f.dispatchEvent(new Event(k === 'shareList' ? 'rec-refresh' : 'dir-refresh'));
    }
    // what the field now reads as, not the stored value: a number field reads "10" for a stored 10, a colour field reads
    // the default accent for none. Comparing with the stored form would leave the page "changed" right after every save.
    loaded[k] = SECRETS.includes(k) ? fresh[k] : read()[k];
  }
  // the lists with no field of their own. Redrawn only when not edited here and really different (typing focus is kept);
  // normalised first, because storage hands object keys back in another order
  for (const [ctl, k, clean] of [[backupKeys, 'geminiBackups', (v) => (v || []).filter(Boolean)], [meetingTypes, 'meetingTypes', normalizeTypes]]) {
    const next = clean(fresh[k]);
    if (!same(ctl.value(), loaded[k]) || same(next, loaded[k])) continue;
    ctl.set(next);
    loaded[k] = ctl.value();
  }
  if (same(read().shareMode, loaded.shareMode)) {
    $('shareAuto').checked = fresh.shareMode === 'auto';
    loaded.shareMode = fresh.shareMode;
  }
  fmtSeg();
  if (same(read().meetingLanguages, loaded.meetingLanguages)) {
    setLanguages(fresh);
    loaded.meetingLanguages = read().meetingLanguages;
  }
  syncSegs();
  syncDeps();
  guardNote();
  updateDirty();
  updateGuide();
});

// Two packed columns on a wide window (compat.css: rows of 1px). The half-width cards are shared out so that the two columns
// end as nearly level as they can (in their page order within a column). A table that needs the whole width comes after the
// cards that do not, so no column waits half empty for it.
{
  const two = matchMedia('(min-width: 1360px)');
  const GAP = 20;
  const lead = (el) => el.matches('header, #modeCard, .grid2, .usage-card'); // full width, and where it is in the page
  const after = (el) => !lead(el) && !!el.querySelector('table, .dir-row'); // full width, below the rest
  const pack = (page) => {
    const all = [...page.children];
    if (!two.matches || !page.classList.contains('active')) { for (const el of all) Object.assign(el.style, { gridColumn: '', gridRow: '', alignSelf: '' }); return; }
    // only the stretch is taken back to measure: taking the places back too would collapse the page for a moment, and a
    // page scrolled down would jump to the top each time
    for (const el of all) el.style.alignSelf = '';
    const shown = all.filter((el) => el.offsetHeight);
    const heights = new Map(shown.map((el) => [el, Math.ceil(el.offsetHeight) + GAP]));
    let row = 1;
    let waiting = [];
    const place = (el, column, at) => Object.assign(el.style, { gridColumn: column, gridRow: `${at} / span ${heights.get(el) - GAP}` });
    // every way of sharing the waiting cards between the columns (a page has a handful); the first card stays on the left
    const share = () => {
      if (waiting.length === 1) { whole1(waiting[0]); waiting = []; return; } // alone: the whole width, not half a page
      const tall = waiting.map((el) => heights.get(el));
      const all2 = tall.reduce((a, b) => a + b, 0);
      let best = 0;
      let lowest = Infinity;
      for (let mask = 0; mask < 1 << Math.min(14, Math.max(0, waiting.length - 1)); mask++) {
        const right = tall.reduce((sum, h, i) => sum + (i && mask & (1 << (i - 1)) ? h : 0), 0);
        const height = Math.max(right, all2 - right);
        if (height < lowest) { lowest = height; best = mask; }
      }
      const bottom = [row, row];
      waiting.forEach((el, i) => {
        const column = i && best & (1 << (i - 1)) ? 1 : 0;
        place(el, String(column + 1), bottom[column]);
        bottom[column] += heights.get(el);
      });
      // a difference left at the foot: the cards of the shorter column share it as a little more room each, so both
      // columns end on one line. Too much to share unnoticed: the columns are left as they are.
      const short = bottom[0] < bottom[1] ? 0 : 1;
      const spare = bottom[1 - short] - bottom[short];
      const low = waiting.filter((el) => el.style.gridColumnStart === String(short + 1));
      if (spare && low.length && spare / low.length <= 140) {
        const more = Math.floor(spare / low.length);
        let at = row;
        low.forEach((el, i) => {
          const tall = heights.get(el) - GAP + (i === low.length - 1 ? spare - more * i : more);
          el.style.gridRow = `${at} / span ${tall}`;
          el.style.alignSelf = 'stretch';
          at += tall + GAP;
        });
      }
      row = Math.max(...bottom);
      waiting = [];
    };
    const whole1 = (el) => { place(el, '1 / -1', row); row += heights.get(el); };
    const whole = (el) => { share(); whole1(el); };
    for (const el of shown.filter((e) => !after(e))) if (lead(el)) whole(el); else waiting.push(el);
    for (const el of shown.filter(after)) whole(el);
    share();
  };
  let queued = 0;
  const later = () => { queued ||= requestAnimationFrame(() => { queued = 0; document.querySelectorAll('.settings-page').forEach(pack); }); };
  if (window.ResizeObserver) {
    const sizes = new ResizeObserver(later);
    const watch = () => document.querySelectorAll('.settings-page > *').forEach((el) => sizes.observe(el, { box: 'border-box' }));
    watch();
    new MutationObserver(() => { watch(); later(); }).observe(document.querySelector('.settings-main'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'open'] });
    two.addEventListener('change', later);
    later();
  }
}
