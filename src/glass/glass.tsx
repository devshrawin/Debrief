// Liquid glass on Debrief's own elements. Panes (cards, rails, fields, tab rows) are CSS glass: backdrop-filter shows the
// moving background live, and they are glass from the first paint. Buttons, tab rows and switches carry the library's glass
// (bilalgursen/liquid-glass, MIT, src/glass/vendor). The pages' own code and markup stay in charge: without WebGL2, or when more contrast or less transparency is asked for, nothing here runs.
import { Component, memo, type ReactNode } from 'react';
import { flushSync, createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GlassLayer, GlassStyles } from './vendor/glass-layer';
import { GlassLens } from './vendor/glass-lens';
import { COHESION, getGlassEngine } from './vendor/engine';
import { GlassSwitchArt } from './switch';
import { LEVELS, backdropLevel } from '../backdroppalette.js';

// Buttons melting into each other compiles a second heavy shader, and a shader compile once froze the graphics for 110 s.
COHESION.on = false;

const BUTTONS = '.btn:not(.plain), .topbar-actions .btn.icon, .btn2, .icon-btn, .recchip, .menu > summary.btn';
const ROWS = '.dock, .tabs, .seg, .seg-ctl';
const SWITCHES = 'input[role=switch], .toggle input[type=checkbox]';
// The panes are styled, not drawn: any height, scroll box or not. A card inside a card stays plain (glass on glass reads as
// mud); .usage-card stays opaque.
const POPUPS = '.navmenu, .menu-list, .livebar, .popnav';
const SURFACES = '.mt-search, .mt-list, .ac-group, .card, .rows, .startcard, .setup-card, .doc, .savebar, .playbar, #recent, .micbox, .ask.large .ask-row, .ask-wrap .select, .ask-wrap input.input, .ask-wrap .chipbtn, .ask-a';
const PANES = `:is(${POPUPS}, .dock, .tabs, .seg, .seg-ctl, :is(${SURFACES}):not(.card *, .usage-card, #askRail *))`;
const ON = 'html:root.liquid.liquid.liquid.liquid'; // outweighs the pages' own pane rules
const DARK = 'html:root[data-theme=dark].liquid.liquid.liquid.liquid';
const CSS = `
@media screen and (forced-colors: none) and (prefers-contrast: no-preference) and (prefers-reduced-transparency: no-preference) {
${ON} { --lg-rim: inset 1px 1px 0 -.5px rgb(255 255 255 / .95), inset -1px -1px 0 -.5px rgb(255 255 255 / .7), inset 0 0 0 1px rgb(255 255 255 / .28), inset 0 0 14px rgb(255 255 255 / .28), 0 8px 26px rgb(10 30 60 / .10); }
${DARK} { --lg-rim: inset 1px 1px 0 -.5px rgb(255 255 255 / .34), inset -1px -1px 0 -.5px rgb(255 255 255 / .2), inset 0 0 0 1px rgb(255 255 255 / .07), inset 0 0 14px rgb(255 255 255 / .06), 0 8px 26px rgb(0 0 0 / .32); }
${ON} :where(${PANES}) { background-color: var(--pane); border-color: transparent; box-shadow: var(--lg-rim); -webkit-backdrop-filter: var(--glass); backdrop-filter: var(--glass); }
${ON} .doc:where(:not(.card *)) { background-color: color-mix(in srgb, var(--read) 82%, transparent); }
${ON} #askRail { background-color: color-mix(in srgb, var(--solid) 62%, transparent); box-shadow: var(--lg-rim), 0 16px 40px rgb(0 0 0 / .22); -webkit-backdrop-filter: var(--glass); backdrop-filter: var(--glass); }
${ON} .ask-wrap .chipbtn:hover { background-color: var(--surface); }
${ON} #askRail .card { background: transparent; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; }
@media (min-width: 760px) { ${ON} .settings-rail { background-color: var(--pane); box-shadow: var(--lg-rim); -webkit-backdrop-filter: var(--glass); backdrop-filter: var(--glass); } }
${ON} .mt-search .input { background: transparent; box-shadow: none; border-color: transparent; }
${ON} .mt-search .input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
${ON} .ask.large .ask-row:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
}
`;
const OPTIONS = ':scope > a, :scope > button, :scope > label';
const CHOSEN = '[aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], .active';

type Entry = { key: number; host: HTMLElement; kind: 'button' | 'row' | 'switch'; value?: number | null; input?: HTMLInputElement };
const entries = new Map<HTMLElement, Entry>();
let count = 0;

