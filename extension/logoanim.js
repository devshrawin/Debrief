// The logo taken apart: <debrief-logo size="28">. Its layers (tile, shadow, D, sheen, rim) lift apart and go back, over and
// over for as long as it is shown. The page's header and settings-rail marks do the same. Stands still with reduced motion.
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
  // [place along the side view when apart, as a share of the size; drawing; the gradients it uses]
  const LAYERS = [
    [-0.4, '<rect width="100" height="100" rx="22" fill="url(#t)"/><rect x=".6" y=".6" width="98.8" height="98.8" rx="21.6" fill="none" stroke="#5B86BC" stroke-opacity=".55" stroke-width="1.2"/>', 't'],
    [-0.2, `<path transform="translate(0 2.6)" fill="#1B4C8C" fill-opacity=".3" fill-rule="evenodd" d="${D}"/>`, ''],
    [0, `<path fill="url(#f)" fill-rule="evenodd" d="${D}"/><path fill="none" stroke="url(#r)" stroke-width="1.6" d="${D}"/>`, 'fr'],
    [0.2, '<path fill="url(#s)" d="M22 2H78C90 2 98 10 98 22V30C74 44 34 48 2 40V22C2 10 10 2 22 2Z"/>', 's'],
    [0.4, '<rect x="1.2" y="1.2" width="97.6" height="97.6" rx="20.8" fill="none" stroke="#7FA6D6" stroke-width="2.4"/>', ''],
  ];
  const APART = 'rotateY(68deg) scale(.82)'; // seen from the side: depth spreads the layers left to right, never up or down; centred, so nothing sticks out more on one side
  const FLAT = 'rotateY(0deg) scale(1)';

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
      this.play();
    }

    play() {
      if (this.running || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.running = true;
      const size = Number(this.getAttribute('size')) || 96;
      // [apart?, offset]: whole, apart, whole
      const frames = [[0, 0], [0, 0.06], [1, 0.46], [1, 0.54], [0, 0.94], [0, 1]];
      const timing = { duration: 10000, easing: 'cubic-bezier(.45,0,.55,1)', iterations: Infinity };
      const rig = this.shadowRoot.querySelector('.rig');
      rig.animate(frames.map(([a, offset]) => ({ transform: a ? APART : FLAT, offset })), timing);
      [...rig.children].forEach((el, i) => el.animate(frames.map(([a, offset]) => ({ transform: `translateZ(${a ? LAYERS[i][0] * size : 0}px)`, offset })), timing));
    }
  }
  customElements.define('debrief-logo', DebriefLogo);

  addEventListener('DOMContentLoaded', () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const mark of document.querySelectorAll('a.brand svg.mark, a.rail-brand svg.mark')) {
      const logo = document.createElement('debrief-logo');
      logo.setAttribute('size', String(Math.min(mark.clientWidth || (mark.closest('.rail-brand') ? 40 : 28), 64)));
      logo.className = mark.getAttribute('class');
      mark.replaceWith(logo);
    }
  });
})();
