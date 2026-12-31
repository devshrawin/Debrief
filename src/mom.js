import { setText } from './dom.js';
import './topnav.js';
import { renderMd, decorateMinutes as decorateMd } from './md.js';
import { cleanTranscript, makeDeduper, isLegacyCapture } from './sttclean.js';
import { renderMinutesHtml, isTemplateMd, setOrg, parseDirectory } from './orgtemplate.js';
import { mountAsk } from './askui.js';
import { fmtDay, fmtClock } from './datefmt.js';
import { mountEditor } from './mdedit.js';
import { modal } from './modal.js';
import { recordingMp3 } from './mp3.js';
import { keptInfo } from './audiokeep.js';
import { stripReview } from './actions.js';
import { getSettings, setSetting, getVoices, saveVoices, llmReady, getEmailNames, getMeeting, getMeetingMeta, saveMeeting, patchMeeting as patchStored, deleteMeetingAndStop, fmtTime, normalizeFormat, getState } from './store.js';
import { createJobRunner, labeledLinesFor, nameCtxFor, wantTranscript as wantT, ensureInvited as ensureInvitedFor, rememberEmailNames as rememberNamesFor, ensureAttendees as ensureAttendeesFor, retryPendingAudio, emailMinutes, shareMinutes, shareFailureText, transcriptGaps, shareWarning, setActionDone } from './jobs.js';
import { ACTIVE, isActive, STALE_MS } from './jobstate.js';
import { parseDictionary, applyDictionary, suggestNames, learnAlias, replaceWord, replaceInItems, learnFromMeeting, mergeLearned } from './dictionary.js';
import { matchPeople, setEmailNames, personLabel } from './attendance.js';
import { lineNameOf, usedNames, setLineName } from './linenames.js';
import { isAnon, mergePeople } from './voice/learn.js';
import { getSample, hasSample, putSample, deleteSample } from './voice/samples.js';
import { modelLabel } from './llm.js';
import { listPending } from './audiostore.js';
import { formatTranscript } from './prompt.js';
import { normalizeTypes, pickType } from './meetingtypes.js';
import { gapLabel, gapMinutes } from './coverage.js';
import { wordDocHtml, parseAddresses, recipientsFor, inviteeEmails } from './mailer.js';
import { initExtras, afterMinutes, decorateRow, transcriptRendered, paintScreenRow, paintKeepHint, paintCarried, extraWarnings, transcriptFile, exportJson } from './momextras.js';
import { withScreenRows } from './actionslogic.js';
import { radioKeys } from './radiokeys.js';

const $ = (id) => document.getElementById(id);
// the meeting's start is the year-less due dates' reference ("5 Dec" on a meeting held in Nov 2025 is 5 Dec 2025)
const decorateMinutes = (root) => decorateMd(root, meeting?.startedAt);
const id = new URLSearchParams(location.search).get('id');
let meeting = null;
let settings = null;
let jobBusy = false; // a job is writing or emailing the minutes right now (here or in the background)
let genFail = ''; // why the last attempt to write the minutes failed, shown in the red box

// Names the user told us are in the meeting, plus the dictionary, as one context for every prompt and view.
const attendeeList = () => (meeting?.attendees || []).filter(Boolean);
// Voice-labelled lines of the remote speech, or null (shared with the background job, cached while nothing changes).
const labelCache = new Map(); // key -> lines (one entry per mode and state)
const labeledLines = (forDisplay = false) => labeledLinesFor(meeting, settings, forDisplay, labelCache);
const nameCtx = () => nameCtxFor(meeting, settings, labelCache);
const parseAttendees = (text) => text.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

function renderMom() {
  applyOrg();
  // Minutes in the organisation template show as the A4 document (and print as such); anything else as markdown.
  $('mom').innerHTML = meeting.mom ? renderMinutesHtml(meeting.mom, renderMd) : '<p class="muted">No minutes yet.</p>';
  tidyTables($('mom'));
  if (meeting.mom && !isTemplateMd(meeting.mom)) decorateMinutes($('mom'));
  if (meeting.mom) afterMinutes($('mom')); // play buttons on [mm:ss], tick boxes on the action table (screen only)
  $('mom').classList.remove('streaming');
  paintGen();
  syncState();
  syncExports();
  if (meeting) paintFormat();
}

// Without minutes, writing them is the main step; with minutes, sending them is.
function paintGen() {
  $('gen').textContent = meeting.mom ? 'Rewrite minutes' : 'Write minutes';
  $('gen').classList.toggle('primary', !meeting.mom);
  $('shareOpen').classList.toggle('primary', !!meeting.mom);
}

// Copy, .md, Word, Print, Edit and Email me work on minutes that exist and are not being rewritten right now.
const hasMom = () => !!meeting?.mom?.trim();
const exportsOff = () => !hasMom() || jobBusy;
function syncExports() {
  const off = exportsOff();
  for (const b of ['copy', 'dlMd', 'dlDoc', 'print', 'edit', 'mail', 'shareSend']) {
    const btn = $(b);
    if (!btn) continue;
    if (btn.dataset.title === undefined) btn.dataset.title = btn.title || '';
    btn.disabled = off;
    btn.title = off ? (jobBusy ? 'Available when the minutes are written.' : 'Available once the minutes are written.') : btn.dataset.title;
  }
}

// Shows one of: the minutes, the "no minutes yet" card, the generating skeleton; plus the red failure box.
function syncState() {
  const busy = jobBusy;
  const starting = !$('startCard').classList.contains('hidden'); // the start card has its own Write button
  const empty = !meeting.mom && !busy && !genFail && !starting;
  $('failBox').classList.toggle('hidden', !genFail || busy);
  $('failText').textContent = genFail ? `${genFail}${meeting.segments.length ? ' Your transcript is safe.' : ''}` : '';
  $('emptyBox').classList.toggle('hidden', !empty);
  $('mom').hidden = !meeting.mom && !busy;
  syncExports();
  $('emptyText').textContent = !meeting.segments.length ? 'No speech was transcribed, so there is nothing to summarise yet.' : !meeting.endedAt ? 'This meeting is still being recorded. The minutes are written when it ends.' : 'The transcript is ready. Press Write minutes when you are ready.';
}

function showSkeleton() {
  $('mom').innerHTML = '<div class="skel" aria-hidden="true"><debrief-logo size="72" style="display:block;margin:28px auto 44px"></debrief-logo><div class="busy"><span class="spin"></span><span class="skel-t">Writing the minutes…</span></div><div class="sk h"></div><div class="sk w96"></div><div class="sk w88"></div><div class="sk w92"></div><div class="sk h"></div><div class="sk w70"></div><div class="sk w82"></div></div>';
  mirrorStatus();
  $('mom').hidden = false;
}
// The document card carries the one visible status while it shows the skeleton: the stage the job reports (the toolbar's own is hidden then).
function mirrorStatus() {
  const t = document.querySelector('#mom .skel-t');
  const say = $('genStatus').textContent.trim();
  if (t && say && t.textContent !== say) t.textContent = say;
}
new MutationObserver(mirrorStatus).observe($('genStatus'), { childList: true, characterData: true, subtree: true });

