// The Voices page in Settings: add people, record about 20 seconds, play it back, save only the fingerprint,
// rename, re-record, delete, and forget everything. The recording lives in memory until saved or cancelled.
import { setText } from './dom.js';
import { getSettings, setSetting, getVoices, saveVoices, forgetAllVoices, listMeetingMetas, getMeeting, fmtTime, getBlockedVoices, saveBlockedVoices } from './store.js';
import { unnamedGroups, isAnon, mergePeople, blockEntry, LEARN } from './voice/learn.js';
import { createVoiceClient } from './voice/client.js';
import { MODEL_SHA256, MODEL_BYTES, resolveModel, removeModel, modelStatus } from './voice/modelstore.js';
import { buildPrint, upsertPerson, addRecording, speechPieces, PROMPTS, ENROL, SR } from './voice/enrol.js';
import { exportVoices, parseImport, mergeImport } from './voice/share.js';
import { encodeWav } from './wav.js';
import { modal } from './modal.js';
import { parseRows, findRow } from './dirtable.js';
import { getSample, putSample, deleteSample, hasSample, makeClip, unnamedKey } from './voice/samples.js';

const OKBTN = [{ label: 'OK', value: 'ok', primary: true }];
const tell = (text) => modal({ text, buttons: OKBTN });

const $ = (id) => document.getElementById(id);
const MAX_SEC = 40;

let people = [];
let mode = { kind: 'new', id: null }; // new | rerecord | add
let lang = 'en';
let pcm = null; // the recording, in memory only
let audioUrl = '';
let rec = null; // { ctx, stream, node, blocks, started, timer }
let client = null;
let modelUrl = ''; // where the speaker model may be downloaded from (Settings, saved); empty in the full build
let onModelProgress = () => {};

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

// kind: '' (neutral) | 'info' | 'warn' | 'bad' | 'ok'. `true` means 'bad', as older callers pass it.
const setMsg = (t, kind = '') => {
  $('enrolMsg').textContent = t;
  $('enrolMsg').className = `status ${kind === true ? 'bad' : kind || ''}`.trim();
};
const READY_MSG = 'Type a name, then press Record and read the text above. Use the mic you use in meetings.';
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

// The recorder buttons follow the state: nothing to play or save until there is a recording.
let saving = false;
function syncEnrol() {
  $('enrolRec').hidden = !!rec;
  $('enrolStop').hidden = !rec;
  $('enrolDot').hidden = !rec;
  $('enrolPlay').disabled = !pcm;
  $('enrolSave').disabled = !pcm || saving;
}

function getClient() {
  if (!client) {
    client = createVoiceClient({
      workerUrl: chrome.runtime.getURL('dist/worker.js'),
      modelUrl: chrome.runtime.getURL('models/wespeaker_resnet34_lm.onnx'),
      wasmPaths: chrome.runtime.getURL('vendor/ort/'),
      modelDownloadUrl: modelUrl || undefined,
      ...(modelUrl ? { modelSha256: MODEL_SHA256 } : {}),
      onModelProgress: (got, total) => onModelProgress(got, total),
      maxQueue: 64,
    });
  }
  return client;
}

function closeClient() {
  client?.close();
  client = null;
}

const LANG_NAME = { en: 'English', hi: 'Hindi', ml: 'Malayalam', free: 'free speech' };
const ORDER = ['en', 'hi', 'ml', 'free'];
import { fmtDay as fmtDate } from './datefmt.js';

function badgeOf(p) {
  if (!p.auto) return ['Recorded', 'brand'];
  if (isAnon(p)) return ['Unnamed voice', ''];
  if (p.confirmed) return ['Named by you, in use', 'ok'];
  return p.ready ? ['Learned, in use', 'ok'] : ['Still learning', 'tint'];
}

// One "More" menu open at a time: Export, Merge, Delete.
let openMenu = null;
function closeMenu(refocus) {
  if (!openMenu) return;
  const { menu, more } = openMenu;
  openMenu = null;
  menu.hidden = true;
  more.setAttribute('aria-expanded', 'false');
  if (refocus) more.focus();
}

