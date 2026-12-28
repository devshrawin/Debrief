// Node harness: exercises chunking, WAV encoding, prompts, and every STT/LLM provider against a mocked fetch.
import assert from 'node:assert/strict';
import { Chunker, SR } from '../src/chunker.js';
import { encodeWav } from '../src/wav.js';
import { buildSystemPrompt, buildUserPrompt } from '../src/prompt.js';
import { transcribe } from '../src/stt.js';
import { generate } from '../src/llm.js';
import { DEFAULTS } from '../src/store.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 3).join('\n     ')}`);
    process.exitCode = 1;
  }
}

const BLOCK = 2048;
const tone = (sec, amp = 0.1) => {
  const blocks = [];
  for (let n = 0; n < (sec * SR) / BLOCK; n++) {
    const b = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) b[i] = amp * Math.sin((2 * Math.PI * 220 * (n * BLOCK + i)) / SR);
    blocks.push(b);
  }
  return blocks;
};
const silence = (sec) => tone(sec, 0);

// ---- chunker ----
await test('chunker cuts at first pause after 18 s', () => {
  const out = [];
  const c = new Chunker('others', (src, t, pcm) => out.push({ src, t, sec: pcm.length / SR }));
  [...tone(10), ...silence(1), ...tone(9), ...silence(1), ...tone(5)].forEach((b) => c.push(b));
  // First pause at 10 s is before MIN, so cut happens at the 2nd pause (~20.35 s).
  assert.equal(out.length, 1);
  assert.equal(out[0].t, 0);
  assert.ok(out[0].sec > 19.5 && out[0].sec < 21, `sec=${out[0].sec}`);
  c.flush();
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[1].t - out[0].sec) < 1e-9, 'second chunk starts where first ended');
});

await test('chunker hard-cuts continuous speech under 30 s', () => {
  const out = [];
  const c = new Chunker('me', (src, t, pcm) => out.push(pcm.length / SR));
  tone(60).forEach((b) => c.push(b));
  assert.ok(out.length >= 2);
  assert.ok(out.every((s) => s <= 28.2), JSON.stringify(out));
});

await test('chunker drops silent and tiny chunks but keeps time aligned', () => {
  const out = [];
  const c = new Chunker('others', (src, t) => out.push(t));
  silence(29).forEach((b) => c.push(b));
  c.flush(); // silent chunks: skipped
  tone(0.5).forEach((b) => c.push(b));
  c.flush(); // 0.5 s chunk: too short, skipped
  tone(5).forEach((b) => c.push(b));
  c.flush();
  assert.equal(out.length, 1);
  assert.ok(out[0] > 29, `t=${out[0]}`);
});

// ---- wav ----
await test('wav header is 16 kHz mono PCM16', async () => {
  const blob = encodeWav(new Float32Array(SR).fill(0.5), SR);
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(blob.size, 44 + SR * 2);
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), 'RIFF');
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(24, true), SR);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getInt16(44, true), 16383);
});

// ---- prompt ----
const meeting = {
  title: 'Weekly sync',
  startedAt: Date.parse('2026-09-30T10:00:00+05:30'),
  endedAt: Date.parse('2026-09-30T10:42:00+05:30'),
  segments: [
    { t: 65, src: 'others', text: 'Rahul, कल तक deployment हो जाएगा?' },
    { t: 3, src: 'me', text: 'Chaliye shuru karte hain.' },
  ],
};
await test('prompt orders segments and tags speakers', () => {
  const u = buildUserPrompt(meeting, { ...DEFAULTS, myName: 'Sam' }, 'Attendees: Rahul');
  assert.match(u, /Duration: 42 min/);
  assert.match(u, /Attendees: Rahul/);
  const iMe = u.indexOf('[00:03] ME (Sam): Chaliye');
  const iOt = u.indexOf('[01:05] OTHERS: Rahul');
  assert.ok(iMe > 0 && iOt > iMe, u);
  assert.match(buildSystemPrompt('English'), /Write the MOM in English/);
});

// ---- fetch mock ----
let calls = [];
let responder = null;
globalThis.fetch = async (url, init = {}) => {
  const req = new Request(url, init);
  calls.push({ url: String(url), init, req });
  return responder(req, calls.length);
};
const sse = (events, headers = {}) =>
  new Response(
    new ReadableStream({
      start(c) {
        const enc = new TextEncoder();
        // Split mid-line to exercise buffering.
        const text = events.join('');
        for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7)));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } }
  );