// The title box wraps a long title. Chrome sizes it by itself (field-sizing); this is for a browser that does not.
function fitTitle() {
  const t = $('title');
  if (CSS.supports('field-sizing', 'content')) return;
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight + 2}px`;
}
$('title').addEventListener('input', fitTitle);
addEventListener('resize', fitTitle);

function renderMeta() {
  const dur = meeting.endedAt ? `${Math.max(1, Math.round((meeting.endedAt - meeting.startedAt) / 60000))} min` : 'in progress';
  const bits = [`${fmtDay(meeting.startedAt)}, ${fmtClock(meeting.startedAt)}`, dur];
  if (attendeeList().length) bits.push(attendeeList().join(', '));
  $('meta').replaceChildren(...bits.map((b, i) => Object.assign(document.createElement('span'), { textContent: b, className: i === 2 ? 'who-list' : '' })));
  renderChips();
  if (document.activeElement !== $('title')) $('title').value = meeting.title; // a title being typed stays
  fitTitle();
  document.title = `${meeting.title} · Debrief`;
  paintCarried(meeting, { detach: detachCarry, attach: attachCarry, off: settings?.carryAuto === false && !meeting.carryOn, busy: jobBusy });
}

// The earlier meeting's actions were pulled into these minutes by mistake (wrong series, or just noise): take the section
// out, remember it for this meeting so a rewrite does not bring it back. The earlier meeting is not touched.
async function detachCarry() {
  if (jobBusy) return; // a rewrite in progress would write the section straight back
  if (editing) setEditing(false); // saves what is typed first, so the editor never holds the old text
  // actions this meeting closed on the earlier one (it was the wrong meeting) are opened again there
  const from = meeting.carriedFrom?.id;
  if (from) {
    try {
      const prev = await getMeetingMeta(from, { counts: [] });
      for (const a of prev?.items?.actions || []) if (a.status === 'done' && a.doneBy === id) await setActionDone(from, a.id, false);
    } catch {}
  }
  const mom = stripReview(meeting.mom || '');
  const edited = mom !== (meeting.mom || '') ? { mom, editedAt: Date.now() } : {}; // it differs from what may have been emailed
  await patchMeeting({ carryOff: true, carriedFrom: null, ...edited });
  renderMom();
  renderMeta();
  paintMailButton();
}
async function attachCarry() {
  await patchMeeting({ carryOff: false, carryOn: true });
  renderMeta();
  $('mailStatus').textContent = 'Open actions from the earlier meeting will be reviewed the next time the minutes are written.';
}

// Status chips under the title: emailed, the model that wrote the minutes, speech-to-text, completeness check.
function renderChips() {
  const chip = (text, cls = '') => Object.assign(document.createElement('span'), { className: `chip ${cls}`.trim(), textContent: text });
  const list = [];
  if (meeting.emailedAt) list.push(chip(`Emailed ${new Date(meeting.emailedAt).toLocaleTimeString('en-IN', { timeStyle: 'short' })}`, 'brand'));
  if (meeting.editedAt) list.push(chip('Edited by you', 'brand'));
  if (meeting.room) list.push(chip('In a room', 'brand'));
  if (meeting.mom && meeting.model) list.push(chip(meeting.model));
  if (meeting.stt) list.push(chip(`STT: ${meeting.stt}`));
  if (meeting.mom && meeting.extract) list.push(chip('Checked for completeness', 'ok'));
  $('chips').replaceChildren(...list);
}

// Right after a meeting: the voices Debrief found in it that have no name yet, each with its audio clip (if kept) and
// what it said, so they can be named here and now. Naming confirms the voice for this and every later meeting.
let playing = null;
let playingUrl = '';
// One clip at a time; its address is released when it ends, is paused or replaced, and when the page goes away.
function stopPlaying() {
  const a = playing;
  playing = null;
  if (a) {
    a.onended = a.onpause = null;
    a.pause();
  }
  if (playingUrl) URL.revokeObjectURL(playingUrl);
  playingUrl = '';
}
addEventListener('pagehide', stopPlaying);
// A meeting with fingerprinted speech but no trace of voice learning (it was off when the meeting ended, or it did not
// finish) is learned from now, once, so the voices can still be named. Audio clips exist only if they were kept at the time.
let catchUpTried = false;
async function catchUpVoices() {
  const rep = meeting.voiceLearn;
  if (catchUpTried || !settings.voiceLearn || !meeting.endedAt || (meeting.voiceSegs || []).length < 8 || (rep && !rep.off && !rep.error)) return;
  catchUpTried = true;
  $('nameWhy').textContent = 'Looking for voices in this meeting…';
  $('nameWhy').classList.remove('hidden');
  await chrome.runtime.sendMessage({ target: 'bg', type: 'learn-voices', id }).catch(() => null);
  const latest = await getMeeting(id);
  if (latest) Object.assign(meeting, { voiceLearn: latest.voiceLearn, debug: latest.debug });
  settings = await getSettings();
  labelCache.clear();
  renderTranscript();
}

// Why this meeting has no "Unnamed voice" to play and name.
function whyNoVoices(m, s) {
  if (!s.voiceLearn) return 'No voices to name: "Learn voices on its own" is off, so Debrief did not keep any voices or audio clips from this meeting. Switch it on in Settings → Voices (with "Keep short samples of voices"); it works from the next meeting.';
  const rep = m.voiceLearn;
  if (rep?.error) return `No voices to name: voice learning failed for this meeting (${rep.error}).`;
  if (rep?.off) return 'No voices to name: voice learning was off when this meeting ended, so no audio clips were kept for it. It is on now and will work from the next meeting.';
  if (!rep) return 'No voices to name: voice learning did not run for this meeting (it was switched on after it ended, or the recording stopped early).';
  if (!(m.voiceSegs || []).length) return 'No voices to name: no speech was fingerprinted. Voices come from the audio of the meeting tab, so this happens when only your own microphone was recorded or the model could not start.';
  const skipped = (rep.skipped || []).map((x) => x.why).filter(Boolean);
  if (skipped.length) return `No new voices to name: ${skipped[0]}.`;
  return 'No new voices to name: everyone heard sounded like a voice you already have, or no one spoke clearly for long enough (about 15 seconds each).';
}

async function renderNameBox() {
  const here = (settings.voices || []).filter((v) => v.auto && isAnon(v) && (v.learnedFrom || []).includes(meeting.id));
  $('nameBox').classList.toggle('hidden', !here.length);
  $('spCount').textContent = here.length ? `${here.length} unnamed` : '';
  $('nameBannerText').textContent = here.length === 1 ? 'One voice is unnamed. Name it once and Debrief recognises it in every future meeting.' : `${here.length} voices are unnamed. Name them once and Debrief recognises them in every future meeting.`;
  $('nameBanner').classList.toggle('hidden', !here.length);
  // no voices to name: say why, so "where is the Play button?" has an answer
  const why = here.length || !meeting.endedAt ? '' : whyNoVoices(meeting, settings);
  $('nameWhy').textContent = why;
  $('nameWhy').classList.toggle('hidden', !why);
  if (!here.length) {
    catchUpVoices().catch(() => {});
    return;
  }
  const lines = labeledLines(true) || [];
  const clips = await Promise.all(here.map((v) => hasSample(v.id).catch(() => false)));
  $('nameNote').textContent = clips.some(Boolean)
    ? 'Press Play, type who it is, and save. Then press Rewrite minutes so the minutes use the names.'
    : settings.voiceSamples
      ? 'No audio clip was kept for these voices. Read what each one said below and type who it is. Then press Rewrite minutes.'
      : 'No audio clips are kept: switch on "Keep short samples of voices" in Settings → Voices before the next meeting to get a Play button. Meanwhile read what each voice said and type who it is.';
  // the list is rebuilt on every change (a name saved, a setting): what is half typed in the other boxes is carried over
  const drafts = new Map([...$('nameList').querySelectorAll('input')].map((x) => [x.dataset.voice, { value: x.value, focused: x === document.activeElement, from: x.selectionStart, to: x.selectionEnd }]));
  let refocus = null;
  $('nameList').replaceChildren(
    ...here.map((v, i) => {
      const row = document.createElement('div');
      row.className = 'namerow';
      const who = Object.assign(document.createElement('span'), { className: 'who', textContent: v.name });
      const input = Object.assign(document.createElement('input'), { placeholder: 'Who is this?', maxLength: 60 });
      input.setAttribute('aria-label', `Name for ${v.name}`);
      input.dataset.voice = v.id;
      const draft = drafts.get(v.id);
      if (draft) input.value = draft.value;
      if (draft?.focused) refocus = { input, draft };
      const play = Object.assign(document.createElement('button'), { type: 'button', className: 'btn sm', textContent: '▶ Play', hidden: !clips[i] });
      play.onclick = async () => {
        try {
          stopPlaying();
          const blob = await getSample(v.id);
          if (!blob) return (play.hidden = true);
          playingUrl = URL.createObjectURL(blob);
          playing = new Audio(playingUrl);
          playing.onended = stopPlaying;
          playing.onpause = stopPlaying;
          await playing.play();
        } catch {}
      };
      const save = Object.assign(document.createElement('button'), { type: 'button', className: 'btn sm tinted', textContent: 'Save name' });
      save.onclick = async () => {
        const clean = input.value.trim().replace(/\s+/g, ' ').slice(0, 60);
        const all = await getVoices();
        if (!clean) return void input.focus();
        const taken = all.find((x) => x.id !== v.id && x.name.toLowerCase() === clean.toLowerCase());
        if (taken) {
          // the same person already has a voice (a second device, a headset): join the two instead of leaving this one unnamed for ever
          const ask = await modal({ text: `${taken.name} already has a voice. Is this the same person? Their two voices will be joined, and ${taken.name} is recognised from both.`, buttons: [{ label: 'No, it is someone else', value: 'no' }, { label: `Yes, join with ${taken.name}`, value: 'merge', primary: true }] });
          if (ask?.value !== 'merge') {
            $('nameNote').textContent = `Pick a different name if this is someone else: ${taken.name} is already used by another voice.`;
            return;
          }
          try {
            await saveVoices(mergePeople(all, v.id, taken.id));
            const mine = await getSample(v.id).catch(() => null);
            if (mine && !(await hasSample(taken.id).catch(() => true))) await putSample(taken.id, mine).catch(() => {});
            deleteSample(v.id).catch(() => {});
          } catch (e) {
            $('nameNote').textContent = e.message;
          }
          return;
        }
        await saveVoices(all.map((x) => (x.id === v.id ? { ...x, name: clean, confirmed: true } : x)));
      };
      // a voice that is not a person to name (a phone, noise, a voice that is not needed) can be removed; before, an unnamed voice with no clip stayed for ever
      const drop = Object.assign(document.createElement('button'), { type: 'button', className: 'btn sm plain', textContent: 'Remove', title: 'This is not a person to name. The voice is deleted from this computer.' });
      drop.setAttribute('aria-label', `Remove ${v.name}`);
      drop.onclick = async () => {
        const ask = await modal({ title: 'Remove this voice?', text: `${v.name} is deleted from this computer, with its audio clip if one was kept. The transcript is not changed. This cannot be undone.`, buttons: [{ label: 'Keep it', value: 'no' }, { label: 'Remove', value: 'yes', danger: true }] });
        if (ask?.value !== 'yes') return;
        try {
          await saveVoices((await getVoices()).filter((x) => x.id !== v.id));
          deleteSample(v.id).catch(() => {});
        } catch (e) {
          $('nameNote').textContent = e.message;
        }
      };
      input.addEventListener('keydown', (e) => e.key === 'Enter' && save.click());
      const said = lines.filter((l) => l.name === v.name).slice(0, 2);
      const excerpt = Object.assign(document.createElement('p'), {
        className: 'said',
        textContent: said.length ? said.map((l) => `[${fmtTime(l.t)}] “${l.text.length > 110 ? `${l.text.slice(0, 107)}…` : l.text}”`).join('   ') : 'Nothing from this voice was long enough to show.',
      });
      row.append(who, input, play, save, drop, excerpt);
      return row;
    })
  );
  if (refocus) {
    refocus.input.focus();
    refocus.input.setSelectionRange(refocus.draft.from, refocus.draft.to);
  }
}

// Should the transcript go with the minutes? Per meeting: what the user chose when the recording stopped (or later), else
// the setting for the email to oneself, and "no" for people it is shared with.
const wantTranscript = (shared) => wantT(meeting, settings, shared);

// ---- the choice offered when the recording stops: format, and whether the transcript goes out ----
const FORMATS = { template: 'Organisation template', standard: 'Debrief standard' };

// The organisation's name, colour and footer line (Settings) for the organisation template, on screen and when printing.
function applyOrg() {
  setOrg(settings);
  let st = document.getElementById('orgPrint');
  if (!st) {
    st = document.head.appendChild(Object.assign(document.createElement('style'), { id: 'orgPrint', media: 'print' }));
  }
  const line = String(settings.orgConfidential || '').trim().replace(/["\\\n]/g, ' ');
  st.textContent = line ? `@page amx { @bottom-center { content: "${line}"; border-top-color: ${settings.orgAccent || '#1F5FBF'}; } @bottom-left { border-top-color: ${settings.orgAccent || '#1F5FBF'}; } @bottom-right { border-top-color: ${settings.orgAccent || '#1F5FBF'}; } }` : '';
}
// Old records and settings hold 'amnex' for the template; it reads as 'template'.
const currentFormat = () => normalizeFormat(meeting.format || settings.minutesFormat || 'template');
// The meeting type chooser: hidden until Settings has a type. 'Automatic' follows the title rules; 'None' turns types off for this meeting.
function paintType() {
  const types = normalizeTypes(settings.meetingTypes);
  const sel = $('typeSel');
  sel.classList.toggle('hidden', !types.length);
  if (!types.length) return;
  const auto = pickType(types, { ...meeting, typeId: null });
  sel.replaceChildren(new Option(`Meeting type: automatic (${auto ? auto.name : 'none matches'})`, 'auto'), new Option('Meeting type: none', 'none'), ...types.map((t) => new Option(`Meeting type: ${t.name}`, t.id)));
  sel.value = meeting.typeId == null ? 'auto' : meeting.typeId === '' ? 'none' : meeting.typeId;
  if (sel.value !== (meeting.typeId == null ? 'auto' : meeting.typeId === '' ? 'none' : meeting.typeId)) sel.value = 'auto';
}
function paintFormat() {
  paintType();
  const f = currentFormat();
  for (const b of $('fmtSwitch').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === f));
  $('fmtText').textContent = FORMATS[f];
  $('mailTranscript').checked = wantTranscript(false);
  $('shareTranscript').checked = wantTranscript(true);
}
// Rewriting replaces minutes that were corrected by hand: every path that rewrites asks first (runGenerate), and the
// format and type switches ask before they change anything, so "keep my edits" leaves the choice as it was.
const willRewrite = () => !!meeting.mom && !jobBusy && llmReady(settings) && meeting.segments.length > 0;
async function confirmRewrite() {
  if (!(meeting.editedAt && meeting.mom)) return true;
  const ok = await modal({ title: 'Rewrite the minutes?', text: 'You edited these minutes by hand. Rewriting replaces your edits with new minutes written from the transcript.', buttons: [{ label: 'Keep my edits', value: 'no' }, { label: 'Rewrite anyway', value: 'yes', danger: true }] });
  return ok?.value === 'yes';
}
async function chooseFormat(v, regenerate) {
  if (v === currentFormat()) return;
  const rewrite = regenerate && willRewrite();
  if (rewrite && !(await confirmRewrite())) return;
  await patchMeeting({ format: v });
  paintFormat();
  if (rewrite) {
    $('genStatus').textContent = `Switching to the ${FORMATS[v]}…`;
    runGenerate({ confirmed: true });
  }
}
for (const b of $('fmtSwitch').querySelectorAll('button')) b.onclick = () => chooseFormat(b.dataset.v, true);
radioKeys($('fmtSwitch'));
$('typeSel').onchange = async (e) => {
  const v = e.target.value;
  const rewrite = willRewrite();
  if (rewrite && !(await confirmRewrite())) return paintType();
  await patchMeeting({ typeId: v === 'auto' ? null : v === 'none' ? '' : v });
  paintType();
  if (rewrite) {
    $('genStatus').textContent = 'Rewriting the minutes for this meeting type…';
    runGenerate({ confirmed: true });
  }
};
// the start card shows the chosen format as text; "change" goes to the one switch
$('fmtChange').onclick = (e) => {
  e.preventDefault();
  showTab($('tabMom'));
  ($('fmtSwitch').querySelector('[aria-checked="true"]') || $('fmtSwitch').querySelector('button')).focus();
};
$('mailTranscript').onchange = async (e) => {
  await patchMeeting({ transcriptMine: e.target.checked });
  paintFormat();
};
$('shareTranscript').onchange = async (e) => {
  await patchMeeting({ transcriptShare: e.target.checked });
  paintFormat();
};

// The runner waits 10 s after the meeting ends and then writes the minutes by itself, so an unattended recording still
// ends with minutes (and the automatic email). This card shows that countdown; touching anything on it holds the job.
const cd = { timer: null };
function showStartCard(job) {
  paintFormat();
  $('startCard').classList.remove('hidden');
  paintAsk();
  syncState();
  clearInterval(cd.timer);
  if (job?.held || !job?.countdownEnd) {
    $('startCount').textContent = job?.held ? 'Press the button when you are ready.' : 'Getting ready…';
    return;
  }
  const tick = () => setText($('startCount'), `Writing automatically in ${Math.max(0, Math.ceil((job.countdownEnd - Date.now()) / 1000))} s`);
  tick();
  cd.timer = setInterval(tick, 500);
}
// What the card says before anything is sent: previous actions are left out unless ticked, and where the text goes.
function paintAsk() {
  $('carryOn').checked = !meeting.carryOff && !!(meeting.carryOn || settings.carryAuto);
  $('lenSel').value = meeting.writeLength || '';
  $('layoutSel').value = (meeting.byPerson ?? !!pickType(settings.meetingTypes, meeting)?.updates) ? 'person' : 'overall';
  const to = settings.emailAuto && settings.emailWebhook && settings.emailTo ? ` They are then emailed to ${settings.emailTo}.` : '';
  $('sendHint').textContent = `Writing the minutes sends the transcript to ${modelLabel(settings)}.${to}`;
}
$('lenSel').onchange = (e) => patchMeeting({ writeLength: e.target.value });
$('layoutSel').onchange = (e) => patchMeeting({ byPerson: e.target.value === 'person' });
$('carryOn').onchange = async (e) => {
  await patchMeeting({ carryOn: e.target.checked, carryOff: false });
  // unticked while Settings says always: say so for this meeting
  if (!e.target.checked && settings.carryAuto) await patchMeeting({ carryOff: true });
};
function hideStartCard() {
  $('startCard').classList.add('hidden');
  syncState();
}
const holdJob = () => {
  clearInterval(cd.timer);
  $('startCount').textContent = 'Press the button when you are ready.';
  chrome.runtime?.sendMessage?.({ target: 'bg', type: 'job-hold', id })?.catch?.(() => {});
  runner.hold(id);
};
$('startCard').addEventListener('pointerdown', holdJob, { once: true });
$('startCard').addEventListener('keydown', holdJob, { once: true });
async function startWriting() {
  clearInterval(cd.timer);
  showTab($('tabMom'));
  hideStartCard();
  await saveNotes();
  await runGenerate();
}
$('startNow').onclick = startWriting;

// A numbering column (#, SR, Sl. No.) is narrow, whatever the table's width, and chips in cells line up with the text.
function tidyTables(root) {
  for (const t of root?.querySelectorAll('table') || []) {
    const h = t.querySelector('th');
    if (h && /^(#|sr\.?( no\.?)?|sl\.?( no\.?)?)$/i.test(h.textContent.trim())) {
      for (const tr of t.rows) {
        const c = tr.cells[0];
        if (c) Object.assign(c.style, { width: '1%', minWidth: '0', whiteSpace: 'nowrap', paddingRight: '1.2rem' });
      }
    }
  }
}

// Where the piece of audio a labelled line came from starts and how long it is (for "Read this part again").
const pieceOf = (l) => {
  const s = meeting.segments.find((x) => Number.isFinite(x.c) && Number.isFinite(x.dur) && l.t >= x.c - 0.15 && l.t < x.c + x.dur && (x.src === 'me') === (l.src === 'me'));
  return s ? { c: s.c, dur: s.dur } : {};
};

function renderTranscript() {
  const ctx = nameCtx();
  const shown = labeledLines(true);
  const dd = makeDeduper();
  // Names the user put on single lines (this meeting only) replace the label; `line` says which line it is, `orig` what it was.
  const named = (line, orig, flag) => {
    const own = lineNameOf(meeting.lineNames, line);
    return { line, orig, own, who: own || orig, flag: own ? '' : flag };
  };
  const rows = shown
    ? shown.map((l) => ({ t: l.t, ...pieceOf(l), src: l.src, ...named(l, l.label, l.source === 'conflict' ? 'conflict' : l.name ? '' : 'unknown'), text: cleanTranscript(l.text, ctx.attendees || [], dd, { thinking: isLegacyCapture(meeting) }).text }))
    : [...meeting.segments].sort((a, b) => a.t - b.t).map((s) => ({ t: s.t, c: s.c, dur: s.dur, src: s.src, ...named(s, s.src === 'me' ? (meeting.room ? 'Room' : settings.myName || 'Me') : 'Others', ''), text: cleanTranscript(s.text, ctx.attendees || [], dd, { thinking: isLegacyCapture(meeting) }).text }));
  // a stretch with no text at all (the speech-to-text returned nothing for it) shows as a note too, so it is never mistaken for silence
  for (const g of transcriptGaps(meeting)) rows.push({ t: g.from, src: 'note', who: 'Gap', gap: g, text: `No transcript for ${gapLabel(g)}. If people spoke here, it was not captured.`, flag: '' });
  // pauses show as notes in their place, so a gap in the transcript is explained
  for (const p of meeting.pauses || []) rows.push({ t: p.from, src: 'note', who: 'Paused', text: `Recording was paused from ${fmtTime(p.from)} to ${p.to != null ? fmtTime(p.to) : 'the end'}. Nothing from this stretch was transcribed or kept.`, flag: '' });
  rows.sort((a, b) => a.t - b.t);
  renderNameBox().catch(() => {});
  const mine = rows.filter((r) => r.own).length;
  const spoken = rows.length;
  const notes = (meeting.screens || []).length ? withScreenRows([], meeting.screens).length : 0; // notes about the shared screen sit in their place, apart from speech
  rows.splice(0, rows.length, ...withScreenRows(rows, meeting.screens));
  $('trInfo').textContent = `${spoken} ${shown ? 'lines, speakers named by voice recognition (a best guess)' : spoken === 1 ? 'segment' : 'segments'}${mine ? `, ${mine} named by you` : ''}${notes ? `, ${notes} note${notes === 1 ? '' : 's'} about the shared screen` : ''}. Click a label to say who it was.`;
  $('trCount').textContent = spoken ? `${spoken} line${spoken === 1 ? '' : 's'}` : '';
  paintKeepHint(settings);
  if (!rows.length) {
    $('transcript').innerHTML = '<p class="tr-empty">No speech was transcribed.</p>';
    transcriptRendered();
    return;
  }
  $('transcript').replaceChildren(
    ...rows.map((r) => {
      const row = document.createElement('div');
      row.className = 'tline';
      row.dataset.t = String(r.t);
      row.innerHTML = `<span class="t"></span><span class="who"></span><span class="text"></span>`;
      row.children[0].textContent = fmtTime(r.t);
      row.children[1].textContent = r.who;
      row.children[1].className = `who ${r.src}${r.flag ? ` ${r.flag}` : shown || r.own ? ' named' : ''}${r.own ? ' own' : ''}`;
      if (r.src === 'screen') {
        paintScreenRow(row, r, meeting.id);
        return row;
      }
      // a line of the other people (or of the room) can be named by hand: click the label
      if (r.line && (r.src !== 'me' || meeting.room)) {
        const chip = row.children[1];
        chip.classList.add('pick');
        chip.setAttribute('role', 'button');
        chip.tabIndex = 0;
        chip.setAttribute('aria-haspopup', 'dialog');
        chip.setAttribute('aria-label', `${r.who}, at ${fmtTime(r.t)}. Press to say who this was.`);
        chip.title = r.own ? `Named by you (was "${r.orig}"). Click to change.` : 'Click to say who this was (for this meeting only).';
        const open = () => openNameMenu(chip, r);
        chip.onclick = open;
        chip.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        };
      }
      row.children[2].textContent = applyDictionary(r.text, ctx.entries, ctx.attendees);
      decorateRow(row, r); // with a kept recording: the time plays the line, a gap can be read again
      return row;
    })
  );
  transcriptRendered();
}

// ---- naming one line by hand (this meeting only) ----
// People the user can pick: names already used on lines of this meeting first, then who was there, who was invited, the people
// directory and the named voices. Nothing here is saved anywhere but on this meeting.
function pickableNames() {
  const out = [];
  const add = (n) => {
    const name = String(n || '').replace(/\s+/g, ' ').trim();
    if (!name || /^(unknown|unnamed|you$|me$|others$|room$|gap$|paused$)/i.test(name) || /@/.test(name)) return;
    if (!out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  };
  usedNames(meeting.lineNames).reverse().forEach(add);
  attendeeList().forEach(add);
  Object.keys(meeting.presence || {}).forEach(add);
  (meeting.invited || []).forEach((p) => add(personLabel(p)));
  parseDirectory(settings.peopleDirectory).forEach((p) => add(p.name));
  (settings.voices || []).filter((v) => !isAnon(v)).forEach((v) => add(v.name));
  add(settings.myName);
  return out.slice(0, 60);
}

const pickChips = () => [...$('transcript').querySelectorAll('.who.pick')];
async function nameLine(line, name, chip) {
  const at = pickChips().indexOf(chip);
  await patchMeeting({ lineNames: setLineName(meeting.lineNames, line, name) });
  renderTranscript();
  if (document.activeElement === document.body) pickChips()[at]?.focus(); // the same line's label, redrawn
  if (meeting.mom && !jobBusy) $('genStatus').textContent = 'Names changed. Press Rewrite minutes to use them.';
}

let nameMenu = null;
function closeNameMenu(refocus = true) {
  if (!nameMenu) return;
  const { el, chip, off } = nameMenu;
  nameMenu = null;
  off();
  el.remove();
  if (refocus && document.contains(chip)) chip.focus();
}
function openNameMenu(chip, r) {
  closeNameMenu(false);
  const el = document.createElement('div');
  el.className = 'namemenu';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Who said this?');
  const title = document.createElement('div');
  title.className = 'nm-title';
  title.textContent = `Who said this? ${fmtTime(r.t)}`;
  const list = document.createElement('div');
  list.className = 'nm-list';
  for (const n of pickableNames()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = n;
    if (n === r.own) b.className = 'cur';
    b.onclick = () => {
      closeNameMenu(false);
      nameLine(r.line, n, chip);
    };
    list.append(b);
  }
  const form = document.createElement('form');
  form.className = 'nm-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 60;
  input.placeholder = 'Someone else: type a name';
  input.setAttribute('aria-label', 'Type a name');
  const ok = document.createElement('button');
  ok.type = 'submit';
  ok.textContent = 'Use';
  form.append(input, ok);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    closeNameMenu(false);
    nameLine(r.line, input.value, chip);
  };
  el.append(title, list, form);
  if (r.own) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'nm-reset';
    reset.textContent = `Back to "${r.orig}"`;
    reset.onclick = () => {
      closeNameMenu(false);
      nameLine(r.line, '', chip);
    };
    el.append(reset);
  }
  // tabbing away closes it; past either end the focus returns to the label (the menu sits at the end of the page)
  el.addEventListener('focusout', (e) => e.relatedTarget && !el.contains(e.relatedTarget) && closeNameMenu(false));
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const stops = [...el.querySelectorAll('button, input')];
    if (document.activeElement !== stops.at(e.shiftKey ? 0 : -1)) return;
    e.preventDefault();
    closeNameMenu();
  });
  document.body.append(el);
  const box = chip.getBoundingClientRect();
  const w = el.offsetWidth;
  el.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - w - 8))}px`;
  const below = box.bottom + 6;
  el.style.top = `${below + el.offsetHeight > window.innerHeight - 8 ? Math.max(8, box.top - el.offsetHeight - 6) : below}px`;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeNameMenu();
    }
  };
  const onDown = (e) => {
    if (!el.contains(e.target) && e.target !== chip) closeNameMenu(false);
  };
  document.addEventListener('keydown', onKey, true);
  // added a tick later so the click that opened the menu does not close it; only if this menu is still the open one (it may have closed in that tick)
  setTimeout(() => {
    if (nameMenu?.el === el) document.addEventListener('mousedown', onDown, true);
  });
  nameMenu = { el, chip, off: () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown, true); } };
  input.focus();
}

