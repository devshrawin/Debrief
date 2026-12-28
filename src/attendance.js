import { cleanPresence } from './iconText.js';
// Who was invited vs who actually joined, and the attendance table for the minutes.
//
// invited: [{ name?, email?, status? }]       from the calendar event (status: yes / no / maybe / invited)
// presence: { "Display name": [firstSeenSec, lastSeenSec, samples] }   sampled from Meet while recording

const norm = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter(Boolean);

// ---- names in another script ------------------------------------------------------------------------------------------
// Meet shows a display name in Devanagari or Malayalam ("अमित कुमार") for someone the invite lists as "Amit Kumar". A rough
// romanisation (good enough for common names, not a transliteration standard) plus a sound-alike key lets the two meet.
const INDIC = /[\u0900-\u097F\u0D00-\u0D7F]/;
export const hasIndic = (s) => INDIC.test(String(s || ''));
const DEV_V = { 'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o' };
const DEV_M = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
const DEV_C = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h' };
const MAL_V = { 'അ': 'a', 'ആ': 'a', 'ഇ': 'i', 'ഈ': 'i', 'ഉ': 'u', 'ഊ': 'u', 'ഋ': 'ru', 'എ': 'e', 'ഏ': 'e', 'ഐ': 'ai', 'ഒ': 'o', 'ഓ': 'o', 'ഔ': 'au' };
const MAL_M = { 'ാ': 'a', 'ി': 'i', 'ീ': 'i', 'ു': 'u', 'ൂ': 'u', 'ൃ': 'ru', 'െ': 'e', 'േ': 'e', 'ൈ': 'ai', 'ൊ': 'o', 'ോ': 'o', 'ൌ': 'au', 'ൗ': 'au' };
const MAL_C = { 'ക': 'k', 'ഖ': 'kh', 'ഗ': 'g', 'ഘ': 'gh', 'ങ': 'ng', 'ച': 'ch', 'ഛ': 'chh', 'ജ': 'j', 'ഝ': 'jh', 'ഞ': 'nj', 'ട': 't', 'ഠ': 'th', 'ഡ': 'd', 'ഢ': 'dh', 'ണ': 'n', 'ത': 'th', 'ഥ': 'th', 'ദ': 'd', 'ധ': 'dh', 'ന': 'n', 'പ': 'p', 'ഫ': 'ph', 'ബ': 'b', 'ഭ': 'bh', 'മ': 'm', 'യ': 'y', 'ര': 'r', 'ല': 'l', 'വ': 'v', 'ശ': 'sh', 'ഷ': 'sh', 'സ': 's', 'ഹ': 'h', 'ള': 'l', 'ഴ': 'zh', 'റ': 'r' };
const MAL_CHILLU = { 'ൺ': 'n', 'ൻ': 'n', 'ർ': 'r', 'ൽ': 'l', 'ൾ': 'l', 'ൿ': 'k' };
const NUKTA = { 'ड': 'r', 'ढ': 'rh', 'ज': 'z', 'फ': 'f', 'क': 'k', 'ख': 'kh', 'ग': 'g' };

export function romanise(text) {
  const out = [];
  for (const word of String(text || '').normalize('NFC').split(/\s+/)) {
    const cs = [...word];
    let r = '';
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      const dev = DEV_C[c];
      const mal = MAL_C[c];
      const base = dev ?? mal;
      if (base !== undefined) {
        const isDev = dev !== undefined;
        const next = cs[i + 1];
        let b = base;
        if (isDev && next === '़') {
          b = NUKTA[c] || base;
          i++;
        } else if (isDev && c === 'ज' && next === '्' && cs[i + 2] === 'ञ') {
          b = 'gy'; // ज्ञ
          i += 2;
        }
        const after = cs[i + 1];
        const mat = isDev ? DEV_M[after] : MAL_M[after];
        if (mat !== undefined) {
          r += b + mat;
          i++;
        } else if (after === '्' || after === '്') {
          r += b; // virama: no vowel after this consonant
          i++;
        } else {
          const atEnd = i + 1 >= cs.length;
          r += isDev && atEnd ? b : b + 'a'; // Hindi drops the last inherent "a" (kumaar), Malayalam says it (Dhanya)
        }
      } else if (DEV_V[c] ?? MAL_V[c]) r += DEV_V[c] ?? MAL_V[c];
      else if (MAL_CHILLU[c]) r += MAL_CHILLU[c];
      else if (c === 'ं' || c === 'ँ' || c === 'ം') r += c === 'ം' ? 'm' : 'n';
      else if (c === 'ः' || c === 'ഃ') r += 'h';
      else if (/[A-Za-z0-9]/.test(c)) r += c;
      else if (/\p{L}/u.test(c)) r += ''; // a letter of another script: nothing to say
    }
    if (r) out.push(r);
  }
  return out.join(' ');
}

