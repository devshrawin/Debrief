// Liquid glass on Debrief's own elements. Panes (cards, rails, fields, tab rows) are CSS glass: backdrop-filter shows the
// moving background live, and they are glass from the first paint. Buttons, tab rows and switches carry the library's glass
// (bilalgursen/liquid-glass, MIT, src/glass/kit). The pages' own code and markup stay in charge: without WebGL2, or when more contrast or less transparency is asked for, nothing here runs.
import { Component, memo, type ReactNode } from 'react';
import { flushSync, createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GlassLayer, GlassStyles } from './kit/glass-layer';
import { GlassLens } from './kit/glass-lens';
import { COHESION, getGlassEngine } from './kit/engine';
import { GlassSwitchArt } from './switch';
import { startKit } from './kit-mount';

// Buttons melting into each other compiles a second heavy shader, and a shader compile once froze the graphics for 110 s.
COHESION.on = false;

const BUTTONS = '.btn:not(.plain), .topbar-actions .btn.icon, .btn2, .icon-btn, .recchip, .menu > summary.btn';
const ROWS = '.dock'; // not the settings menu: a lens that wide smears its words, so it has a drag of its own (menuDrag)
// The big panes are the sample's card, drawn: not one inside another, and not ones so tall that the drawing would be vast.
const CARDS = ':is(.card, .startcard, .setup-card, .mt-list, .ac-group, .rows, .doc, .settings-rail):not(.card *, .usage-card, .settings-rail *, #askRail *)';
const TALL = 2200; // #nav: the Settings menu, a lens that runs top to bottom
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
/* the sample's card: nearly solid white, a light frost and two soft shadows; no drawn rim (dark glass has one thin line) */
${ON} { --lg-rim: inset 0 1px 1px rgb(255 255 255 / .95), inset 0 0 0 1px rgb(255 255 255 / .6), inset 0 0 18px rgb(255 255 255 / .35), 0 16.5px 36px rgb(0 0 0 / .08), 0 26.4px 55.9px rgb(0 0 0 / .08); --pane: rgb(255 255 255 / .58); --glass: blur(32px) saturate(1.6); }
/* the sample's dark glass: neutral greys (not navy), a thin light line round a card */
${DARK} { --lg-rim: inset 0 1px 1px rgb(255 255 255 / .42), inset 0 0 0 1px rgb(255 255 255 / .16), inset 0 0 18px rgb(255 255 255 / .06), 0 16.5px 36px rgb(0 0 0 / .3); --pane: rgb(40 40 40 / .62); --bg: #0f172a; --read: #172033; --solid: #1b2436; --surface: rgb(255 255 255 / .1); --text: #f4f4f5; --text-2: #e4e4e7; --text-3: #b4bcc8; --border: rgb(255 255 255 / .15); --border-strong: rgb(255 255 255 / .22); --rim: 0 0 #0000; --primary: #0b57c8; --accent-text: #7ac0ff; --accent-soft: rgb(122 192 255 / .16); }
${ON} :where(${PANES}) { background-color: var(--pane); border-color: transparent; box-shadow: var(--lg-rim); -webkit-backdrop-filter: var(--glass); backdrop-filter: var(--glass); }
${ON} .doc:where(:not(.card *)) { background-color: color-mix(in srgb, var(--read) 82%, transparent); }
${ON} #askRail { background-color: color-mix(in srgb, var(--solid) 62%, transparent); box-shadow: var(--lg-rim), 0 16px 40px rgb(0 0 0 / .22); -webkit-backdrop-filter: var(--glass); backdrop-filter: var(--glass); }
${ON} .ask-wrap .chipbtn:hover { background-color: var(--surface); }
/* the glass's canvas is the pane's first child: no page rule for "the first child" may move it, and what follows it is the first */
html [data-glass-host] > canvas { margin: 0 !important; }
html :is(#mom, #mdPreview) > canvas + * { margin-top: 24px; }
${ON} #nav a { transition: background-color .25s, transform .45s cubic-bezier(.34, 1.56, .64, 1); }
${ON} #nav a.nav-drag { background-color: rgb(0 0 0 / .075); transform: scale(1.035); }
html:root[data-theme=dark].liquid.liquid #nav a.nav-drag { background-color: rgb(255 255 255 / .12); }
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
  // as the sample's buttons: hold and drag, and it stretches after the pointer and swings back
  return <GlassLayer material={solid ? 'tinted' : 'clear'} surface={solid ? 'liquid' : 'hybrid'} tint={solid ? undefined : 0.4} live={live} pull />;
});

const onView = (el: Element) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };

// The settings menu drags as the tab bars do, but what moves is a plain highlight, so its words stay sharp.
function menuDrag() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  let down = false;
  let over: HTMLElement | null = null;
  const mark = (a: HTMLElement | null) => { over?.classList.remove('nav-drag'); over = a; a?.classList.add('nav-drag'); };
  nav.addEventListener('dragstart', (e) => e.preventDefault()); // a link would be picked up as a link
  nav.addEventListener('pointerdown', (e) => { down = e.button === 0 && !!(e.target as Element).closest('a'); });
  addEventListener('pointermove', (e) => {
    if (!down) return;
    const a = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('#nav a');
    if (a) mark(a);
  });
  const end = (go: boolean) => { const a = over; down = false; mark(null); if (go && a && !a.matches(CHOSEN)) a.click(); };
  addEventListener('pointerup', () => { if (down) end(true); });
  addEventListener('pointercancel', () => end(false));
}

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
  // Drawn glass holds a picture of the page, and the orbs behind it move: the glass on screen takes a new one in turn,
  // a few at a time, so that none falls far behind. (The big panes are CSS frost, which the browser keeps live itself.)
  let turn = 0;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let seen: Element[] = [];
    let scrolled = 0; // not while the page scrolls: each new picture costs a little of the frame
    addEventListener('scroll', () => { scrolled = performance.now(); }, { passive: true, capture: true });
    window.setInterval(() => {
      if (document.hidden || performance.now() - scrolled < 250) return;
      if (turn >= seen.length) {
        turn = 0;
        seen = [...document.querySelectorAll('[data-glass-host]')].filter((el) => el.checkVisibility() && onView(el));
      }
      for (let i = 0; i < 3 && turn < seen.length; i++) seen[turn++].dispatchEvent(new Event('glass-measure'));
    }, 50);
  }
  menuDrag();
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
  followSystem();
  startKit();
}

// At once, so a page is never painted plain and then swapped: this script is deferred, and the shaders compile beside the
// page (probe() asks for that). After this task, so the script that imports it has run.
if (typeof document !== 'undefined') queueMicrotask(start);

// The glass and the sample's components read dark from data-theme, which theme.js leaves unset on "Auto": say what the
// system says then, and again when it changes.
function followSystem() {
  const html = document.documentElement;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const follow = () => {
    const chosen = localStorage.getItem('db.theme');
    if (chosen === 'light' || chosen === 'dark') return;
    const now = dark.matches ? 'dark' : 'light';
    if (html.dataset.theme !== now) html.dataset.theme = now;
  };
  dark.addEventListener('change', follow);
  new MutationObserver(follow).observe(html, { attributes: true, attributeFilter: ['data-theme'] });
  follow();
}
