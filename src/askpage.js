import './topnav.js';
import { getSettings, listMeetings, llmReady } from './store.js';
import { parseDictionary } from './dictionary.js';
import { modelLabel } from './llm.js';
import { mountAsk } from './askui.js';
import { filterByScope, describeScope } from './askscope.js';

const $ = (id) => document.getElementById(id);

// What the selector currently says to search.
const scope = { mode: 'all', days: 0, from: '', to: '', ids: [] };
let everything = [];
const picked = new Set(); // ticked meetings stay ticked while the list is filtered by title

function readScope() {
  const v = $('scope').value;
  scope.mode = v === 'all' ? 'all' : v === 'range' ? 'range' : v === 'pick' ? 'pick' : 'days';
  scope.days = Number(v) || 0;
  scope.from = $('dateFrom').value;
  scope.to = $('dateTo').value;
  scope.ids = [...picked];
  return scope;
}

// The stored meetings are read once and again only after one changed: a tick or a new date must not reload every transcript.
let stored = null;
// A recording adds lines to 'mp:' chunks: they are read again at the next question, without a recount every few seconds.
let recount = null;
chrome.storage.onChanged.addListener((changes) => {
  const keys = Object.keys(changes);
  if (keys.some((k) => /^(meeting|mp:)/.test(k))) stored = null;
  if (!keys.some((k) => k.startsWith('meeting'))) return;
  clearTimeout(recount);
  recount = setTimeout(async () => {
    await scoped();
    // a deleted meeting is no longer "picked"
    const have = new Set(everything.map((m) => m.id));
    picked.forEach((id) => have.has(id) || picked.delete(id));
    await refresh();
    if (!$('pickBox').hidden) renderPick();
  }, 500);
});
async function scoped() {
  stored ||= listMeetings().catch((e) => {
    stored = null;
    throw e;
  });
  everything = (await stored).filter((m) => m.segments?.length || m.mom);
  return filterByScope(everything, readScope());
}

const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
// the start time tells two meetings of the same name and day apart
const fmtClock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function renderPick() {
  const q = $('pickQ').value.trim().toLowerCase();
  const shown = [...everything].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).filter((m) => !q || String(m.title || '').toLowerCase().includes(q));
  // drawn again after a change elsewhere: a keyboard user stays on the same box
  const focused = document.activeElement?.closest?.('#pickList') && document.activeElement.value;
  $('pickList').replaceChildren(
    ...(shown.length
      ? shown.map((m) => {
          const label = document.createElement('label');
          const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: m.id, checked: picked.has(m.id) });
          const t = document.createElement('span');
          t.className = 't';
          t.textContent = m.title || 'Untitled meeting';
          const meta = document.createElement('span');
          meta.className = 'm';
          meta.textContent = `${fmtDay(m.startedAt)}, ${fmtClock(m.startedAt)}${m.endedAt ? ` · ${Math.round((m.endedAt - m.startedAt) / 60000)} min` : ''}`;
          t.append(meta);
          label.append(cb, t);
          cb.onchange = () => {
            cb.checked ? picked.add(m.id) : picked.delete(m.id);
            refresh();
          };
          return label;
        })
      : [Object.assign(document.createElement('p'), { className: 'hint', textContent: 'No meeting matches.' })])
  );
  if (focused) [...$('pickList').querySelectorAll('input')].find((c) => c.value === focused)?.focus({ preventScroll: true });
}

// Seconds of speech on record for a meeting: its length, or the last line's time when it never got an end time.
const seconds = (m) => (m.endedAt ? (m.endedAt - m.startedAt) / 1000 : Math.max(0, ...(m.segments || []).map((s) => s.t || 0)));
const span = (sec) => {
  const min = Math.round(sec / 60);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
};

async function refresh() {
  const list = await scoped();
  if (scope.mode === 'pick' && !$('pickList').children.length) renderPick();
  const n = list.length;
  const total = list.reduce((a, m) => a + seconds(m), 0);
  $('count').textContent = `${n} meeting${n === 1 ? '' : 's'}${total >= 60 ? `, ${span(total)} of transcript` : ''}${scope.mode === 'all' ? '' : ` · ${describeScope(scope)}`}${scope.mode === 'pick' && !n ? ' · tick the meetings to search' : ''}`;
}

(async () => {
  const settings = await getSettings();
  if (llmReady(settings)) $('modelName').textContent = modelLabel(settings);
  const onScope = async () => {
    const v = $('scope').value;
    $('rangeBox').hidden = v !== 'range';
    $('pickBox').hidden = v !== 'pick';
    await refresh();
    if (v === 'pick') renderPick();
  };
  $('scope').onchange = onScope;
  $('dateFrom').onchange = $('dateTo').onchange = refresh;
  $('pickQ').oninput = renderPick;
  $('pickAll').onclick = () => {
    document.querySelectorAll('#pickList input').forEach((c) => {
      c.checked = true;
      picked.add(c.value);
    });
    refresh();
  };
  $('pickNone').onclick = () => {
    document.querySelectorAll('#pickList input').forEach((c) => (c.checked = false));
    picked.clear();
    refresh();
  };
  await refresh();
  mountAsk($('askBox'), {
    large: true,
    getMeetings: scoped,
    getCtx: () => ({ entries: parseDictionary(settings.dictionary), attendees: [], learned: (settings.learnedNames || []).slice(-40), myName: settings.myName }),
    openLink: true,
    // there are meetings, but the choice above holds none of them
    emptyText: () => (everything.length ? (scope.mode === 'pick' ? 'No meeting is ticked. Tick the meetings to search, or choose All meetings.' : 'No meeting falls in that time. Choose another range, or All meetings.') : ''),
    placeholder: 'e.g. "What did we decide about the budget?"',
    placeholderNarrow: 'Ask about your meetings',
    suggestions: ['What action items are still open?', 'What did we decide about the budget?', 'Which risks came up recently?', 'Who agreed to do what this week?'],
  });
  // a question typed on the Meetings page is filled in; it is sent only when the person presses Ask
  const q = new URLSearchParams(location.search).get('q');
  const input = $('askBox').querySelector('input');
  if (q) input.value = q;
  input.focus();
})();
