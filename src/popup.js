import { chunkSecs } from './chunker.js';
import { nearLimit, parseLimits, quotaCheck, nextQuotaReset, istClock } from './usage.js';
import { platformHint } from './adapters/index.js';
import { roomFor } from './room.js';
import { allOpenActions } from './actions.js';
import { meetingStatus } from './meetingslogic.js';
import { getSettings, setSetting, sttReady, llmReady, getState, getMeetingMeta, listMeetingMetas, fmtTime } from './store.js';
import { setText, setClass, setAttr } from './dom.js';
import { recordingMp3 } from './mp3.js';
import { radioKeys } from './radiokeys.js';

const $ = (id) => document.getElementById(id);

// Opened inside the floating panel on a web page (src/panel.js), the popup is an iframe: it cannot close itself, so it asks
// the panel, and it tells the panel when it is ready and how tall it is.
const framed = window.top !== window;
const tell = (m) => { if (framed) window.parent.postMessage({ debriefPanel: true, ...m }, '*'); };
const closePanel = () => (framed ? tell({ type: 'close' }) : window.close());
if (framed) {
  tell({ type: 'ready' });
  const size = () => tell({ type: 'size', h: Math.ceil(Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height)) });
  new ResizeObserver(size).observe(document.body);
  for (const ms of [150, 600, 1500]) setTimeout(size, ms); // content that arrives after the first paint
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tell({ type: 'close' }); });
}
const send = (msg) => chrome.runtime.sendMessage({ target: 'bg', ...msg });
const show = (id, on) => $(id).classList.toggle('hidden', !on);

const levelWord = (v) => (v == null ? 'Off' : v < 0.003 ? 'Silent' : v < 0.012 ? 'Quiet' : 'Good');
function setMeter(barId, textId, v) {
  const bar = $(barId);
  bar.style.width = v == null ? '0%' : `${Math.min(100, Math.round(Math.sqrt(v) * 160))}%`;
  setClass(bar, v != null && v < 0.003 ? 's' : v != null && v < 0.012 ? 'q' : '');
  setText($(textId), levelWord(v));
}

