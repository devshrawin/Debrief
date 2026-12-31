// The recording chip in the top bar of every full page: shows that a recording runs and leads to its live transcript.
import { getState, fmtTime, getSettings, listMeetingMetas } from './store.js';
import { setText } from './dom.js';
import { mountMeetingMenu } from './sidelist.js';

mountMeetingMenu();

// Record mode: Actions and Ask only make sense when some meeting already has minutes.
(async () => {
  if ((await getSettings()).appMode !== 'record' || (await listMeetingMetas({ counts: [] })).some((m) => m.mom)) return;
  for (const a of document.querySelectorAll('.mainnav a[href="actions.html"], .mainnav a[href="ask.html"], #askLink, #askRow')) a.style.display = 'none';
})().catch(() => {});

// A click on the top pill would load the next page at once: let the lens travel there first.
const pill = document.querySelector('.mainnav');
pill?.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  if (a.hasAttribute('aria-current') || !pill.hasAttribute('data-glass-host') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  e.preventDefault();
  pill.querySelector('[aria-current]')?.removeAttribute('aria-current');
  a.setAttribute('aria-current', 'page');
  setTimeout(() => { location.href = a.href; }, 700);
});

const chip = document.getElementById('recChip');
let timer = null;

async function paint() {
  const st = await getState().catch(() => ({}));
  const on = !!(st.recording && st.meetingId);
  chip.classList.toggle('hidden', !on);
  if (on) {
    chip.href = `live.html?id=${encodeURIComponent(st.meetingId)}`;
    setText(chip.querySelector('span:last-child'), st.stopping ? 'Finishing' : `${st.paused ? 'Paused' : 'Recording'} ${fmtTime((Date.now() - st.startedAt) / 1000)}`);
  }
  if (on && !timer) timer = setInterval(paint, 1000);
  if (!on && timer) timer = clearInterval(timer) || null;
}

if (chip) {
  chrome.storage.onChanged.addListener((c, area) => area === 'session' && c.rec && paint());
  paint();
}
