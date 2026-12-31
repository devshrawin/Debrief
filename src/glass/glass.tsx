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

// Buttons melting into each other compiles a second heavy shader, and a shader compile once froze the graphics for 110 s.
COHESION.on = false;

const BUTTONS = '.btn:not(.plain), .topbar-actions .btn.icon, .btn2, .icon-btn, .recchip, .menu > summary.btn';
const ROWS = '.dock, .tabs, .seg, .seg-ctl, #nav'; // #nav: the Settings menu, a lens that runs top to bottom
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
${ON} { --lg-rim: inset 0 -6px 9px -3px #fff, inset -6px 0 9px -4px #fff, inset 0 5px 9px -4px rgb(40 60 100 / .2), inset 5px 0 9px -5px rgb(40 60 100 / .16), inset 0 0 0 1px rgb(255 255 255 / .55), 0 0 0 1px rgb(32 66 110 / .2), 0 10px 26px rgb(10 30 60 / .18); }
${DARK} { --lg-rim: inset 0 -5px 9px -4px rgb(255 255 255 / .22), inset -5px 0 9px -5px rgb(255 255 255 / .18), inset 0 5px 9px -4px rgb(0 0 0 / .45), inset 1px 1px 0 rgb(255 255 255 / .2), 0 0 0 1px rgb(150 185 230 / .28), 0 8px 26px rgb(0 0 0 / .4); }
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
  const options = [...host.querySelectorAll<HTMLElement>(host.id === 'nav' ? 'a' : OPTIONS)].filter((o) => o.checkVisibility());
  let value: number | null = null;
  options.forEach((o, i) => {
    o.setAttribute('data-glass-option', '');
    // The lens redraws an icon from a copy without its classes: a line icon has to carry its own paint, or it comes out solid.
    for (const icon of o.querySelectorAll('svg.i:not([stroke])')) {
      const look = getComputedStyle(icon);
      for (const name of ['fill', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) icon.setAttribute(name, look.getPropertyValue(name));
      icon.setAttribute('stroke', 'currentColor');
    }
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
type PaneProps = { bare?: boolean; kind: Entry['kind']; value: number | null; live: boolean; solid: boolean; input?: HTMLInputElement; checked?: boolean; disabled?: boolean };
const Pane = memo(function Pane({ bare, kind, value, live, solid, input }: PaneProps) {
  if (kind === 'row') return <>{!bare && <GlassLayer swell={false} tint={0.35} blur={3} live={live} />}<GlassLens value={value} /></>; // bare: a lens with no track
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
  const canvases = new WeakMap<HTMLElement, HTMLCanvasElement[]>();
  // Drawn glass holds a picture of the page: the orbs behind it move, so a few buttons and rows at a time take a new one.
  let turn = 0;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.setInterval(() => {
      if (document.hidden) return;
      const seen = [...entries.values()].filter((e) => e.kind !== 'switch' && e.host.checkVisibility());
      for (let i = Math.min(2, seen.length); i > 0; i--) seen[turn++ % seen.length].host.dispatchEvent(new Event('glass-measure'));
    }, 500);
  }
  const ours = new WeakSet<Node>();
  const draw = () => {
    queued = 0;
    // A page that rewrote a host's text took the glass out with it: put the same canvas back, before anything is
    // unmounted (React cannot remove a canvas that is no longer there).
    for (const e of entries.values()) for (const c of canvases.get(e.host) ?? []) if (c.parentNode !== e.host) e.host.prepend(c);
    const gone = scan();
    const all = [...entries.values()];
    flushSync(() => root.render(<><GlassStyles />{all.map((e) => <Guard key={e.key}>{createPortal(
      <Pane kind={e.kind} bare={e.host.id === 'nav'} value={e.value ?? null} live={false} input={e.input} checked={e.input?.checked} disabled={e.input?.disabled} solid={e.host.matches('.primary, .rec, .danger.act')} />,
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
  };
  const later = () => { queued ||= requestAnimationFrame(draw); };
  changed = later;
  // Putting our own canvases in or moving them is no reason to look at the page again.
  const moved = (n: Node) => ours.has(n) && n.isConnected;
  const theirs = (r: MutationRecord) => r.type !== 'childList' || ![...r.addedNodes, ...r.removedNodes].every(moved);
  new MutationObserver((records) => { if (records.some(theirs)) later(); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'aria-current', 'aria-selected', 'aria-checked', 'aria-pressed'] });
  document.addEventListener('change', later, true);
  document.documentElement.classList.add('liquid');
  draw();
}

// At once, so a page is never painted plain and then swapped: this script is deferred, and the shaders compile beside the
// page (probe() asks for that). After this task, so the script that imports it has run.
if (typeof document !== 'undefined') queueMicrotask(start);