const pieces = (n) => `${n} transcript piece${n === 1 ? '' : 's'}`;
function whenOf(m) {
  const d = new Date(m.startedAt);
  const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(new Date()) - day0(d)) / 86400000);
  const day = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  if (!m.endedAt) return day;
  const min = Math.max(1, Math.round((m.endedAt - m.startedAt) / 60000));
  return `${day} · ${min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`}`;
}
const openMinutes = (id) => chrome.tabs.create({ url: chrome.runtime.getURL(`mom.html?id=${id}`) });

let loaded = {}; // the settings as read when the popup opened
const recordOnly = () => loaded.appMode === 'record';
let lastId = null; // the recording-only meeting that was just stopped
async function refresh() {
  const st = await getState();
  const recording = st.recording && !st.stopping;
  show('idleView', !st.recording);
  show('recView', !!recording);
  show('finView', !!st.stopping);
  setText($('statusText'), st.stopping ? 'Finishing transcription…' : st.recording ? (st.paused ? 'Paused' : st.room ? 'Recording the room' : 'Recording') : 'Idle');
  show('pause', !!recording);
  show('fullscreen', !!recording);
  show('liveLink', !!(recording && st.meetingId));
  setText($('pauseLabel'), st.paused ? 'Resume recording' : 'Pause recording');
  setText($('timer'), st.recording ? fmtTime((Date.now() - st.startedAt) / 1000) : '');
  const { lastAudio } = await chrome.storage.session.get('lastAudio');
  lastId = lastAudio || null;
  const done = recordOnly() && !st.recording && !!lastId;
  show('start', !st.recording && !done);
  show('startLabel', !st.recording && !done);
  show('dlLast', done);
  show('dlLabel', done);
  show('recordAgain', done);
  show('modeBox', !st.recording && !blockedTab && !done);
  show('keepRow', !st.recording && !blockedTab && !recordOnly());
  if (st.recording || blockedTab) show('shortcutHint', false);
  show('stop', !!recording);
  show('live', !!recording);
  show('micRow', !!(recording && st.mic));
  const wanted = !!(st.micWanted ?? st.micOn);
  setAttr($('micToggle'), 'aria-checked', String(wanted));
  // Following the call's own mute button: say what Debrief sees, so a button it cannot find is not a mystery.
  setText($('micStateT'), wanted && !st.micOn ? 'Paused: you are muted in the call' : wanted ? (st.meetMuted === false ? 'Your voice goes into the transcript (unmuted in the call)' : st.meetMuted == null ? 'Your voice goes into the transcript (the mute button in the call was not found, so your mic is always on)' : 'Your voice goes into the transcript') : 'Your voice is ignored');
  setClass($('micState'), `hint ${!wanted ? 'off' : !st.micOn ? 'paused' : st.meetMuted == null ? 'unknown' : ''}`);
  show('micWarn', !!(recording && st.micError));
  setText($('micWarn'), st.micError ? `${st.room ? 'Nothing is being recorded: a room is heard only through your microphone.' : 'Only other participants are being recorded.'} ${st.micError}` : '');

  const a = recording ? st.alert : null;
  show('alert', !!a);
  if (a) {
    setText($('alertTitle'), a.title);
    setText($('alertText'), a.detail);
    show('alertActionRow', a.kind === 'key' || a.kind === 'quota');
    alertGemini = (a.provider || 'gemini') === 'gemini';
    setText($('alertAction'), alertGemini ? 'Add a backup key' : 'Check the key in Settings');
  }

  const { levels } = await chrome.storage.session.get('levels');
  const fresh = st.recording && levels && Date.now() - levels.at < 4000;
  if (st.recording) {
    if (fresh) {
      setMeter('lvTab', 'lvTabT', levels.tab);
      setMeter('lvMic', 'lvMicT', st.micOn ? levels.mic : null);
    } else {
      setMeter('lvTab', 'lvTabT', null);
      setMeter('lvMic', 'lvMicT', null);
      setText($('lvTabT'), 'No sound data: stop and restart');
    }
    const m = await getMeetingMeta(st.meetingId, { counts: ['segments', 'errors'] }); // counts only, not the transcript
    const n = m?.counts.segments || 0;
    const errs = m?.counts.errors || 0;
    const info = $('segInfo');
    const spans = [pieces(n), `${errs} error${errs === 1 ? '' : 's'}`];
    if (!n) {
      const { maxSec } = chunkSecs(loaded); // pieces differ by speech service and by the "fewer requests" choice
      spans.push(`First one lands after about ${maxSec < 90 ? `${maxSec} seconds` : `${Math.ceil(maxSec / 60)} minutes`}.`);
    }
    if (info.textContent !== spans.join('')) info.replaceChildren(...spans.map((t) => Object.assign(document.createElement('span'), { textContent: t })));
    info.title = errs ? 'Failed chunks are kept and can be retried from the minutes page.' : '';
    if (st.stopping) setText($('finInfo'), `${pieces(n)} so far. ${loaded.askBeforeWrite ? 'Then the transcript is ready: press Write minutes.' : 'Then the minutes are written, about 30 s.'} You can close this popup.`);
    $('finOpen').onclick = (e) => {
      e.preventDefault();
      openMinutes(st.meetingId);
    };
  }
}

async function usageWarning() {
  const { usage, learnedLimits = {} } = await chrome.storage.local.get(['usage', 'learnedLimits']);
  const settings = await getSettings();
  if (settings.quotaWarnings === false || settings.appMode === 'record') {
    show('usageWarn', false);
    show('quotaWarn', false);
    return;
  }
  const hits = nearLimit(usage, { ...learnedLimits, ...parseLimits(settings.usageLimits) });
  const today = new Date().toDateString();
  const closedToday = (await chrome.storage.local.get('usageWarnHiddenDay')).usageWarnHiddenDay === today; // closed by the person; it is back tomorrow
  show('usageWarn', !!hits.length && !closedToday);
  $('usageWarnText').textContent = hits.map((h) => `${h.model}: ${h.used} of ${h.limit} requests used today`).join(' · ') + `. The count starts again at ${istClock(nextQuotaReset())}. Debrief will fall back to other models if one runs out.`;
  // before recording: would a one-hour meeting fit in what is left of today's Gemini allowance?
  const q = quotaCheck(usage, { ...learnedLimits, ...parseLimits(settings.usageLimits) }, settings);
  const hidden = (await chrome.storage.local.get('quotaWarnHidden')).quotaWarnHidden === true; // the person closed it
  show('quotaWarn', !!q?.short && !hidden);
  if (q?.short) $('quotaWarnText').textContent = `A one-hour meeting needs about ${q.need} requests and ${q.left} are left today (${q.used} of ${q.limit} used). ${q.longHelps ? 'Choose "About 4 minutes (fewer requests)" in Settings → Speech to text to make it fit.' : 'Part of the meeting may be kept as audio to transcribe tomorrow.'}`;
}

$('usageWarnX').onclick = async () => {
  await chrome.storage.local.set({ usageWarnHiddenDay: new Date().toDateString() });
  show('usageWarn', false);
};

$('quotaWarnX').onclick = async () => {
  await chrome.storage.local.set({ quotaWarnHidden: true });
  show('quotaWarn', false);
};


function emptyState(title) {
  const d = document.createElement('div');
  d.className = 'empty';
  d.append(Object.assign(document.createElement('strong'), { textContent: title }));
  return d;
}

// The three latest meetings; the full list, its search and Delete are on the Meetings page.
async function renderRecent() {
  const all = await listMeetingMetas({ counts: [] }); // titles, times and people only
  $('meetCount').textContent = all.length;
  // record mode: Actions and Ask only make sense when some meeting already has minutes
  const noMinutes = recordOnly() && !all.some((m) => m.mom);
  $('openActions').classList.toggle('hidden', noMinutes);
  $('askAll').classList.toggle('hidden', noMinutes);
  if (!all.length) return $('recent').replaceChildren(emptyState('No meetings yet'));
  const st = await getState();
  $('recent').replaceChildren(
    ...all.slice(0, 3).map((m) => {
      const s = meetingStatus(m, st);
      const span = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
      const a = Object.assign(document.createElement('a'), { className: 'item open', href: '#' });
      const meta = Object.assign(document.createElement('div'), { className: 'm' });
      meta.append(span('', whenOf(m)), span(`badge ${s.tone}`, s.label));
      const box = document.createElement('div');
      box.append(Object.assign(document.createElement('div'), { className: 't', textContent: m.title, title: m.title }), meta);
      a.append(box);
      a.onclick = (e) => {
        e.preventDefault();
        openMinutes(m.id);
      };
      return a;
    })
  );
}

// What Debrief can read from the current page (asks the page script). Null when it cannot answer.
async function readPage() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const r = await chrome.tabs.sendMessage(tab.id, { target: 'page', type: 'diagnose' });
    return r?.ok ? r : null;
  } catch {
    return null;
  }
}

function renderDiag(r) {
  const box = $('diagResult');
  box.replaceChildren();
  const span = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
  if (!r) {
    box.append(span('full', 'Open a Meet (or enabled meeting site) tab and reload it once, then try again.'));
    return;
  }
  const d = r.diag || {};
  const row = (label, text, ok) => box.append(span('', label), span(`chip ${ok ? 'ok' : 'warn'}`, text));
  const mic = String(d.micButton || '');
  const micFound = /^found/i.test(mic);
  row('Mute button', micFound ? `Found · ${/unmuted/i.test(mic) ? 'unmuted' : 'muted'}` : 'Not found', micFound);
  const ppl = String(d.participants || '');
  const n = ppl.match(/^(\d+) found/);
  if (!/not read/i.test(ppl)) row('People list', n ? `${n[1]} name${n[1] === '1' ? '' : 's'}` : 'None found · open People', !!n);
  const capOn = /^region found/i.test(String(d.captions || ''));
  if (!/not read/i.test(String(d.captions || ''))) row('Captions', capOn ? 'On' : 'Off · turn on for names', capOn);
  box.append(span('hint full', `${r.site || 'This page'} · ${String(d.inCall || '')}`));
}

$('diagnose').onclick = async (e) => {
  e.preventDefault();
  const open = $('diagnose').getAttribute('aria-expanded') !== 'true';
  $('diagnose').setAttribute('aria-expanded', String(open));
  show('diagResult', open);
  if (!open) return;
  $('diagResult').textContent = 'Checking…';
  renderDiag(await readPage());
};

for (const [link, page] of [['openMeetings', 'meetings.html'], ['openActions', 'actions.html'], ['askAll', 'ask.html']]) {
  $(link).onclick = (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL(page) });
  };
}
// The count of open actions, after the popup has painted: it reads only the small meeting records.
async function paintActionCount() {
  try {
    const n = allOpenActions(await listMeetingMetas({ counts: [] })).length;
    $('actionsN').textContent = String(n);
    $('openActions').setAttribute('aria-label', `Actions, ${n} open`);
    show('actionsN', n > 0);
  } catch {}
}

$('alertX').onclick = () => send({ type: 'dismiss-alert' }).then(refresh);
// backup keys (Gemini only) are on Get started; the other services' keys are on Speech to text
let alertGemini = true;
$('alertAction').onclick = (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${alertGemini ? 'start' : 'speech'}`) });
};