function moreMenu(p, items) {
  const more = el('button', { type: 'button', className: 'btn sm' }, 'More', el('span', { className: 'chev', 'aria-hidden': 'true' }));
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', `More actions for ${p.name}`);
  const menu = el('div', { className: 'menu', hidden: true });
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `More actions for ${p.name}`);
  const btns = items.map(({ label, fn, danger, aria }) => {
    const b = el('button', { type: 'button', className: danger ? 'danger' : '', textContent: label });
    b.setAttribute('role', 'menuitem');
    if (aria) b.setAttribute('aria-label', aria);
    b.onclick = () => {
      closeMenu(true);
      fn();
    };
    return b;
  });
  menu.append(...btns);
  menu.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') btns[(i + 1) % btns.length].focus();
    else if (e.key === 'ArrowUp') btns[(i - 1 + btns.length) % btns.length].focus();
    else if (e.key === 'Escape') closeMenu(true);
    else if (e.key === 'Tab') closeMenu(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  });
  more.onclick = () => {
    const wasOpen = openMenu?.menu === menu;
    closeMenu(false);
    if (wasOpen) return;
    menu.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    openMenu = { menu, more };
    btns[0].focus();
  };
  return [more, menu];
}

function renderList() {
  closeMenu(false);
  stopPlaying();
  $('voiceEmpty').hidden = people.length > 0;
  $('hPeople').textContent = people.length ? `Enrolled people · ${people.length}` : 'Enrolled people';
  $('voiceList').replaceChildren(
    ...people.map((p) => {
      const anon = p.auto && isAnon(p);
      const [badge, cls] = badgeOf(p);
      const langs = (p.langs || [p.lang || 'en']).map((l) => LANG_NAME[l] || l).join(' + ');
      const n = p.meetings || 1;
      const meta = p.auto
        ? `${anon ? 'Heard, not named yet' : 'Learned from meetings'} · ${n} meeting${n === 1 ? '' : 's'} · ${p.secs || 0} s of speech`
        : `${langs} · ${p.secs || '?'} s of speech · added ${fmtDate(p.created)}`;
      // what is still missing, as lines of their own so no line wraps to one or two stray words
      const notes = p.auto ? [
        ...(p.ready || p.confirmed ? [] : [`Not used yet: needs ${LEARN.readySecs} s from ${LEARN.readyMeetings} meetings, or give it a name.`]),
        ...(anon && !samplesOn ? ['No audio clip: switch on “Keep a short sample” before the next meeting. Meanwhile open that meeting’s Transcript, where this voice’s lines carry this name, and name it by reading what it said.'] : []),
      ] : [];
      const prof = anon ? null : profileOf(p.name);
      const row = el('li', { className: 'voice-row' });
      const initial = anon ? '?' : (Array.from(p.name.trim())[0] || '?').toUpperCase();
      const avatar = el('span', { className: `avatar${anon ? ' anon' : ''}`, textContent: initial });
      avatar.setAttribute('aria-hidden', 'true');
      const who = el('div', { className: 'vwho' }, el('div', { className: 'vtop' }, el('strong', { className: 'vn', textContent: p.name }), el('span', { className: `chip ${cls}`.trim(), textContent: badge })), el('p', { className: 'hint vm', textContent: meta }), ...notes.map((t) => el('p', { className: 'hint vm', textContent: t })));
      const btn = (label, fn) => el('button', { type: 'button', className: 'btn sm', textContent: label, onclick: fn });
      const items = [{ label: 'Export this voice', fn: () => download(exportVoices(people, [p.id]), `debrief-voice-${p.name.replace(/[^\w-]+/g, '_')}.json`) }];
      if (p.auto && people.length > 1) items.push({ label: 'Merge into…', fn: () => mergeInto(p) });
      items.push({ label: 'Delete', aria: `Delete ${p.name}`, fn: () => remove(p), danger: true });
      const acts = el('div', { className: 'vacts' }, sampleButton(p), btn(anon ? 'Name this voice' : 'Rename', () => rename(p)), ...(anon ? [] : [btn(prof && profileLine(prof) ? 'Edit details' : 'Add details', () => focusDetails(p.name))]), ...(anon ? [] : [btn('Re-record', () => begin({ kind: 'rerecord', id: p.id }, p)), btn('Add recording', () => begin({ kind: 'add', id: p.id }, p))]), ...moreMenu(p, items));
      if (prof && profileLine(prof)) who.append(el('p', { className: 'vprofile', textContent: profileLine(prof) }));
      row.append(avatar, who, acts);
      return row;
    })
  );
}

