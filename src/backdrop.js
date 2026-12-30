// The background of every Debrief page: a slow coloured fluid behind the glass (fluid.js). It only decorates. Without a graphics
// chip, with the setting off, or when the person asked their computer for less, the still colours in style.css stay instead.
import './glass/glass.tsx';
import { mountFluid } from './fluid.js';
import { PALETTES, backdropLevel, soundEnergy } from './backdroppalette.js';

const root = document.documentElement;
const darkMq = matchMedia('(prefers-color-scheme: dark)');
const plainMq = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)');
const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : darkMq.matches);
const palette = () => PALETTES[isDark() ? 'dark' : 'light'];

let fluid = null;
let choice = 'lively';
let failed = false;

function apply() {
  const level = plainMq.matches || failed ? null : backdropLevel(choice);
  if (!level) {
    fluid?.destroy();
    fluid = null;
  } else if (fluid) fluid.setLevel(level);
  else {
    fluid = mountFluid({
      palette: palette(), level, small: innerWidth < 500,
      onSlow: () => root.classList.add('glass-lite'),
      onLost: () => { fluid = null; failed = true; },
    });
    failed = !fluid;
  }
}

const repaint = () => fluid?.setPalette(palette());
new MutationObserver(repaint).observe(root, { attributeFilter: ['data-theme'] });
darkMq.addEventListener('change', repaint);
plainMq.addEventListener('change', apply);

async function listen() {
  const { rec, levels } = await chrome.storage.session.get(['rec', 'levels']);
  fluid?.setEnergy(soundEnergy(rec, levels));
}

(async () => {
  const r = await chrome.storage.local.get('uiBackdrop').catch(() => ({}));
  choice = r.uiBackdrop;
  apply();
  listen().catch(() => {});
})();
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.uiBackdrop) {
    choice = c.uiBackdrop.newValue;
    apply();
  }
  if (area === 'session' && (c.levels || c.rec)) listen().catch(() => {});
});