// Online meeting or a room: decided by the tab's link, and the user can flip it before pressing Start.
let tabUrl = '';
let blockedTab = false; // a Chrome page: nothing can be recorded, so the start controls are hidden
let chosenRoom = null; // null = follow the link
const currentRoom = () => roomFor(tabUrl, chosenRoom);
function paintMode() {
  const room = currentRoom();
  $('modeOnline').setAttribute('aria-checked', String(!room));
  $('modeRoom').setAttribute('aria-checked', String(room));
  if ($('start').dataset.notice !== '1') $('startLabel').textContent = blockedTab ? 'Open your meeting tab' : room ? 'Start recording the room' : 'Start recording this tab';
}
for (const [id, value] of [['modeOnline', false], ['modeRoom', true]]) {
  $(id).onclick = () => {
    chosenRoom = value;
    paintMode();
  };
}
radioKeys($('modeSeg'));

// The first time ever, recording asks for one more tap: the person confirms they will tell the others on the call.
let noticeAck = null;
$('start').onclick = async () => {
  if (noticeAck === null) noticeAck = !!(await getSettings()).noticeAck;
  if (!noticeAck) {
    const label = $('startLabel');
    if ($('start').dataset.notice !== '1') {
      $('start').dataset.notice = '1';
      label.textContent = 'I will tell everyone I am recording. Start';
      show('shortcutHint', true); // the one line that must be read before the first recording
      $('shortcutHint').textContent = 'Recording people without telling them can be illegal where you work or live. Debrief records only the tab you pick, and keeps it on your computer and with the services you chose.';
      return;
    }
    noticeAck = true;
    delete $('start').dataset.notice; // confirmed: the button and the hint go back to their usual words
    setSetting({ noticeAck: true }).catch(() => {});
  }
  $('start').disabled = true;
  try {
    show('error', false);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    const r = await send({ type: 'start', streamId, tabId: tab.id, title: tab.title, url: tab.url, room: currentRoom() });
    if (!r?.ok) throw new Error(r?.error || 'unknown error');
  } catch (e) {
    $('error').textContent = `Could not start: ${e.message}`;
    show('error', true);
  } finally {
    $('start').disabled = false;
    paintMode();
    show('shortcutHint', false);
    paintShortcutHint().catch(() => {});
    refresh();
  }
};

