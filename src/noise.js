// Gemini sometimes answers quiet or noisy audio with a loop of one short phrase ("तो तो वो तो तो वो ...").
// A real transcript never looks like that, so such replies are treated as "no speech".
export function isLoopNoise(text) {
  const words = (text || '').toLowerCase().split(/[\s,.;:!?।|-]+/).filter(Boolean);
  if (words.length < 12) return false;
  if (new Set(words).size / words.length < 0.2) return true;
  // The same 1-6 word phrase repeated back to back for most of the reply.
  for (let n = 1; n <= 6; n++) {
    let covered = 0;
    for (let i = 0; i + 2 * n <= words.length; ) {
      let reps = 1;
      while (i + (reps + 1) * n <= words.length && words.slice(i, i + n).join(' ') === words.slice(i + reps * n, i + (reps + 1) * n).join(' ')) reps++;
      if (reps >= 4) {
        covered += reps * n;
        i += reps * n;
      } else i++;
    }
    if (covered / words.length > 0.6) return true;
  }
  return false;
}

// A loop at the end of a real passage ("We agreed on the budget. Thank you. Thank you. ...") must not take the real words with
// it: every run of one 1-6 word phrase repeated five times or more is cut out, and the rest is kept. Returns what is left,
// or '' when the whole reply was the loop (or what is left is still noise).
const wordOf = (t) => t.toLowerCase().replace(/[\s,.;:!?।|-]+/g, '');
export function cutLoops(text) {
  const tokens = String(text || '').match(/\S+/g) || [];
  const w = tokens.map(wordOf);
  const gone = new Array(tokens.length).fill(false);
  for (let n = 1; n <= 6; n++) {
    for (let i = 0; i + 2 * n <= w.length; ) {
      if (gone[i] || !w[i]) {
        i++;
        continue;
      }
      const phrase = w.slice(i, i + n).join(' ');
      let reps = 1;
      while (i + (reps + 1) * n <= w.length && w.slice(i + reps * n, i + (reps + 1) * n).join(' ') === phrase) reps++;
      if (reps >= 5) {
        for (let k = i; k < i + reps * n; k++) gone[k] = true;
        i += reps * n;
      } else i++;
    }
  }
  const kept = tokens.filter((_, i) => !gone[i]).join(' ').trim();
  return kept.split(/\s+/).filter(Boolean).length >= 2 && !isLoopNoise(kept) ? kept : '';
}