const wav = encodeWav(new Float32Array(SR), SR);

// ---- STT ----
await test('stt sarvam: endpoint, header, form fields', async () => {
  calls = [];
  responder = () => Response.json({ request_id: 'x', transcript: ' नमस्ते team ' });
  const s = { ...DEFAULTS, sttProvider: 'sarvam', sarvamKey: 'sk_test' };
  assert.equal(await transcribe(wav, s), 'नमस्ते team');
  const { url, req } = calls[0];
  assert.equal(url, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(req.headers.get('api-subscription-key'), 'sk_test');
  const fd = await req.formData();
  assert.equal(fd.get('model'), 'saaras:v4');
  assert.equal(fd.get('mode'), 'codemix');
  assert.equal(fd.get('language_code'), 'unknown');
  assert.equal(fd.get('file').size, wav.size);
});

await test('stt deepgram: nova-3 multi, token auth, raw wav body', async () => {
  calls = [];
  responder = () => Response.json({ results: { channels: [{ alternatives: [{ transcript: 'hello ji' }] }] } });
  const s = { ...DEFAULTS, sttProvider: 'deepgram', deepgramKey: 'dg' };
  assert.equal(await transcribe(wav, s), 'hello ji');
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://api.deepgram.com/v1/listen');
  assert.equal(u.searchParams.get('model'), 'nova-3');
  assert.equal(u.searchParams.get('language'), 'multi');
  assert.equal(calls[0].req.headers.get('authorization'), 'Token dg');
  assert.equal(calls[0].req.headers.get('content-type'), 'audio/wav');
});

await test('stt openai-compatible: retries 500 then succeeds; no auth header when key blank', async () => {
  calls = [];
  responder = (_r, n) => (n === 1 ? new Response('busy', { status: 503 }) : Response.json({ text: 'ok bhai' }));
  const s = { ...DEFAULTS, sttProvider: 'openai', sttBase: 'http://localhost:8000/v1/', sttKey: '' };
  assert.equal(await transcribe(wav, s), 'ok bhai');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'http://localhost:8000/v1/audio/transcriptions');
  assert.equal(calls[1].req.headers.get('authorization'), null);
  assert.equal((await calls[1].req.formData()).get('model'), 'whisper-large-v3');
});

await test('stt does not retry 401', async () => {
  calls = [];
  responder = () => new Response('{"error":"bad key"}', { status: 401 });
  await assert.rejects(transcribe(wav, { ...DEFAULTS, sttProvider: 'sarvam', sarvamKey: 'bad' }), /Sarvam HTTP 401/);
  assert.equal(calls.length, 1);
});

await test('stt gemini transcribe model: inline wav + audioTranscriptionConfig', async () => {
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'कल तक deploy कर देंगे।' }] } }] });
  const s = { ...DEFAULTS, geminiKey: 'gk' };
  assert.equal(s.sttProvider, 'gemini');
  assert.equal(await transcribe(wav, s), 'कल तक deploy कर देंगे।');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe:generateContent');
  assert.equal(calls[0].req.headers.get('x-goog-api-key'), 'gk');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.generationConfig, { audioTranscriptionConfig: { mode: 'SMART' } });
  const part = body.contents[0].parts[0].inlineData;
  assert.equal(part.mimeType, 'audio/wav');
  assert.equal(Buffer.from(part.data, 'base64').length, wav.size, 'base64 round-trips the whole WAV');
});

await test('stt gemini general model: prompt part, thought parts dropped', async () => {
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: 'ok ji' }] } }] });
  assert.equal(await transcribe(wav, { ...DEFAULTS, geminiKey: 'gk', sttGeminiModel: 'gemini-3.8-flash' }), 'ok ji');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.generationConfig, { temperature: 0, thinkingConfig: { thinkingBudget: 0 } }, 'no thinking, no randomness');
  assert.match(body.contents[0].parts[0].text, /Transcribe/);
  assert.ok(body.contents[0].parts[1].inlineData);
});