function renderErrors() {
  const errs = meeting.errors || [];
  const gaps = transcriptGaps(meeting);
  const more = extraWarnings(meeting);
  $('errors').classList.toggle('hidden', !errs.length && !gaps.length && !more.length);
  const said = [];
  if (errs.length) said.push(`${errs.length} problem${errs.length > 1 ? 's' : ''} during transcription (some audio may be missing). Last: ${errs[errs.length - 1]}`);
  if (gaps.length) said.push(`No transcript for ${gaps.slice(0, 5).map(gapLabel).join(', ')}${gaps.length > 5 ? ` and ${gaps.length - 5} more` : ''} (about ${gapMinutes(gaps)} min). If people spoke then, those parts are missing from the transcript and the minutes.`);
  said.push(...more);
  // one line each: what went wrong with the transcript, then the other tool, then the recording notice
  if (said.length) $('errors').replaceChildren(...said.map((t) => Object.assign(document.createElement('p'), { textContent: t })));
}

// Saves only the fields that changed onto the stored meeting, so another tab's or the recorder's newer
// writes (segments, captions, emailedAt) are never overwritten by this page's older copy. Small fields touch only the
// meeting's META record (src/meetingstore.js), not the transcript.
// Changes are applied one after the other: two quick changes (a checkbox and a format) must not overwrite each other.
let patchChain = Promise.resolve();
function meetingGone() {
  document.querySelector('main').innerHTML = '<p>Meeting not found.</p>';
}
function patchMeeting(fields) {
  const run = patchChain.then(async () => {
    Object.assign(meeting, fields);
    // deleted meanwhile (another tab, the popup): never written back, which would leave a record no list shows
    if (!(await patchStored(id, fields))) meetingGone();
  });
  patchChain = run.catch(() => {});
  return run;
}

