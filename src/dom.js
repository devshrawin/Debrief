// Small DOM and text helpers shared by the pages. Imports nothing, so any file may use it.

// An element with attributes, `on...` handlers and children; null children are skipped.
export const make = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e[k] = v;
    else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter((x) => x != null));
  return e;
};

// An element with a class and plain text.
export const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// For text repainted on a timer: writes only what changed, and into the existing text node, so observers of the page's
// elements (the glass) are not set off every second.
export const setText = (e, text) => {
  text = String(text);
  if (e.textContent === text) return;
  const t = e.firstChild;
  if (t && t.nodeType === 3 && !t.nextSibling) t.data = text;
  else e.textContent = text;
};
export const setClass = (e, cls) => {
  if (e.className !== cls) e.className = cls;
};
export const setAttr = (e, name, value) => {
  if (e.getAttribute(name) !== value) e.setAttribute(name, value);
};

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Base64 of a byte array, built in pieces so a long recording does not overflow the call stack.
export const bytesToBase64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
