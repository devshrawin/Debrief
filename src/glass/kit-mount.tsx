// The sample's own components (./kit, bilalgursen/liquid-glass) standing in for Debrief's controls: status labels, dropdown
// lists, checkboxes and menus. The native control stays in the page, out of sight, so the pages' code is unchanged: what is
// chosen on the component is written to it (and announced), and what the code writes to it is shown on the component.
import { useState } from 'react';
import { flushSync, createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GlassBadge } from './kit/glass-badge';
import { GlassSelect } from './kit/glass-select';
import { Checkbox } from './kit/controls/Checkbox';
import { GlassTabBar } from './kit/glass-tab-bar';
import { GlassTabs } from './kit/glass-tabs';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose } from './kit/glass-dialog';
import { GlassSlideToConfirm } from './kit/glass-slide-to-confirm';
import { createToaster, GlassToaster } from './kit/glass-toast';
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator } from './kit/glass-dropdown-menu';

type Kind = 'badge' | 'select' | 'check' | 'menu' | 'tabs' | 'seg';
type Mount = { key: number; kind: Kind; src: HTMLElement; at: HTMLElement };

const PICK: [Kind, string][] = [
  ['badge', '.badge, span.chip.ok, span.chip.warn, span.chip.rec, #micStatus'],
  ['select', 'select'],
  ['check', 'input[type=checkbox]:not([role=switch]):not(.sw):not(.switch)'],
  ['menu', 'details.menu'],
  ['tabs', 'nav.mainnav, nav.popnav'],
  ['seg', '.tabs[role=tablist], .seg, .seg-ctl'],
];
// not stood in for: counts, switches, rows that pick themselves, anything drawn by a component already
const SKIP = '[data-lgk], [data-glass-popup], .toggle, label.chip, .pick, [data-no-kit]';

const mounts = new Map<HTMLElement, Mount>();
let count = 0;
let later = () => {};

// A value the code sets sends no event: listen at the control itself.
function watch(el: HTMLElement, names: string[]) {
  for (const name of names) {
    const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), name);
    if (!proto?.set || !proto.get) continue;
    Object.defineProperty(el, name, {
      configurable: true,
      get() { return proto.get!.call(this); },
      set(v) { proto.set!.call(this, v); later(); },
    });
  }
}

// a label is short and has words in it: not a count, not a sentence
const label = (t: string) => /\p{L}{3}/u.test(t) && t.length <= 32 && !/^\s*\d+ of \d+\s*$/.test(t);
const wants = (kind: Kind, el: HTMLElement) => !el.closest(SKIP) && (kind !== 'badge' || label((el.textContent || '').trim()));

// The stood-in-for menus and tab rows are inert, so Tab does not reach them; a focus() the page's code sends to one of
// their parts goes to the same part of the component.
const parts = (m: Mount) => [...m.src.querySelectorAll<HTMLElement>(m.kind === 'menu' ? ':scope > summary' : ':scope > a, :scope > button')].filter((el) => !unseen(el));
function forward(m: Mount) {
  parts(m).forEach((el, i) => {
    el.focus = (o) => m.at.querySelectorAll<HTMLElement>(m.kind === 'menu' ? 'button' : '[role=radio], [role=tab], a, button')[i]?.focus(o);
  });
}
const inert = (kind: Kind) => kind === 'menu' || kind === 'tabs' || kind === 'seg';
// a hidden list or checkbox that is given the focus (its label was pressed, or the code asked) hands it to what is seen
function hand(e: Event) {
  const m = mounts.get(e.currentTarget as HTMLElement);
  m?.at.querySelector<HTMLElement>('button, [role=checkbox], [tabindex="0"]')?.focus();
}

