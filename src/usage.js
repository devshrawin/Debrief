import { chunkSecs } from './chunker.js';
// Local API usage tracking. Debrief makes every call itself, so it can count them; Google does not
// expose remaining free quota, so "left today" is an estimate against limits learned from 429 replies
// or typed in by the user. Days roll over at midnight Pacific time, when Gemini's daily quota resets.

const FIELDS = ['req', 'fail', 'rl', 'tin', 'tout', 'audioSec'];

// One formatter for every call: building one per call made nextQuotaReset create about 1500 of them.
const PACIFIC_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' });
export function dayKey(date = new Date()) {
  return PACIFIC_DAY.format(date);
}
// The calendar day `n` days from a "YYYY-MM-DD" key, by calendar arithmetic (a day is not always 24 hours across a clock change).
export function shiftDay(key, n) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const rowKey = (e) => `${e.provider}|${e.model || '-'}|${e.kind}`;

// Pure: returns a new usage object with the entry added.
export function addEntry(usage, e, now = new Date()) {
  const next = { ...(usage || {}) };
  const day = dayKey(now);
  const rows = { ...(next[day] || {}) };
  const key = rowKey(e);
  const row = { req: 0, fail: 0, rl: 0, tin: 0, tout: 0, audioSec: 0, ...(rows[key] || {}) };
  row.req += e.req || 0;
  row.fail += e.fail ? 1 : 0;
  row.rl += e.rl ? 1 : 0;
  row.tin += e.tin || 0;
  row.tout += e.tout || 0;
  row.audioSec += e.audioSec || 0;
  rows[key] = row;
  next[day] = rows;
  // Keep about two months.
  const keep = new Date(now.getTime() - 62 * 86400000);
  for (const d of Object.keys(next)) if (d < dayKey(keep)) delete next[d];
  return next;
}

// Totals per provider/model/kind over the last `days` days (1 = today).
export function summarize(usage, days = 1, now = new Date()) {
  const out = {};
  let key = dayKey(now);
  for (let i = 0; i < days; i++, key = shiftDay(key, -1)) {
    const rows = (usage || {})[key] || {};
    for (const [key, r] of Object.entries(rows)) {
      const [provider, model, kind] = key.split('|');
      const t = (out[key] ||= { provider, model, kind, req: 0, fail: 0, rl: 0, tin: 0, tout: 0, audioSec: 0 });
      for (const f of FIELDS) t[f] += r[f] || 0;
    }
  }
  return Object.values(out).sort((a, b) => b.req - a.req);
}

// "limit: 20, model: gemini-3.8-flash" appears in Gemini quota errors.
export function learnLimit(text) {
  const s = String(text || '');
  const limit = Number((s.match(/limit:\s*(\d+)/i) || [])[1]);
  const model = (s.match(/model:\s*([\w.-]+)/i) || [])[1];
  return limit && model ? { model, limit } : null;
}

// User-entered limits, one "model=number" per line, override learned ones.
export function parseLimits(text) {
  const out = {};
  for (const line of String(text || '').split(/\n/)) {
    const m = line.match(/^\s*([\w.:-]+)\s*[=:]\s*(\d+)\s*$/);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

// Models that are close to (or past) their daily request limit, for the popup warning.
export function nearLimit(usage, limits, now = new Date()) {
  const today = summarize(usage, 1, now);
  const hits = [];
  for (const r of today) {
    const limit = limits[r.model];
    if (!limit || r.kind === 'tokens') continue;
    const used = today.filter((x) => x.model === r.model).reduce((a, x) => a + x.req, 0);
    if (!hits.some((h) => h.model === r.model) && used >= Math.ceil(limit * 0.8)) hits.push({ model: r.model, used, limit });
  }
  return hits;
}

// Requests one meeting needs: a request per chunk per stream. Gemini with the mic on is ONE mixed stream; chunks average
// about halfway between the shortest and longest length.
// `avgSec` overrides the midpoint: the 'short' setting cuts at the first pause after 30 s, so its pieces run about 33 s, not 37.5.
// Only live pieces are counted: a piece read again in parts (up to 8 per recording) or a retry after a failure costs extra.
export function estimateRequests({ minutes = 60, minSec, maxSec, streams = 1, avgSec }) {
  const avg = avgSec || (minSec + maxSec) / 2;
  return Math.ceil((minutes * 60) / avg) * streams;
}

export const SHORT_AVG_SEC = 33;

// Will a meeting of `minutes` fit in what is left of today's allowance for the Gemini transcription model?
// Returns null when there is nothing to warn about (not Gemini, or the limit is not known yet).
export function quotaCheck(usage, limits, settings, { minutes = 60, now = new Date() } = {}) {
  if (settings.sttProvider !== 'gemini') return null;
  const model = settings.sttGeminiModel;
  const limit = limits?.[model];
  if (!model || !limit) return null;
  const used = summarize(usage, 1, now).filter((r) => r.model === model && r.kind === 'stt').reduce((a, r) => a + r.req, 0);
  const secs = chunkSecs(settings); // gemini here, so short / standard / long
  const need = estimateRequests({ minutes, ...secs, streams: 1, avgSec: settings.sttGeminiChunk === 'short' ? SHORT_AVG_SEC : undefined });
  const left = Math.max(0, limit - used);
  return { model, limit, used, left, need, minutes, short: need > left, longHelps: settings.sttGeminiChunk !== 'long' && estimateRequests({ minutes, minSec: 200, maxSec: 240 }) <= left };
}

// Runs in any extension context. Pages without storage access (the offscreen document) and the
// service worker all funnel into the service worker so counts never race.
export const sink = { fn: null }; // tests replace this
export function record(entry) {
  try {
    if (sink.fn) return sink.fn(entry);
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ target: 'bg', type: 'usage', entry }).catch(() => {});
    }
  } catch {}
}

