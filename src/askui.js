// The "ask about the minutes" box. Used on a meeting's minutes page (that meeting only) and on the
// all-meetings page. It keeps the conversation on screen, streams the answer and lists its sources.
import { getSettings, llmReady } from './store.js';
import { generate, isRetryable } from './llm.js';
import { askMeetings, SUGGESTIONS } from './ask.js';
import { renderMd } from './md.js';
import { h } from './dom.js';
import { clockToSec } from './actionslogic.js';


// One stylesheet for both pages that mount the box (minutes page, ask page), tokens from style.css.
const CSS = `
.ask { padding: 12px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow); }
.ask-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chipbtn { font-size: 13px; font-weight: 600; min-height: 32px; padding: 3px 12px; border-radius: 16px; text-align: start; line-height: 1.35; } /* wraps as a rounded chip with its text at the start, not a tall pill */
.ask-row { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
.ask-row input { flex: 1; min-width: 0; }
.ask > .hint { margin-top: 8px; }
.ask > .hint:empty { display: none; }
.ask .hint.busy { display: flex; gap: 10px; align-items: center; color: var(--muted); }
.ask .hint.busy::before { content: ""; width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--brand); border-right-color: transparent; animation: sp 0.8s linear infinite; flex: none; }
.ask-log { margin-top: 10px; }
.ask-log:empty { display: none; }
.ask-turn { margin: 12px 0 0; }
.ask-q { font-weight: 600; overflow-wrap: anywhere; }
.ask-a { margin: 6px 0 0; padding: 10px 14px; border-left: 3px solid var(--brand); background: var(--sunk); border-radius: 0 10px 10px 0; font-size: 15px; line-height: 1.75; overflow-wrap: anywhere; }
.ask-a p { margin: 4px 0; }
.ask-a ul, .ask-a ol { margin: 4px 0; padding-left: 22px; }
.ask-a li { margin: 4px 0; }
.ask-a.live > :last-child::after { content: ""; display: inline-block; width: 8px; height: 18px; margin-left: 3px; background: var(--brand); vertical-align: text-bottom; animation: bl 1s steps(2) infinite; }
@keyframes bl { 50% { opacity: 0; } }
.ask-a .src, .ask-srcs .src { display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 6px; background: var(--tint-soft); color: var(--tint); font-size: 11.5px; font-weight: 800; text-decoration: none; vertical-align: 2px; margin-left: 2px; white-space: nowrap; }
.ask-times { display: flex; flex-wrap: wrap; gap: 2px 8px; }
.ask-times > * { white-space: nowrap; }
.ask-a a.src:hover { background: var(--brand); color: var(--on-brand); }
.ask-src { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--line); font-size: 13px; }
.ask-srcs { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.ask-srcs li { display: flex; gap: 10px; align-items: baseline; min-height: 32px; flex-wrap: wrap; }
.ask-srcs .src { margin: 0; vertical-align: baseline; }
.ask-srcs a { font-weight: 600; overflow-wrap: anywhere; }
.ask-srcs li { flex-wrap: nowrap; }
.ask-srcs li > a, .ask-srcs li > .hint { min-width: 0; }
.ask-a pre, .ask-a table { display: block; max-width: 100%; overflow-x: auto; }
.ask-a pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.ask-a td, .ask-a th { overflow-wrap: anywhere; }
.ask-a, .ask-turn, .ask-log, .ask-wrap, #askBox { min-width: 0; }
.ask-a.nomatch { border: 1px solid var(--line); border-radius: 14px; background: var(--card); text-align: center; padding: 28px; }
.ask-a.err { border: 1px solid var(--rec-line); border-radius: 14px; background: var(--rec-bg); color: var(--rec-ink); display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.ask-a.err > div { flex: 1 1 260px; }
.ask-a.err p { margin: 2px 0 0; }
.ask-notice { margin-top: 10px; padding: 14px 16px; border-radius: 14px; background: var(--amber-bg); border: 1px solid var(--amber-line); color: var(--amber-ink); display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.ask-notice > div { flex: 1 1 260px; }
.ask-notice p { margin: 2px 0 0; }
.ask-lbl { margin: 14px 0 6px; }

/* the big version on the all-meetings page */
.ask.large { display: flex; flex-direction: column; gap: 16px; padding: 0; background: none; border: 0; box-shadow: none; }
.ask.large > * { margin: 0; }
.ask.large .ask-row { order: 1; padding: 8px 8px 8px 18px; gap: 10px; background: var(--card); border: 1px solid var(--brand); border-radius: 14px; box-shadow: 0 0 0 3px var(--tint-soft); }
.ask.large .ask-row input { border: 0; background: transparent; font-size: 17px; min-height: 44px; padding: 8px 0; box-shadow: none; }
.ask.large .ask-row input:focus-visible { outline: none; }
.ask.large .ask-row .primary { width: 44px; height: 44px; padding: 0; border-radius: 12px; flex: none; }
.ask.large > .hint { order: 2; font-size: 14px; }
.ask.large .ask-notice { order: 3; }
.ask.large .ask-log { order: 4; }
.ask.large .ask-lbl { order: 5; }
.ask.large .ask-chips { order: 6; }
.ask.large .ask-turn { margin: 0 0 16px; }
.ask.large .ask-q { font-size: 13px; color: var(--muted); }
.ask.large .ask-a { border-left: 0; background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow); padding: 20px 26px; font-size: 15.5px; }
.ask.large .ask-a.nomatch { padding: 28px; }
.ask.large .ask-a.err { background: var(--rec-bg); border-color: var(--rec-line); }
.ask-lbl.hidden, .ask.large .ask-chips.hidden { display: none; }
`;
function injectStyle() {
  if (document.getElementById('askui-style')) return;
  const s = h('style', null, CSS);
  s.id = 'askui-style';
  document.head.append(s);
}

