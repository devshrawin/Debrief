// fetch() for the Gemini API that falls back to the backup key when the main key is
// rate-limited, out of quota, rejected, or the server errors.

import { record, learnLimit, nextQuotaReset } from './usage.js';

// ---- cooldown: a model that has just said "over your limit" is skipped until it can answer again ----
// Each failed request against an exhausted model wasted time and quota (49 of 67 requests in one test run).
const cool = new Map();
let coolLoaded = 0;

async function loadCool() {
  if (Date.now() - coolLoaded < 5000) return;
  coolLoaded = Date.now();
  try {
    const { modelCooldown } = await chrome.storage.local.get('modelCooldown');
    for (const [m, until] of Object.entries(modelCooldown || {})) if (until > (cool.get(m) || 0)) cool.set(m, until);
  } catch {}
}

const untilPacificMidnight = (now) => nextQuotaReset(now);

// How long a 429 means "stay away": until the daily quota resets, or the retry time Google gave, else a minute.
export function cooldownFor(text, now = Date.now()) {
  const t = String(text || '');
  if (/PerDay|per day|daily/i.test(t)) return untilPacificMidnight(now);
  const secs = Number((t.match(/retry in\s*([\d.]+)\s*s/i) || [])[1]);
  return now + Math.min(15 * 60000, (secs > 0 ? secs + 2 : 60) * 1000);
}

export function coolDown(model, until) {
  cool.set(model, until);
  try {
    chrome.storage.local.get('modelCooldown').then(({ modelCooldown }) => {
      const keep = Object.fromEntries(Object.entries({ ...(modelCooldown || {}), [model]: until }).filter(([, u]) => u > Date.now()));
      chrome.storage.local.set({ modelCooldown: keep });
    });
  } catch {}
}

export async function isCooling(model) {
  await loadCool();
  return coolingNow(model);
}

export const coolingNow = (model, now = Date.now()) => (cool.get(model) || 0) > now;
export function resetCooldowns() {
  cool.clear();
  coolLoaded = 0;
  keyCool.clear();
  keyCount.clear();
}

// A cooldown belongs to the keys that hit the limit. Whoever saves new Gemini keys (Settings, the tour, a restored backup), every
// open page and the service worker forget the old ones here. A recording keeps the keys it started with, and their cooldowns.
const settingsEvents = typeof chrome !== 'undefined' && chrome.storage?.onChanged; // none in the offscreen document
settingsEvents?.addListener?.((changes) => {
  const { oldValue, newValue } = changes?.settings || {};
  if (!newValue || keyOrder(oldValue || {}).join() === keyOrder(newValue).join()) return;
  resetCooldowns();
  chrome.storage.local.remove('modelCooldown');
});

// The models to try, leaving out any that are cooling. If all are cooling the list is returned as it is.
export async function usable(models) {
  await loadCool();
  const ok = models.filter((m) => !coolingNow(m));
  return ok.length ? ok : models;
}

// True when every one of these models is over its limit for more than a few minutes: retrying now is pointless.
export async function allExhausted(models, now = Date.now()) {
  await loadCool();
  return models.length > 0 && models.every((m) => (cool.get(m) || 0) > now + 5 * 60000);
}

const modelOf = (url) => (String(url).match(/models\/([^:/?]+)/) || [])[1] || '-';
const isDaily = (t) => /PerDay|per day|daily/i.test(t);

// ---- per key: a key whose daily quota for a model is gone is skipped for that model until the quota resets ----
const keyCool = new Map(); // "model|key position" -> until
const keyCount = new Map(); // "model|key position" -> requests made with that key (this session)
const keyId = (model, pos) => `${model}|${pos}`;
export const keyCoolingNow = (model, pos, now = Date.now()) => (keyCool.get(keyId(model, pos)) || 0) > now;
export const keyUsage = () => Object.fromEntries(keyCount);

// A piece may spend only so many requests (keys x models x request-shape steps would otherwise multiply into dozens of
// full-audio uploads). The budget is an { left } object the caller puts on settings._attempts.
export class AttemptCapError extends Error {
  constructor() {
    super('Gemini request budget for this piece is used up');
    this.name = 'AttemptCapError';
    this.noRetry = true;
  }
}

