// The meetings list behind the Meetings button of the top menu: jump to another meeting from any page. The Meetings page
// has the full list with its filters and Delete, so there the button stays a plain link.
import { listMeetingMetas, getState } from './store.js';
import { meetingStatus, matchesMeeting } from './meetingslogic.js';
import { make } from './dom.js';
import { fmtClock } from './datefmt.js';

const when = (t) => `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtClock(t)}`;

export function mountMeetingMenu() {
  const link = document.querySelector('.mainnav a[href="meetings.html"]');
  if (!link || /\/meetings\.html$/.test(location.pathname)) return;
  const id = new URLSearchParams(location.search).get('id');
  let all = [];
  let rec = {};

  const q = make('input', { class: 'input', id: 'navQ', type: 'search', placeholder: 'Find a meeting', 'aria-label': 'Find a meeting', autocomplete: 'off' });
  const items = make('ul', { id: 'navItems' });
  const menu = make('div', { class: 'navmenu no-print hidden', id: 'navMenu', role: 'dialog', 'aria-label': 'Your meetings' },
    q, items, make('a', { class: 'all', href: 'meetings.html' }, 'All meetings'));
  document.body.append(menu);
  link.setAttribute('aria-haspopup', 'dialog');
  link.setAttribute('aria-controls', 'navMenu');
  link.setAttribute('aria-expanded', 'false');

  function render() {
    const list = all.filter((m) => matchesMeeting(m, q.value));
    items.replaceChildren(...(list.length ? list.map((m) => {
      const s = meetingStatus(m, rec);
      const live = s.key === 'recording' || s.key === 'finishing';
      return make('li', {}, make('a', { href: `${live ? 'live' : 'mom'}.html?id=${encodeURIComponent(m.id)}`, 'aria-current': m.id === id ? 'page' : null },
        make('span', { class: 't' }, m.title || 'Untitled meeting'),
        make('span', { class: 'm' }, when(m.startedAt)),
        make('span', { class: `s ${s.tone}` }, s.label)));
    }) : [make('li', { class: 'hint' }, all.length ? 'No meeting has that in it.' : 'No meetings yet.')]));
  }

  const isOpen = () => !menu.classList.contains('hidden');
  function close(focus) {
    if (!isOpen()) return;
    menu.classList.add('hidden');
    link.setAttribute('aria-expanded', 'false');
    if (focus) link.focus();
  }
  async function open() {
    // read on every opening, so it is never stale
    [all, rec] = await Promise.all([listMeetingMetas({ counts: [] }), getState()]);
    q.value = '';
    render();
    menu.classList.remove('hidden');
    link.setAttribute('aria-expanded', 'true');
    const r = link.getBoundingClientRect();
    // the menu sits in the zoomed body: measurements are screen pixels, style values are divided by the zoom
    const zoom = Number(getComputedStyle(document.body).getPropertyValue('--ui-zoom')) || 1;
    const w = menu.offsetWidth * zoom;
    menu.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) / zoom}px`;
    const below = r.top < innerHeight / 2; // on a narrow window the menu bar sits at the bottom
    menu.style.top = below ? `${(r.bottom + 10) / zoom}px` : 'auto';
    menu.style.bottom = below ? 'auto' : `${(innerHeight - r.top + 10) / zoom}px`;
    q.focus();
    items.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }

  link.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; // opening in a new tab still works
    e.preventDefault();
    if (isOpen()) close();
    else open().catch(() => (location.href = link.href));
  });
  q.oninput = render;
  menu.addEventListener('focusout', (e) => e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== link && close());
  addEventListener('keydown', (e) => e.key === 'Escape' && close(true));
  addEventListener('pointerdown', (e) => !menu.contains(e.target) && !link.contains(e.target) && close());
}