// Replaces "[Meeting, 12 Oct 2026, 14:20]" in a rendered answer by a numbered chip that jumps to the source list.
// Returns source number -> the times cited from it that the source's own label does not hold.
function linkCitations(root, sources, prefix) {
  const index = new Map();
  for (const s of sources || []) if (!index.has(s.label)) index.set(s.label, index.size + 1);
  const times = new Map();
  if (!index.size) return times;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (!node.nodeValue.includes('[')) continue;
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(/\[([^\[\]]+)\]/g)) {
      const cite = m[1].trim();
      // Whole-meeting answers cite "Title, date, 14:20" while the source list holds "Title, date".
      let n = index.get(cite);
      let time = '';
      if (!n) {
        n = index.get(cite.replace(/,\s*(minutes|\d+:\d\d(:\d\d)?)$/, ''));
        time = n ? /,\s*(\d+:\d\d(:\d\d)?)$/.exec(cite)?.[1] || '' : '';
      }
      if (!n) continue;
      frag.append(text.slice(last, m.index));
      const a = h('a', 'src', time ? `${n} · ${time}` : String(n));
      a.href = `#${prefix}${n}`;
      a.setAttribute('aria-label', time ? `Source ${n}, ${time}` : `Source ${n}`);
      if (time) times.set(n, (times.get(n) || new Set()).add(time));
      frag.append(a);
      last = m.index + m[0].length;
    }
    if (!last) continue;
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  return times;
}

