// Error texts per speech service, the amber call glow leaving with its page, and the docs naming only things that exist.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
const { send, state, listeners } = await import('./bg-harness.mjs');
const { classifyError } = await import('../src/alerts.js');

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`);
  }
}
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await test('only Gemini errors speak of Google, backup keys or other models', () => {
  for (const provider of ['gemini', 'sarvam', 'deepgram', 'openai']) {
    const key = classifyError('HTTP 401: unauthorized', provider);
    const quota = classifyError('HTTP 429: rate limit, retry in 1h2m3.4s', provider);
    assert.equal(key.provider, provider);
    assert.equal(quota.provider, provider);
    assert.match(quota.detail, /resets in about 1h2m3/);
    assert.match(quota.detail, /minutes page/);
    const said = `${key.detail} ${quota.detail}`;
    assert.equal(/Google|backup key|other models|free-tier/.test(said), provider === 'gemini', said);
    assert.match(key.detail, provider === 'gemini' ? /Get started/ : /Speech to text/);
  }
  assert.match(classifyError('401', 'deepgram').detail, /^Deepgram says/);
  assert.match(classifyError('401').detail, /^Google says/);
  assert.doesNotMatch(read('src/alerts.js'), /General|Windows|MOM page/);
});

await test('the call glow ends when the tab leaves the call page, not on a change of query or hash', async () => {
  const update = async (info, url) => {
    for (const f of listeners.tabsUpdated) await f(5, info, { id: 5, url });
    await wait(20);
  };
  const call = 'https://meet.google.com/abc-defg-hij';
  const glowing = async () => {
    state.icon[5] = 'untouched';
    await wait(700);
    return state.icon[5] !== 'untouched';
  };
  await update({ url: call }, call);
  assert.ok(await glowing());
  await update({ url: `${call}#chat` }, `${call}#chat`);
  await update({ url: `${call}?authuser=1` }, `${call}?authuser=1`);
  await update({ status: 'loading' }, call);
  assert.ok(await glowing(), 'same page');
  const other = 'https://meet.google.com/xyz-abcd-efg';
  await update({ url: other }, other);
  assert.ok(await glowing(), 'another call');
  await update({ url: 'https://news.example.com/' }, 'https://news.example.com/');
  assert.ok(!state.badge[5]);
  assert.equal(await glowing(), false, 'no more icon changes');
  // a glow the page itself reported (another meeting app)
  await send({ type: 'in-call', on: true }, { id: 'testid', tab: { id: 5, url: 'https://app.zoom.us/wc/1' }, url: 'https://app.zoom.us/wc/1' });
  await wait(20);
  assert.ok(await glowing());
  await update({ url: 'https://news.example.com/' }, 'https://news.example.com/');
  assert.equal(await glowing(), false);
});

await test('every npm script and test file the README and testing notes name exists', () => {
  const scripts = JSON.parse(read('package.json')).scripts;
  for (const f of ['README.md', 'docs/TESTING.md']) {
    const text = read(f);
    for (const [, s] of text.matchAll(/npm run ([\w:-]+)/g)) assert.ok(scripts[s], `${f}: npm run ${s}`);
    for (const [name] of text.matchAll(/test\/[\w/-]+\.mjs/g)) assert.ok(existsSync(new URL(`../${name}`, import.meta.url)), `${f}: ${name}`);
  }
  for (const f of ['README.md', 'docs/SETUP.md', 'docs/LOCAL.md']) assert.doesNotMatch(read(f), /General →|Stop & write MOM|Meeting language/, f);
  assert.doesNotMatch(read('docs/SETUP.md'), /never the recording/); // a short clip of a saved voice is kept
  const short = read('docs/STORE.md').split('## Short description')[1].split('## Long')[0].split('\n').slice(1).join('').trim();
  assert.ok(short.length <= 132, `${short.length} characters`);
});

await test('the app names no page or button that does not exist', () => {
  const files = [...readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `src/${f}`), ...readdirSync(new URL('../extension/', import.meta.url)).filter((f) => f.endsWith('.html')).map((f) => `extension/${f}`)];
  for (const f of files) assert.doesNotMatch(read(f), /Grant microphone|General page|Open General|in General\b|Check page detection|Keep the tab open until|Set up an LLM/, f);
});

process.exit(failed ? 1 : 0);
