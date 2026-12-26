// The control bar at the bottom of the live page: time, sound, microphone, pause and stop. It sends the popup's own messages,
// and shows only while the meeting on this page is the one being recorded.
import { getState, fmtTime } from './store.js';
import { h } from './dom.js';

const BARS = 32;
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage({ target: 'bg', ...msg }).catch(() => null);

export function mountLiveBar(id) {
  const wave = $('lbWave');
  wave.replaceChildren(...Array.from({ length: BARS }, () => h('i')));
  const loud = new Array(BARS).fill(0);
  let st = {};
  let lastLevel = 0;

  async function paint() {
    st = await getState().catch(() => ({}));
    const on = !!(st.recording && !st.stopping && st.meetingId === id);
    $('liveBar').classList.toggle('hidden', !on);
    document.body.classList.toggle('has-livebar', on);
    if (!on) return;
    $('lbTime').textContent = fmtTime((Date.now() - st.startedAt) / 1000);
    $('lbPause').textContent = st.paused ? 'Resume' : 'Pause';
    const wanted = !!(st.micWanted ?? st.micOn);
    $('lbMic').classList.toggle('hidden', !st.mic);
    $('lbMic').textContent = !wanted ? 'Mic off' : st.micOn ? 'Mic on' : 'Mic muted in the call';
    $('lbMic').setAttribute('aria-pressed', String(wanted));
    const { levels } = await chrome.storage.session.get('levels');
    const fresh = levels && !st.paused && Date.now() - levels.at < 4000;
    if (fresh && levels.at === lastLevel) return;
    lastLevel = fresh ? levels.at : 0;
    loud.push(fresh ? Math.min(1, Math.sqrt(Math.max(levels.tab || 0, st.micOn ? levels.mic || 0 : 0)) * 1.8) : 0);
    loud.shift();
    [...wave.children].forEach((bar, i) => (bar.style.transform = `scaleY(${Math.max(0.1, loud[i])})`));
  }

  $('lbMic').onclick = async () => { await send({ type: 'mic', on: !(st.micWanted ?? st.micOn) }); paint(); };
  $('lbPause').onclick = async () => { await send({ type: 'pause' }); paint(); };
  $('lbStop').onclick = async () => {
    $('lbStop').disabled = true;
    await send({ type: 'stop' });
    $('lbStop').disabled = false;
    paint();
  };
  chrome.storage.onChanged.addListener((c, area) => area === 'session' && (c.rec || c.levels) && paint());
  setInterval(() => !document.hidden && paint(), 1000);
  return paint();
}
