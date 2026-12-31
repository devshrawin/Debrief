// The Meetings page, the home of Debrief: every meeting, what state it is in, and one search box to find or ask.
// Titles and names come from people and models, so they are only ever set as text.
import './topnav.js';
import { listMeetingMetas, getState, getSettings, sttReady, llmReady, deleteMeetingAndStop } from './store.js';
import { meetingStatus, matchesMeeting, groupMeetings, openCount } from './meetingslogic.js';
import { make } from './dom.js';
import { fmtClock } from './datefmt.js';
import { radioKeys } from './radiokeys.js';

const $ = (id) => document.getElementById(id);
const state = { all: [], rec: {}, filter: 'all', armed: null };
const dayText = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const TRASH = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

function lengthOf(m) {
  if (!Number.isFinite(m.endedAt) || !m.endedAt) return '';
  const min = Math.max(1, Math.round((m.endedAt - m.startedAt) / 60000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
}

function rowEl(m) {
  const st = meetingStatus(m, state.rec);
  const n = openCount(m);
  const live = st.key === 'recording' || st.key === 'finishing';
  const people = Array.isArray(m.attendees) ? m.attendees.length : 0;
  const url = live ? `live.html?id=${encodeURIComponent(m.id)}` : `mom.html?id=${encodeURIComponent(m.id)}`;
  const title = m.title || 'Untitled meeting';
  const open = make('a', { class: 'mt-open', href: url },
    make('span', { class: 'mt-title' }, title),
    make('span', { class: 'mt-meta' }, [dayText(m.startedAt), fmtClock(m.startedAt), lengthOf(m), people ? `${people} ${people === 1 ? 'person' : 'people'}` : ''].filter(Boolean).join(' · ')));
  const side = make('div', { class: 'mt-side' },
    n ? make('a', { class: 'mt-acts', href: `mom.html?id=${encodeURIComponent(m.id)}#actions` }, `${n} open action${n === 1 ? '' : 's'}`) : null,
    make('span', { class: `badge ${st.tone}` }, st.label));
  const li = make('li', { class: `mt-row${state.armed === m.id ? ' armed' : ''}` }, open, side);
  li.dataset.id = m.id;
  if (!live) {
    const sure = state.armed === m.id;
    const del = make('button', { type: 'button', class: sure ? 'btn sm danger mt-sure' : 'btn icon sm plain mt-del', 'aria-label': sure ? `Confirm: delete ${title}` : `Delete ${title}`, title: sure ? null : 'Delete this meeting' });
    if (sure) del.textContent = 'Delete?';
    else del.innerHTML = TRASH;
    del.onclick = () => remove(m.id);
    li.append(del);
  }
  return li;
}

// The press that confirms must be a separate one: a double-click would otherwise delete before the question can be read.
let armedAt = 0;
const tooSoon = () => Date.now() - armedAt < 700;

let disarm = null;
async function remove(id) {
  if (state.armed === id && tooSoon()) return;
  clearTimeout(disarm);
  if (state.armed !== id) {
    state.armed = id;
    armedAt = Date.now();
    render();
    document.querySelector('.mt-sure')?.focus();
    disarm = setTimeout(() => { state.armed = null; render(); }, 4000);
    return;
  }
  state.armed = null;
  await deleteMeetingAndStop(id);
  await load();
  $('q').focus();
}

const empty = (title, text) => make('div', { class: 'ac-empty' }, make('strong', {}, title), make('p', { class: 'hint' }, text));

// Drawing the list again replaces its rows: a keyboard user stays on the row and control they were on.
function show(...nodes) {
  const el = document.activeElement;
  const row = el?.closest?.('.mt-row');
  const at = row && { id: row.dataset.id, i: [...row.querySelectorAll('a,button')].indexOf(el), del: el.matches('.mt-del,.mt-sure') };
  $('list').replaceChildren(...nodes);
  if (!at) return;
  const same = [...$('list').querySelectorAll('.mt-row')].find((r) => r.dataset.id === at.id);
  const to = same && (at.del ? same.querySelector('.mt-del,.mt-sure') : same.querySelectorAll('a,button')[at.i] || same.querySelector('a'));
  (to || $('q')).focus({ preventScroll: true });
}

function render() {
  const q = $('q').value.trim();
  const todo = state.all.filter((m) => meetingStatus(m, state.rec).todo);
  if (state.filter === 'todo' && !todo.length) state.filter = 'all';
  $('todoN').textContent = todo.length || '';
  $('filters').classList.toggle('hidden', !todo.length);
  for (const b of $('filters').querySelectorAll('button')) {
    const on = b.dataset.f === state.filter;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
  }
  $('askRow').classList.toggle('hidden', !q || !state.all.length);
  $('askRow').href = `ask.html?q=${encodeURIComponent(q)}`;
  $('askText').textContent = `“${q}”`;
  $('clearAll').classList.toggle('hidden', !state.all.length || (state.all.length === 1 && keptCount() === 1));
  const list = (state.filter === 'todo' ? todo : state.all).filter((m) => matchesMeeting(m, q));
  if (!state.all.length) {
    const none = empty('No meetings yet', 'Open your meeting tab, click the Debrief icon in the toolbar and press Start. The meeting and its minutes appear here.');
    none.prepend(make('debrief-logo', { size: '72' }));
    return show(none);
  }
  if (!list.length) {
    const n = state.filter === 'todo' ? state.all.filter((m) => matchesMeeting(m, q)).length : 0;
    if (n) return show(empty('No match under Needs you', `${n} other meeting${n === 1 ? '' : 's'} match${n === 1 ? 'es' : ''}. Choose All to see ${n === 1 ? 'it' : 'them'}.`));
    return show(empty('No match', 'No meeting has that in its title, people or minutes. You can still ask it as a question.'));
  }
  show(...groupMeetings(list).map((g, i) => {
    const h = make('h2', { id: `g${i}` }, g.label);
    return make('section', { class: 'mt-group', 'aria-labelledby': `g${i}` }, h, make('ul', { class: 'mt-list' }, ...g.items.map(rowEl)));
  }));
}

// "Delete all" keeps the meeting being recorded.
const keptCount = () => (state.rec.recording && state.all.some((m) => m.id === state.rec.meetingId) ? 1 : 0);

// Minutes being written save a heartbeat every few seconds: only a change that shows on the page draws the list again.
let drawn = '';
async function load() {
  const [all, rec] = await Promise.all([listMeetingMetas({ counts: [] }), getState()]);
  const sig = JSON.stringify([all.map((m) => [m.id, m.title, m.startedAt, m.endedAt, m.attendees, m.mom?.length, openCount(m), meetingStatus(m, rec).key]), rec.meetingId, new Date().toDateString()]); // the day: "Today" becomes "Yesterday"
  Object.assign(state, { all, rec });
  if (sig === drawn) return;
  drawn = sig;
  render();
}

// A screen reader hears what the search found, once typing pauses.
let foundTimer = null;
function announceFound() {
  clearTimeout(foundTimer);
  if (!$('q').value.trim()) return void ($('found').textContent = '');
  foundTimer = setTimeout(() => {
    const n = $('list').querySelectorAll('.mt-row').length;
    $('found').textContent = n ? `${n} meeting${n === 1 ? '' : 's'} found` : 'No meeting found';
  }, 500);
}
$('q').oninput = () => {
  render();
  announceFound();
};
$('q').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && $('q').value.trim() && !$('list').querySelector('.mt-row') && state.all.length) location.href = $('askRow').href; };
for (const b of $('filters').querySelectorAll('button')) b.onclick = () => { state.filter = b.dataset.f; render(); announceFound(); };
radioKeys($('filters'));