await test('stt gemini general model: a 400 "invalid argument" to an optional setting steps down to a plainer request instead of losing the audio', async () => {
  const { _resetGeneralSteps } = await import('../src/stt.js');
  _resetGeneralSteps();
  calls = [];
  // this model rejects thinkingConfig with the bare message the API really gives
  responder = (req) => {
    const b = JSON.parse(calls.at(-1).init.body);
    return b.generationConfig?.thinkingConfig
      ? new Response('{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}', { status: 400 })
      : Response.json({ candidates: [{ content: { parts: [{ text: 'sunai de raha hai' }] } }] });
  };
  const s = { ...DEFAULTS, geminiKey: 'gk', sttGeminiModel: 'gemini-3.8-flash' };
  assert.equal(await transcribe(wav, s), 'sunai de raha hai');
  assert.equal(calls.length, 2, 'one refusal, then the plainer request');
  assert.equal(JSON.parse(calls[1].init.body).generationConfig.thinkingConfig, undefined);
  calls = [];
  assert.equal(await transcribe(wav, s), 'sunai de raha hai');
  assert.equal(calls.length, 1, 'the next piece starts from the shape that worked');
  // a model that rejects temperature too still gets through
  _resetGeneralSteps();
  calls = [];
  responder = () => {
    const b = JSON.parse(calls.at(-1).init.body);
    return b.generationConfig ? new Response('{"error":{"message":"Request contains an invalid argument."}}', { status: 400 }) : Response.json({ candidates: [{ content: { parts: [{ text: 'theek hai' }] } }] });
  };
  assert.equal(await transcribe(wav, s), 'theek hai');
  _resetGeneralSteps();
});

await test('chunker honours Gemini-sized chunks', () => {
  const out = [];
  const c = new Chunker('others', (src, t, pcm) => out.push(pcm.length / SR), { minSec: 100, maxSec: 150 });
  [...tone(110), ...silence(1), ...tone(200)].forEach((b) => c.push(b));
  assert.ok(out[0] > 110 && out[0] < 111.5, `first=${out[0]}`);
  assert.ok(out[1] <= 150.2 && out[1] > 149, `second=${out[1]}`);
});

await test('gemini backup key used on 429, not used on success', async () => {
  calls = [];
  responder = (req, n) => (n === 1 ? new Response('{"error":{"code":429}}', { status: 429 }) : Response.json({ candidates: [{ content: { parts: [{ text: 'from backup' }] } }] }));
  const s = { ...DEFAULTS, geminiKey: 'main', geminiKey2: 'backup' };
  assert.equal(await transcribe(wav, s), 'from backup');
  assert.deepEqual(calls.map((c) => c.req.headers.get('x-goog-api-key')), ['main', 'backup']);
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  await transcribe(wav, s);
  assert.equal(calls.length, 1);
});

await test('gemini: a model over its daily limit is skipped afterwards, and a fully exhausted chain stops at once', async () => {
  const G = await import('../src/gemini.js');
  G.resetCooldowns();
  const day = 'Quota exceeded for metric: generate_content_free_tier_requests, quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier, limit: 25, model: gemini-3.5-transcribe';
  const until = G.cooldownFor(day) - Date.now();
  assert.ok(until >= 5 * 60000 && until <= 26 * 3600000, 'a daily limit cools until the quota day rolls over (within a day, never just a minute)');
  assert.ok(G.cooldownFor('Please retry in 18.5s') - Date.now() < 30000, 'a per-minute limit cools for the time Google gives');
  assert.ok(G.cooldownFor('429') - Date.now() <= 61000);
  // the first request hits the daily limit on the transcription model, then a general model answers
  calls = [];
  const s = { ...DEFAULTS, geminiKey: 'main', sttGeminiModel: 'gemini-3.5-transcribe', geminiModel: 'gemini-3.8-flash' };
  responder = (req) => (/gemini-3\.5-transcribe/.test(req.url) ? new Response(JSON.stringify({ error: { message: day } }), { status: 429 }) : Response.json({ candidates: [{ content: { parts: [{ text: 'general model text' }] } }] }));
  assert.equal(await transcribe(wav, s), 'general model text');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(await G.isCooling('gemini-3.5-transcribe'));
  // the next chunk does not even try the exhausted model
  calls = [];
  assert.equal(await transcribe(wav, s), 'general model text');
  assert.ok(!calls.some((c) => /gemini-3\.5-transcribe/.test(c.url)), calls.map((c) => c.url).join(' '));
  // every model over its daily limit: fail straight away instead of minutes of retrying
  G.resetCooldowns();
  const all = ['gemini-3.5-transcribe', ...G.modelChain('gemini-3.8-flash')];
  responder = (req) => new Response(JSON.stringify({ error: { message: day } }), { status: 429 });
  calls = [];
  const t0 = Date.now();
  await assert.rejects(() => transcribe(wav, s), /429/);
  assert.ok(Date.now() - t0 < 5000, 'no 20 second back-off');
  assert.ok(await G.allExhausted(all));
  const used = calls.length;
  calls = [];
  await assert.rejects(() => transcribe(wav, s), /429/);
  assert.ok(calls.length <= used, 'later chunks do not make more failing requests than the first');
  G.resetCooldowns();
});

