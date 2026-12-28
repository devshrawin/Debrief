// The Meetings page: state of each meeting, search and grouping (src/meetingslogic.js). Run: node test/pro-meetings.mjs
import assert from 'node:assert/strict';
import { meetingStatus, matchesMeeting, groupMeetings, groupLabel, openCount } from '../src/meetingslogic.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, e.message); }
};
const key = (m, rec) => meetingStatus({ id: 'a', ...m }, rec).key;

test('a meeting being recorded or finishing says so, whatever else is stored', () => {
  assert.equal(key({ mom: 'x' }, { recording: true, meetingId: 'a' }), 'recording');
  assert.equal(key({}, { recording: true, stopping: true, meetingId: 'a' }), 'finishing');
  assert.equal(key({ mom: 'x' }, { recording: true, meetingId: 'b' }), 'ready');
});
test('job states: writing, emailing, held, failed, stopped by the person', () => {
  assert.equal(key({ job: { state: 'writing' } }), 'writing');
  assert.equal(key({ job: { state: 'emailing' }, mom: 'x' }), 'emailing');
  assert.equal(key({ job: { state: 'queued', held: true } }), 'held');
  assert.equal(key({ job: { state: 'failed', error: 'quota' } }), 'failed');
  assert.equal(key({ job: { state: 'failed', error: 'Email could not be sent' }, mom: 'x' }), 'mailfail');
  assert.equal(key({ job: { state: 'failed', aborted: true } }), 'none');
});
test('written minutes: ready, emailed, shared, held back', () => {
  assert.equal(key({ mom: 'x' }), 'ready');
  assert.equal(key({ mom: 'x', emailedAt: 1 }), 'emailed');
  assert.equal(key({ mom: 'x', emailedAt: 1, sharedAt: 2 }), 'shared');
  assert.equal(key({ mom: 'x', emailedAt: 1, shareHeld: ['a@b.c'] }), 'shareheld');
});
test('only states that wait for the person need them', () => {
  const todo = (m) => !!meetingStatus({ id: 'a', ...m }).todo;
  for (const m of [{}, { job: { state: 'failed', error: 'x' } }, { job: { state: 'queued', held: true } }, { mom: 'x', shareHeld: ['a'] }]) assert.ok(todo(m), JSON.stringify(m));
  for (const m of [{ mom: 'x' }, { mom: 'x', emailedAt: 1 }, { job: { state: 'writing' } }]) assert.ok(!todo(m), JSON.stringify(m));
});
test('search looks in the title, the people and the minutes, and needs every word', () => {
  const m = { title: 'Pilot review', attendees: ['Priya Nair'], mom: 'Depot 7 gets a second link' };
  for (const q of ['', 'pilot', 'PRIYA', 'depot link', 'pilot nair']) assert.ok(matchesMeeting(m, q), q);
  assert.ok(!matchesMeeting(m, 'pilot budget'));
  assert.ok(!matchesMeeting({}, 'x'));
});
test('groups: today, yesterday, earlier this week, then months', () => {
  const now = new Date(2026, 11, 26, 9).getTime();
  const at = (d, mo = 11) => new Date(2026, mo, d, 23).getTime();
  assert.equal(groupLabel(at(26), now), 'Today');
  assert.equal(groupLabel(at(25), now), 'Yesterday');
  assert.equal(groupLabel(at(20), now), 'Earlier this week');
  assert.equal(groupLabel(at(19), now), 'December 2026');
  const g = groupMeetings([{ startedAt: at(26) }, { startedAt: at(26) }, { startedAt: at(3, 9) }], now);
  assert.deepEqual(g.map((x) => [x.label, x.items.length]), [['Today', 2], ['October 2026', 1]]);
});
test('open actions are counted, old meetings without items count none', () => {
  assert.equal(openCount({ items: { actions: [{ id: '1', text: 'a', status: 'open' }, { id: '2', text: 'b', status: 'done' }] } }), 1);
  assert.equal(openCount({}), 0);
});
test('a damaged stored record does not throw: wrong shapes read as empty', () => {
  const bad = { id: 'a', mom: { a: 1 }, attendees: 'Bob' };
  assert.equal(meetingStatus(bad).key, 'none');
  assert.ok(matchesMeeting(bad, ''));
  assert.ok(!matchesMeeting(bad, 'bob'));
});
process.exitCode = failed ? 1 : 0;