// ---- the minutes job: written and emailed by a runner in the background; this page watches it ----
const jobUi = { timer: null, buf: '', queued: false };
const runner = createJobRunner({
  emit: (m) => onJobEvent(m),
  notify: (n) => chrome.notifications?.create(n.id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: n.title, message: n.message }, () => void chrome.runtime.lastError),
});

// Asks the background runner to start (or join) the job; if it cannot be reached, the same code runs here.
// Either way there is one job per meeting: asking again while it runs changes nothing.
async function requestJob(opts) {
  let r = null;
  try {
    r = await chrome.runtime.sendMessage({ target: 'bg', type: 'job-run', id, ...opts });
  } catch {}
  return r?.ok && (r.started || r.running) ? r : runner.run(id, opts);
}

function setBusy(on) {
  jobBusy = on;
  if (on && editing) setEditing(false); // the editor closes (its edits are saved first): minutes written meanwhile must not be overwritten by it
  const ae = document.activeElement;
  $('gen').disabled = on;
  $('reread').disabled = on;
  // the job has already read the format and type: they cannot change under it
  const choosers = [...$('fmtSwitch').querySelectorAll('button'), $('typeSel')];
  const onChooser = choosers.includes(ae);
  for (const c of choosers) {
    if (c.dataset.title === undefined) c.dataset.title = c.title || '';
    c.disabled = on;
    c.title = on ? 'Available when the minutes are written.' : c.dataset.title;
  }
  $('abort').classList.toggle('hidden', !on);
  // a button that disables or hides itself would drop the keyboard focus: it goes to the next control that makes sense
  if (on && (ae === $('gen') || ae === $('reread') || onChooser)) $('abort').focus();
  else if (!on && ae === $('abort')) $('gen').focus();
  $('genStatus').classList.toggle('busy', on);
  if (on) $('genStatus').classList.remove('bad');
  syncState();
}

function paintStream() {
  if (!jobUi.buf.trim()) return; // nothing to show yet (the structured read streams no text): the writing skeleton stays until the minutes arrive
  $('mom').innerHTML = renderMd(jobUi.buf);
  decorateMinutes($('mom'));
  $('mom').classList.add('streaming');
  $('mom').hidden = false;
}

