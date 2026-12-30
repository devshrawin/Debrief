// The recording chip in the top bar of every full page: shows that a recording runs and leads to its live transcript.
import { getState, fmtTime } from './store.js';
import { setText } from './dom.js';
import { mountMeetingMenu } from './sidelist.js';

mountMeetingMenu();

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