function scan() {
  for (const [kind, sel] of PICK) {
    for (const src of document.querySelectorAll<HTMLElement>(sel)) {
      if (mounts.has(src) || !wants(kind, src)) continue;
      const at = document.createElement('span');
      at.className = `lgk lgk-${kind}${kind === 'select' && getComputedStyle(src).display !== 'inline-block' ? ' block' : ''}`;
      at.setAttribute('data-lgk', '');
      src.after(at);
      src.setAttribute('data-lgk-src', '');
      if (inert(kind)) src.inert = true;
      else src.setAttribute('tabindex', '-1');
      if (kind === 'select' || kind === 'check') src.addEventListener('focus', hand);
      if (kind === 'select') watch(src, ['value', 'selectedIndex']);
      if (kind === 'check') watch(src, ['checked', 'disabled', 'indeterminate']);
      mounts.set(src, { key: ++count, kind, src, at });
    }
  }
  for (const [src, m] of mounts) {
    const gone = !src.isConnected || (m.kind === 'badge' && !wants('badge', src));
    if (gone) {
      src.removeAttribute('data-lgk-src');
      if (inert(m.kind)) { src.inert = false; for (const el of parts(m)) delete (el as { focus?: unknown }).focus; }
      src.removeEventListener('focus', hand);
      m.at.remove();
      mounts.delete(src);
    } else if (m.at.previousElementSibling !== src) src.after(m.at); // the code moved the control
    if (!gone && inert(m.kind)) forward(m);
  }
}

const unseen = (el: HTMLElement) => el.hidden || el.classList.contains('hidden') || (el as HTMLElement).style.display === 'none';

// the words of a label, without those of a component standing inside it (they would be read back and grow at every look)
function words(el: Element | null | undefined) {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[data-lgk]').forEach((n) => n.remove());
  return (copy.textContent || '').trim();
}

function nameOf(el: HTMLElement) {
  const by = el.getAttribute('aria-labelledby');
  return el.getAttribute('aria-label') || (by && words(document.getElementById(by.split(' ')[0]))) || words((el as HTMLInputElement).labels?.[0]) || el.title || '';
}