// "Play sample": a short clip of any voice, only when sample keeping is on and a clip exists.
let playing = null;
let playingUrl = '';
function stopPlaying() {
  playing?.pause();
  playing = null;
  if (playingUrl) URL.revokeObjectURL(playingUrl);
  playingUrl = '';
}
function sampleButton(p) {
  const b = el('button', { type: 'button', className: 'btn sm', hidden: true }, el('span', { className: 'tri' }), 'Play sample');
  b.setAttribute('aria-label', `Play sample of ${p.name}`);
  hasSample(p.id).then((yes) => (b.hidden = !yes)).catch(() => {});
  b.onclick = async () => {
    if (b.dataset.busy) return;
    b.dataset.busy = '1';
    try {
      stopPlaying();
      const blob = await getSample(p.id);
      if (!blob) return (b.hidden = true);
      playingUrl = URL.createObjectURL(blob);
      playing = new Audio(playingUrl);
      playing.onended = stopPlaying;
      await playing.play();
    } catch {
      // a clip that cannot be played (corrupt) is dropped, so the button does not promise something that fails
      stopPlaying();
      b.hidden = true;
      deleteSample(p.id).catch(() => {});
    } finally {
      delete b.dataset.busy;
    }
  };
  return b;
}

// ---- the details of each person (title, department, designation, organisation, email) live in the people table on this page;
// they are kept as the people directory setting, which the minutes read
let dirRows = [];
const profileOf = (name) => findRow(dirRows, name);
const profileLine = (r) => [r?.desig, r?.dept, r?.org, r?.email].filter(Boolean).join(' · ');
async function saveDirectory(detail, eventName = 'dir-upsert') {
  const ta = $('peopleDirectory');
  if (!ta) return;
  ta.dispatchEvent(new CustomEvent(eventName, { detail }));
  try {
    await setSetting({ peopleDirectory: ta.value });
  } catch {}
  dirRows = parseRows(ta.value).rows;
  renderList();
}
function focusDetails(name) {
  $('peopleCard')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  $('peopleDirectory')?.dispatchEvent(new CustomEvent('dir-focus', { detail: { name } }));
}
// optional detail inputs under a name box; returns the element and a reader
function detailInputs(idPrefix) {
  const mk = (k, label, ph) => el('label', { className: 'dt-f' }, el('span', { textContent: label }), el('input', { id: `${idPrefix}-${k}`, placeholder: ph, autocomplete: 'off', type: k === 'email' ? 'email' : 'text', maxLength: 80 }));
  const box = el('details', { className: 'more-details' }, el('summary', { textContent: 'Their details for the minutes (optional)' }),
    el('div', { className: 'detail-row' }, mk('title', 'Title', 'Sri.'), mk('desig', 'Designation', 'Director'), mk('dept', 'Department', 'Transport'), mk('org', 'Organisation', 'Acme Metro'), mk('email', 'Email', 'name@company.com')));
  const read = () => Object.fromEntries(['title', 'desig', 'dept', 'org', 'email'].map((k) => [k, box.querySelector(`#${idPrefix}-${k}`).value.trim()]));
  return { box, read };
}

let samplesOn = false;
async function refresh() {
  const st = await getSettings();
  dirRows = parseRows(st.peopleDirectory).rows;
  samplesOn = !!st.voiceSamples;
  people = await getVoices();
  renderList();
  renderUnnamed().catch(() => {});
}