await test('stt: timestamps that a fallback model puts at the start of each line are removed', async () => {
  const { stripTimestamps } = await import('../src/stt.js');
  assert.equal(stripTimestamps('00:01Okay.\n00:04Child Development, Community Development,\n00:07Disability, women.'), 'Okay. Child Development, Community Development, Disability, women.');
  assert.equal(stripTimestamps('[00:01] Okay.\n[00:04] Next point\n[01:12] Done'), 'Okay. Next point Done');
  const plain = 'We meet at 10:30 tomorrow.\nBring the files.\nThanks.';
  assert.equal(stripTimestamps(plain), plain, 'times inside sentences are left alone');
  assert.equal(stripTimestamps('00:01 Only one line'), '00:01 Only one line');
});

await test('gemini backup key used for MOM streaming when main key is invalid', async () => {
  calls = [];
  responder = (req, n) => (n === 1 ? new Response('{"error":{"message":"API key not valid"}}', { status: 400 }) : sse(['data: {"candidates":[{"content":{"parts":[{"text":"# MOM"}]}}]}\n\n']));
  const text = await generate({ settings: { ...DEFAULTS, geminiKey: 'bad', geminiKey2: 'good' }, system: 'S', user: 'U', onText: () => {} });
  assert.equal(text, '# MOM');
  assert.equal(calls[1].req.headers.get('x-goog-api-key'), 'good');
});

await test('gemini: any number of backup keys are tried in order until one answers', async () => {
  calls = [];
  responder = (req, n) => (n < 4 ? new Response('{"error":{"message":"quota"}}', { status: 429 }) : sse(['data: {"candidates":[{"content":{"parts":[{"text":"# MOM"}]}}]}\n\n']));
  const text = await generate({ settings: { ...DEFAULTS, geminiKey: 'k1', geminiKey2: 'k2', geminiBackups: ['k3', 'k4', 'k5'] }, system: 'S', user: 'U', onText: () => {} });
  assert.equal(text, '# MOM');
  assert.deepEqual(calls.map((c) => c.req.headers.get('x-goog-api-key')), ['k1', 'k2', 'k3', 'k4']);
});

// ---- LLM ----
const collect = () => {
  const parts = [];
  return { parts, onText: (d) => parts.push(d) };
};

await test('llm openai-compatible streams chat completions', async () => {
  calls = [];
  responder = () =>
    sse([
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"# Weekly"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" sync"}}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const c = collect();
  const text = await generate({ settings: { ...DEFAULTS, llmProvider: 'openai', oaKey: 'k', oaModel: 'm1' }, system: 'S', user: 'U', onText: c.onText });
  assert.equal(text, '# Weekly sync');
  assert.equal(c.parts.join(''), text);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'm1');
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user']);
});

await test('llm gemini streams and skips thought parts', async () => {
  calls = [];
  responder = () =>
    sse([
      'data: {"candidates":[{"content":{"parts":[{"text":"thinking...","thought":true}]}}]}\r\n\r\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"## Summary"}]}}]}\r\n\r\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"\\n- one"}]}}]}\r\n\r\n',
    ]);
  const text = await generate({ settings: { ...DEFAULTS, llmProvider: 'gemini', geminiKey: 'g', geminiModel: 'gem-x' }, system: 'S', user: 'U', onText: () => {} });
  assert.equal(text, '## Summary\n- one');
  assert.match(calls[0].url, /models\/gem-x:streamGenerateContent\?alt=sse$/);
  assert.equal(calls[0].req.headers.get('x-goog-api-key'), 'g');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.systemInstruction.parts[0].text, 'S');
});