// A sound-alike spelling: aspirates, doubled letters and the usual Hindi/Malayalam/English spelling variants fold together
// (Sreejith / Shreejit, Amith / Amit, Vijay / Wijay).
export const phonKey = (s) => String(s || '').toLowerCase()
  .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ph/g, 'p').replace(/f/g, 'p').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/x/g, 'ks')
  .replace(/ch+/g, 'c').replace(/([kgjtdpb])h/g, '$1').replace(/sh/g, 's').replace(/y(?=[^aeiou])/g, 'i').replace(/(.)\1+/g, '$1').replace(/h\b/g, '');
const phonTokens = (id) => id.split(' ').map(phonKey).join(' ');

// Names go into Markdown (tables, lists, the e-mail): a name that is "Eve | x | y" must not split a row and "[a](https://...)" must not
// become a link. Line breaks become spaces; brackets, angle brackets, pipes, backticks and backslashes are escaped.
export const mdText = (s) => String(s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').replace(/[\\`\[\]<>|]/g, (m) => '\\' + m).replace(/:\/\//g, '\\://').trim();

function lev1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1);
}

// The calendar often gives only an e-mail address, while the call shows display names. Debrief remembers which address is
// which name (learned from every meeting where the match was clear, or set by hand) and uses it everywhere.
let KNOWN = new Map();
// One key per mailbox: case, spaces and "+tag" do not make a different person (and gmail ignores dots).
export const emailKey = (e) => {
  const [l = '', d = ''] = String(e || '').trim().toLowerCase().split('@');
  const local = l.split('+')[0];
  return `${/^(gmail|googlemail)\.com$/.test(d) ? local.replace(/\./g, '') : local}@${d}`;
};
export const setEmailNames = (map) => {
  KNOWN = new Map();
  if (map && typeof map === 'object' && !Array.isArray(map)) for (const [k, v] of Object.entries(map)) if (typeof v === 'string' && v.trim()) KNOWN.set(emailKey(k), v.trim());
};
export const knownName = (email) => (email ? KNOWN.get(emailKey(email)) || '' : '');