// Voices in the latest meeting that match nobody: name them in one step.
async function renderUnnamed() {
  // counts first; only the newest meeting with enough voice pieces is read in full
  const newest = (await listMeetingMetas({ counts: ['voiceSegs'] })).find((x) => x.counts.voiceSegs >= 20);
  const m = newest ? await getMeeting(newest.id) : null;
  const groups = m ? unnamedGroups(m, people) : [];
  $('unnamedCard').hidden = !groups.length;
  if (m) $('unnamedSub').textContent = `${m.title || 'Your latest meeting'}${m.startedAt ? ` · ${fmtDate(m.startedAt)}` : ''}. Name a voice once and it is recognised next time.`;
  $('unnamedList').replaceChildren(
    ...groups.map((g, i) => {
      const label = el('label', { className: 'sr-only', htmlFor: `unnamedName${i}`, textContent: `Name for Voice ${i + 1}` });
      const input = el('input', { id: `unnamedName${i}`, placeholder: 'Who is this?', maxLength: 60, autocomplete: 'off' });
      const save = el('button', { type: 'button', className: 'btn primary', textContent: 'Name this voice' });
      const det = detailInputs(`un${i}`);
      const doSave = async () => {
        try {
          const typed = input.value.trim().replace(/\s+/g, ' ');
          const same = people.find((x) => x.name.toLowerCase() === typed.toLowerCase());
          if (same) {
            const ask = await modal({ text: `${same.name} already has a voice. Is this the same person? Their voices will be joined.`, buttons: [{ label: 'No, keep it separate', value: 'no' }, { label: `Add to ${same.name}`, value: 'merge', primary: true }] });
            if (ask?.value !== 'merge') return;
            people = addRecording(people, same.id, { lang: 'free', print: { centroid: g.centroid, windows: g.windows, speechSec: g.seconds } });
            await saveVoices(people);
            getSample(key).then((b) => b && hasSample(same.id).then((has) => !has && putSample(same.id, b))).catch(() => {});
            renderList();
            renderUnnamed();
            return;
          }
          people = upsertPerson(people, { name: input.value, lang: 'free', print: { centroid: g.centroid, windows: g.windows, speechSec: g.seconds } });
          await saveVoices(people);
          await saveDirectory({ name: input.value, ...det.read() });
          // the named voice keeps its clip, so "Play sample" works in the list
          const named = people.find((x) => x.name.toLowerCase() === input.value.trim().replace(/\s+/g, ' ').toLowerCase());
          getSample(key).then((b) => b && named && putSample(named.id, b)).catch(() => {});
          renderList();
          renderUnnamed();
        } catch (e) {
          tell(e.message);
        }
      };
      save.onclick = doSave;
      input.onkeydown = (e) => e.key === 'Enter' && doSave();
      // a short clip of this voice, kept after the meeting so you can hear who it is
      const key = unnamedKey(m.id, g.at[0]);
      const play = el('button', { type: 'button', className: 'btn sm', hidden: true }, el('span', { className: 'tri' }), 'Play');
      play.setAttribute('aria-label', `Play a clip of Voice ${i + 1}`);
      hasSample(key).then((yes) => (play.hidden = !yes)).catch(() => {});
      play.onclick = async () => {
        try {
          stopPlaying();
          const blob = await getSample(key);
          if (!blob) return (play.hidden = true);
          playingUrl = URL.createObjectURL(blob);
          playing = new Audio(playingUrl);
          playing.onended = stopPlaying;
          await playing.play();
        } catch {
          stopPlaying();
        }
      };
      return el(
        'li',
        {},
        el('div', { className: 'ut' }, el('strong', { textContent: `Voice ${i + 1}` }), el('span', { className: 'hint', textContent: `spoke ${g.seconds} s` })),
        el('p', { className: 'hint', textContent: `For example at ${g.at.map(fmtTime).join(', ')}` }),
        el('div', { className: 'name-row' }, play, label, input, save),
        det.box
      );
    })
  );
}