// A link to a meeting's minutes; with a time, to that line of its transcript.
function momLink(meetingId, text, sec) {
  const a = h('a', null, text);
  a.href = `mom.html?id=${encodeURIComponent(meetingId)}${sec != null ? `&t=${Math.floor(sec)}` : ''}`;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

let turnNo = 0;

// opts: { getMeetings(): Promise<meeting[]>, getCtx(): ctx, history: [{q,a}], onEntry(entry), suggestions?: string[], openLink?: boolean, large?: boolean }
export function mountAsk(root, opts) {
  injectStyle();
  const history = [...(opts.history || [])];
  root.classList.add('ask');
  if (opts.large) root.classList.add('large');
  const log = h('div', 'ask-log');
  log.setAttribute('aria-live', 'polite');
  const label = h('p', 'lbl ask-lbl', 'Try asking');
  const chips = h('div', 'ask-chips');
  const row = h('div', 'ask-row');
  const input = h('input');
  input.type = 'text';
  // a narrow column shows a short placeholder: the long one would be cut off mid-word
  const narrow = matchMedia('(max-width: 480px)');
  const setHolder = () => (input.placeholder = (narrow.matches && (opts.placeholderNarrow || 'Ask a question')) || opts.placeholder || 'Ask anything about the meeting, e.g. "who owns the vendor contract?"');
  setHolder();
  narrow.addEventListener?.('change', setHolder);
  input.setAttribute('aria-label', 'Your question');
  const go = h('button', 'primary');
  if (opts.large) {
    go.setAttribute('aria-label', 'Ask');
    go.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg>';
  } else go.textContent = 'Ask';
  const stop = h('button', 'hidden', 'Stop');
  const status = h('span', 'hint');
  status.setAttribute('role', 'status');
  const notice = h('div', 'ask-notice hidden');
  notice.setAttribute('role', 'alert');
  row.append(input, go, stop);
  if (opts.large) root.append(row, status, notice, log, label, chips);
  else root.append(chips, row, status, notice, log);
  if (!opts.large) label.remove();
  let abort = null;
  let starting = false; // a second press while the settings are read must not send the question twice

  const setBusy = (text) => {
    status.textContent = text;
    status.classList.toggle('busy', !!text);
  };
  const showNotice = (on) => {
    notice.classList.toggle('hidden', !on);
    if (!on) return;
    notice.replaceChildren();
    const d = h('div');
    d.append(h('strong', null, 'Choose a model for answers first'), h('p', null, 'Asking uses the same service as your minutes. None is set up yet.'));
    const b = h('button', null, 'Open Settings');
    b.onclick = () => (chrome.runtime?.openOptionsPage ? chrome.runtime.openOptionsPage() : window.open('options.html'));
    notice.append(d, b);
  };

  const addTurn = (q, a, sources, searchWords) => {
    const turn = h('div', 'ask-turn');
    const qEl = h('div', 'ask-q', q);
    const aEl = h('div', 'ask-a');
    turn.append(qEl, aEl);
    log.prepend(turn);
    if (a != null) fill(aEl, a, sources, searchWords);
    return { turn, aEl };
  };
  const fill = (aEl, answer, sources, searchWords) => {
    aEl.classList.remove('live', 'err');
    aEl.innerHTML = renderMd(answer);
    const uniq = [];
    const seen = new Set();
    for (const s of sources || []) {
      if (seen.has(s.label)) continue;
      seen.add(s.label);
      uniq.push(s);
    }
    if (!uniq.length) {
      aEl.classList.toggle('nomatch', !(sources && sources.length) && /^(Nothing in these|There are no|No meeting)/.test(answer));
      return;
    }
    const prefix = `ask-s${++turnNo}-`;
    const times = linkCitations(aEl, uniq, prefix);
    const src = h('div', 'ask-src');
    src.append(h('p', 'lbl', 'Sources'));
    const list = h('ol', 'ask-srcs');
    uniq.forEach((s, i) => {
      const li = h('li');
      li.id = `${prefix}${i + 1}`;
      li.append(h('span', 'src', String(i + 1)));
      const linked = opts.openLink && s.meetingId;
      li.append(linked ? momLink(s.meetingId, s.label, s.t) : h('span', 'hint', s.label));
      const cited = times.get(i + 1);
      if (cited) {
        const box = h('span', 'ask-times');
        for (const time of cited) box.append(linked ? momLink(s.meetingId, time, clockToSec(time)) : h('span', 'hint', time));
        li.append(box);
      }
      list.append(li);
    });
    src.append(list);
    aEl.append(src);
    if (searchWords) aEl.append(h('p', 'hint', `Searched with: ${searchWords}`));
  };

  history.slice(-6).reverse().forEach((e) => addTurn(e.q, e.a, e.sources, e.searchWords));
  for (const s of opts.suggestions || SUGGESTIONS) {
    const b = h('button', 'chipbtn', s);
    b.onclick = () => {
      input.value = s;
      ask();
    };
    chips.append(b);
  }

  async function ask(again) {
    const question = (again || input.value).trim();
    if (!question || abort || starting) return;
    starting = true;
    let settings;
    try {
      settings = await getSettings();
    } finally {
      starting = false;
    }
    if (!llmReady(settings)) {
      status.textContent = 'Set up a minutes writer (LLM) in Settings first.';
      status.classList.remove('busy');
      showNotice(true);
      return;
    }
    showNotice(false);
    if (opts.large) label.classList.add('hidden'), chips.classList.add('hidden');
    input.value = '';
    setBusy('Searching the meeting…');
    const ctl = (abort = new AbortController());
    go.disabled = true;
    stop.classList.remove('hidden');
    stop.onclick = () => abort?.abort();
    const { turn, aEl } = addTurn(question, null);
    aEl.classList.add('live');
    aEl.textContent = '…';
    let buf = '';
    let queued = false;
    const paint = () => {
      queued = false;
      if (abort && buf) aEl.innerHTML = renderMd(buf);
    };
    const gen = async (system, user, onText, { retries = 2, signal: own } = {}) => {
      const mine = ctl;
      // the Stop button and, for the query expansion, its own timeout both cancel the request
      const signal = own ? (AbortSignal.any ? AbortSignal.any([mine.signal, own]) : own) : mine.signal;
      for (let i = 0; ; i++) {
        try {
          return await generate({ settings, system, user, signal, onText: onText || (() => {}) });
        } catch (e) {
          if (i >= retries || signal.aborted || !isRetryable(e)) throw e;
          setBusy(`Busy (${e.message.slice(0, 60)}). Trying again…`);
          // the broken attempt's words are not part of the next answer
          if (onText) {
            buf = '';
            aEl.textContent = '…';
          }
          // Stop ends the wait at once
          await new Promise((r) => {
            const t = setTimeout(r, [4000, 12000][i]);
            signal.addEventListener('abort', () => {
              clearTimeout(t);
              r();
            }, { once: true });
          });
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        }
      }
    };
    try {
      const meetings = await opts.getMeetings();
      const r = await askMeetings({
        question,
        meetings,
        ctx: opts.getCtx(),
        history,
        gen,
        emptyText: opts.emptyText?.(),
        expand: settings.askExpand !== false,
        onText: (d) => {
          buf += d;
          setBusy('Answering…');
          if (!queued) {
            queued = true;
            requestAnimationFrame(paint);
          }
        },
      });
      fill(aEl, r.answer, r.sources, r.searchWords);
      const entry = { q: question, a: r.answer, sources: r.sources, searchWords: r.searchWords || '', at: Date.now() };
      history.push(entry);
      opts.onEntry?.(entry);
      setBusy('');
    } catch (e) {
      aEl.classList.remove('live');
      if (ctl.signal.aborted) aEl.textContent = 'Stopped.';
      else {
        aEl.classList.add('err');
        const d = h('div');
        d.append(h('strong', null, 'No answer this time'), h('p', null, `Could not answer: ${e.message}`), h('p', 'hint', 'Your question is kept.'));
        const retry = h('button', null, 'Try again');
        retry.onclick = () => {
          turn.remove();
          ask(question);
        };
        aEl.replaceChildren(d, retry);
      }
      setBusy('');
    } finally {
      abort = null;
      go.disabled = false;
      stop.classList.add('hidden');
      input.focus();
    }
  }
  go.onclick = () => ask();
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) ask();
  };
  return { ask, history };
}