// The background runner reports its progress as runtime messages; this page just listens.
chrome.runtime.onMessage.addListener((msg, sender) => {
  // a meeting page's script can also send runtime messages: only Debrief's own pages and its background count
  if (sender?.tab && !String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return;
  if (msg?.type === 'job-progress') onJobEvent(msg);
});

function onJobEvent(msg) {
  if (!msg || msg.id !== id || !meeting) return;
  if (msg.status) {
    $('genStatus').textContent = msg.status;
    if (!msg.keep) jobUi.buf = '';
  }
  if (typeof msg.text === 'string') {
    jobUi.buf = msg.text;
    if (!jobUi.queued) {
      jobUi.queued = true;
      requestAnimationFrame(() => {
        jobUi.queued = false;
        if (jobBusy) paintStream();
      });
    }
  }
  if (msg.job) applyJob(msg.job);
  // a held job ends, but its start card stays for the person to press
  if (msg.finished && !(msg.job?.state === 'queued' && msg.job.held)) finishJob();
}

const JOB_STATUS = { 'transcribing-retry': 'Transcribing the audio that failed during the meeting…', emailing: 'Emailing the minutes…' };
function applyJob(job) {
  meeting.job = job;
  if (job.state === 'queued') {
    setBusy(false);
    showStartCard(job);
    if (!job.countdownEnd && !job.held) $('genStatus').textContent = ''; // the card below says "Getting ready…" itself: one status at a time
    return;
  }
  if (ACTIVE.includes(job.state)) {
    const first = !jobBusy;
    hideStartCard();
    clearInterval(cd.timer);
    setBusy(true);
    if (JOB_STATUS[job.state]) $('genStatus').textContent = JOB_STATUS[job.state];
    else if (job.status) $('genStatus').textContent = job.status;
    else if (first) $('genStatus').textContent = `Writing with ${modelLabel(settings)}…`;
    if (first && !jobUi.buf) showSkeleton();
  }
}

// The job ended (done or failed): take the saved result from storage and show it.
async function finishJob() {
  clearInterval(jobUi.timer);
  jobUi.timer = null;
  const latest = await getMeeting(id);
  if (latest) {
    for (const k of Object.keys(meeting)) if (!(k in latest)) delete meeting[k];
    Object.assign(meeting, latest);
  }
  if (editing) setEditing(false); // an editor that is still open holds older text than these minutes: it closes without writing over them
  const job = meeting.job || {};
  jobUi.buf = '';
  const emailProblem = job.state === 'failed' && meeting.mom && /^(Email|The email)/.test(job.error || '');
  genFail = job.state === 'failed' && !job.aborted && !emailProblem ? job.error || 'The minutes could not be written.' : '';
  setBusy(false);
  hideStartCard();
  clearInterval(cd.timer);
  $('attendees').value = (meeting.attendees || []).join('\n');
  renderMom();
  renderMeta(); // the duration in the header, and the chips
  renderTranscript();
  paintHeld(true); // what the job could not share is said on a page that was open all along, too
  $('genStatus').classList.remove('busy');
  $('genStatus').classList.toggle('bad', job.state === 'failed' && !job.aborted);
  if (job.state === 'failed') $('genStatus').textContent = job.aborted ? 'Stopped.' : `Failed: ${job.error}`;
  else if (job.state === 'done') {
    const stats = job.stats || {};
    $('genStatus').textContent = `Done · ${meeting.model}${stats.fellBack === 'classic' ? ' · the structured read was not usable, so the minutes were written the classic way' : stats.fellBack ? ' · the reply did not fit the organisation template, so standard minutes were written' : ''}${stats.calls > 1 ? ` · ${stats.items} items ${stats.reused ? 'reused from the earlier read of this transcript (use More → Rewrite from a fresh read to read it again)' : 'found'}, ${stats.missed} added by the check` : ''}`;
  }
  if (emailProblem) $('mailStatus').textContent = job.error;
  else if (meeting.emailedAt) {
    $('mailStatus').textContent = `Emailed to ${meeting.emailedTo || 'you'} ✓`;
    paintMailButton();
  }
  $('reread').classList.toggle('hidden', !meeting.extract);
  paintGen();
  renderPending(await listPending(id).catch(() => [])); // audio the job could not transcribe can be retried from here
}

// Keeps an eye on a job that runs elsewhere: shows its stage, notices when it ends, and takes over here if its runner died.
function watchJob() {
  if (jobUi.timer) return;
  jobUi.timer = setInterval(async () => {
    const m = await getMeetingMeta(id, { counts: [] }).catch(() => null); // the job state only: no transcript every 1.5 s
    if (!m) return;
    if (isActive(m)) {
      // a held job has no heartbeat and waits for the person: it is never taken over
      if (!m.job.held && Date.now() - (m.job.beat || 0) > STALE_MS) runner.run(id, { resume: true });
      else if (m.job.state !== meeting.job?.state || m.job.countdownEnd !== meeting.job?.countdownEnd || m.job.status !== meeting.job?.status) applyJob(m.job);
      // "Writing with …", put there by the press, must not stay over the stage a running job is already in
      else if (m.job.state === 'transcribing-retry' && $('genStatus').textContent !== JOB_STATUS[m.job.state]) applyJob(m.job);
    } else if (meeting.job?.state !== m.job?.state || jobBusy) finishJob();
  }, 1500);
}

async function runGenerate({ reread = false, confirmed = false } = {}) {
  if (!llmReady(settings)) {
    $('genStatus').textContent = 'Choose the service that writes the minutes in Settings → Minutes first.';
    return;
  }
  // audio that failed to transcribe is retried by the job, so a meeting with only that still has something to do
  if (!meeting.segments.length && !(await listPending(id)).length) {
    $('genStatus').textContent = 'Nothing to summarise: the transcript is empty.';
    return;
  }
  if (!confirmed && !(await confirmRewrite())) return;
  setEditing(false);
  meeting.notes = $('notes').value;
  await patchMeeting({ notes: meeting.notes });
  genFail = '';
  jobUi.buf = '';
  $('genStatus').textContent = `Writing with ${modelLabel(settings)}…`;
  showSkeleton();
  setBusy(true);
  await requestJob({ force: true, reread });
  watchJob();
}

// Emails the minutes to yourself, now (the automatic one is sent by the job).
let mailing = false;
async function emailMom() {
  if (exportsOff() || mailing) return;
  mailing = true;
  setEditing(false); // what is on screen is what gets sent, including unsaved edits
  $('mail').setAttribute('aria-disabled', 'true'); // not `disabled`: the button keeps the keyboard focus while it sends
  $('mailStatus').textContent = 'Sending…';
  const r = await emailMinutes({ meeting, settings, auto: false, patch: patchMeeting, getLatest: () => getMeeting(id), ctxFor: nameCtx, notify: (n) => chrome.notifications?.create(n.id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: n.title, message: n.message }, () => void chrome.runtime.lastError) });
  $('mailStatus').textContent = r.status;
  if (r.sent) {
    renderChips();
    paintMailButton();
  }
  $('mail').removeAttribute('aria-disabled');
  mailing = false;
  syncExports();
}

// ---- ask about this meeting ----
// The panel drops from the Ask button of the top menu (and the one by the title); closed until asked for.
function initAskRail() {
  const wrap = document.querySelector('.with-rail');
  const panel = $('askRail');
  if (!wrap || !panel) return;
  const openers = [document.querySelector('.mainnav a[href="ask.html"]'), $('askLink')].filter(Boolean);
  let opener = openers[0];
  const isOpen = () => !wrap.classList.contains('rail-closed');
  function setRail(open, { focus = false } = {}) {
    wrap.classList.toggle('rail-closed', !open);
    for (const o of openers) o.setAttribute('aria-expanded', String(open));
    if (focus) (open ? $('askBox').querySelector('input,textarea') : opener)?.focus();
  }
  setRail(false);
  $('askRailClose').onclick = () => setRail(false, { focus: true });
  for (const o of openers) {
    o.setAttribute('aria-controls', 'askRail');
    o.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; // the whole Ask page in a new tab still works
      e.preventDefault();
      opener = o;
      setRail(!isOpen(), { focus: !isOpen() });
    });
  }
  addEventListener('keydown', (e) => e.key === 'Escape' && isOpen() && setRail(false, { focus: true }));
  addEventListener('pointerdown', (e) => isOpen() && !panel.contains(e.target) && !openers.some((o) => o.contains(e.target)) && setRail(false));
}

function mountAskBox() {
  const box = $('askBox');
  box.replaceChildren(Object.assign(document.createElement('h3'), { className: 'sr-only', textContent: 'Ask about this meeting' }));
  mountAsk(box, {
    getMeetings: async () => [(await getMeeting(id)) || meeting],
    getCtx: () => ({ ...nameCtx(), myName: settings.myName }),
    history: meeting.qa || [],
    onEntry: (entry) => patchMeeting({ qa: [...(meeting.qa || []), entry].slice(-10) }),
    placeholder: 'Ask about these minutes, e.g. "who owns the vendor contract?"',
    placeholderNarrow: 'Ask about these minutes',
  });
}

// ---- sharing with other people ----
function absentNames() {
  return matchPeople(meeting.invited, { ...(nameCtx().voicePresence || {}), ...(meeting.presence || {}) }, { entries: parseDictionary(settings.dictionary), myName: settings.myName }).rows.filter((r) => !r.present).map((r) => r.email || r.name); // addresses: names can be guesses
}

function initShare() {
  const saved = meeting.shareTo;
  const r = recipientsFor(meeting, settings);
  $('shareTo').value = (saved || r.list).join(', ');
  $('shareSrc').textContent = saved ? 'Last used for this meeting.' : r.list.length ? `Filled in from ${r.source}.` : 'Add the people who should get a copy.';
  $('shareHowSel').value = settings.shareHow || 'to';
  const hasInv = (meeting.invited || []).some((p) => p.email);
  $('shareInvited').classList.toggle('hidden', !hasInv);
  $('shareAbsent').classList.toggle('hidden', !hasInv || !meeting.presence);
  if (meeting.sharedAt) $('shareStatus').textContent = `Shared with ${(meeting.sharedTo || []).join(', ')} ✓`;
  paintHeld(true);
}

