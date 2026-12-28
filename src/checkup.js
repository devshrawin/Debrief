// "Check my setup": one list of what is ready, what is not, and why, to read or paste when something fails.
// Nothing here prints a key, and nothing is sent anywhere except one harmless GET to your own mail relay.
import { getSettings, getVoices, listMeetingMetas, getMeeting, getBlockedVoices, sttReady, llmReady } from './store.js';
import { mailReady } from './mailer.js';
import { summarize, parseLimits } from './usage.js';
import { checkConfigured, summary as modelSummary } from './models.js';
import { modelStatus } from './voice/modelstore.js';

const backupCount = (s) => (s.geminiBackups || []).filter(Boolean).length + (s.geminiKey2 && !(s.geminiBackups || []).includes(s.geminiKey2) ? 1 : 0);
const OK = '✓';
const WARN = '!';
const BAD = '✗';
const SERVICE = { sarvam: 'Sarvam AI', deepgram: 'Deepgram', anthropic: 'Claude', openai: 'OpenAI-compatible server' };

export async function runCheckup() {
  const rows = [];
  // `go` names the settings page that fixes a row; the page shows it as a button next to the row.
  const add = (level, title, detail = '', go = '', fixText = '') => rows.push({ level, title, detail, go, fixText });
  const s = await getSettings();

  // the chosen services that are not Gemini (Gemini's key has its own row below)
  const service = (provider, ready, title, page, fixText) => {
    if (provider === 'gemini') return;
    add(ready ? OK : BAD, title, `${SERVICE[provider] || provider}: ${ready ? 'set up' : provider === 'openai' ? 'the address or model is missing' : 'the key is missing'}`, page, fixText);
  };
  service(s.sttProvider, sttReady(s), 'Speech-to-text service', 'speech', 'Open Speech to text');
  service(s.llmProvider, llmReady(s), 'Minutes service', 'minutes', 'Open Minutes');

  // keys and quota
  if (s.sttProvider === 'gemini' || s.llmProvider === 'gemini') {
    add(s.geminiKey ? OK : BAD, 'Gemini key', s.geminiKey ? (backupCount(s) ? `main key and ${backupCount(s)} backup key${backupCount(s) === 1 ? '' : 's'} are set` : 'a key is set (no backup key)') : 'missing: add it on the Get started page', 'start', 'Add key');
    try {
      const { usage, learnedLimits = {}, modelCooldown = {} } = await chrome.storage.local.get(['usage', 'learnedLimits', 'modelCooldown']);
      const limits = { ...learnedLimits, ...parseLimits(s.usageLimits) };
      const today = summarize(usage, 1);
      const used = (m) => today.filter((x) => x.model === m).reduce((a, x) => a + x.req, 0);
      const models = [s.sttProvider === 'gemini' && s.sttGeminiModel, s.llmProvider === 'gemini' && s.geminiModel].filter(Boolean);
      for (const m of new Set(models)) {
        const lim = limits[m];
        if (!lim) add(OK, `Quota today: ${m}`, `${used(m)} request${used(m) === 1 ? "" : "s"} so far (limit not known yet)`);
        else add(used(m) >= lim ? BAD : used(m) >= lim * 0.8 ? WARN : OK, `Quota today: ${m}`, `${used(m)} of about ${lim} requests used`);
      }
      const cooling = Object.entries(modelCooldown).filter(([, u]) => u > Date.now());
      if (cooling.length) add(WARN, 'Models resting after hitting their limit', cooling.map(([m, u]) => `${m} until ${new Date(u).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`).join(', '));
    } catch {}
  }

  // model names: only from the provider lists fetched earlier ("Check model names" or a past meeting). Nothing is requested here.
  try {
    const noNetwork = async () => {
      throw new Error('not asked');
    };
    const found = await checkConfigured(s, { fetch: noNetwork });
    const main = found.filter((f) => f.role !== 'fallback');
    const spare = found.filter((f) => f.role === 'fallback').length;
    if (found.some((f) => f.state === 'missing')) add(WARN, 'Model names', `${modelSummary(main).join(' ') || `${spare} of the backup models ${spare === 1 ? 'is' : 'are'} not in the provider's list.`} Press "Check model names" above for the details.`);
    else if (found.some((f) => f.state === 'ok')) add(OK, 'Model names', 'every model you chose is in its provider\'s model list (as last checked)');
  } catch {}

  // microphone
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    add(p.state === 'granted' ? OK : s.captureMic === false ? OK : WARN, 'Microphone permission', p.state === 'granted' ? 'allowed' : `${p.state}: only other people will be recorded until you press "Allow microphone" on the Recording page`, 'recording', 'Allow microphone');
  } catch {}
  add(s.followMeetMute !== false ? OK : WARN, 'Mic follows the call\'s mute button', s.followMeetMute !== false ? 'on' : 'off: your mic is recorded even when you are muted in the call', 'recording', 'Turn it on');

  // names and captions
  add(OK, 'Speaker names from Meet captions', { read: 'used when captions are on', auto: 'Debrief turns captions on while recording', off: 'off' }[s.meetCaptions] || s.meetCaptions);

  // email relay
  if (!s.emailWebhook) add(WARN, 'Email relay', 'not set up (optional)', 'email', 'Set up email');
  else if (!mailReady(s)) add(BAD, 'Email relay', 'the URL does not look like an Apps Script web app URL ending in /exec', 'email', 'Fix email');
  else {
    try {
      const res = await fetch(s.emailWebhook, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
      const j = await res.json();
      if (j?.ok) add(Number(j.version) >= 8 ? OK : WARN, 'Email relay', `reachable, script version ${j.version}${Number(j.version) >= 8 ? '' : '. Version 8 closes a first-use window: copy the script again from Settings > Email and sharing and deploy a new version'}`);
      else add(BAD, 'Email relay', 'answered, but not as the Debrief script (is it set to "Anyone"?)', 'email', 'Fix email');
    } catch (e) {
      add(BAD, 'Email relay', `could not be reached (${e.message}). Check the deployment is set to "Anyone"`, 'email', 'Fix email');
    }
  }

  // voices
  const voices = await getVoices();
  const blocked = await getBlockedVoices();
  add(OK, 'Voice recognition', `${s.voiceOn ? 'naming is on' : 'naming is off'}, ${s.voiceLearn ? 'learning is on' : 'learning is off'}; ${voices.filter((v) => !v.auto).length} recorded, ${voices.filter((v) => v.auto && v.ready).length} learned and in use, ${voices.filter((v) => v.auto && !v.ready).length} still learning${blocked.length ? `, ${blocked.length} blocked` : ''}`);
  try {
    // the lite build ships without it: a downloaded copy counts, and none is needed while voices are off
    const m = await modelStatus({ bundledUrl: chrome.runtime.getURL('models/wespeaker_resnet34_lm.onnx'), downloadUrl: s.voiceModelUrl || undefined });
    if (m.bundled) add(OK, 'Speaker model file', 'present in the extension');
    else if (m.cached) add(OK, 'Speaker model file', 'downloaded');
    else if (s.voiceOn || s.voiceLearn) add(BAD, 'Speaker model file', 'not installed: voices cannot be recognised without it', 'voices', 'Open Voices');
    else add(OK, 'Speaker model file', 'not installed (only needed for voice recognition)');
  } catch {
    add(BAD, 'Speaker model file', 'could not be read');
  }

  // the last meeting
  try {
    // only the newest meeting is read in full (its debug notes); the others are not loaded
    const newest = (await listMeetingMetas({ counts: [] }))[0];
    const m = newest && (await getMeeting(newest.id));
    if (m) {
      const dbg = m.debug || [];
      const muteLines = dbg.filter((x) => /^Meet mic/.test(x));
      const silent = dbg.find((x) => /^mic: the raw microphone/.test(x));
      add(OK, `Last meeting: ${m.title || m.id}`, `${(m.segments || []).length} transcript pieces, ${(m.errors || []).length} errors, ${Object.keys(m.presence || {}).length} people seen, ${(m.voiceSegs || []).length} voice pieces, ${(m.captions || []).length} caption lines`);
      add(muteLines.length ? OK : WARN, 'Last meeting: the call\'s mute button', muteLines.length ? `${muteLines.length} changes seen; last: ${muteLines.at(-1)}` : 'no mute changes were seen (either you never muted, or the mute button was not found on the page)');
      if (silent) add(BAD, 'Last meeting: microphone', 'it delivered only silence: check the microphone chosen in Chrome and your computer\'s privacy settings', 'recording', 'Open Recording');
      add(m.invited?.length ? OK : WARN, 'Last meeting: calendar invite', m.invited?.length ? `${m.invited.length} invitees found${m.invitedHow ? ` (by ${m.invitedHow})` : ''}` : m.invitedError ? `lookup failed: ${String(m.invitedError).slice(0, 100)}` : m.invitedNotFound ? 'no calendar event matched the Meet link or title' : 'not looked up yet');
    }
  } catch {}
  return rows;
}

export const checkupText = (rows) => rows.map((r) => `${r.level} ${r.title}${r.detail ? `: ${r.detail}` : ''}`).join('\n');
