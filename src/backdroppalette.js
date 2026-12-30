// The colours of the moving background. The drawing only ever mixes these (darkened at most by `shade`), so
// test/pro-backdrop.mjs can prove that text keeps its contrast over every frame. style.css holds the same colours for the still
// background used without a graphics chip; the test keeps the two in step. Red is left out: it means recording.
export const PALETTES = {
  light: { ground: '#dfeaf3', dyes: ['#7dbcf2', '#86d3df', '#b9b4f3'], shade: 0.94 },
  dark: { ground: '#0a0f16', dyes: ['#0e4a8a', '#0f505c', '#362f7a'], shade: 0.7 },
};

// Calm draws no background of its own: a plain ground, and the pointer pours ink of every hue into it, which soon fades.
// `strength` caps how far the ink covers the ground, so dark text on the light page (and light on dark) stays readable.
export const INK = {
  light: { ground: '#f8fafc', strength: 0.55, shade: 0.94 },
  dark: { ground: '#0a0f16', strength: 0.4, shade: 0.8 },
};

// Settings > Appearance > Background. `flow` is how fast the streams run; 0 is one still picture. `cursorOnly`: plain until the pointer moves, which leaves a fading trail of ink.
export const LEVELS = { calm: { flow: 0.3, cursorOnly: true }, still: { flow: 0 } };
export const backdropLevel = (v) => (v === 'off' ? null : LEVELS[v] || LEVELS.calm);

// Sound level (0..1, most speech is under 0.1) to how much livelier the background gets while recording.
export function soundEnergy(rec, levels, now = Date.now()) {
  if (!rec?.recording || rec.paused || rec.stopping || !levels || now - levels.at > 4000) return 0;
  return Math.min(1, Math.sqrt(Math.max(levels.tab || 0, levels.mic || 0)) * 2);
}