// Only what is on screen carries glass: every one is a canvas to draw, and a settings page has well over a hundred elements.
const wanted = new WeakMap<Element, boolean>();
const onScreen = new Set<Element>();
let changed = () => {};
let watcher: IntersectionObserver | null = null;

// The canvas reaches past its host: in a box that scrolls it would add scroll room and move with the content.
function takes(host: HTMLElement) {
  const { overflowX, overflowY } = getComputedStyle(host);
  return !/auto|scroll/.test(`${overflowX} ${overflowY}`);
}

function add(host: HTMLElement, kind: Entry['kind'], extra: Partial<Entry> = {}) {
  if (!wanted.has(host)) { wanted.set(host, true); watcher!.observe(host); }
  if (!onScreen.has(host) || entries.has(host) || !takes(host)) return;
  host.setAttribute('data-glass-host', '');
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  entries.set(host, { key: ++count, host, kind, ...extra });
}

// The selected option of a tab row: the lens travels from the old one to the new one.
function row(host: HTMLElement) {
  const options = [...host.querySelectorAll<HTMLElement>(OPTIONS)];
  let value: number | null = null;
  options.forEach((o, i) => {
    o.setAttribute('data-glass-option', '');
    if (value === null && o.matches(CHOSEN)) value = i;
  });
  const chosen = value === null ? null : options[value];
  let mark = host.querySelector<HTMLElement>('[data-glass-highlight]');
  if (!chosen) mark?.remove();
  else if (mark?.parentElement !== chosen) {
    mark ??= Object.assign(document.createElement('span'), { ariaHidden: 'true' });
    mark.setAttribute('data-glass-highlight', '');
    chosen.append(mark);
  }
  return value;
}

// A host that no longer is what it was (a class taken off, a switch taken out of its box) loses its glass.
function fits({ host, kind, input }: Entry) {
  if (!takes(host)) return false;
  if (kind === 'switch') return input!.parentElement === host && input!.matches(SWITCHES);
  return host.matches(kind === 'button' ? BUTTONS : ROWS);
}

function scan() {
  for (const el of document.querySelectorAll<HTMLElement>(BUTTONS)) add(el, 'button');
  for (const input of document.querySelectorAll<HTMLInputElement>(SWITCHES)) {
    let box = input.parentElement!;
    if (!box.classList.contains('lg-switch')) {
      box = Object.assign(document.createElement('span'), { className: 'lg-switch' });
      input.before(box);
      box.append(input);
    }
    add(box, 'switch', { input });
  }
  for (const el of document.querySelectorAll<HTMLElement>(ROWS)) {
    const value = row(el);
    add(el, 'row');
    const e = entries.get(el);
    if (e) e.value = value;
  }
  const gone: HTMLElement[] = [];
  for (const [host, e] of entries) {
    const unfit = !fits(e);
    if (!unfit && host.isConnected && onScreen.has(host)) continue;
    entries.delete(host);
    if (unfit) gone.push(host);
  }
  return gone;
}

// Memoised on plain values (entries are changed in place), so a rescan repaints only what differs.
// `checked` and `disabled` are not read: they are there so that a switch set from code is drawn again.
type PaneProps = { kind: Entry['kind']; value: number | null; live: boolean; solid: boolean; input?: HTMLInputElement; checked?: boolean; disabled?: boolean };
const Pane = memo(function Pane({ kind, value, live, solid, input }: PaneProps) {
  if (kind === 'row') return <><GlassLayer swell={false} tint={0.35} blur={3} live={live} /><GlassLens value={value} /></>;
  if (kind === 'switch') return <GlassSwitchArt input={input!} />;
  return <GlassLayer material={solid ? 'tinted' : 'clear'} tint={solid ? undefined : 0.4} live={live} />;
});

// One pane that fails goes without its glass; the others keep theirs.
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

// Drawn in software the glass would stall the page: keep the plain look there. `db.glass` in localStorage forces it either way.
function graphicsChip() {
  const forced = localStorage.getItem('db.glass');
  if (forced) return forced === 'on';
  // asked once for each browser version: the answer costs a WebGL context
  const known = localStorage.getItem('db.glass.chip');
  if (known?.slice(2) === navigator.userAgent) return known[0] === '1';
  const ok = probe();
  localStorage.setItem('db.glass.chip', `${ok ? 1 : 0}|${navigator.userAgent}`);
  return ok;
}

function probe() {
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  if (!gl) return false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  // without it the engine makes the shaders with every part, and waits for them
  const beside = !!gl.getExtension('KHR_parallel_shader_compile');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return beside && !/swiftshader|llvmpipe|software|basic render/i.test(name);
}

