// The colours of the moving background. The drawing only ever mixes these (darkened at most by `shade`), so
// test/pro-backdrop.mjs can prove that text keeps its contrast over every frame. style.css holds the same colours for the still
// background used without a graphics chip; the test keeps the two in step. Red is left out: it means recording.
export const PALETTES = {
  light: { ground: '#dfeaf3', dyes: ['#7dbcf2', '#86d3df', '#b9b4f3'], shade: 0.94 },
  dark: { ground: '#0a0f16', dyes: ['#0e4a8a', '#0f505c', '#362f7a'], shade: 0.7 },
};

// Settings > Appearance > Background. `flow` is how fast the streams run; 0 is one still picture. `cursorOnly`: still until the pointer moves, then it swirls round the cursor.
export const LEVELS = { lively: { flow: 0.4 }, calm: { flow: 0.3, cursorOnly: true }, still: { flow: 0 } };
export const backdropLevel = (v) => (v === 'off' ? null : LEVELS[v] || LEVELS.lively);

// Sound level (0..1, most speech is under 0.1) to how much livelier the background gets while recording.
export function soundEnergy(rec, levels, now = Date.now()) {
  if (!rec?.recording || rec.paused || rec.stopping || !levels || now - levels.at > 4000) return 0;
  return Math.min(1, Math.sqrt(Math.max(levels.tab || 0, levels.mic || 0)) * 2);
}