// The Start button's tooltip names the shortcuts as they are set in Chrome now (they can be changed or removed there).
async function paintShortcutHint() {
  const all = await chrome.commands.getAll();
  const keys = (name) => all.find((c) => c.name === name)?.shortcut;
  const rec = keys('toggle-recording');
  const mic = keys('toggle-mic');
  $('start').title = rec ? `${rec} also starts and stops${mic ? `, ${mic} mutes your mic` : ''}` : '';
}

$('liveLink').onclick = async () => {
  const st = await getState();
  if (st.meetingId) chrome.tabs.create({ url: chrome.runtime.getURL(`live.html?id=${encodeURIComponent(st.meetingId)}`) });
};

$('fullscreen').onclick = async () => {
  await send({ type: 'window-fullscreen' });
  closePanel();
};

$('pause').onclick = async () => {
  if ($('pause').getAttribute('aria-disabled') === 'true') return; // a disabled button would drop the keyboard focus
  $('pause').setAttribute('aria-disabled', 'true');
  try {
    await send({ type: 'pause' });
  } finally {
    $('pause').removeAttribute('aria-disabled');
  }
  refresh();
};

// Started by mistake: stop without transcribing or writing anything, and delete the recording. Two taps, so it is never an accident.
let discardTimer = null;
$('discard').onclick = async () => {
  const b = $('discard');
  if (b.dataset.sure !== '1') {
    b.dataset.sure = '1';
    b.querySelector('span').textContent = 'Tap again to delete it. No transcript, no minutes.';
    clearTimeout(discardTimer);
    discardTimer = setTimeout(() => {
      b.dataset.sure = '';
      b.querySelector('span').textContent = 'Started by mistake? Discard this recording';
    }, 5000);
    return;
  }
  clearTimeout(discardTimer);
  b.disabled = true;
  await send({ type: 'discard' });
  closePanel();
};

