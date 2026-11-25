// Applies the Appearance choice "Page size" (auto / smaller / larger) as html[data-ui-size], read by compat.css. Loaded in <head>
// after theme.js on the full-tab pages. Stored like the Colour choice: chrome.storage.local uiSize, mirrored in localStorage so the
// first frame is already right. No choice (auto) leaves the attribute off and compat.css picks the scale from the screen.
(() => {
  const html = document.documentElement;
  const set = (v) => { if (v === 'smaller' || v === 'larger') html.dataset.uiSize = v; else delete html.dataset.uiSize; };
  try { set(localStorage.getItem('db.uiSize')); } catch {}
  try {
    chrome.storage?.local.get('uiSize').then((r) => { set(r.uiSize); try { localStorage.setItem('db.uiSize', r.uiSize || ''); } catch {} });
    chrome.storage?.onChanged.addListener((c, area) => {
      if (area !== 'local' || !c.uiSize) return;
      set(c.uiSize.newValue);
      try { localStorage.setItem('db.uiSize', c.uiSize.newValue || ''); } catch {}
    });
  } catch {}
})();