function fire(el: HTMLElement) {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const BADGE_COLOUR: Record<string, string> = { ok: 'bg-emerald-600', warn: 'bg-orange-600', rec: 'bg-red-600' };

function Badge({ src }: { src: HTMLElement }) {
  const text = (src.textContent || '').trim();
  const tone = ['warn', 'rec', 'ok'].find((t) => src.classList.contains(t)) || (/\b(not|no|blocked)\b/i.test(text) ? 'warn' : /ready|saved|allowed|done|✓/i.test(text) ? 'ok' : '');
  // as wide as two words and a half: the text runs through the badge
  const width = Math.max(92, Math.min(190, Math.round(text.length * 8 + 40)));
  return (
    <span style={{ display: 'inline-flex', width }}>
      <GlassBadge className={`!h-7 !w-full ${(tone && BADGE_COLOUR[tone]) || 'bg-blue-600'}`}>{text}</GlassBadge>
    </span>
  );
}

function Select({ src }: { src: HTMLSelectElement }) {
  const options = [...src.options].filter((o) => !o.hidden).map((o) => ({
    value: o.value,
    label: o.textContent || o.value,
    disabled: o.disabled,
    group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : undefined,
  }));
  return (
    <GlassSelect
      label={<span className="sr-only">{nameOf(src)}</span>}
      className="!w-full !gap-0"
      options={options}
      value={src.value}
      disabled={src.disabled}
      onValueChange={(v) => {
        if (v == null || v === src.value) return;
        src.value = v;
        fire(src);
      }}
    />
  );
}

function Check({ src }: { src: HTMLInputElement }) {
  return (
    <Checkbox
      label={<span className="sr-only">{nameOf(src)}</span> as unknown as string}
      size="sm"
      checked={src.checked}
      disabled={src.disabled}
      onChange={(v: boolean) => { if (v !== src.checked) src.click(); }}
    />
  );
}

// `html`: Debrief's own icon, copied from the control being stood in for.
const Icon = ({ svg }: { svg: Element }) => <span aria-hidden className="inline-flex" dangerouslySetInnerHTML={{ __html: svg.outerHTML }} />;

function Dropdown({ src }: { src: HTMLDetailsElement }) {
  const summary = src.querySelector('summary')!;
  const list = src.querySelector('.menu-list');
  const text = (summary.textContent || '').trim();
  const icon = summary.querySelector('svg');
  const rows = [...(list?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && !unseen(el));
  return (
    <GlassDropdownMenu>
      <GlassDropdownMenuTrigger aria-label={nameOf(summary) || text}>
        {icon ? <Icon svg={icon} /> : null}
        {text || (icon ? null : '⋯')}
      </GlassDropdownMenuTrigger>
      <GlassDropdownMenuContent>
        {rows.map((el, i) => {
          if (el.tagName === 'HR') return <GlassDropdownMenuSeparator key={i} />;
          const svg = el.querySelector('svg');
          return (
            <GlassDropdownMenuItem
              key={el.id || i}
              title={el.title || undefined}
              disabled={(el as HTMLButtonElement).disabled}
              {...(el.classList.contains('danger') ? { 'data-destructive': '' } : null)}
              onClick={() => el.click()}
            >
              {svg ? <Icon svg={svg} /> : null}
              {(el.textContent || '').trim()}
            </GlassDropdownMenuItem>
          );
        })}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
}

// The sample's tab bar for the top pill and the popup's bottom row: each tab is one of the page's own links.
function Tabs({ src }: { src: HTMLElement }) {
  const links = [...src.querySelectorAll<HTMLAnchorElement>(':scope > a')].filter((a) => a.style.display !== 'none' && !unseen(a));
  const items = links.map((a, i) => ({ value: String(i), label: (a.textContent || '').trim().replace(/\s+/g, ' ').replace(/ 0$/, ''), icon: a.querySelector('svg') ? <Icon svg={a.querySelector('svg')!} /> : null }));
  const current = links.findIndex((a) => a.hasAttribute('aria-current'));
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <GlassTabBar
      aria-label={src.getAttribute('aria-label') || 'Main'}
      items={items}
      value={picked ?? (current < 0 ? '' : String(current))}
      className="!w-full"
      onValueChange={(v: string) => {
        setPicked(v);
        const a = links[Number(v)];
        // let the lens arrive before the next page takes over
        setTimeout(() => { if (a.getAttribute('href') === '#') a.click(); else location.href = a.href; }, 600);
      }}
    />
  );
}

// The sample's tabs for the views and the either-or choices: a press is passed on to the page's own button.
const CHOSEN = '[aria-selected=true], [aria-checked=true], [aria-pressed=true]';
function Segments({ src }: { src: HTMLElement }) {
  const buttons = [...src.querySelectorAll<HTMLButtonElement>(':scope > button')].filter((b) => !unseen(b));
  const current = buttons.findIndex((b) => b.matches(CHOSEN));
  return (
    <GlassTabs
      aria-label={nameOf(src) || 'Choose'}
      size={src.matches('.sm') ? 'md' : 'lg'}
      value={current < 0 ? null : String(current)}
      onValueChange={(v: string) => buttons[Number(v)]?.click()}
      options={buttons.map((b, i) => ({ value: String(i), label: words(b).replace(/\s+/g, ' '), 'aria-label': b.getAttribute('aria-label') || undefined }))}
    />
  );
}

const KINDS = { badge: Badge, select: Select, check: Check, menu: Dropdown, tabs: Tabs, seg: Segments } as const;

type Ask = {
  title: string; text: string;
  input: { value?: string; placeholder?: string; maxLength?: number } | null;
  select: { value: string; label: string }[] | null;
  buttons: { label: string; value: string; primary?: boolean; danger?: boolean }[];
};
type Answer = { value: string; input: string; select: string } | null;

function Question({ ask, done }: { ask: Ask; done: (a: Answer) => void }) {
  const [text, setText] = useState(ask.input?.value || '');
  const [pick, setPick] = useState(ask.select?.[0]?.value || '');
  const [open, setOpen] = useState(true);
  const answer = (value: string | null) => { setOpen(false); done(value == null ? null : { value, input: text, select: pick }); };
  const primary = ask.buttons.find((b) => b.primary) ?? ask.buttons.at(-1)!;
  return (
    <GlassDialog open={open} onOpenChange={(o: boolean) => { if (!o) answer(null); }}>
      <GlassDialogContent>
        <GlassDialogTitle>{ask.title || ask.text}</GlassDialogTitle>
        {ask.title && ask.text ? <GlassDialogDescription className="whitespace-pre-wrap">{ask.text}</GlassDialogDescription> : null}
        {ask.input ? (
          <input
            autoFocus
            aria-label={ask.title || ask.text}
            className="h-12 w-full rounded-full !border border-black/10 bg-white/60 px-5 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF]"
            value={text}
            placeholder={ask.input.placeholder}
            maxLength={ask.input.maxLength || 80}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) answer(primary.value); }}
          />
        ) : null}
        {ask.select ? <GlassSelect label={<span className="sr-only">{ask.title || ask.text}</span>} className="!w-full !gap-0" options={ask.select} value={pick} onValueChange={(v) => v != null && setPick(v)} /> : null}
        {/* first in the page, so the dialog starts on a safe choice; last on screen */}
        <GlassDialogFooter className="order-last">
          {ask.buttons.filter((b) => !b.danger).map((b) => (
            <GlassDialogClose key={b.value} variant={b.primary ? 'solid' : 'quiet'} onClick={() => answer(b.value)}>{b.label}</GlassDialogClose>
          ))}
        </GlassDialogFooter>
        {ask.buttons.filter((b) => b.danger).map((b) => (
          <GlassSlideToConfirm key={b.value} fillClassName="bg-[#ff383c] text-white" onConfirm={() => answer(b.value)}>{`Slide to ${b.label.charAt(0).toLowerCase()}${b.label.slice(1)}`}</GlassSlideToConfirm>
        ))}
      </GlassDialogContent>
    </GlassDialog>
  );
}

