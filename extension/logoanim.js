// The logo taken apart: <debrief-logo mode="once|loop|hover" size="28">. Its layers (tile, shadow, D, sheen, rim) lift apart and go back.
// once: comes together when it appears. loop: apart and back for as long as it is shown (a wait). hover: once per hover.
// The page's header mark gets the hover kind by itself. Stands still with reduced motion.
(() => {
  const D = 'M21.9 17.2H48.4C70.3 17.2 84.4 30.5 84.4 50S70.3 82.8 48.4 82.8H21.9A4.7 4.7 0 0 1 17.2 78.1V21.9A4.7 4.7 0 0 1 21.9 17.2Z'
    + 'M31.3 42.6a4.3 4.3 0 0 1 8.6 0v14.8a4.3 4.3 0 0 1-8.6 0ZM46.1 34a4.3 4.3 0 0 1 8.6 0v32a4.3 4.3 0 0 1-8.6 0ZM60.9 43.4a4.3 4.3 0 0 1 8.6 0v13.3a4.3 4.3 0 0 1-8.6 0Z';
  const grad = (id, at, stops) => `<linearGradient id="${id}" ${at}>${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
  const DEFS = {
    t: grad('t', 'x1="0" y1="0" x2="1" y2="1"', [[0, '#FFFFFF', 1], [0.5, '#E6F0FB', 1], [1, '#C5D8EE', 1]]),
    f: grad('f', 'x1="0" y1="0" x2=".5" y2="1"', [[0, '#5AA8FF', 0.92], [0.55, '#2A72E0', 0.94], [1, '#0B4696', 1]]),
    r: grad('r', 'x1="0" y1="0" x2="1" y2="1"', [[0, '#FFFFFF', 0.95], [0.35, '#FFFFFF', 0.15], [0.65, '#FFFFFF', 0.05], [1, '#FFFFFF', 0.7]]),
    s: grad('s', 'x1="0" y1="0" x2="0" y2="1"', [[0, '#FFFFFF', 0.42], [1, '#FFFFFF', 0]]),
  };
  // [height when apart, as a share of the size; drawing; the gradients it uses]
  const LAYERS = [
    [-0.42, '<rect width="100" height="100" rx="22" fill="url(#t)"/><rect x=".6" y=".6" width="98.8" height="98.8" rx="21.6" fill="none" stroke="#5B86BC" stroke-opacity=".55" stroke-width="1.2"/>', 't'],
    [-0.12, `<path transform="translate(0 2.6)" fill="#1B4C8C" fill-opacity=".3" fill-rule="evenodd" d="${D}"/>`, ''],
    [0.2, `<path fill="url(#f)" fill-rule="evenodd" d="${D}"/><path fill="none" stroke="url(#r)" stroke-width="1.6" d="${D}"/>`, 'fr'],
    [0.48, '<path fill="url(#s)" d="M22 2H78C90 2 98 10 98 22V30C74 44 34 48 2 40V22C2 10 10 2 22 2Z"/>', 's'],
    [0.74, '<rect x="1.2" y="1.2" width="97.6" height="97.6" rx="20.8" fill="none" stroke="#7FA6D6" stroke-width="2.4"/>', ''],
  ];
  const APART = 'rotateX(58deg) rotateZ(-38deg)';
  const FLAT = 'rotateX(0deg) rotateZ(0deg)';

  class DebriefLogo extends HTMLElement {
    connectedCallback() {
      if (!this.shadowRoot) {
        const size = Number(this.getAttribute('size')) || 96;
        this.attachShadow({ mode: 'open' }).innerHTML = `<style>
          :host { display: inline-block; width: ${size}px; height: ${size}px; perspective: ${size * 7}px; vertical-align: middle; }
          .rig, .l { position: absolute; width: ${size}px; height: ${size}px; transform-style: preserve-3d; }
          .l { left: 0; top: 0; } svg { display: block; width: 100%; height: 100%; }
        </style><div class="rig">${LAYERS.map(([, body, uses], i) => `<div class="l"><svg viewBox="0 0 100 100" aria-hidden="true"><defs>${[...uses].map((k) => DEFS[k]).join('')}</defs>${body}</svg></div>`).join('')}</div>`;
        this.setAttribute('aria-hidden', 'true');
      }
      const mode = this.getAttribute('mode') || 'once';
      if (mode !== 'hover') this.play(mode);
    }

    play(mode = 'hover') {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches || this.busy) return Promise.resolve();
      const size = Number(this.getAttribute('size')) || 96;
      const loop = mode === 'loop';
      // [apart?, offset]: once starts apart and comes together; the others start whole
      const frames = mode === 'once' ? [[1, 0], [1, 0.25], [0, 1]] : [[0, 0], [0, 0.08], [1, 0.38], [1, 0.62], [0, 0.92], [0, 1]];
      const timing = { duration: mode === 'once' ? 1800 : loop ? 3600 : 1600, easing: 'cubic-bezier(.6,0,.2,1)', iterations: loop ? Infinity : 1 };
      const rig = this.shadowRoot.querySelector('.rig');
      const runs = [rig.animate(frames.map(([a, offset]) => ({ transform: a ? APART : FLAT, offset })), timing),
        ...[...rig.children].map((el, i) => el.animate(frames.map(([a, offset]) => ({ transform: `translateZ(${a ? LAYERS[i][0] * size : 0}px)`, offset })), timing))];
      if (loop) return Promise.resolve();
      this.busy = true;
      return Promise.all(runs.map((r) => r.finished)).catch(() => {}).then(() => { this.busy = false; });
    }
  }
  customElements.define('debrief-logo', DebriefLogo);

  // the header mark on every page: hovering it takes it apart once
  addEventListener('DOMContentLoaded', () => {
    const brand = document.querySelector('a.brand');
    const mark = brand?.querySelector('svg.mark');
    if (!mark) return;
    let live = null;
    brand.addEventListener('pointerenter', () => {
      if (live || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const box = mark.getBoundingClientRect();
      const zoom = box.width / (mark.clientWidth || box.width) || 1; // the page's UI size setting scales the box, not the style
      live = document.createElement('debrief-logo');
      live.setAttribute('mode', 'hover');
      live.setAttribute('size', String(Math.round(box.width / zoom)));
      live.style.cssText = `position:fixed;left:${box.left / zoom}px;top:${box.top / zoom}px;z-index:50;pointer-events:none`;
      document.body.append(live);
      mark.style.visibility = 'hidden';
      live.play('hover').then(() => { live.remove(); live = null; mark.style.visibility = ''; });
    });
  });
})();
