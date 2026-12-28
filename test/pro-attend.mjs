// Attendance matching for the 2 Nov Cadence Call: addresses built from a first name + initial, an initial + surname, and one
// person shown under two spellings.
import assert from 'node:assert/strict';
import { matchPeople } from '../src/attendance.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`);
    process.exitCode = 1;
  }
}

const invited = [
  { email: 'nolang@amnex.com', status: 'invited' },
  { email: 'rmarsh7005@example.com', status: 'yes' },
  { email: 'rory7@amnex.com', status: 'invited' },
  { email: 'nora3@amnex.com', status: 'invited' },
  { email: 'tim@amnex.com', status: 'invited', name: 'Tim Garcia' },
];
const presence = { 'Nolan Gorden': [113, 1597, 20], 'Nolan Goden': [0, 1615, 3], 'Robin Marsh': [73, 1579, 15], 'Tim Garcia': [99, 190, 4], 'Sofia Moon': [291, 2456, 8] };

await test('nolang@ is Nolan Gorden and rmarsh@ is Robin Marsh: both are present, not absent', () => {
  const { rows } = matchPeople(invited, presence);
  const by = (e) => rows.find((r) => r.email === e);
  assert.equal(by('nolang@amnex.com').present?.name, 'Nolan Gorden');
  assert.equal(by('rmarsh7005@example.com').present?.name, 'Robin Marsh');
  assert.equal(by('tim@amnex.com').present?.name, 'Tim Garcia');
  assert.equal(by('rory7@amnex.com').present, null);
  assert.equal(by('nora3@amnex.com').present, null);
});

await test('one person under two spellings is counted once, with the span of both', () => {
  const { rows, uninvited } = matchPeople(invited, presence);
  assert.deepEqual(uninvited.map((u) => u.name), ['Sofia Moon']);
  const n = rows.find((r) => r.email === 'nolang@amnex.com').present;
  assert.equal(n.first, 0);
  assert.equal(n.last, 1615);
});

await test('different people are not merged: another surname, or another first name', () => {
  const { uninvited } = matchPeople([], { 'Alex Jones': [0, 100, 5], 'Alex Brown': [0, 100, 5], 'Jordan Reyes': [0, 100, 5], 'Jordan Reyez': [0, 100, 5], 'Ravi Kumar': [0, 100, 5], 'Ravi Kumari': [0, 100, 5] });
  assert.deepEqual(uninvited.map((u) => u.name).sort(), ['Alex Brown', 'Alex Jones', 'Jordan Reyes', 'Ravi Kumar'].sort());
});

await test('a short address that only looks like a name is not matched to a stranger', () => {
  const { rows } = matchPeople([{ email: 'ravig@amnex.com', status: 'invited' }], { 'Ravi Menon': [0, 100, 5] });
  assert.equal(rows[0].present, null);
});

await test('two invited people whose surnames differ by one letter stay two people', () => {
  const presence = { 'Ravi Patel': [0, 1800, 9], 'Ravi Patil': [10, 1800, 5] };
  const named = [{ email: 'ravi.patel@x.com', name: 'Ravi Patel', status: 'invited' }, { email: 'ravi.patil@x.com', name: 'Ravi Patil', status: 'invited' }];
  for (const inv of [named, named.map(({ name, ...p }) => p)]) {
    const { rows, uninvited } = matchPeople(inv, presence);
    assert.deepEqual(rows.map((r) => r.present?.name), ['Ravi Patel', 'Ravi Patil']);
    assert.equal(uninvited.length, 0);
  }
});

await test('one invitee whose address spells the surname one letter differently is one person', () => {
  const { rows, uninvited } = matchPeople([{ name: 'Nolan Gorden', email: 'nolan.goden@x.com', status: 'invited' }], { 'Nolan Gorden': [113, 1597, 20], 'Nolan Goden': [0, 1615, 3] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].present?.name, 'Nolan Gorden');
  assert.deepEqual(uninvited, []);
});

console.log(`\n${passed} passed`);
