// The moving background: its colours are the ones style.css uses, and text keeps its contrast over every mix of them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PALETTES, backdropLevel, soundEnergy } from '../src/backdroppalette.js';

const css = fs.readFileSync(new URL('../extension/style.css', import.meta.url), 'utf8');
const varsOf = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const between = (from) => css.slice(css.indexOf(from), css.indexOf('}', css.indexOf(from)));
const themes = { light: varsOf(between(':root {')), dark: varsOf(between(':root[data-theme="dark"] {')) };
const systemDark = varsOf(between(':root:not([data-theme="light"]) {'));
assert.deepEqual(systemDark, themes.dark, 'dark by choice and dark by system are the same');

const rgba = (c) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1) : c.match(/[\d.]+/g).map(Number));
const over = (top, under) => under.map((v, i) => top[i] * top[3] + v * (1 - top[3]));
const lum = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

let worst = 99;
for (const [name, t] of Object.entries(themes)) {
  const p = PALETTES[name];
  assert.deepEqual([t.bg, t['dye-a'], t['dye-b'], t['dye-c']], [p.ground, ...p.dyes], `${name}: style.css and the drawing use the same colours`);
  // every frame lies between these: each palette colour, as it is and at its darkest shading
  const frames = [p.ground, ...p.dyes].flatMap((c) => { const x = rgba(c).slice(0, 3); return [x, x.map((v) => v * p.shade)]; });
  const plates = { 'the bare background': [], 'a pane': ['pane'], 'the minutes': ['read'], 'a tinted row in a pane': ['pane', 'surface-2'], 'a control in a pane': ['pane', 'surface'], 'a menu': ['solid'], 'a selected row in a list': ['pane', 'surface', 'surface-2'], 'a bare segment': ['surface-2'] };
  for (const [where, layers] of Object.entries(plates)) {
    const inks = layers.length && where !== 'a bare segment' ? ['text', 'text-2', 'accent-text', 'rec-text', 'warn-text', 'ok-text'] : ['text', 'text-2'];
    for (const ink of inks) for (const f of frames) {
      const c = contrast(rgba(t[ink]).slice(0, 3), layers.reduce((bg, l) => over(rgba(t[l]), bg), f));
      worst = Math.min(worst, c);
      assert.ok(c >= 4.5, `${name}: ${ink} on ${where} is ${c.toFixed(2)}:1`);
    }
  }
  for (const [ink, on] of [['on-primary', 'primary'], ['on-primary', 'primary-hover'], ['on-accent', 'accent'], ['on-rec', 'rec'], ['accent-text', 'accent-soft'], ['rec-text', 'rec-soft'], ['warn-text', 'warn-soft'], ['ok-text', 'ok-soft']])
    assert.ok(contrast(rgba(t[ink]).slice(0, 3), rgba(t[on]).slice(0, 3)) >= 4.5, `${name}: ${ink} on ${on}`);
  for (const f of frames) assert.ok(contrast(rgba(t['border-strong']).slice(0, 3), over(rgba(t.pane), f)) >= 3, `${name}: control borders`);
}

assert.equal(backdropLevel('off'), null);
assert.equal(backdropLevel('still').flow, 0);
assert.deepEqual(backdropLevel(undefined), backdropLevel('calm'), 'calm is the default');
assert.deepEqual(backdropLevel('lively'), backdropLevel('calm'), 'a saved lively choice becomes calm');
const now = 1e6;
const on = { recording: true };
assert.equal(soundEnergy(on, { tab: 0.1, mic: 0, at: now }, now) > 0.3, true);
assert.equal(soundEnergy(on, { tab: 9, mic: 0, at: now }, now), 1);
for (const [rec, levels] of [[undefined, { tab: 1, at: now }], [{ recording: true, paused: true }, { tab: 1, at: now }], [on, null], [on, { tab: 1, at: now - 9000 }]]) assert.equal(soundEnergy(rec, levels, now), 0);
console.log(`backdrop: ok (lowest text contrast ${worst.toFixed(2)}:1)`);