let allTimer = null;
$('clearAll').onclick = async () => {
  const b = $('clearAll');
  const reset = () => { b.dataset.armed = ''; b.textContent = 'Delete all meetings'; };
  if (b.dataset.armed === '1' && tooSoon()) return;
  clearTimeout(allTimer);
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    armedAt = Date.now();
    const kept = keptCount();
    const n = state.all.length - kept;
    b.textContent = `${n === 1 ? 'Click again to delete 1 meeting.' : `Click again to delete all ${n} meetings.`}${kept ? ' The one being recorded is kept.' : ''} This cannot be undone.`;
    allTimer = setTimeout(reset, 5000);
    return;
  }
  reset();
  const rec = await getState();
  for (const m of state.all) if (!(rec.recording && rec.meetingId === m.id)) await deleteMeetingAndStop(m.id);
  await load();
};

// a held Enter or Space repeats: it is one press, not a second one
document.addEventListener('keydown', (e) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.mt-del, .mt-sure, #clearAll')) e.preventDefault();
});

let soon = null;
chrome.storage.onChanged.addListener((c, area) => {
  if (!(area === 'session' ? c.rec : Object.keys(c).some((k) => k.startsWith('meeting')))) return;
  clearTimeout(soon);
  soon = setTimeout(() => load().catch(() => {}), 300);
});
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && load().catch(() => {}));

(async () => {
  try {
    await load();
    const s = await getSettings();
    $('setup').classList.toggle('hidden', s.appMode === 'record' || (sttReady(s) && llmReady(s)));
  } catch (e) {
    $('list').replaceChildren(empty('Meetings could not be read', e.message));
  }
})();
