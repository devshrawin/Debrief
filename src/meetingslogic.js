// Pure logic of the Meetings page: what state a meeting is in, what to do next, and how the list is grouped and searched.
import { isActive } from './jobstate.js';
import { openActions } from './actions.js';

const DAY = 86400000;
const dayStart = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

// One state per meeting. `todo`: something waits for the person.
export function meetingStatus(m, rec = {}) {
  if (rec.recording && rec.meetingId === m.id) return rec.stopping ? { key: 'finishing', label: 'Finishing', tone: 'accent' } : { key: 'recording', label: 'Recording', tone: 'rec' };
  const job = m.job || {};
  if (m.recordOnly) return { key: 'audio', label: 'Recording only', tone: '' };
  const written = typeof m.mom === 'string' && !!m.mom.trim(); // a damaged stored record must not take the page down
  if (isActive(m)) {
    if (job.held) return { key: 'held', label: 'Waiting for you', tone: 'warn', todo: true };
    return job.state === 'emailing' ? { key: 'emailing', label: 'Sending email', tone: 'accent' } : { key: 'writing', label: 'Writing minutes', tone: 'accent' };
  }
  if (job.state === 'failed' && job.empty) return { key: 'empty', label: 'No speech heard', tone: '' };
  if (job.state === 'failed' && !job.aborted) return written && /^(Email|The email)/.test(job.error || '') ? { key: 'mailfail', label: 'Email not sent', tone: 'warn', todo: true } : { key: 'failed', label: 'Minutes failed', tone: 'warn', todo: true };
  if (!written) return { key: 'none', label: 'No minutes yet', tone: 'warn', todo: true };
  if (m.shareHeld?.length) return { key: 'shareheld', label: 'Check before sharing', tone: 'warn', todo: true };
  if (m.sharedAt) return { key: 'shared', label: 'Shared', tone: 'ok' };
  if (m.emailedAt) return { key: 'emailed', label: 'Emailed to you', tone: 'ok' };
  return { key: 'ready', label: 'Minutes ready', tone: '' };
}

export const openCount = (m) => openActions(m.items).length;

// Title, people and the minutes themselves; every word must be there.
export function matchesMeeting(m, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${m.title || ''} ${(Array.isArray(m.attendees) ? m.attendees : []).join(' ')} ${typeof m.mom === 'string' ? m.mom : ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function groupLabel(t, now = Date.now()) {
  const ago = Math.round((dayStart(now) - dayStart(t)) / DAY);
  if (ago <= 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return 'Earlier this week';
  return new Date(t).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

// Newest first in, groups in the same order out.
export function groupMeetings(list, now = Date.now()) {
  const groups = [];
  for (const m of list) {
    const label = groupLabel(m.startedAt || 0, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1).items.push(m);
  }
  return groups;
}