// "alex8@amnex.com" -> "Alex", "jordan.lee@x.com" -> "Jordan Lee": a readable stand-in until the real name is known.
export function prettyFromEmail(email) {
  const local = String(email || '').split('@')[0];
  const words = local.split('+')[0].split(/[._-]+/).map((w) => w.replace(/\d+$/, '')).filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

// What to call an invitee: the calendar's name, else the name learned for the address, else a readable guess.
// (a very long local part is left as the address: a guess built from it would read as nonsense)
export const personLabel = (p) => p.name || knownName(p.email) || (String(p.email || '').split('@')[0].length <= 30 ? prettyFromEmail(p.email) : '') || p.email || '';

// Names a person can go by: calendar name, email name part, and any dictionary aliases.
function identities(p, entries = []) {
  const ids = new Set();
  const add = (v) => {
    const t = tokens(v);
    if (t.length) ids.add(t.join(' '));
    if (hasIndic(v)) {
      const r = tokens(romanise(v));
      if (r.length) ids.add(r.join(' '));
    }
  };
  add(p.name);
  if (p.email && knownName(p.email)) add(knownName(p.email));
  if (p.email) {
    // "alex8@amnex.com" is "alex", "jordan.lee@x.com" is "jordan lee", "jordanlee678@example.com" is "jordanlee":
    // the numbers people add to make an address unique are not part of the name.
    const local = String(p.email).split('@')[0];
    add(local.replace(/[._-]+/g, ' '));
    add(local.split(/[._-]+/).map((w) => w.replace(/\d+$/, '')).filter(Boolean).join(' '));
  }
  for (const e of entries) {
    const names = [e.name, ...e.aliases].map((x) => tokens(x).join(' '));
    for (const id of [...ids]) if (names.includes(id)) names.forEach((n) => ids.add(n));
  }
  return [...ids];
}

// 1 = same name. Two different people must never be merged: a one-letter-off first name only counts
// when the surnames agree, and a different surname is a different person.
function score(a, b) {
  if (a === b) return 1;
  const ta = a.split(' ');
  const tb = b.split(' ');
  const fa = ta[0];
  const fb = tb[0];
  const sameFirst = fa === fb;
  const closeFirst = !sameFirst && lev1(fa, fb);
  if ((ta.length === 1) !== (tb.length === 1)) {
    const [one, many] = ta.length === 1 ? [ta[0], tb] : [tb[0], ta];
    if (one.length >= 6 && one === many.join('')) return 0.9;
    // "nolang" is Nolan + the start of Gorden, "rmarsh" is R + Marsh: an address built from a first name and an initial, or an initial and a surname
    if (many.length >= 2 && one.length >= 5) {
      const [first, last] = [many[0], many[many.length - 1]];
      if (one.startsWith(first) && one.length > first.length && last.startsWith(one.slice(first.length))) return 0.8;
      if (one === first[0] + last) return 0.8;
    }
  }
  if (!sameFirst && !closeFirst) return 0;
  if (ta.length === 1 || tb.length === 1) return sameFirst ? 0.7 : 0; // first name only: handled with an ambiguity check
  // "Aman S." vs "Aman Sharma": every later word of one must be a prefix of a word of the other.
  const rest = (x, y) => x.slice(1).every((w) => y.slice(1).some((v) => v === w || v.startsWith(w) || w.startsWith(v)));
  const surnames = rest(ta, tb) || rest(tb, ta);
  if (!surnames) return 0;
  return sameFirst ? 0.9 : 0.6;
}

export function matchPeople(invited, presenceIn, { entries = [], myName = '' } = {}) {
  const presence = cleanPresence(presenceIn);
  // "You" is the person running Debrief: their name if known, else the organiser of the invite.
  const owner = (invited || []).find((p) => p.status === 'owner');
  const selfName = myName || owner?.name || owner?.email || '';
  const hereAll = Object.entries(presence || {}).map(([name, v]) => ({ name: /^you$/i.test(name.trim()) && selfName ? selfName : name, first: v[0], last: v[1], samples: v[2] || 1 }));
  // One person shown under two spellings ("Nolan Gorden" and "Nolan Goden"): the same first name and a surname one letter apart
  // is one person in the call, counted once, with the time span of both.
  const here = [];
  // two people who are both on the invite are two people, however alike their surnames (Patel and Patil)
  // name -> which invitees go by it: one invitee can be spelled two ways (the calendar's name and the address)
  const invitedNames = new Map();
  (invited || []).forEach((p, i) => {
    const spelled = prettyFromEmail(p.email);
    for (const n of [p.name, knownName(p.email), spelled?.includes(' ') ? spelled : ''].filter(Boolean).map(norm)) invitedNames.set(n, (invitedNames.get(n) || new Set()).add(i));
  });
  const twoInvitees = (a, b) => {
    const x = invitedNames.get(norm(a));
    const y = invitedNames.get(norm(b));
    return !!x && !!y && ![...x].some((i) => y.has(i));
  };
  for (const h of hereAll) {
    const t = tokens(h.name);
    const twin = here.find((o) => {
      const u = tokens(o.name);
      return !twoInvitees(h.name, o.name) && t.length >= 2 && u.length === t.length && t[0] === u[0] && t[t.length - 1] !== u[u.length - 1] && lev1(t[t.length - 1], u[u.length - 1]) && t.slice(1, -1).join(' ') === u.slice(1, -1).join(' ');
    });
    if (!twin) here.push({ ...h });
    else {
      if (h.samples > twin.samples) twin.name = h.name;
      twin.first = Math.min(twin.first, h.first);
      twin.last = Math.max(twin.last, h.last);
      twin.samples += h.samples;
    }
  }
  const rows = (invited || []).map((p) => ({ ...p, ids: identities(p, entries), match: null }));
  const pairs = [];
  rows.forEach((r, ri) => here.forEach((h, hi) => {
    const hid = identities({ name: h.name }, entries);
    let best = Math.max(0, ...r.ids.flatMap((a) => hid.map((b) => score(a, b))));
    // One side in Devanagari or Malayalam: compare the romanised names by how they sound ("amit kumar" / "amit kumar").
    const cross = hasIndic(h.name) || hasIndic(r.name);
    const key = (id) => (cross ? phonTokens(id) : id);
    if (cross) best = Math.max(best, ...r.ids.flatMap((a) => hid.map((b) => score(phonTokens(a), phonTokens(b)))));
    // A bare first name is only evidence if no other invitee shares that first name.
    if (best > 0 && best < 0.9) {
      const first = key(cross ? hid[hid.length - 1] : hid[0])?.split(' ')[0];
      const sharing = rows.filter((x) => x.ids.some((id) => key(id).split(' ')[0] === first)).length;
      if (sharing > 1) best = 0;
    }
    if (best >= 0.55) pairs.push({ ri, hi, best });
  }));
  pairs.sort((a, b) => b.best - a.best);
  const usedR = new Set();
  const usedH = new Set();
  for (const p of pairs) {
    if (usedR.has(p.ri) || usedH.has(p.hi)) continue;
    usedR.add(p.ri);
    usedH.add(p.hi);
    rows[p.ri].match = here[p.hi];
  }
  // Seen, but their first name fits two or more invitees who were not matched (alex8@ and alex9@ for "Alex Brown"):
  // not guessable, so both sides say so instead of listing a stranger and an absentee.
  const left = here.map((h, i) => ({ h, i })).filter((x) => !usedH.has(x.i));
  const couldBe = new Map();
  const mayBe = new Map();
  for (const { h, i } of left) {
    const first = identities({ name: h.name }, entries)[0]?.split(' ')[0];
    const cands = rows.map((r, ri) => ({ r, ri })).filter((x) => !usedR.has(x.ri) && x.r.ids.some((id) => id.split(' ')[0] === first && id.split(' ').length === 1));
    if (cands.length > 1) {
      couldBe.set(i, cands.map((x) => x.r.email || personLabel(x.r)));
      for (const c of cands) mayBe.set(c.ri, [...(mayBe.get(c.ri) || []), h.name]);
    }
  }
  return {
    rows: rows.map((r, ri) => ({ name: personLabel(r), email: r.email, status: r.status, present: r.match || null, mayBe: mayBe.get(ri) || null })),
    uninvited: here.filter((_, i) => !usedH.has(i)).map((h) => ({ ...h, couldBe: couldBe.get(here.indexOf(h)) || null })),
  };
}

// "Drew Kumar (drew5@amnex.com)": the name when it is known, always with the address, so rows read the same way.
export const withAddress = (r) => (r.email && r.name && !String(r.name).toLowerCase().includes(String(r.email).toLowerCase()) ? `${r.name} (${r.email})` : String(r.name || r.email || ''));
const cell = mdText; // a pipe or line break in a name must not split the table row, nor a [link](url) become a link

// Mailboxes that are a team or a robot, not a person: their "name" in a call is a label, never worth remembering.
const ROLE_LOCAL = /^(support|info|hr|admin|team|sales|accounts?|helpdesk|hello|contact|office|noreply|no-reply|all|dev|it|ops|billing|careers|jobs|mail|service|group|everyone|notetaker)\d*$/i;
const NOT_A_PERSON = /\b(notetaker|note taker|bot|recorder|guest|assistant|room|conference|presentation)\b|\.ai\b|^(you|unnamed voice)\b/i;

// Address -> name for every invitee who was matched to somebody seen in the call. Only a full, real name is kept.
export function learnEmailNames(rows) {
  const out = {};
  for (const r of rows || []) {
    const seen = String(r.present?.name || '');
    if (!r.email || !seen || /@/.test(seen) || ROLE_LOCAL.test(String(r.email).split('@')[0].split(/[._-]/)[0])) continue;
    const clean = seen.replace(/\s*[(\[].*?[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim(); // "Rahul (Presenting)" -> "Rahul"
    const words = clean.split(' ');
    if (words.length < 2 || NOT_A_PERSON.test(clean) || /[()[\]|]/.test(clean) || /^(dr|mr|mrs|ms)\.?\s/i.test(clean)) continue;
    if (words.some((w) => /^[A-Za-zÀ-ɏ]\.?$/.test(w))) continue; // an initial: "Amal R."
    if (clean.toLowerCase() === String(r.email).toLowerCase()) continue;
    out[emailKey(r.email)] = clean;
  }
  return out;
}

const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const RSVP = { yes: 'Accepted', no: 'Declined', maybe: 'Maybe', invited: 'No reply', owner: 'Organiser' };

// Markdown section for the minutes, or '' if there is nothing to say.
export function attendanceMarkdown({ invited, presence: presenceIn, durationSec, entries, myName, whyNoInvite = '' }) {
  const presence = cleanPresence(presenceIn);
  const hasInvited = (invited || []).length > 0;
  const hasPresence = Object.keys(presence || {}).length > 0;
  if (!hasInvited && !hasPresence) return '';
  const { rows, uninvited } = matchPeople(invited, presence, { entries, myName });
  const lateAfter = 180;
  const earlyBefore = 180;
  // "Left early" is measured against the last moment anyone was seen, not against the recording length: the recording
  // can run past the call's last visible moment, and then everyone would look as if they left early.
  const seenEnd = Math.max(0, ...Object.values(presence || {}).map((v) => (Array.isArray(v) ? v[1] : 0)));
  const when = (p) => {
    const notes = [];
    if (p.first > lateAfter && durationSec > 600) notes.push('joined late');
    if (seenEnd && p.last < seenEnd - earlyBefore && durationSec > 600) notes.push('left early');
    return notes.join(', ');
  };
  const lines = ['## Attendance'];
  if (hasInvited && hasPresence) {
    const came = rows.filter((r) => r.present).length;
    lines.push(`${came} of ${rows.length} invited people were seen in the meeting${uninvited.length ? `, plus ${uninvited.length} who could not be matched to the invite` : ''}.`, '');
    lines.push('| Person | Invite | In the meeting | Joined | Left | Note |', '|---|---|---|---|---|---|');
    for (const r of rows) {
      const p = r.present;
      lines.push(`| ${cell(withAddress(r))} | ${RSVP[r.status] || r.status || '—'} | ${p ? 'Yes' : '**Absent**'} | ${p ? mmss(p.first) : '—'} | ${p ? mmss(p.last) : '—'} | ${p ? when(p) : r.mayBe ? `may be ${r.mayBe.map(mdText).join(' or ')}` : ''} |`);
    }
    for (const p of uninvited) lines.push(`| ${cell(p.name)} | ${p.couldBe ? 'Not matched' : 'Not invited'} | Yes | ${mmss(p.first)} | ${mmss(p.last)} | ${[when(p), p.couldBe ? `could be ${p.couldBe.map(mdText).join(' or ')}` : ''].filter(Boolean).join(', ')} |`);
    const absent = rows.filter((r) => !r.present).map((r) => mdText(withAddress(r)));
    if (absent.length) lines.push('', `Not seen in the meeting: ${absent.join(', ')}. Action items for them need to be passed on.`);
  } else if (hasPresence) {
    lines.push(`People seen in the meeting. Nobody can be listed as absent because ${whyNoInvite || 'no calendar invite was found to compare with'}.`, '', '| Person | Joined | Left | Note |', '|---|---|---|---|');
    for (const [name, v] of Object.entries(presence)) lines.push(`| ${cell(/^you$/i.test(name) && myName ? myName : name)} | ${mmss(v[0])} | ${mmss(v[1])} | ${when({ first: v[0], last: v[1] })} |`);
  } else {
    lines.push('Invited:', '', ...rows.map((r) => `- ${mdText(withAddress(r))} (${RSVP[r.status] || r.status || 'invited'})`), '', '_Who actually attended could not be read from the meeting page._');
  }
  lines.push('', hasInvited && hasPresence ? '_"Absent" means not seen: attendance is read from the call page (video tiles), and from speech and captions when those are on, so someone who joined without being on screen may be listed as absent. Check before acting._' : '_Who was in the call is read from the call page and may miss people whose video tile was not on screen._');
  return lines.join('\n');
}
