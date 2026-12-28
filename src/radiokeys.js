// Keyboard behaviour of a group of choices: the arrow keys move and choose, and the group is one Tab stop.

// Arrow keys over a fixed set of buttons: `pick` is called with the one moved to.
export function arrowKeys(buttons, pick) {
  buttons.forEach((b) => b.addEventListener('keydown', (e) => step(e, buttons, b, pick)));
}

function step(e, buttons, from, pick) {
  const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const open = buttons.filter((b) => b === from || (!b.disabled && b.checkVisibility()));
  const next = open[(open.indexOf(from) + d + open.length) % open.length];
  next.focus();
  pick(next);
}

// A role="radiogroup" box of role="radio" buttons. The one Tab stop follows aria-checked, whoever changes it.
export function radioKeys(box) {
  if (!box) return;
  const radios = () => [...box.querySelectorAll('[role=radio]')];
  const sync = () => {
    const all = radios();
    const on = all.find((b) => b.getAttribute('aria-checked') === 'true') || all[0];
    all.forEach((b) => (b.tabIndex = b === on ? 0 : -1));
  };
  box.addEventListener('keydown', (e) => {
    const from = e.target.closest('[role=radio]');
    if (from) step(e, radios(), from, (b) => b.click());
  });
  new MutationObserver(sync).observe(box, { attributes: true, attributeFilter: ['aria-checked'], childList: true, subtree: true });
  sync();
}