// Addresses outside the organisation that the automatic share held back: say so, and offer to send to them now.
function paintHeld(open) {
  const held = (meeting.shareHeld || []).filter(Boolean);
  $('shareHeldNow').classList.toggle('hidden', !held.length);
  if (!held.length && (!meeting.shareStatus || meeting.sharedAt)) return;
  if (open) $('shareBox').open = true;
  $('shareStatus').textContent = meeting.shareStatus || `Not sent automatically to people outside your organisation: ${held.join(', ')}.`;
}
$('shareHeldNow').onclick = () => {
  const held = (meeting.shareHeld || []).filter(Boolean);
  $('shareBox').open = true;
  $('shareTo').value = parseAddresses(held.join(',')).join(', ');
  $('shareHowSel').value = 'to';
  $('shareStatus').textContent = 'Check the addresses, then press Share.';
  $('shareSend').focus();
};

let sharing = false;
const cannotShare = () => {
  if (!exportsOff()) return false;
  $('shareStatus').textContent = jobBusy ? 'Available when the minutes are written.' : 'No minutes to share yet.';
  return true;
};
async function shareMom() {
  if (cannotShare()) return;
  setEditing(false);
  const list = parseAddresses($('shareTo').value);
  if (!list.length) {
    $('shareStatus').textContent = 'Add at least one email address.';
    return;
  }
  // a mistyped address is not dropped without a word ('Name <a@b.c>' is fine)
  // ('Surname, First <a@b.c>', as a mail program copies it, is one entry, not a wrong address before the comma)
  const bad = $('shareTo').value.replace(/"[^"]*"/g, ' ').replace(/(^|[;\n]|,)\s*[^<>@,;\n]+,\s*[^<>@,;\n]+(?=<[^<>\s]+@[^<>\s]+>)/g, '$1 ').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)
    .flatMap((x) => (!parseAddresses(x).length ? [x] : x.split(/\s+/).filter((w) => w.includes('@') && !parseAddresses(w).length)));
  if (bad.length) {
    $('shareStatus').textContent = `Check this address: ${bad.join(', ')}.`;
    $('shareTo').focus();
    return;
  }
  // people outside the organisation: ask once more before anything leaves (the automatic share never sends to them)
  const warn = shareWarning(list, settings);
  if (warn) {
    const ok = await modal({ title: 'Send outside your organisation?', text: `${warn} Send anyway?${wantTranscript(true) ? ' The transcript will be attached.' : ''}`, buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Send', value: 'yes', primary: true }] });
    if (ok?.value !== 'yes') {
      $('shareStatus').textContent = 'Not sent.';
      return;
    }
  }
  if (sharing || cannotShare()) return; // a rewrite may have started while the question was open
  sharing = true;
  $('shareSend').setAttribute('aria-disabled', 'true');
  $('shareStatus').textContent = `Sending to ${list.length} ${list.length === 1 ? 'person' : 'people'}…`;
  try {
    const r = await shareMinutes({ meeting, settings, list, how: $('shareHowSel').value, patch: patchMeeting, ctxFor: nameCtx });
    $('shareStatus').textContent = r.status;
    paintHeld(false);
  } catch (e) {
    $('shareStatus').textContent = shareFailureText(e);
  } finally {
    $('shareSend').removeAttribute('aria-disabled');
    sharing = false;
  }
}

const addTo = (emails) => ($('shareTo').value = parseAddresses(`${$('shareTo').value},${emails.join(',')}`).join(', '));
$('shareSend').onclick = () => shareMom();
$('shareInvited').onclick = () => addTo(inviteeEmails(meeting));
$('shareAbsent').onclick = () => addTo(inviteeEmails(meeting, { absentOnly: true, absentNames: absentNames() }));

const ensureInvited = () => ensureInvitedFor(meeting, settings, patchMeeting);
const rememberEmailNames = () => rememberNamesFor(meeting, settings, labelCache);
const ensureAttendees = () => ensureAttendeesFor(meeting, settings, labelCache);

// Re-transcribes audio chunks that failed during the meeting (the job does this by itself before writing). Returns how many still fail.
let retrying = false;
async function retryPending() {
  if (!(await listPending(id)).length) return 0;
  if (retrying) return 0;
  retrying = true;
  $('retry').setAttribute('aria-disabled', 'true');
  try {
    const r = await retryPendingAudio({
      id, meeting, settings,
      onProgress: (done, total) => ($('pendingText').textContent = `Transcribing ${total} audio piece${total > 1 ? 's' : ''} that failed during the meeting… (${done}/${total})`),
    });
    renderTranscript();
    renderPending(r.pending, r.lastError);
    return r.left;
  } finally {
    $('retry').removeAttribute('aria-disabled');
    retrying = false;
  }
}

function renderPending(pending, lastError) {
  $('pendingBox').classList.toggle('hidden', !pending.length);
  if (pending.length) {
    const mins = Math.round(pending.reduce((a, p) => a + (p.wav.size - 44) / 32000, 0) / 60 * 10) / 10;
    $('pendingText').textContent = `${pending.length} audio piece${pending.length > 1 ? 's' : ''} (~${mins} min) still not transcribed. Last error: ${(lastError || pending[pending.length - 1].error).slice(0, 200)}`;
  }
}

// Editing the minutes. They are Markdown underneath, but nobody has to type it: Edit shows headings, points and tables as
// ordinary fields (src/mdedit.js), Preview shows the finished document, Text is the raw Markdown for anyone who wants it.
// Every change is saved a moment after it is made and the minutes are marked as edited.
let editor = null;
let editing = false;
let editTab = 'edit';
let editTimer = null;
const currentMd = () => (editTab === 'text' ? $('mdEdit').value : editor ? editor.getMd() : meeting.mom);
function paintPreview() {
  const md = currentMd();
  $('mdPreview').innerHTML = renderMinutesHtml(md, renderMd);
  tidyTables($('mdPreview'));
  if (!isTemplateMd(md)) decorateMinutes($('mdPreview'));
}
// The text the editor started from (and last saved). If the minutes on the meeting are no longer that text, a job wrote
// new ones underneath the open editor: the editor's older text is never written over them.
let editBase = null;
// The editor tidies the Markdown it writes back, so only a real change by the person is saved and marked as an edit.
let edDirty = false;
let edSaved = false; // something was saved since the editor was opened
let edStart = null; // the untouched text as the editor writes it
function saveEdit(write = patchMeeting) {
  clearTimeout(editTimer);
  editTimer = null;
  if (!edDirty) return Promise.resolve();
  if (editBase !== null && (meeting.mom || '') !== editBase) {
    if (editing) $('mailStatus').textContent = 'The minutes were rewritten while you were editing, so your edits were not saved.';
    return Promise.resolve();
  }
  const mom = currentMd();
  // typed and taken back, or an empty point added: nothing to write (once something was saved, taking it back is a change)
  if (!edSaved && (mom === edStart || mom === editBase)) {
    edDirty = false;
    return Promise.resolve();
  }
  if (mom === meeting.mom) return Promise.resolve();
  meeting.mom = mom;
  meeting.editedAt = Date.now();
  if (editBase !== null) editBase = mom;
  edDirty = false;
  edSaved = true;
  return write({ mom, editedAt: meeting.editedAt });
}
// A page that is going away cannot finish a read-and-write of its own: the service worker does it.
function patchViaWorker(fields) {
  Object.assign(meeting, fields);
  const sent = chrome.runtime
    .sendMessage({ target: 'bg', type: 'store', op: 'patchMeeting', id, fields })
    .then((r) => r?.ok || patchStored(id, fields), () => patchStored(id, fields));
  patchChain = Promise.all([patchChain, sent]).then(() => {}, () => {});
  return sent;
}
// What is still waiting for the autosave timer is written at once when the person leaves the editor or the page.
function flushEdit() {
  if (editing && editTimer) saveEdit(patchViaWorker).catch(() => {});
}
$('editor').addEventListener('focusout', flushEdit);
addEventListener('pagehide', flushEdit);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushEdit());
const afterEdit = () => {
  edDirty = true;
  clearTimeout(editTimer);
  editTimer = setTimeout(() => saveEdit().catch(() => {}), 700);
  $('edUndo').disabled = !editor?.canUndo();
};
function showEditTab(tab) {
  const md = currentMd();
  if (editTab === 'text' && tab !== 'text') {
    editor.load($('mdEdit').value);
    $('edUndo').disabled = !editor.canUndo();
  }
  editTab = tab;
  if (tab === 'text') $('mdEdit').value = md;
  if (tab === 'preview') paintPreview();
  $('edBlocks').classList.toggle('hidden', tab !== 'edit');
  $('mdPreview').classList.toggle('hidden', tab !== 'preview');
  $('mdEdit').classList.toggle('hidden', tab !== 'text');
  $('edUndo').classList.toggle('hidden', tab !== 'edit');
  for (const b of $('edTabs').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === tab));
}
for (const b of $('edTabs').querySelectorAll('button')) b.onclick = () => showEditTab(b.dataset.v);
radioKeys($('edTabs'));
$('edUndo').onclick = () => {
  editor?.undo();
  afterEdit();
};
$('mdEdit').addEventListener('input', afterEdit);

function setEditing(on) {
  if (on === editing) return;
  if (!on) {
    saveEdit().catch(() => {});
    editing = false;
    editBase = null;
    $('editor').classList.add('hidden');
    $('mom').classList.remove('hidden');
    $('edit').textContent = 'Edit minutes';
    $('edit').classList.remove('primary');
    renderMom();
    renderChips();
    paintMailButton();
    if (edSaved) $('mailStatus').textContent = 'Saved. Press Send to email the corrected minutes.';
    return;
  }
  if (exportsOff()) return;
  editing = true;
  editBase = meeting.mom || '';
  edDirty = false;
  edSaved = false;
  editTab = 'edit';
  editor = mountEditor($('edBlocks'), meeting.mom || '', afterEdit);
  edStart = editor.getMd();
  showEditTab('edit');
  $('editor').classList.remove('hidden');
  $('mom').classList.add('hidden');
  $('edit').textContent = 'Done editing';
  $('edit').classList.add('primary');
  $('edUndo').disabled = true;
}

