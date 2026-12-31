// Every page loads this: the liquid glass on Debrief's own elements, and the wallpaper behind it, blue and purple orbs that
// drift slowly so the glass has something to bend. The orbs are styled in compat.css.
import './glass/glass.tsx';

if (typeof document !== 'undefined' && document.body) {
  const wall = Object.assign(document.createElement('div'), { className: 'orbs', ariaHidden: 'true' });
  for (let i = 0; i < 5; i++) wall.append(document.createElement('i'));
  document.body.prepend(wall);
}