function start() {
  if (matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)').matches) return;
  if (!graphicsChip() || !getGlassEngine()) return;
  const root = createRoot(document.createElement('div'));
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
  let queued = 0;
  watcher = new IntersectionObserver((seen) => {
    for (const s of seen) if (s.isIntersecting) onScreen.add(s.target); else onScreen.delete(s.target);
    changed();
  }, { rootMargin: '400px' }); // made ready a little before it is scrolled to, and kept a little after
  // The top pill redraws with the background only while that really moves: each live pane costs a frame.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let lively = false;
  let calm = false; // there the background moves only with the pointer
  let pointed = -Infinity;
  const level = (v?: string) => { lively = backdropLevel(v) === LEVELS.lively; calm = backdropLevel(v) === LEVELS.calm; changed(); };
  const canvases = new WeakMap<HTMLElement, HTMLCanvasElement[]>();
  // Still glass holds a picture of the page: over a moving background two on-screen buttons or rows at a time take a new one.
  const stale = (e: Entry) => e.kind === 'button' || (e.kind === 'row' && !(lively && e.host.matches('.dock')));
  const moving = () => lively || (calm && performance.now() - pointed < 1500);
  let ticker = 0;
  let turn = 0;
  let scrolled = 0;
  const refresh = () => {
    if (!moving()) return pace();
    if (performance.now() - scrolled < 250) return;
    const seen = [...entries.values()].filter((e) => {
      if (!stale(e)) return false;
      const b = e.host.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth;
    });
    for (let i = Math.min(2, seen.length); i > 0; i--) seen[turn++ % seen.length].host.dispatchEvent(new Event('glass-measure'));
  };
  const pace = () => {
    const needed = moving() && !still.matches && !document.hidden && [...entries.values()].some(stale);
    if (needed) ticker ||= window.setInterval(refresh, 250);
    else { clearInterval(ticker); ticker = 0; }
  };
  addEventListener('scroll', () => { scrolled = performance.now(); }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', pace);
  addEventListener('pointermove', () => { pointed = performance.now(); if (calm && !ticker) pace(); }, { passive: true });
  const ours = new WeakSet<Node>();
  const draw = () => {
    queued = 0;
    // A page that rewrote a host's text took the glass out with it: put the same canvas back, before anything is
    // unmounted (React cannot remove a canvas that is no longer there).
    for (const e of entries.values()) for (const c of canvases.get(e.host) ?? []) if (c.parentNode !== e.host) e.host.prepend(c);
    const gone = scan();
    const all = [...entries.values()];
    flushSync(() => root.render(<><GlassStyles />{all.map((e) => <Guard key={e.key}>{createPortal(
      <Pane kind={e.kind} value={e.value ?? null} live={lively && !still.matches && e.host.matches('.dock')} input={e.input} checked={e.input?.checked} disabled={e.input?.disabled} solid={e.host.matches('.primary, .rec, .danger.act')} />,
      e.host)}</Guard>)}</>));
    for (const host of gone) if (!entries.has(host)) { host.removeAttribute('data-glass-host'); }
    // Ours go first: the pages' own code and styles look for first and last children. Only moved when out of place, else
    // the move itself would be seen and draw again for ever.
    for (const e of all) {
      const mine = [...e.host.querySelectorAll<HTMLCanvasElement>(':scope > canvas')];
      if (mine.some((c, i) => e.host.children[i] !== c)) e.host.prepend(...mine);
      canvases.set(e.host, mine);
      for (const c of mine) ours.add(c);
    }
    pace();
  };
  const later = () => { queued ||= requestAnimationFrame(draw); };
  changed = later;
  // Putting our own canvases in or moving them is no reason to look at the page again.
  const moved = (n: Node) => ours.has(n) && n.isConnected;
  const theirs = (r: MutationRecord) => r.type !== 'childList' || ![...r.addedNodes, ...r.removedNodes].every(moved);
  new MutationObserver((records) => { if (records.some(theirs)) later(); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'aria-current', 'aria-selected', 'aria-checked', 'aria-pressed'] });
  still.addEventListener('change', later);
  chrome.storage?.local.get('uiBackdrop').then((r) => level(r.uiBackdrop as string), () => {});
  chrome.storage?.onChanged.addListener((c, area) => { if (area === 'local' && c.uiBackdrop) level(c.uiBackdrop.newValue as string); });
  document.addEventListener('change', later, true);
  document.documentElement.classList.add('liquid');
  draw();
}

// At once, so a page is never painted plain and then swapped: this script is deferred, and the shaders compile beside the
// page (probe() asks for that). After this task, so the script that imports it has run.
if (typeof document !== 'undefined') queueMicrotask(start);