async function rename(p) {
  const r = await modal({ text: `New name for ${p.name}`, input: { value: isAnon(p) ? '' : p.name, placeholder: 'Their name', maxLength: 60 }, buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Rename', value: 'ok', primary: true }] });
  if (!r || r.value !== 'ok') return;
  try {
    const clean = r.input.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean) throw new Error('A name cannot be empty.');
    const taken = people.find((x) => x.id !== p.id && x.name.toLowerCase() === clean.toLowerCase());
    if (taken) {
      // the same person under two voices: offer to join them instead of refusing
      const ask = await modal({ text: `${taken.name} already has a voice. Is this the same person? Merging joins the two, and the result is called ${taken.name}.`, buttons: [{ label: 'No, keep both', value: 'no' }, { label: `Merge into ${taken.name}`, value: 'merge', primary: true }] });
      if (ask?.value === 'merge') await mergeVoices(p, taken.id, () => renderUnnamed().catch(() => {}));
      return;
    }
    // naming a learned voice confirms it: it is used from now on, including for meetings already recorded
    people = people.map((x) => (x.id === p.id ? { ...x, name: clean, ...(x.auto ? { confirmed: true } : {}) } : x));
    await saveVoices(people);
    if (!isAnon(p)) await saveDirectory({ from: p.name, to: clean }, 'dir-rename');
    await saveDirectory({ name: clean });
    renderList();
    const st = await getSettings();
    if (!st.voiceOn) {
      const on = await modal({ text: `${clean} is saved. Naming speakers by voice is switched off, so transcripts and minutes will not use the name yet. Turn it on?`, buttons: [{ label: 'Not now', value: 'no' }, { label: 'Turn on', value: 'yes', primary: true }] });
      if (on?.value === 'yes') await setSetting({ voiceOn: true });
    }
  } catch (e) {
    tell(e.message);
  }
}

async function remove(p) {
  const buttons = [{ label: 'Cancel', value: 'no' }, { label: 'Delete', value: 'del', danger: true }];
  if (p.auto) buttons.push({ label: 'Delete and never learn it again', value: 'block', danger: true });
  const r = await modal({ text: `Delete the voice of ${p.name}? Their fingerprint is removed from this browser.${p.auto ? '\n\nThis voice was learned from your meetings, so Debrief may learn it again after another meeting unless you choose "never learn it again".' : ''}`, buttons });
  if (!r || r.value === 'no') return;
  try {
    if (r.value === 'block') {
      await saveBlockedVoices([...(await getBlockedVoices()), blockEntry(p)]);
      renderBlocked();
    }
    people = people.filter((x) => x.id !== p.id);
    await saveVoices(people);
    deleteSample(p.id).catch(() => {});
    renderList();
  } catch (e) {
    tell(`Could not delete: ${e.message}`);
  }
}

// Two learned voices that are really one person (for example a laptop and a headset): fold one into the other.
async function mergeVoices(p, intoId, after) {
  try {
    people = mergePeople(people, p.id, intoId);
    await saveVoices(people);
    // the clip moves to the voice it was merged into when that one has none
    const mine = await getSample(p.id).catch(() => null);
    if (mine && !(await hasSample(intoId).catch(() => true))) await putSample(intoId, mine).catch(() => {});
    deleteSample(p.id).catch(() => {});
    renderList();
    after?.();
  } catch (e) {
    tell(e.message);
  }
}

async function mergeInto(p) {
  const others = people.filter((x) => x.id !== p.id);
  const r = await modal({ text: `Merge ${p.name} into which voice? The result keeps that voice's name.`, select: others.map((x) => ({ value: x.id, label: x.name })), buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Merge', value: 'ok', primary: true }] });
  if (!r || r.value !== 'ok') return;
  await mergeVoices(p, r.select);
}

async function renderBlocked() {
  const blocked = await getBlockedVoices();
  $('voiceBlockedRow').hidden = !blocked.length;
  $('voiceBlockedMsg').textContent = `${blocked.length} learned voice${blocked.length === 1 ? ' is' : 's are'} set never to be learned again.`;
}

function resetRecording() {
  stopCapture(true);
  pcm = null;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = '';
  $('enrolRec').textContent = 'Record';
  $('enrolLevel').style.width = '0';
  $('enrolTime').textContent = '';
  syncEnrol();
}

// Back to a blank "Add a person" form.
function blankForm() {
  mode = { kind: 'new', id: null };
  resetRecording();
  $('enrolName').value = '';
  for (const id of ['enrolTitleW', 'enrolDesig', 'enrolDept', 'enrolOrg', 'enrolEmail']) if ($(id)) $(id).value = '';
  $('enrolName').disabled = false;
  $('enrolTitle').textContent = 'Add a person';
}

function begin(m, person) {
  resetRecording();
  mode = m;
  $('enrolTitle').textContent = m.kind === 'new' ? 'Add a person' : m.kind === 'rerecord' ? `Re-record ${person.name}` : `Add another recording for ${person.name}`;
  $('enrolName').value = person ? person.name : '';
  $('enrolName').disabled = !!person;
  setLang(m.kind === 'add' ? ORDER.find((l) => !(person.langs || [person.lang || 'en']).includes(l)) || 'free' : lang);
  setMsg(m.kind === 'add' ? 'Record in another language this person uses in meetings: it makes the voice recognisable in each.' : READY_MSG, m.kind === 'add' ? 'info' : '');
  (person ? $('enrolRec') : $('enrolName')).scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
  (person ? $('enrolRec') : $('enrolName')).focus({ preventScroll: true });
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function setLang(l) {
  lang = l;
  $('enrolPrompt').textContent = PROMPTS[l];
  $('enrolPrompt').lang = l === 'free' ? 'en' : l;
  document.querySelectorAll('#enrolLang button').forEach((b) => {
    const on = b.dataset.lang === l;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

// ---- recording ----
let starting = false; // a second press while the microphone is still opening must not open another
async function startCapture() {
  if (rec || starting) return;
  starting = true;
  let stream = null;
  let ctx = null;
  try {
    setMsg('');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    ctx = new AudioContext({ sampleRate: SR });
    await ctx.audioWorklet.addModule('worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'pcm-tap', { channelCount: 1, channelCountMode: 'explicit' });
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(node).connect(mute).connect(ctx.destination);
    const r = { ctx, stream, node, blocks: [], started: Date.now(), timer: 0, peak: 0 };
    node.port.onmessage = (e) => {
      const b = e.data;
      r.blocks.push(b);
      let s = 0;
      for (let i = 0; i < b.length; i++) s += b[i] * b[i];
      const rms = Math.sqrt(s / b.length);
      r.peak = Math.max(r.peak, rms);
      // roughly -50 dB (silence) .. -10 dB (loud talking) across the meter
      const db = 20 * Math.log10(rms + 1e-9);
      $('enrolLevel').style.width = `${Math.max(0, Math.min(100, ((db + 50) / 40) * 100))}%`;
    };
    r.timer = setInterval(() => {
      const sec = (Date.now() - r.started) / 1000;
      setText($('enrolTime'), `${clock(sec)}${sec < ENROL.targetSec ? '' : ' ✓'}`);
      if (sec >= MAX_SEC) finishCapture();
    }, 250);
    rec = r;
    syncEnrol();
  } catch (e) {
    // the microphone must not stay open when something went wrong on the way (the worklet did not load, ...)
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    throw e;
  } finally {
    starting = false;
  }
}

function stopCapture(discard) {
  if (!rec) return null;
  const r = rec;
  rec = null;
  clearInterval(r.timer);
  r.stream.getTracks().forEach((t) => t.stop());
  r.ctx.close().catch(() => {});
  if (discard) return null;
  const len = r.blocks.reduce((a, b) => a + b.length, 0);
  const out = new Float32Array(len);
  let o = 0;
  for (const b of r.blocks) {
    out.set(b, o);
    o += b.length;
  }
  return { pcm: out, peak: r.peak };
}

function finishCapture() {
  const got = stopCapture(false);
  $('enrolRec').textContent = 'Record again';
  $('enrolLevel').style.width = '0';
  syncEnrol();
  if (!got || got.pcm.length < SR * 3) {
    setMsg('That was too short. Press Record and read the text above.', 'warn');
    return;
  }
  if (got.peak < 0.005) {
    setMsg('Almost nothing was picked up. Check that the right microphone is selected in Chrome, then record again.', 'bad');
    return;
  }
  pcm = got.pcm;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(new Blob([encodeWav(pcm, SR)], { type: 'audio/wav' }));
  $('enrolTime').textContent = clock(pcm.length / SR);
  syncEnrol();
  setMsg('Play it back to check it is clear, then save. Nothing is stored until you press Save voice.', 'ok');
}

async function save() {
  if (!pcm) return;
  const name = $('enrolName').value;
  try {
    if (mode.kind === 'new') upsertPerson(people, { name, lang, print: { centroid: '', windows: [], speechSec: 0 } }); // validate the name before the slow part
    saving = true;
    syncEnrol();
    setMsg('Working out the voice fingerprint… (the first time this loads the speaker model)', 'info');
    const c = getClient();
    c.ready.catch(() => client === c && closeClient()); // did not load: the next try starts a new one
    await Promise.race([c.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('The speaker model did not load. Reload this page and try again.')), 60000))]);
    const print = await buildPrint(pcm, (p) => c.embed(p));
    if (!print.ok) {
      setMsg(print.reason, 'warn');
      return;
    }
    const keep = !!(await getSettings()).voiceSamples;
    let newId = mode.id;
    if (mode.kind === 'new') {
      people = upsertPerson(people, { name, lang, print });
      newId = people[people.length - 1].id;
    } else if (mode.kind === 'rerecord') people = upsertPerson(people, { id: mode.id, name, lang, print });
    else people = addRecording(people, mode.id, { lang, print });
    await saveVoices(people);
    // a short clip of the speech, so the voice can be played back here later (only while "Keep short samples" is on)
    let clipOk = false;
    if (keep && newId && (mode.kind !== 'add' || !(await hasSample(newId)))) {
      const best = speechPieces(pcm).sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0)).map((x) => x.pcm);
      clipOk = await putSample(newId, makeClip(best.length ? best : [pcm])).then(() => true, () => false);
    }
    await saveDirectory({ name, title: $('enrolTitleW').value, desig: $('enrolDesig').value, dept: $('enrolDept').value, org: $('enrolOrg').value, email: $('enrolEmail').value });
    const done = `Saved ${name.trim()}: ${print.pieces} pieces of speech, ${print.speechSec.toFixed(0)} s. ${clipOk ? 'The fingerprint and a short audio clip you can play were stored.' : 'Only the fingerprint was stored.'}${print.warn ? ` ${print.warn}` : ''}`;
    blankForm();
    setMsg(done, 'ok');
    renderList();
  } catch (e) {
    setMsg(e.message, 'bad');
  } finally {
    saving = false;
    syncEnrol();
  }
}

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function importFile(file) {
  const out = $('voiceShareMsg');
  try {
    if (file.size > 2e6) throw new Error('That file is too large to be a voices file.');
    const { people: incoming, problems } = parseImport(await file.text());
    if (!incoming.length) {
      out.textContent = problems[0] || 'Nothing to import.';
      return;
    }
    const clash = incoming.filter((p) => people.some((x) => x.name.toLowerCase() === p.name.toLowerCase())).map((p) => p.name);
    const ans = clash.length ? await modal({ text: `${clash.join(', ')} ${clash.length === 1 ? 'is' : 'are'} already enrolled here. Replace with the imported voice?`, buttons: [{ label: 'Keep mine', value: 'keep' }, { label: 'Replace', value: 'replace', primary: true }] }) : null;
    const replace = ans?.value === 'replace';
    const r = mergeImport(people, incoming, { replace });
    people = r.list;
    await saveVoices(people);
    renderList();
    out.textContent = `Imported ${r.added.length} new${r.replaced.length ? `, replaced ${r.replaced.length}` : ''}${r.skipped.length ? `, kept your existing ${r.skipped.join(', ')}` : ''}.${problems.length ? ` ${problems.join(' ')}` : ''} Imported voices are only as good as the original recording: check them on a real meeting.`;
  } catch (e) {
    out.textContent = e.message;
  }
}

// ---- the speaker model: bundled in the full build (one quiet line), otherwise a download from the address you give ----
const BUNDLED = () => chrome.runtime.getURL('models/wespeaker_resnet34_lm.onnx');
const mb = (n) => `${Math.round((n || 0) / 1048576)} MB`;
async function renderModel() {
  const typed = $('voiceModelUrl').value.trim();
  const st = await modelStatus({ bundledUrl: BUNDLED(), downloadUrl: typed || undefined });
  $('modelState').textContent = st.bundled ? 'Speaker model: included with this install' : st.cached ? `Speaker model: downloaded (${mb(st.bytes)})` : 'Speaker model: not installed';
  $('modelDl').hidden = st.bundled;
  $('modelRemove').hidden = st.bundled || !st.cached;
  $('modelGet').textContent = st.cached ? 'Download again' : 'Download';
}
const modelMsg = (t, kind = '') => {
  $('modelMsg').textContent = t;
  $('modelMsg').className = `status${kind ? ` ${kind}` : ''}`;
};
function initModel() {
  getSettings().then((s) => (modelUrl = s.voiceModelUrl || '')).catch(() => {});
  chrome.storage.onChanged.addListener((c) => {
    if (c.settings) {
      const next = c.settings.newValue?.voiceModelUrl || '';
      if (next === modelUrl) return;
      modelUrl = next;
      closeClient(); // the next voice test uses the new address
    }
  });
  $('voiceModelUrl').addEventListener('change', renderModel);
  $('modelGet').onclick = async () => {
    const url = $('voiceModelUrl').value.trim();
    if (!/^https:\/\//i.test(url)) return modelMsg('Type an https:// address first.', 'bad');
    let origin;
    try {
      origin = `${new URL(url).origin}/*`;
    } catch {
      return modelMsg('That address is not valid.', 'bad');
    }
    const asked = chrome.permissions.request({ origins: [origin] }).catch(() => false); // needs this click
    $('modelGet').disabled = true;
    $('modelMeter').hidden = false;
    $('modelBar').style.width = '0%';
    modelMsg('Starting…');
    onModelProgress = (got, total) => {
      const pct = total ? Math.min(100, Math.round((got / total) * 100)) : 0;
      $('modelBar').style.width = `${pct}%`;
      modelMsg(`Downloading… ${mb(got)} of ${mb(total || MODEL_BYTES)}`);
    };
    try {
      if (!(await asked)) throw new Error('Debrief was not given permission for this address.');
      await resolveModel({ bundledUrl: BUNDLED(), downloadUrl: url, expectedSha256: MODEL_SHA256, onProgress: onModelProgress });
      modelMsg('Downloaded and checked.', 'ok');
    } catch (e) {
      modelMsg(e.message, 'bad');
    } finally {
      onModelProgress = () => {};
      $('modelGet').disabled = false;
      $('modelMeter').hidden = true;
      renderModel();
    }
  };
  $('modelRemove').onclick = async () => {
    await removeModel();
    modelMsg('Removed.');
    closeClient();
    renderModel();
  };
  renderModel();
}

export async function initVoices() {
  initModel();
  await refresh();
  setLang('en');
  const langBtns = [...document.querySelectorAll('#enrolLang button')];
  langBtns.forEach((b, i) => {
    b.onclick = () => setLang(b.dataset.lang);
    b.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const next = langBtns[(i + d + langBtns.length) % langBtns.length];
      setLang(next.dataset.lang);
      next.focus();
    });
  });
  // the "More" menus close on an outside click
  document.addEventListener('click', (e) => {
    if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.more.contains(e.target)) closeMenu(false);
  });
  $('enrolJump').onclick = () => {
    $('enrol').scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
    $('enrolName').focus({ preventScroll: true });
  };
  setMsg(READY_MSG);
  syncEnrol();
  $('enrolRec').onclick = async () => {
    try {
      if (pcm) pcm = null;
      syncEnrol();
      if (mode.kind === 'new' && !$('enrolName').value.trim()) {
        setMsg('Type the person’s name first.', 'bad');
        $('enrolName').focus();
        return;
      }
      await startCapture();
      $('enrolStop').focus();
      setMsg('Listening… keep going until about 20 seconds.', 'info');
    } catch (e) {
      setMsg(e.name === 'NotAllowedError' ? 'The microphone is blocked. Use “Allow microphone” on the Recording page, then try again.' : e.name === 'NotFoundError' ? 'No microphone is available. Press “Allow microphone” on the Recording page, or plug one in.' : `Could not start the microphone: ${e.message}`, 'bad');
    }
  };
  $('enrolStop').onclick = () => {
    finishCapture();
    $('enrolPlay').disabled ? $('enrolRec').focus() : $('enrolPlay').focus();
  };
  $('enrolPlay').onclick = () => audioUrl && new Audio(audioUrl).play();
  $('enrolSave').onclick = save;
  $('enrolCancel').onclick = () => {
    blankForm();
    setMsg(READY_MSG);
  };
  $('voiceExport').onclick = () => (people.length ? download(exportVoices(people), 'debrief-voices.json') : ($('voiceShareMsg').textContent = 'Nobody is enrolled yet.'));
  $('voiceImport').onclick = () => $('voiceImportFile').click();
  $('voiceImportFile').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importFile(f);
  };
  renderBlocked();
  $('voiceAllowAgain').onclick = async () => {
    await saveBlockedVoices([]);
    renderBlocked();
  };
  $('voiceForget').onclick = async () => {
    const ok = await modal({ text: 'Forget all voices? This deletes every enrolled fingerprint and the voice fingerprints saved with past meetings. It cannot be undone.', buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Forget all voices', value: 'yes', danger: true }] });
    if (ok?.value !== 'yes') return;
    // the button is on the Backup and reset page, so the answer is said there too
    const done = (text, cls) => { $('voiceForgetMsg').textContent = text; $('voiceForgetMsg').className = `status ${cls}`; };
    let n;
    try {
      n = await forgetAllVoices();
    } catch (e) {
      return done(`Could not forget the voices: ${e.message}`, 'bad');
    }
    people = [];
    renderList();
    closeClient();
    renderBlocked(); // that list is cleared too
    const said = `All voices forgotten${n ? ` (and fingerprints removed from ${n} saved meeting${n === 1 ? '' : 's'})` : ''}.`;
    setMsg(said, 'ok');
    done(said, 'ok');
  };
  chrome.storage.onChanged.addListener((c) => {
    if (c.voices) refresh();
  });
  window.addEventListener('pagehide', () => {
    stopCapture(true);
    closeClient();
  });
}