// One request was made with the key at position `pos`: it is recorded, whichever key and however many were tried.
// Returns the error text of a failed answer (the body is read from a clone, so the caller still has the response).
async function note(url, res, meta, pos) {
  const model = modelOf(url);
  const ck = keyId(model, pos);
  keyCount.set(ck, (keyCount.get(ck) || 0) + 1);
  const e = { provider: 'gemini', model, kind: meta.kind || (/stream/i.test(url) ? 'llm' : 'stt'), req: 1, keyPos: pos };
  if (res && res.ok) {
    record(e);
    return '';
  }
  e.fail = true;
  e.rl = res?.status === 429;
  if (!res) {
    record(e);
    return '';
  }
  let t = '';
  try {
    t = await res.clone().text();
  } catch {}
  if (e.rl && isDaily(t) && model !== '-') keyCool.set(ck, untilPacificMidnight(Date.now()));
  record({ ...e, learned: isDaily(t) ? learnLimit(t) : null }); // a per-minute limit is not a daily one
  return t;
}

// The main key first, then each backup key in order (the first backup, then the list), while a key is out of quota,
// rejected, or the network failed. Any other answer is the answer.
// geminiKey2 was a separate second key before the backup list took its place; an old value still counts, right after the main key.
export const keyOrder = (settings) => [settings.geminiKey, settings.geminiKey2, ...(settings.geminiBackups || [])].filter(Boolean);

// Another key can only help when the answer is about the key (or about quota, or a server fault). A 400 is the request itself
// ("invalid argument"), the same on every key, unless the body says the key is invalid.
const switchKey = (status, text) => (status === 400 ? /API_KEY_INVALID|API key not valid/i.test(text) : status === 401 || status === 403 || status === 429 || status >= 500);

export async function geminiFetch(url, init, settings, meta = {}) {
  const keys = keyOrder(settings);
  const model = modelOf(url);
  const all = keys.map((_, i) => i);
  const live = all.filter((i) => !keyCoolingNow(model, i));
  const order = live.length ? live : all; // every key spent: try them anyway
  // The most useful failed answer across the keys: a quota answer (429, which names the model's limit) beats a server fault,
  // which beats a refused key (401/403/invalid): a bad backup key must not hide that the main key is only out of quota.
  const rank = (st, text) => (st === 429 ? 3 : st >= 500 ? 2 : st === 401 || st === 403 || st === 400 ? (st === 400 && !switchKey(400, text) ? 4 : 1) : 4);
  let best = null; // { res, text, r }
  let quota = null; // the 429 text (when any key hit a limit)
  const finish = () => {
    if (quota !== null && model !== '-') coolDown(model, cooldownFor(quota)); // a key hit the model's limit and none succeeded: the model is over its limit
    return best.res;
  };
  for (let n = 0; n < order.length; n++) {
    const pos = order[n];
    const last = n === order.length - 1;
    if (settings?._attempts && settings._attempts.left-- <= 0) throw new AttemptCapError();
    let res;
    try {
      res = await fetch(url, { ...init, headers: { ...init.headers, 'x-goog-api-key': keys[pos] } });
    } catch (e) {
      await note(url, null, meta, pos);
      if (e.name === 'AbortError') throw e;
      if (last) {
        if (best) return finish();
        throw e;
      }
      continue; // network error: try the next key
    }
    const text = await note(url, res, meta, pos);
    if (res.ok) return res;
    if (res.status === 429 && (quota === null || isDaily(text))) quota = text;
    const r = rank(res.status, text);
    if (!best || r > best.r || (r === best.r && res.status === 429 && isDaily(text) && !isDaily(best.text))) best = { res, text, r };
    if (last || !switchKey(res.status, text)) return finish();
  }
  return best ? finish() : null;
}

// Free-tier quotas are per model per project, so a second key in the same project does not help
// when one model is exhausted. Try other general models before giving up.
export const GENERAL_FALLBACKS = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'];
const MODEL_STATUS = (s) => s === 404 || s === 429 || s >= 500;

export const modelChain = (primary) => [...new Set([primary, ...GENERAL_FALLBACKS].filter(Boolean))];

// Runs geminiFetch against each model in turn; returns the first response that is ok or whose
// failure is not about this model (bad request, bad key) and reports which model answered.
export async function geminiChainFetch(models, urlFor, init, settings, meta = {}) {
  let last, lastErr;
  for (const m of await usable(models)) {
    try {
      const res = await geminiFetch(urlFor(m), init, settings, meta);
      if (res.ok || !MODEL_STATUS(res.status)) return { res, model: m };
      last = { res, model: m };
    } catch (e) {
      if (e.name === 'AbortError' || e.noRetry) throw e;
      lastErr = e;
    }
  }
  if (last) return last;
  throw lastErr;
}