$('stop').onclick = async () => {
  $('stop').disabled = true;
  await send({ type: 'stop' });
  closePanel();
};

$('micToggle').onclick = () => {
  const on = $('micToggle').getAttribute('aria-checked') !== 'true';
  $('micToggle').setAttribute('aria-checked', String(on));
  send({ type: 'mic', on }).then(refresh);
};

$('dlLast').onclick = async () => {
  if (!lastId || $('dlLast').disabled) return;
  $('dlLast').disabled = true;
  try {
    const f = await recordingMp3(lastId, { onProgress: (p) => ($('dlLabel').textContent = `Making the MP3… ${Math.round(p * 100)}%`) });
    const url = URL.createObjectURL(f.blob);
    Object.assign(document.createElement('a'), { href: url, download: `Recording ${new Date().toISOString().slice(0, 10)}.mp3` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('dlLabel').textContent = 'Downloaded. Download again';
  } catch (e) {
    $('dlLabel').textContent = `Could not make the MP3: ${e.message}`;
  } finally {
    $('dlLast').disabled = false;
  }
};
$('recordAgain').onclick = async () => {
  await chrome.storage.session.remove('lastAudio');
  $('dlLabel').textContent = 'Download MP3';
  refresh();
};
$('recordOnlyNow').onclick = async () => {
  await setSetting({ appMode: 'record' });
  location.reload();
};
$('modeChip').onclick = (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
};

for (const id of ['openTour', 'openTour1']) {
  $(id).onclick = (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html?restart=1') });
  };
}

$('openSettings1').onclick = (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html?restart=1#key') });
};
for (const id of ['openSettings']) {
  $(id).onclick = (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  };
}

(async () => {
  const s = await getSettings();
  $('keepToggle').setAttribute('aria-checked', String(!!s.keepAudio));
  $('keepToggle').onclick = async () => {
    const on = $('keepToggle').getAttribute('aria-checked') !== 'true';
    $('keepToggle').setAttribute('aria-checked', String(on));
    await setSetting({ keepAudio: on });
  };
  loaded = s;
  $('finInfo').textContent = `${s.askBeforeWrite ? 'Then the transcript is ready: press Write minutes.' : 'Then the minutes are written, about 30 s.'} You can close this popup.`;
  const ready = recordOnly() || (sttReady(s) && llmReady(s));
  show('setup', !ready);
  // only said for a recording-only setup: what the minutes hold is chosen on the minutes page, after the meeting
  $('modeChip').textContent = 'Just the recording';
  show('modeChip', recordOnly());
  const needGemini = (s.sttProvider === 'gemini' || s.llmProvider === 'gemini') && !s.geminiKey;
  $('setupMsg').textContent = needGemini ? 'Add your free Gemini key first.' : !sttReady(s) ? 'Add your speech-to-text key in Settings.' : 'Add your minutes writer key in Settings.';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const blocked = /^(chrome|chrome-extension|edge|about|devtools|view-source):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(tab?.url || '');
  show('cantRecord', blocked);
  blockedTab = blocked;
  $('start').disabled = (!recordOnly() && !sttReady(s)) || blocked;
  let host = '';
  try {
    host = new URL(tab?.url || '').hostname;
  } catch {}
  tabUrl = tab?.url || '';
  paintMode();
  $('platformHint').textContent = platformHint(host);
  show('platformHint', !!platformHint(host));
  const syncOnline = () => show('offline', !navigator.onLine && !recordOnly());
  syncOnline();
  addEventListener('online', syncOnline);
  addEventListener('offline', syncOnline);
  await paintShortcutHint();
  await refresh();
  usageWarning();
  await renderRecent();
  setInterval(refresh, 1000);
  setTimeout(paintActionCount, 0);
})();