// "Email me" says what it will send: the first time, again, or the version you corrected.
function paintMailButton() {
  $('mail').textContent = !meeting.emailedAt ? 'Email me' : meeting.editedAt > meeting.emailedAt ? 'Email corrected minutes' : 'Email again';
}

function download(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileBase = () => `MOM ${meeting.title} ${new Date(meeting.startedAt).toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, '-');

$('gen').onclick = () => runGenerate();
// Voices named, merged or deleted while a meeting is open: show the new names and say what to press.
chrome.storage.onChanged.addListener(async (c) => {
  if (!c.voices && !c.settings) return;
  try {
    settings = await getSettings();
    labelCache.clear();
    renderTranscript();
    if (c.voices && meeting?.mom && !jobBusy && labeledLines()) $('genStatus').textContent = 'Voices changed since these minutes were written. Press Rewrite minutes to use the names.';
  } catch {}
});
$('reread').onclick = () => runGenerate({ reread: true });
$('mail').onclick = () => emailMom();
$('abort').onclick = () => {
  chrome.runtime?.sendMessage?.({ target: 'bg', type: 'job-abort', id })?.catch?.(() => {});
  runner.abort(id);
};
$('edit').onclick = () => setEditing(!editing);
$('print').onclick = () => {
  if (exportsOff()) return;
  setEditing(false);
  showTab($('tabMom')); // the minutes are what is printed, whichever tab was open
  window.print();
};
$('dlMd').onclick = () => {
  if (exportsOff()) return;
  setEditing(false);
  download(`${fileBase()}.md`, 'text/markdown', meeting.mom);
};
$('dlDoc').onclick = () => {
  if (exportsOff()) return;
  setEditing(false);
  const html = wordDocHtml(renderMd(meeting.mom), { md: meeting.mom });
  download(`${fileBase()}.doc`, 'application/msword', html);
};
$('copy').onclick = async () => {
  if (exportsOff()) return;
  setEditing(false);
  const html = renderMinutesHtml(meeting.mom, renderMd);
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([meeting.mom], { type: 'text/plain' }),
    }),
  ]);
  $('copy').textContent = 'Copied ✓';
  window.dbToast?.('Copied', 'The minutes are on your clipboard.');
  setTimeout(() => ($('copy').textContent = 'Copy the minutes'), 1500);
};
// the notes about the shared screen are added by transcriptFile, as "[mm:ss] ON SCREEN (name): …"
$('dlTxt').onclick = () => download(`Transcript ${fileBase().slice(4)}.txt`, 'text/plain', transcriptFile(formatTranscript(meeting, settings.myName, { ...nameCtx(), screens: [] }).split('\n'), meeting));
// A recording-only meeting: the MP3 is made here, played and downloaded. Nothing about minutes is shown or started.
async function showRecording() {
  const main = document.querySelector('main.page');
  for (const el of main.children) el.hidden = true;
  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };
  const status = el('p', { className: 'hint', textContent: 'Preparing the recording…' });
  status.setAttribute('role', 'status');
  const player = el('audio', { id: 'recPlayer', controls: true, hidden: true });
  player.style.width = '100%';
  const link = el('a', { id: 'recDownload', className: 'btn primary', textContent: 'Download MP3' });
  link.hidden = true;
  const card = el('section', { className: 'card', id: 'recordOnly' },
    el('div', { className: 'card-body' },
      el('h1', { className: 't-display', textContent: meeting.title || 'Untitled meeting' }),
      el('p', { className: 'hint', textContent: `Recording only · ${new Date(meeting.startedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` }),
      player, status, link));
  main.append(card);
  if (!meeting.endedAt) return void (status.textContent = 'This meeting is still being recorded. Stop it, then reload this page.');
  try {
    const f = await recordingMp3(id, { onProgress: (p) => (status.textContent = `Making the MP3… ${Math.round(p * 100)}%`) });
    const url = URL.createObjectURL(f.blob);
    player.src = url;
    link.href = url;
    link.download = `Recording ${fileBase().slice(4)}.mp3`;
    player.hidden = link.hidden = false;
    status.textContent = f.skipped ? `${f.skipped} short part(s) could not be read and are silent.` : '';
  } catch (e) {
    status.textContent = `Could not make the MP3: ${e.message}`;
  }
}
let mp3Busy = false;
$('dlMp3').onclick = async () => {
  if (mp3Busy) return;
  mp3Busy = true;
  const status = $('mp3Status');
  const say = (text) => {
    status.textContent = text;
    status.classList.toggle('hidden', !text);
  };
  try {
    if (!(await keptInfo(id)).segs) {
      const on = (await getSettings()).keepAudio;
      const r = await modal({
        title: 'No recording was kept for this meeting',
        text: on ? 'It was made before Keep the recording was on, or its keep period is over. New meetings can be downloaded as MP3.' : 'Debrief keeps only the text unless you ask it to keep the sound. Turn it on and your next meetings can be downloaded as MP3. The sound stays on this computer.',
        buttons: on ? [{ label: 'Close', value: 'no' }] : [{ label: 'Not now', value: 'no' }, { label: 'Keep recordings from now on', value: 'yes', primary: true }],
      });
      if (r?.value === 'yes') await setSetting({ keepAudio: true });
      return;
    }
    say('Making the MP3… 0%');
    const f = await recordingMp3(id, { onProgress: (p) => say(`Making the MP3… ${Math.round(p * 100)}%`) });
    download(`Recording ${fileBase().slice(4)}.mp3`, 'audio/mpeg', f.blob);
    say(f.skipped ? `MP3 downloaded. ${f.skipped} short part${f.skipped === 1 ? '' : 's'} could not be read and ${f.skipped === 1 ? 'is' : 'are'} silent.` : 'MP3 downloaded.');
    if (!f.skipped) setTimeout(() => say(''), 5000);
  } catch (e) {
    say(`Could not make the MP3: ${e.message}`);
  } finally {
    mp3Busy = false;
  }
};
$('dlJson').onclick = async () => {
  setEditing(false);
  await patchChain; // what was just changed is stored first
  try {
    const f = await exportJson(meeting);
    download(f.name, 'application/json', f.text);
  } catch (e) {
    showTab($('tabTr'));
    $('trInfo').textContent = `Could not export: ${e.message}`;
  }
};
// deleting the meeting being recorded would leave the recorder running into nothing
async function blockedByRecording() {
  const st = await getState();
  if (!st.recording || st.meetingId !== id) return false;
  await modal({ title: 'This meeting is being recorded', text: 'Stop the recording first, then delete the meeting. To throw the recording away, use Discard in the Debrief popup.' });
  return true;
}
let askingDelete = false; // a held key presses the button again before the question is on screen: ask only once
$('del').onclick = async () => {
  if (askingDelete) return;
  askingDelete = true;
  try {
    if (await blockedByRecording()) return;
    const ok = await modal({ title: 'Delete this meeting?', text: 'Its transcript and minutes are removed from this computer. This cannot be undone.', buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Delete meeting', value: 'yes', danger: true }] });
    if (ok?.value !== 'yes' || (await blockedByRecording())) return; // a recording can start while the question is open
    runner.abort(id); // a job running in this page (no background runner) stops too
    await deleteMeetingAndStop(id);
    location.replace('meetings.html');
  } finally {
    askingDelete = false;
  }
};
$('title').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), e.target.blur())); // a title is one line of text, however long
const cleanTitle = () => $('title').value.replace(/\s*[\r\n]+\s*/g, ' ').trim() || 'Meeting';
let titleTyped = false; // typed, and 'change' has not saved it yet
$('title').addEventListener('input', () => (titleTyped = true));
$('title').onchange = async () => {
  titleTyped = false;
  // just the title: this page's copy may be older than the minutes and the email the job wrote meanwhile
  await patchMeeting({ title: cleanTitle() });
  renderMeta();
};

function renderSuggestions() {
  const box = $('suggest');
  const text = meeting.segments.map((x) => x.text).join(' ');
  const list = suggestNames(text, attendeeList(), parseDictionary(settings.dictionary));
  box.classList.toggle('hidden', !list.length);
  box.replaceChildren(
    Object.assign(document.createElement('span'), { className: 'hint', textContent: 'Possible misheard names: ' }),
    ...list.map((x) => {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = `${x.found} → ${x.suggest} (${x.count}×)`;
      b.onclick = () => fixName(x.found, x.suggest, true);
      return b;
    })
  );
}

// Remembers the names this meeting proved to be real, and queues likely mishearings for approval.
async function learn() {
  const found = learnFromMeeting(meeting, { entries: parseDictionary(settings.dictionary), myName: settings.myName });
  if (!found.names.length && !found.candidates.length) return;
  const { learned } = await chrome.storage.local.get('learned');
  const { learned: next, accepted } = mergeLearned(learned, meeting.learnedAt ? { ...found, candidates: [] } : found, { auto: settings.dictAutoAlias, title: meeting.title });
  for (const a of accepted) settings.dictionary = learnAlias(settings.dictionary, a.suggest, a.found);
  if (accepted.length) await setSetting({ dictionary: settings.dictionary });
  await chrome.storage.local.set({ learned: next });
  await patchMeeting({ learnedAt: Date.now() });
}

async function fixName(wrong, right, remember) {
  wrong = wrong.trim();
  right = right.trim();
  if (!wrong || !right) {
    $('fixMsg').textContent = 'Enter both names.';
    return;
  }
  if (editing) setEditing(false); // an open editor would keep the old text and refuse to save over the corrected one
  const latest = await getMeeting(id);
  if (!latest) return meetingGone(); // deleted in another tab: nothing to fix, and nothing is written back
  const changeable = () => JSON.stringify([latest.segments.map((s) => s.text), latest.mom, latest.items, latest.chapters]);
  const before = changeable();
  for (const seg of latest.segments) seg.text = replaceWord(seg.text, wrong, right);
  if (latest.mom) latest.mom = replaceWord(latest.mom, wrong, right);
  if (latest.items) latest.items = replaceInItems(latest.items, wrong, right);
  if (latest.chapters) latest.chapters = replaceInItems(latest.chapters, wrong, right);
  const changed = changeable() !== before;
  await saveMeeting(latest);
  meeting = latest;
  if (remember) {
    settings.dictionary = learnAlias(settings.dictionary, right, wrong);
    await setSetting({ dictionary: settings.dictionary });
  }
  $('fixMsg').textContent = changed ? `Replaced "${wrong}" with "${right}"${remember ? ' and remembered it' : ''}.` : `"${wrong}" was not found in this meeting${remember ? '. It is remembered for next time' : ''}.`;
  $('fixWrong').value = '';
  $('fixRight').value = '';
  renderTranscript();
  renderMom();
  renderSuggestions();
}

$('fixApply').onclick = () => fixName($('fixWrong').value, $('fixRight').value, $('fixRemember').checked);
// the notes box is saved as it is typed, so the job that writes by itself reads it too
let notesTimer = null;
function saveNotes(write = patchMeeting) {
  clearTimeout(notesTimer);
  notesTimer = null;
  if (!meeting || $('notes').value === (meeting.notes || '')) return Promise.resolve();
  return write({ notes: $('notes').value });
}
$('notes').addEventListener('input', () => {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => saveNotes(), 500);
});
$('notes').addEventListener('change', () => saveNotes());

let attendeesTyped = false;
$('attendees').addEventListener('input', () => (attendeesTyped = true));
$('attendees').onchange = async () => {
  attendeesTyped = false;
  await patchMeeting({ attendees: parseAttendees($('attendees').value) });
  renderMeta();
  renderTranscript();
  renderSuggestions();
  learn().catch(() => {});
};

// What was typed in these boxes and not saved yet is written when the page is hidden or left.
function flushBoxes() {
  if (!meeting) return;
  if (notesTimer) saveNotes(patchViaWorker).catch(() => {});
  const fields = {};
  if (titleTyped && cleanTitle() !== meeting.title) fields.title = cleanTitle();
  const names = parseAttendees($('attendees').value);
  if (attendeesTyped && JSON.stringify(names) !== JSON.stringify(meeting.attendees || [])) fields.attendees = names;
  if (Object.keys(fields).length) patchViaWorker(fields).catch(() => {});
}
addEventListener('pagehide', flushBoxes);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushBoxes());

$('genEmpty').onclick = () => runGenerate();
$('failRetry').onclick = () => runGenerate();

$('nameGo').onclick = () => showTab($('tabSp'), true);
$('shareOpen').onclick = () => {
  showTab($('tabMom')); // the Send box is on the Minutes tab
  $('shareBox').open = true;
  $('shareBox').scrollIntoView({ block: 'nearest' });
  (meeting.mom && !meeting.emailedAt ? $('mail') : $('shareTo')).focus();
};

// Menus close after a choice, on a click elsewhere and on Escape.
const menus = [...document.querySelectorAll('details.menu')];
document.addEventListener('click', (e) => menus.forEach((d) => (!d.contains(e.target) || e.target.closest('.menu-list button')) && (d.open = false)));
document.addEventListener('keydown', (e) => {
  const d = e.key === 'Escape' && menus.find((x) => x.open);
  if (!d) return;
  d.open = false;
  d.querySelector('summary').focus();
});

// Tabbing out of a menu closes it. A menu that would run off the window is moved back inside it.
for (const d of menus) {
  d.addEventListener('focusout', (e) => e.relatedTarget && !d.contains(e.relatedTarget) && (d.open = false));
  d.addEventListener('toggle', () => {
    if (!d.open) return;
    const list = d.querySelector('.menu-list');
    list.style.left = list.style.right = '';
    const r = list.getBoundingClientRect();
    if (r.left >= 8) return;
    const x = d.getBoundingClientRect().left;
    list.style.right = 'auto';
    list.style.left = `${Math.min(Math.max(0, 8 - x), innerWidth - 8 - r.width - x)}px`;
  });
}
// The Send box disappears when it is closed: the focus goes to the button that opens it.
$('shareBox').addEventListener('toggle', () => {
  const box = $('shareBox');
  if (!box.open && (box.contains(document.activeElement) || document.activeElement === document.body)) $('shareOpen').focus();
});

// Tabs: click, or arrow keys / Home / End on the tab list (roving tabindex).
const tabBtns = [...document.querySelectorAll('.tabs button')];
const showTab = (b, focus) => {
  tabBtns.forEach((x) => {
    x.classList.toggle('active', x === b);
    x.setAttribute('aria-selected', String(x === b));
    x.tabIndex = x === b ? 0 : -1;
  });
  for (const id of ['momTab', 'trTab', 'spTab']) $(id).classList.toggle('hidden', b.dataset.tab !== id);
  if (focus) b.focus();
};
tabBtns.forEach((b, i) => {
  b.onclick = () => showTab(b);
  b.onkeydown = (e) => {
    const to = { ArrowRight: (i + 1) % tabBtns.length, ArrowLeft: (i + tabBtns.length - 1) % tabBtns.length, Home: 0, End: tabBtns.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    showTab(tabBtns[to], true);
  };
});

// A link can lead to a place on this page: #actions (the Meetings and Actions pages) or ?t=<seconds> (a source of an answer
// on the Ask page). Once, when the page has loaded.
function openAt() {
  let to;
  let block = 'start';
  if (location.hash === '#actions') {
    const heads = [...$('mom').querySelectorAll('h1, h2, h3')];
    to = document.getElementById('actions') || heads.find((h) => /action items/i.test(h.textContent)) || heads.find((h) => /action/i.test(h.textContent));
    if (to) showTab($('tabMom'));
  } else {
    const t = Number(new URLSearchParams(location.search).get('t') ?? NaN);
    const rows = [...document.querySelectorAll('#transcript .tline')];
    if (!Number.isFinite(t) || t < 0 || !rows.length) return;
    // the first line of that second, else the last line before it
    to = rows.find((r) => Math.floor(Number(r.dataset.t)) === Math.floor(t)) || rows.filter((r) => Number(r.dataset.t) <= t).at(-1) || rows[0];
    showTab($('tabTr'));
    block = 'center';
  }
  if (!to) return;
  to.tabIndex = -1;
  to.scrollIntoView({ block });
  to.focus({ preventScroll: true });
}

(async () => {
  settings = await getSettings();
  setEmailNames(await getEmailNames().catch(() => ({})));
  meeting = await getMeeting(id);
  if (!meeting) return meetingGone();
  if (meeting.recordOnly) return showRecording();
  await initExtras({
    id,
    getMeeting: () => meeting,
    getSettings: () => settings,
    onTranscriptChanged: () => {
      labelCache.clear();
      renderTranscript();
      renderErrors();
    },
    say: (t) => ($('genStatus').textContent = t),
  });
  renderMeta(); // the title, the format switch and the minutes show now; the slower lookups below refresh them
  renderMom();
  $('notes').value = meeting.notes || ''; // before anything slow: an empty box must never be saved over the notes
  await ensureInvited();
  await rememberEmailNames();
  ensureAttendees();
  learn().catch(() => {});
  $('attendees').value = (meeting.attendees || []).join('\n');
  initShare();
  mountAskBox();
  initAskRail();
  renderMeta();
  renderErrors();
  renderTranscript();
  renderSuggestions();
  renderMom();
  // how many of the pieces that were waiting got transcribed now (retryPending says 0 while another retry runs, so count them)
  const retryAndCount = async () => {
    const before = (await listPending(id)).length;
    if (!before) return 0;
    await retryPending();
    return before - (await listPending(id)).length;
  };
  // the transcript first: the minutes are written when asked for
  if (settings.askBeforeWrite && !meeting.mom && meeting.endedAt && meeting.segments.length) showTab($('tabTr'));
  openAt();
  $('retry').onclick = async () => {
    const recovered = await retryAndCount();
    if (!(recovered > 0 && meeting.segments.length)) return;
    if (meeting.mom) $('genStatus').textContent = 'Transcript recovered. Press Rewrite minutes to update the minutes.';
    else {
      genFail = '';
      syncState();
      $('genStatus').classList.remove('bad');
      $('genStatus').textContent = 'Transcript recovered. Press Write minutes.';
    }
  };
  const hadPending = (await listPending(id)).length > 0;
  const live = isActive(meeting) && Date.now() - (meeting.job.beat || 0) <= STALE_MS; // a runner is on it right now
  // a meeting that still needs its minutes is handled by the job, which also transcribes any failed audio first
  const jobWillRun = !meeting.mom && !!meeting.endedAt && (meeting.segments.length > 0 || hadPending);
  const recovered = hadPending && !jobWillRun ? await retryAndCount() : 0;
  if (meeting.emailedAt) {
    $('mailStatus').textContent = `Emailed to ${meeting.emailedTo || 'you'} ✓`;
    paintMailButton();
  }
  if (meeting.mom) {
    paintFormat();
    paintGen();
    $('reread').classList.toggle('hidden', !meeting.extract);
    if (live) {
      applyJob(meeting.job);
      watchJob();
    } else if (recovered > 0) $('genStatus').textContent = 'Missing audio was recovered. Press Rewrite minutes to include it in the minutes.';
  } else if (!meeting.endedAt) {
    $('genStatus').textContent = 'This meeting is still being recorded. The minutes are written when it ends, or press Write minutes to try now.';
  } else if (jobWillRun) {
    paintFormat();
    if (live) applyJob(meeting.job);
    else if (meeting.job?.held) showStartCard(meeting.job);
    else if (meeting.job?.state === 'failed' && !meeting.job.aborted) {
      genFail = meeting.job.error || '';
      syncState();
      renderPending(await listPending(id).catch(() => []));
    } else {
      // no job yet (an older meeting, or the service worker did not get to start one): ask for it, once. Asking while one runs changes nothing.
      showStartCard(null);
      await requestJob(meeting.decided ? { force: true } : {});
    }
    watchJob();
  }
})();