// What the pages call (modal.js, mom.js) while the glass runs.
function offer() {
  const toaster = createToaster();
  const place = () => {
    const box = Object.assign(document.createElement('div'), { className: 'lgk-layer' });
    box.setAttribute('data-glass-popup', '');
    box.style.display = 'contents';
    document.body.append(box);
    return box;
  };
  // (made on the first notice: a toaster that waits on every page costs every page its shader)
  let shown = false;
  Object.assign(window, {
    dbToast: (title: string, description?: string) => {
      if (!shown) { shown = true; flushSync(() => createRoot(place()).render(<GlassToaster toaster={toaster} title="Notifications" />)); }
      setTimeout(() => toaster(title, { description }), 50);
    },
    dbModal: (ask: Ask) => new Promise<Answer>((resolve) => {
      const box = place();
      const root = createRoot(box);
      let over = false;
      root.render(<Question ask={ask} done={(a) => {
        if (over) return;
        over = true;
        resolve(a);
        setTimeout(() => { root.unmount(); box.remove(); }, 400); // after it has faded out
      }} />);
    }),
  });
}

export function startKit() {
  const sheet = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'dist/kit.css' });
  document.head.append(sheet);
  offer();
  const root = createRoot(document.createElement('div'));
  let queued = 0;
  const draw = () => {
    queued = 0;
    scan();
    flushSync(() => root.render(<>{[...mounts.values()].map((m) => {
      const Part = KINDS[m.kind] as (p: { src: never }) => ReturnType<typeof Badge>;
      m.at.hidden = unseen(m.src);
      return createPortal(<Part src={m.src as never} />, m.at, String(m.key));
    })}</>));
  };
  later = () => { queued ||= requestAnimationFrame(draw); };
  // What the components themselves change (and the boxes their lists float in) is no reason to look again: looking redraws
  // them, and a list that is redrawn while it opens never finishes opening.
  const theirs = (r: MutationRecord) => {
    const el = r.target instanceof Element ? r.target : r.target.parentElement;
    if (!el || el.closest('[data-lgk], [data-glass-popup]')) return false;
    if (el !== document.body && el.querySelector('[data-glass-popup]')) return false;
    return r.type !== 'childList' || ![...r.addedNodes, ...r.removedNodes].every((n) => n instanceof Element && (n.matches('[data-glass-popup]') || !!n.querySelector('[data-glass-popup]')));
  };
  new MutationObserver((records) => { if (records.some(theirs)) later(); })
    .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style', 'disabled', 'open', 'label', 'selected', 'checked', 'aria-selected', 'aria-checked', 'aria-pressed'] });
  document.addEventListener('change', later, true);
  // not before their styles are in: the components measure themselves as they come in (a pill measured unstyled sits askew)
  if (sheet.sheet) draw();
  else sheet.addEventListener('load', draw, { once: true });
}
