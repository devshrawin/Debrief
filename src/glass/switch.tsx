// The library's switch knob (swells into clear glass as it crosses the track), drawn over a native checkbox. The checkbox keeps
// doing the work: clicks, keyboard, labels and the form are all its own. The drawing follows vendor's controls (MIT).
import { useEffect, useRef } from 'react';
import { drawTrack, scaleOptics } from './vendor/controls/glass/draw';
import { PRESS, pressedLens, saturate, sliderOptics, stepSpring } from './vendor/controls/glass/physics';
import { useGlassCanvas } from './vendor/controls/glass/useGlassCanvas';

const TRACK = { w: 100, h: 60 }; // 40 x 24 px on screen, as the checkbox it stands on
const KNOB = { w: 59, h: 51 };
const PAD = (TRACK.h - KNOB.h) / 2;
const MARGIN = { x: 60, top: 50, bottom: 60 };
const UNIT = 24 / TRACK.h;
const LENS = 1.55;

export function GlassSwitchArt({ input }: { input: HTMLInputElement }) {
  const sim = useRef({ pos: { x: input.checked ? 1 : 0, v: 0 }, press: { x: 0, v: 0 }, pressed: false });
  const width = (TRACK.w + MARGIN.x * 2) * UNIT;
  const height = (TRACK.h + MARGIN.top + MARGIN.bottom) * UNIT;
  const { canvasRef, invalidate, failed } = useGlassCanvas({
    width, height, unit: UNIT, cursorLight: true,
    step(dt: number, reduced: boolean) {
      const s = sim.current;
      const target = input.checked ? 1 : 0;
      if (reduced) { s.pos = { x: target, v: 0 }; s.press = { x: 0, v: 0 }; return false; }
      const travelling = Math.abs(s.pos.x - target) > 0.08;
      const a = stepSpring(s.pos, target, 8, 0.85, dt);
      const b = stepSpring(s.press, s.pressed || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt);
      return a || b;
    },
    draw(bg, _fg, tokens, _theme, paint = (painter, values) => void painter(bg, values)) {
      const s = sim.current;
      paint(drawTrack, {
        x: MARGIN.x * UNIT, y: (MARGIN.top + TRACK.h / 2) * UNIT, length: TRACK.w * UNIT, height: TRACK.h * UNIT,
        fillEnd: (MARGIN.x + TRACK.w) * UNIT, track: tokens.track, accent: tokens.accent, fillOpacity: saturate(s.pos.x),
      });
      const o = { ...scaleOptics(sliderOptics, (KNOB.h * LENS) / 120), refraction: 26, cornerRadius: 999 };
      return {
        ...pressedLens(s.press.x, KNOB, { w: KNOB.w * LENS, h: KNOB.h * LENS }, 1, o),
        x: MARGIN.x + PAD + KNOB.w / 2 + s.pos.x * (TRACK.w - KNOB.w - PAD * 2),
        y: MARGIN.top + TRACK.h / 2,
        stretchX: 1, stretchY: 1, shiftX: 0,
        frostCenter: '#ffffff', frostEdge: '#e9ebef',
      };
    },
  });

  useEffect(() => {
    const down = () => { sim.current.pressed = true; invalidate(); };
    const up = () => { sim.current.pressed = false; invalidate(); };
    input.addEventListener('pointerdown', down);
    input.addEventListener('change', invalidate);
    window.addEventListener('pointerup', up);
    return () => { input.removeEventListener('pointerdown', down); input.removeEventListener('change', invalidate); window.removeEventListener('pointerup', up); };
  }, [input, invalidate]);

  // the native switch stays on top, unseen, once the glass one can be drawn
  useEffect(() => { const box = input.parentElement; box?.classList.toggle('drawn', !failed); return () => box?.classList.remove('drawn'); }, [failed, input]);

  return <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', left: -MARGIN.x * UNIT, top: -MARGIN.top * UNIT, width, height, pointerEvents: 'none', visibility: failed ? 'hidden' : undefined }} />;
}
