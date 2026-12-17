// 1.4.3: Malayalam/Hindi stay in their own letters when a general model re-reads a passage; carried actions can be stopped.
import assert from 'node:assert/strict';
import { keepsOtherScripts, nonLatinCount } from '../src/sttclean.js';
import { stripReview, reviewSection } from '../src/actions.js';
import { carryPrompt } from '../src/structured.js';
import { seriesKey, previousInSeries } from '../src/actions.js';
import { matchType } from '../src/meetingtypes.js';
import { cleanTranscript, stripNotes } from '../src/sttclean.js';

let n = 0;
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); n++; } catch (e) { console.log('FAIL', name, '\n    ', e); process.exitCode = 1; } };

const ml = 'ഇത് വളരെ നല്ല ആശയമാണ് പക്ഷേ നമ്മൾ ഇത് ശ്രദ്ധയോടെ നോക്കണം '.repeat(8);
const mixed = ml.slice(0, 200) + ' the portal and the budget ' + ml.slice(200, 300);
const english = 'This is a very good idea but we should look at it carefully. The portal fetches the profile from Aadhaar. '.repeat(6);

await test('a re-read that translated everything to English is not kept', () => {
  assert.ok(nonLatinCount(ml) > 100);
  assert.equal(keepsOtherScripts(ml, english), false);
});
await test('a re-read that only turned English words into English letters is kept', () => {
  assert.equal(keepsOtherScripts(ml, mixed), true);
});
await test('carry prompt tells the model the earlier items are background and a done needs a note', () => {
  const p = carryPrompt({ prevTitle: 'Sync', prevDate: 'x', open: [{ id: 'a', text: 'A', owner: 'X', due: 'Fri' }] });
  assert.match(p, /EARLIER meeting, not things said in this one/);
  assert.match(p, /always give the note/);
});
await test('stopping the review removes only that section', () => {
  const md = '# T\n## Summary\n- s\n## Previous Action Items\n| # | A |\n|---|---|\n| 1 | x |\n\n_1 other_\n## Action Items\n| 1 | y |';
  assert.equal(stripReview(md), '# T\n## Summary\n- s\n## Action Items\n| 1 | y |');
  assert.equal(stripReview('# T\n## Summary\n- s'), '# T\n## Summary\n- s');
});
await test('nothing mentioned: one sentence instead of a table of "Not mentioned" rows', () => {
  const s = reviewSection([{ id: 'a', text: 'A' }], []);
  assert.doesNotMatch(s, /\|/);
});
await test('series: a reused Meet room needs the same title; month words are not eaten out of other words', () => {
  const u = 'https://meet.google.com/abc-defg-hij';
  assert.notEqual(seriesKey({ title: 'Board sync', url: u }), seriesKey({ title: 'One to one', url: u }));
  assert.equal(seriesKey({ title: 'Board sync 3 Nov', url: u }), seriesKey({ title: 'Board sync 10 Dec', url: u }));
  assert.notEqual(seriesKey({ title: 'Marketing weekly' }), seriesKey({ title: 'Weekly' }));
  assert.equal(seriesKey({ title: 'Weekly sync January 12' }), 'title:weekly sync');
});
await test('series: the earlier meeting with OPEN actions is the one carried, not a newer one whose actions are all done', () => {
  const day = 86400000, now = Date.now();
  const mk = (id, ago, actions) => ({ id, title: 'Weekly sync', startedAt: now - ago * day, items: { actions } });
  const metas = [mk('a', 14, [{ id: 'x', status: 'open' }]), mk('b', 7, [{ id: 'y', status: 'done' }])];
  assert.equal(previousInSeries({ id: 'n', title: 'Weekly sync', startedAt: now }, metas).id, 'a');
});
await test('meeting type words match whole words only', () => {
  const types = [{ id: 't', match: 'sync' }];
  assert.equal(matchType(types, { title: 'Customer sync' })?.id, 't');
  assert.equal(matchType(types, { title: 'Asynchronous review' }), null);
});
await test('speech that starts like a thinking marker after an opener is kept; a time range is not a note', () => {
  const said = "Okay team. Let's check the dashboard first and go through the quarter numbers carefully today. Looks good, let's move on to the next item.";
  assert.equal(cleanTranscript(said, [], null, { thinking: true }).text, said);
  const agenda = '10:00 - 10:30 is the demo slot and then we break for tea';
  assert.equal(stripNotes(agenda).text, agenda);
});
console.log(`${n} passed`);