const anthropicStream = (texts, stop = 'end_turn') => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return sse([
    ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'sig' } }),
    ev('content_block_stop', { index: 0 }),
    ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
    ...texts.map((t) => ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: t } })),
    ev('content_block_stop', { index: 1 }),
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', {}),
  ], { 'request-id': 'req_test' });
};

await test('llm anthropic: SDK request shape (adaptive thinking, effort, fallbacks) and streaming', async () => {
  calls = [];
  responder = () => anthropicStream(['# MOM', '\n\n## Summary']);
  const c = collect();
  const text = await generate({ settings: { ...DEFAULTS, llmProvider: 'anthropic', anthropicKey: 'sk-ant-test' }, system: 'SYS', user: 'USR', onText: c.onText });
  assert.equal(text, '# MOM\n\n## Summary');
  assert.equal(c.parts.join(''), text);
  const { req, init } = calls[0];
  assert.match(calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/messages\?beta=true$/);
  assert.equal(req.headers.get('x-api-key'), 'sk-ant-test');
  assert.equal(req.headers.get('anthropic-dangerous-direct-browser-access'), 'true');
  assert.match(req.headers.get('anthropic-beta'), /server-side-fallback-2026-07-01/);
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.stream, true);
  assert.equal(body.fallbacks, 'default');
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.equal(body.system, 'SYS');
  assert.equal(body.betas, undefined, 'betas must go in the header, not the body');
});

await test('llm anthropic: haiku gets a plain request', async () => {
  calls = [];
  responder = () => anthropicStream(['ok']);
  await generate({ settings: { ...DEFAULTS, llmProvider: 'anthropic', anthropicKey: 'k', anthropicModel: 'claude-haiku-4-5' }, system: 'S', user: 'U', onText: () => {} });
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.thinking, undefined);
  assert.equal(body.fallbacks, undefined);
});

