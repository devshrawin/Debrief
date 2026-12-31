// A small in-page dialog. The browser's own confirm() and prompt() are silently skipped (they return "no") once
// Chrome has offered to "prevent this page from creating additional dialogs", which made buttons look dead.
// modal({ text, input, select, buttons }) resolves with { value, input, select }, or null if dismissed.
export function modal({ title = '', text = '', input = null, select = null, buttons = [{ label: 'OK', value: 'ok', primary: true }] } = {}) {
  // with the glass running, the question is asked in the sample's own dialog (glass/kit-mount.tsx)
  if (globalThis.window?.dbModal) return window.dbModal({ title, text, input, select, buttons });
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dbmodal';
    const h = document.createElement('div');
    h.style.cssText = 'white-space:pre-wrap;line-height:1.6;font-size:14.5px;color:var(--text)';
    h.textContent = text;
    h.id = `dbmText${Math.random().toString(36).slice(2, 8)}`;
    // a dialog opens with its title as a heading (and is named by it); one without a title is named by its text
    if (title) {
      const t = document.createElement('h2');
      t.textContent = title;
      t.id = `dbmTitle${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', t.id);
      if (text) dlg.setAttribute('aria-describedby', h.id);
      dlg.append(t);
    } else dlg.setAttribute('aria-labelledby', h.id);
    const fieldName = text ? h.id : dlg.getAttribute('aria-labelledby');
    dlg.append(h);
    let inp = null;
    let sel = null;
    if (input) {
      inp = Object.assign(document.createElement('input'), { value: input.value || '', placeholder: input.placeholder || '', maxLength: input.maxLength || 80 });
      inp.style.marginTop = '12px';
      inp.setAttribute('aria-labelledby', fieldName);
      dlg.append(inp);
    }
    if (select) {
      sel = document.createElement('select');
      sel.style.marginTop = '12px';
      sel.setAttribute('aria-labelledby', fieldName);
      for (const o of select) sel.append(Object.assign(document.createElement('option'), { value: o.value, textContent: o.label }));
      dlg.append(sel);
    }
    const row = document.createElement('div');
    row.className = 'dbbtns';
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px';
    const done = (value) => {
      const out = value == null ? null : { value, input: inp?.value ?? '', select: sel?.value ?? '' };
      dlg.close();
      dlg.remove();
      // the opener may be hidden by now (an item of a menu that has closed): the focus goes to that menu's button instead
      if (opener && document.activeElement === document.body) (opener.isConnected && (opener.checkVisibility?.() ?? true) ? opener : opener.closest('details.menu')?.querySelector('summary'))?.focus();
      resolve(out);
    };
    for (const b of buttons) {
      const el = Object.assign(document.createElement('button'), { className: `btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}`, textContent: b.label });
      el.dataset.value = b.value;
      el.onclick = () => done(b.value);
      row.append(el);
    }
    dlg.append(row);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    // a key still held from the control that opened the dialog must not press any of its buttons
    dlg.addEventListener('keydown', (e) => e.key === 'Enter' && e.repeat && e.preventDefault(), true);
    if (inp) inp.addEventListener('keydown', (e) => e.key === 'Enter' && !e.repeat && done(buttons.find((b) => b.primary)?.value ?? buttons.at(-1).value));
    const opener = document.activeElement;
    document.body.append(dlg);
    dlg.showModal();
    // without a primary button the dialog starts on the safe choice, never on a destructive one
    (inp || sel || row.querySelector('.primary') || row.querySelector('.btn:not(.danger)') || row.lastChild)?.focus();
  });
}
