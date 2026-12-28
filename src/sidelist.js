// The list of meetings beside the minutes (wide windows; the Meetings page has the full list with its filters and Delete).
import { listMeetingMetas, getState } from './store.js';
import { meetingStatus, matchesMeeting } from './meetingslogic.js';
import { make } from './dom.js';
import { fmtClock } from './datefmt.js';

const $ = (id) => document.getElementById(id);
const when = (t) => `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtClock(t)}`;

export async function mountSideList(id) {
  let all = [];
  let rec = {};
  let drawn = '';

  function render() {
    const q = $('sideQ').value;
    const list = all.filter((m) => matchesMeeting(m, q));
    $('sideList').classList.toggle('hidden', all.length < 2);
    $('sideItems').replaceChildren(...(list.length ? list.map((m) => {
      const s = meetingStatus(m, rec);
      const live = s.key === 'recording' || s.key === 'finishing';
      return make('li', {}, make('a', { href: `${live ? 'live' : 'mom'}.html?id=${encodeURIComponent(m.id)}`, 'aria-current': m.id === id ? 'page' : null },
        make('span', { class: 't' }, m.title || 'Untitled meeting'),
        make('span', { class: 'm' }, when(m.startedAt)),
        make('span', { class: `s ${s.tone}` }, s.label)));
    }) : [make('li', { class: 'hint' }, 'No meeting has that in it.')]));
  }

  async function load() {
    [all, rec] = await Promise.all([listMeetingMetas({ counts: [] }), getState()]);
    const sig = JSON.stringify(all.map((m) => [m.id, m.title, meetingStatus(m, rec).key]));
    if (sig === drawn) return;
    drawn = sig;
    render();
  }

  let soon = null;
  chrome.storage.onChanged.addListener((c, area) => {
    if (!(area === 'session' ? c.rec : Object.keys(c).some((k) => k.startsWith('meeting')))) return;
    clearTimeout(soon);
    soon = setTimeout(() => load().catch(() => {}), 500);
  });
  $('sideQ').oninput = render;
  await load();
  $('sideItems').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
}