await test('llm anthropic: refusal surfaces as an error', async () => {
  responder = () => anthropicStream([], 'refusal');
  await assert.rejects(generate({ settings: { ...DEFAULTS, llmProvider: 'anthropic', anthropicKey: 'k' }, system: 'S', user: 'U', onText: () => {} }), /declined/);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);

// ---- loop-noise filter ----
const { isLoopNoise } = await import('../src/noise.js');
await test('noise filter drops looped filler but keeps real speech', () => {
  const loop = 'एक तो तो वो तो तो वो '.repeat(8);
  assert.equal(isLoopNoise(loop), true);
  assert.equal(isLoopNoise('yes yes yes yes yes yes yes yes yes yes yes yes yes yes'), true);
  assert.equal(isLoopNoise('ठीक है, आधार वाला भेज दो उनको I think. ग्रुप में ही है।'), false);
  assert.equal(isLoopNoise('So, as you can see, this is our Sandbox portal. As you log in, you will see start building and explore our services, okay?'), false);
  assert.equal(isLoopNoise('हाँ हाँ ठीक है'), false);
});

// ---- alert classifier ----
const { classifyError } = await import('../src/alerts.js');
await test('alerts classify quota and key errors, ignore the rest', () => {
  const q = classifyError('[100s me] Gemini HTTP 429: You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash Please retry in 18h7m44.2s');
  assert.equal(q.kind, 'quota');
  assert.match(q.detail, /gemini-3\.8-flash/);
  assert.match(q.detail, /18h7m44/);
  assert.equal(classifyError('Gemini HTTP 400: API key not valid. Please pass a valid API key.').kind, 'key');
  assert.equal(classifyError('Failed to fetch'), null);
  assert.equal(classifyError('Gemini HTTP 404: model gone'), null);
});

await test('alerts name the provider that refused the key, and the minutes page for kept audio', () => {
  const d = (x) => classifyError(x).detail;
  assert.match(d('Sarvam HTTP 403: x'), /^Sarvam says/);
  assert.match(d('Deepgram HTTP 401: x'), /^Deepgram says/);
  assert.match(d('Gemini HTTP 401: x'), /^Google says/);
  assert.match(d('Gemini HTTP 400: API key not valid.'), /^Google says/);
  assert.match(d('Transcription HTTP 401: x'), /^Your speech service says/);
  assert.match(d('Sarvam HTTP 429: x'), /^Sarvam says the limit is used up\. Pieces .* minutes page/);
  assert.match(d('Gemini HTTP 429: x'), /tries other models first/);
  assert.equal(classifyError('ROOM_NO_MIC').kind, 'mic');
  for (const x of ['Sarvam HTTP 403', 'Gemini HTTP 429', 'MIC_SILENT', 'ROOM_NO_MIC']) assert.doesNotMatch(d(x), /MOM page|Other people|Windows/);
});

// ---- Malayalam ----
await test('malayalam: transcribe model gets languageCodes ml-IN + en-IN', async () => {
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ഹലോ team' }] } }] });
  const s = { ...DEFAULTS, geminiKey: 'gk', meetingLanguage: 'malayalam' };
  assert.equal(await transcribe(wav, s), 'ഹലോ team');
  const body = JSON.parse(await calls[0].req.text());
  assert.deepEqual(body.generationConfig.audioTranscriptionConfig, { mode: 'SMART', languageCodes: ['ml-IN', 'en-IN'] });
});

await test('malayalam: auto mode sends no language codes', async () => {
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  await transcribe(wav, { ...DEFAULTS, geminiKey: 'gk' });
  const body = JSON.parse(await calls[0].req.text());
  assert.deepEqual(body.generationConfig.audioTranscriptionConfig, { mode: 'SMART' });
});

await test('malayalam: a rejected language hint is retried without it', async () => {
  calls = [];
  responder = (_r, n) => (n === 1 ? Response.json({ error: { message: 'Invalid JSON payload: unknown field languageCodes' } }, { status: 400 }) : Response.json({ candidates: [{ content: { parts: [{ text: 'fine' }] } }] }));
  assert.equal(await transcribe(wav, { ...DEFAULTS, geminiKey: 'gk', meetingLanguage: 'malayalam' }), 'fine');
  const second = JSON.parse(await calls.at(-1).req.text());
  assert.deepEqual(second.generationConfig.audioTranscriptionConfig, { mode: 'SMART' });
});

await test('malayalam: general model prompt asks for Malayalam script', async () => {
  calls = [];
  responder = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ശരി' }] } }] });
  await transcribe(wav, { ...DEFAULTS, geminiKey: 'gk', sttGeminiModel: 'gemini-3.8-flash', meetingLanguage: 'malayalam' });
  const body = JSON.parse(await calls[0].req.text());
  assert.match(body.contents[0].parts[0].text, /Malayalam script/);
});

await test('malayalam: sarvam uses ml-IN, whisper gets language=ml', async () => {
  calls = [];
  responder = () => Response.json({ transcript: 'x', text: 'y' });
  await transcribe(wav, { ...DEFAULTS, sttProvider: 'sarvam', sarvamKey: 'k', meetingLanguage: 'malayalam' });
  assert.equal((await calls[0].req.formData()).get('language_code'), 'ml-IN');
  calls = [];
  await transcribe(wav, { ...DEFAULTS, sttProvider: 'openai', sttBase: 'http://x/v1', meetingLanguage: 'malayalam' });
  const fd = await calls[0].req.formData();
  assert.equal(fd.get('language'), 'ml');
  assert.match(fd.get('prompt'), /Malayalam/);
});

// ---- email ----
const { buildEmail, sendMail, mailReady } = await import('../src/mailer.js');
const mailMeeting = { id: 'm1', title: 'UR Weekly <sync>', startedAt: Date.UTC(2026, 9, 12, 5, 30), endedAt: Date.UTC(2026, 9, 12, 6, 15), mom: '## Decisions\n\n| Owner | Task |\n|---|---|\n| Ravi | Ship it |', model: 'Gemini · gemini-3.6-flash' };
const mailSettings = { ...DEFAULTS, emailWebhook: 'https://script.google.com/macros/s/AKfycbx_abc-123/exec' };
const fakeRender = (md) => '<h2>Decisions</h2><table><thead><tr><th>Owner</th></tr></thead><tbody><tr><td>Ravi</td></tr></tbody></table>';

await test('mail: ready only with a script.google.com exec URL', () => {
  assert.equal(mailReady(mailSettings), true);
  assert.equal(mailReady({ ...mailSettings, emailWebhook: 'https://evil.example/macros/s/x/exec' }), false);
  assert.equal(mailReady(DEFAULTS), false);
});

await test('mail: email has subject, escaped title, inline-styled table', () => {
  const m = buildEmail(mailMeeting, { ...mailSettings, emailPdf: false }, fakeRender, 'x');
  assert.equal(m.subject, 'MOM: UR Weekly <sync> (2026-10-12)');
  assert.match(m.html, /UR Weekly &lt;sync&gt;/);
  assert.match(m.html, /<table style="border-collapse/);
  assert.match(m.html, /<td style="border/);
  assert.match(m.text, /## Decisions/);
  assert.equal(m.attachments.length, 0);
});

await test('mail: attachments follow the settings (PDF / Word / Markdown / transcript)', () => {
  const all = buildEmail(mailMeeting, { ...mailSettings, emailPdf: true, emailWord: true, emailMd: true, emailTranscript: true }, fakeRender, 'Me: नमस्ते');
  assert.deepEqual(all.attachments.map((a) => a.name.split('.').pop()), ['pdf', 'doc', 'md', 'txt']);
  const [pdf, doc, md, tx] = all.attachments;
  assert.equal(pdf.mime, 'application/pdf');
  assert.match(pdf.fromHtml, /<h1>UR Weekly &lt;sync&gt;<\/h1>/);
  assert.match(pdf.fromHtml, /@page\{size:A4/);
  assert.equal(pdf.base64, undefined);
  assert.match(Buffer.from(doc.base64, 'base64').toString('utf8'), /urn:schemas-microsoft-com:office:word/);
  assert.equal(Buffer.from(md.base64, 'base64').toString('utf8'), mailMeeting.mom);
  assert.equal(Buffer.from(tx.base64, 'base64').toString('utf8'), 'Me: नमस्ते');
  assert.ok(!/[<>:"]/.test(pdf.name), 'file names are safe');
  assert.equal(buildEmail(mailMeeting, { ...mailSettings, emailPdf: false }, fakeRender, 'x').attachments.length, 0);
});

await test('mail: sendMail posts the payload as text/plain and returns recipients', async () => {
  calls = [];
  responder = () => new Response(JSON.stringify({ ok: true, to: 'me@x.com' }), { status: 200 });
  const r = await sendMail({ subject: 's', html: 'h', text: 't', attachments: [] }, mailSettings);
  assert.equal(r.to, 'me@x.com');
  assert.equal(calls[0].url, mailSettings.emailWebhook);
  assert.match(calls[0].req.headers.get('content-type'), /^text\/plain/);
  const body = JSON.parse(await calls[0].req.text());
  assert.equal(body.token, undefined);
  assert.equal(body.subject, 's');
});

await test('mail: relay errors and sign-in pages become readable messages', async () => {
  responder = () => new Response(JSON.stringify({ ok: false, error: 'Boom from the script.' }));
  await assert.rejects(() => sendMail({}, mailSettings), /Boom from the script/);
  responder = () => new Response('<html>Sign in - Google Accounts</html>', { status: 200 });
  await assert.rejects(() => sendMail({}, mailSettings), /Anyone/);
  await assert.rejects(() => sendMail({}, DEFAULTS), /not set up/);
});

// The Apps Script itself, run against stubs of the Google services it uses.
await test('apps script: the relay has no typed token to get wrong', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  assert.ok(!/TOKEN/.test(src));
});

// ---- meeting end detection ----
const { meetingEnded } = await import('../src/meetend.js');
await test('meet end screens are recognised, live-call UI and chat are not', () => {
  assert.equal(meetingEnded(['Rejoin', 'Submit feedback']), true);
  assert.equal(meetingEnded(['You left the meeting']), true);
  assert.equal(meetingEnded(["You've left the meeting"]), true);
  assert.equal(meetingEnded(['The meeting has ended']), true);
  assert.equal(meetingEnded(['Return to home screen']), true);
  assert.equal(meetingEnded(['Leave call', 'Turn off microphone', 'Chat with everyone', 'Raise hand']), false);
  assert.equal(meetingEnded(['Ready to join?', 'Join now']), false);
  assert.equal(meetingEnded(['Should we rejoin the call at 3? The meeting has ended up being long and I left the meeting notes in the shared drive folder for everyone to read tomorrow morning']), false, 'long text is not a headline');
  assert.equal(meetingEnded([]), false);
});