// Estimated cost in USD from per-million-token prices the user can edit ("model=in,out" per line).
export function parsePrices(text) {
  const out = {};
  for (const line of String(text || '').split(/\n/)) {
    const m = line.match(/^\s*([\w.:-]+)\s*[=:]\s*([\d.]+)\s*,\s*([\d.]+)\s*$/);
    if (m) out[m[1]] = { in: Number(m[2]), out: Number(m[3]) };
  }
  return out;
}

export function estimateCost(rows, prices) {
  let total = 0;
  let priced = false;
  for (const r of rows) {
    const p = prices[r.model];
    if (!p) continue;
    priced = true;
    total += (r.tin / 1e6) * p.in + (r.tout / 1e6) * p.out;
  }
  return priced ? total : null;
}

// "What would this cost if it were paid?" Your own prices win; otherwise Gemini Flash list prices are assumed
// (USD per million tokens: audio in 1.00, text in 0.30, out 2.50 - Gemini 2.5 Flash's published prices, used
// as a rough stand-in because Google does not publish prices for every model name). Local models cost nothing.
// Only successful requests carry tokens, so failed (rate-limited) requests add nothing.
export const PAID_DEFAULTS = { stt: { in: 1.0, out: 2.5 }, llm: { in: 0.3, out: 2.5 }, vision: { in: 0.3, out: 2.5 } };

export function paidCost(row, prices = {}) {
  if (row.provider === 'ollama' || row.provider === 'whisper' || row.provider === 'local') return { usd: 0, assumed: false };
  const own = prices[row.model];
  const p = own || (row.provider === 'gemini' ? PAID_DEFAULTS[row.kind] : null);
  if (!p) return { usd: null, assumed: false };
  return { usd: ((row.tin || 0) / 1e6) * p.in + ((row.tout || 0) / 1e6) * p.out, assumed: !own };
}

export function paidTotal(rows, prices = {}) {
  let usd = 0;
  let assumed = false;
  let unknown = 0;
  for (const r of rows) {
    const c = paidCost(r, prices);
    if (c.usd == null) unknown++;
    else {
      usd += c.usd;
      assumed ||= c.assumed;
    }
  }
  return { usd, assumed, unknown };
}

// Money in rupees. Prices are entered in US dollars per million tokens; the amounts shown are converted at the rate
// the user sets (an estimate, never a bill).
export const DEFAULT_USD_INR = 88;
export const rate = (v) => (Number(v) > 0 ? Number(v) : DEFAULT_USD_INR);
export function rupees(usd, usdInr = DEFAULT_USD_INR) {
  const v = usd * rate(usdInr);
  return `\u20B9${v.toLocaleString('en-IN', { minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 })}`;
}

// When the daily quota resets: midnight Pacific. Returns the moment as milliseconds.
export function nextQuotaReset(now = Date.now()) {
  const today = dayKey(new Date(now));
  // by the hour to the first hour that is another day, then by the minute inside it
  for (let h = now + 3600000; h < now + 27 * 3600000; h += 3600000) {
    if (dayKey(new Date(h)) === today) continue;
    for (let t = h - 3600000 + 60000; t <= h; t += 60000) if (dayKey(new Date(t)) !== today) return t;
  }
  return now + 12 * 3600000;
}

// "12:30 pm IST" (with the weekday when it is not today in India)
export function istClock(ms, now = Date.now()) {
  const f = (opts) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...opts });
  const time = f({ hour: 'numeric', minute: '2-digit', hour12: true }).format(ms).replace(/\s?([ap])m/i, (m, c) => ` ${c.toLowerCase()}m`);
  const sameDay = f({ year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms) === f({ year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return `${sameDay ? '' : `${f({ weekday: 'short' }).format(ms)} `}${time} IST`;
}

// Screen notes share the minutes model's daily allowance with the minutes themselves. With Gemini, and a daily limit and today's
// count known for that model, a note is asked for only while at least `reserve` requests would still be left after it.
// -> { ok, known, ... }: known is false (and ok true) when there is nothing to judge by.
export const VISION_RESERVE = 8;
export function visionBudget(usage, limits, settings, { reserve = VISION_RESERVE, now = new Date() } = {}) {
  if (settings?.llmProvider !== 'gemini') return { ok: true, known: false };
  const model = settings.geminiModel;
  const limit = Number(limits?.[model]);
  if (!model || !(limit > 0)) return { ok: true, known: false };
  const used = summarize(usage, 1, now).filter((r) => r.model === model).reduce((a, r) => a + r.req, 0);
  const left = Math.max(0, limit - used);
  return { ok: left - 1 >= reserve, known: true, model, limit, used, left, reserve };
}
