'use strict';
// Shared helpers for every view: DOM building, icons, IPC, dialogs, menus.
window.App = window.App || {};
(function (App) {
  // ---------- DOM ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
        else if (k === 'style') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    append(el, kids);
    return el;
  }
  function append(el, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    }
    return el;
  }
  // Like Element.append, but skips null/false children instead of printing them.
  function put(el, ...kids) { return append(el, kids); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  // ---------- icons (static markup, never user data) ----------
  const ICONS = {
    folder: '<path d="M1.5 3.5h5l1.5 2h6.5v7.5h-13z"/>',
    branch: '<path d="M4.5 4.5v7M4.5 10c0-3.5 7-2.5 7-5.5"/><rect x="3" y="1.5" width="3" height="3"/><rect x="3" y="11.5" width="3" height="3"/><rect x="10" y="1.5" width="3" height="3"/>',
    commit: '<path d="M1 8h4.5M10.5 8H15"/><rect x="5.5" y="5.5" width="5" height="5"/>',
    diff: '<path d="M3 1.5h7l3 3v10H3z M6 6h4M8 4v4M6 11h4"/>',
    merge: '<path d="M4.5 4.5v7M4.5 5c0 4 7 3 7 6.5"/><rect x="3" y="1.5" width="3" height="3"/><rect x="3" y="11.5" width="3" height="3"/><rect x="10" y="11.5" width="3" height="3"/>',
    term: '<path d="M1.5 2.5h13v11h-13z M4 6l2.5 2L4 10M8 10.5h4"/>',
    user: '<rect x="5" y="2" width="6" height="6"/><path d="M2 14.5c0-3.5 3-5 6-5s6 1.5 6 5"/>',
    gear: '<rect x="5.8" y="5.8" width="4.4" height="4.4"/><path d="M8 1.5v2.5M8 12v2.5M1.5 8H4M12 8h2.5M3.4 3.4l1.8 1.8M10.8 10.8l1.8 1.8M3.4 12.6l1.8-1.8M10.8 5.2l1.8-1.8"/>',
    fetch: '<path d="M2 8a6 6 0 0 1 10.5-4M14 8a6 6 0 0 1-10.5 4M12.5 1.5v3h-3M3.5 14.5v-3h3"/>',
    pull: '<path d="M8 1.5v10M4 8l4 4 4-4M2.5 14.5h11"/>',
    push: '<path d="M8 14.5v-10M4 8l4-4 4 4M2.5 1.5h11"/>',
    stash: '<path d="M1.5 6.5h13v7h-13z M3 4h10M4.5 1.5h7 M6 9h4"/>',
    tag: '<path d="M1.5 1.5h6l7 7-6 6-7-7z"/><rect x="4" y="4" width="2" height="2"/>',
    remote: '<path d="M1.5 2.5h13v7h-13z M8 9.5v3M4 14.5h8"/>',
    search: '<path d="M2 2h8v8H2z M10 10l4.5 4.5"/>',
    plus: '<path d="M8 2.5v11M2.5 8h11"/>',
    x: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
    check: '<path d="M2.5 8.5l3.5 3.5 7.5-8"/>',
    chev: '<path d="M6 3.5l4.5 4.5L6 12.5"/>',
    down: '<path d="M3.5 6l4.5 4.5L12.5 6"/>',
    up: '<path d="M3.5 10l4.5-4.5 4.5 4.5"/>',
    warn: '<path d="M8 1.5l7 12.5H1z M8 6v4M8 11.5v1"/>',
    pin: '<path d="M5.5 1.5h5l-1 4 2.5 3h-8l2.5-3z M8 8.5v6"/>',
    tree: '<path d="M2 2h4v3H2z M9 2h5v3H9z M9 11h5v3H9z M6 3.5h3 M4 5v7.5h5"/>',
    home: '<path d="M1.5 7.5L8 2l6.5 5.5 M3 6.5v8h10v-8"/>',
    max: '<path d="M2 2h12v12H2z"/>',
    min: '<path d="M2.5 10.5h11"/>',
    key: '<rect x="1.5" y="5.5" width="5" height="5"/><path d="M6.5 8h8M12 8v3M14.5 8v2"/>',
    clock: '<path d="M1.5 1.5h13v13h-13z M8 4v4.5h3"/>',
    trash: '<path d="M2 4h12M5.5 4V2h5v2M3.5 4l1 10.5h7l1-10.5"/>',
    play: '<path d="M4 2.5l9 5.5-9 5.5z"/>',
    moon: '<path d="M8 1.5a6.5 6.5 0 1 0 6.5 6.5A5 5 0 0 1 8 1.5z"/>',
    split: '<path d="M1.5 2.5h13v11h-13z M8 2.5v11"/>',
    list: '<path d="M2 3.5h12M2 8h12M2 12.5h12"/>',
    undo: '<path d="M5 2.5L1.5 6 5 9.5 M1.5 6h8a4.5 4.5 0 0 1 0 9H6"/>',
    cloud: '<path d="M4 13.5h8.5a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 4 13.5z"/>',
    eye: '<path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z"/><rect x="6.5" y="6.5" width="3" height="3"/>',
  };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(name, cls = 's') {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', `ic ${cls}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[name] || ICONS.x; // constant markup only
    return svg;
  }
  function svg(tag, attrs) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  // ---------- IPC ----------
  async function api(channel, payload) {
    const r = await window.agm.call(channel, payload);
    if (!r || !r.ok) throw new Error((r && r.error) || `Request failed: ${channel}`);
    return r.data;
  }

  // ---------- events ----------
  const listeners = {};
  const bus = {
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return () => bus.off(ev, fn); },
    off(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
    emit(ev, data) { (listeners[ev] || []).slice().forEach((f) => { try { f(data); } catch (e) { console.error(e); } }); },
  };

  // ---------- persistence ----------
  const store = {
    get(key, def) {
      try { const v = localStorage.getItem('agm.' + key); return v == null ? def : JSON.parse(v); } catch { return def; }
    },
    set(key, val) { try { localStorage.setItem('agm.' + key, JSON.stringify(val)); } catch { /* full */ } },
  };

  // ---------- feedback ----------
  function toast(msg, kind = 'ok', ms) {
    const el = h('div', { class: `toast ${kind === 'ok' ? '' : kind}`, text: String(msg || '').slice(0, 4000) });
    document.getElementById('toasts').appendChild(el);
    setTimeout(() => el.remove(), ms || (kind === 'err' ? 9000 : 3500));
    el.addEventListener('click', () => el.remove());
  }
  let busyCount = 0, busyEl = null;
  function busy(label) {
    busyCount++;
    if (!busyEl) { busyEl = h('div', { class: 'busy' }); document.body.appendChild(busyEl); }
    busyEl.textContent = label || 'Working…';
    return () => { busyCount--; if (busyCount <= 0 && busyEl) { busyEl.remove(); busyEl = null; busyCount = 0; } };
  }
  // Run an action with a busy label; show errors as toasts. Returns result or undefined.
  async function run(label, fn, { okMsg } = {}) {
    const done = busy(label);
    try {
      const r = await fn();
      const m = typeof okMsg === 'function' ? okMsg(r) : okMsg;
      if (m) toast(m);
      // undefined means "failed" to callers, so a successful call without a
      // return value reports true.
      return r === undefined ? true : r;
    } catch (err) {
      toast(err.message || String(err), 'err');
      return undefined;
    } finally { done(); }
  }

  // ---------- modal dialogs ----------
  function modal({ title, body, buttons = [{ label: 'Close', value: null }], wide = false, danger = false, init }) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); resolve(v); };
      const btnEls = buttons.map((b) => h('button', {
        class: `btn ${b.kind || ''}`, text: b.label,
        on: { click: async () => {
          if (b.validate) { const ok = await b.validate(); if (!ok) return; }
          close(typeof b.value === 'function' ? b.value() : b.value);
        } },
      }));
      const box = h('div', { class: `modal ${wide ? 'wide' : ''} ${danger ? 'danger' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'mh' }, danger ? icon('warn', '') : null, h('span', { text: title })),
        h('div', { class: 'mb' }, body),
        h('div', { class: 'mf' }, btnEls));
      const back = h('div', { class: 'modal-back', on: { mousedown: (e) => { if (e.target === back) close(null); } } }, box);
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(null); }
        if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !e.shiftKey) {
          const def = buttons.findIndex((b) => b.default);
          if (def >= 0) { e.preventDefault(); btnEls[def].click(); }
        }
      }
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      if (init) init(box);
      const first = box.querySelector('input, textarea, select');
      // Danger dialogs start on Cancel, so Enter/Space never confirms a
      // destructive action by accident.
      (first || (danger ? btnEls[0] : btnEls[btnEls.length - 1]) || box).focus();
    });
  }

  // Simple form dialog. fields: [{ key, label, type, value, placeholder, options, hint }]
  async function form({ title, fields, ok = 'OK', danger = false, wide = false, note }) {
    const inputs = {};
    const grid = h('div', { class: 'fgrid' });
    for (const f of fields) {
      let el;
      if (f.type === 'select') {
        el = h('select', { class: 'in' }, f.options.map((o) => h('option', { value: o.value, text: o.label, selected: o.value === f.value })));
      } else if (f.type === 'checkbox') {
        el = h('input', { type: 'checkbox', checked: !!f.value });
      } else if (f.type === 'textarea') {
        el = h('textarea', { class: 'in', rows: f.rows || 4, placeholder: f.placeholder || '' });
        el.value = f.value || '';
      } else {
        el = h('input', { class: 'in', type: 'text', placeholder: f.placeholder || '', spellcheck: 'false' });
        el.value = f.value || '';
      }
      el.id = `f-${f.key}`;
      inputs[f.key] = el;
      grid.append(h('label', { class: 'lb', for: el.id, text: f.label }),
        f.type === 'checkbox' ? h('label', { class: 'check' }, el, h('span', { class: 'sm mu', text: f.hint || '' })) : el);
      if (f.hint && f.type !== 'checkbox') grid.append(h('span'), h('span', { class: 'sm mu', text: f.hint }));
    }
    const read = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.type === 'checkbox' ? el.checked : el.value]));
    return modal({
      title, wide, danger,
      body: [note ? h('div', { class: 'mu', text: note }) : null, grid],
      buttons: [{ label: 'Cancel', value: null }, { label: ok, kind: danger ? 'dn solid' : 'pri', value: read, default: true }],
    });
  }

  // The single confirm dialog every destructive action goes through.
  //   affects: list of things that will change (files, refs, repos)
  //   reversible: false | string explaining how to undo
  async function confirmDestructive({ title, message, affects = [], reversible = false, okLabel = 'Continue' }) {
    const list = affects.length ? h('div', { class: 'affects' }, affects.slice(0, 200).map((a) => h('div', { class: 'ell', text: a })),
      affects.length > 200 ? h('div', { class: 'mu', text: `…and ${affects.length - 200} more` }) : null) : null;
    const rev = reversible
      ? h('div', { class: 'row sm' }, icon('undo'), h('span', { class: 'mu', text: reversible }))
      : h('div', { class: 'row sm erx' }, icon('warn'), h('span', { text: 'This cannot be undone from the app.' }));
    const r = await modal({
      title, danger: true,
      body: [h('div', { text: message }), list, rev],
      buttons: [{ label: 'Cancel', value: false }, { label: okLabel, kind: 'dn solid', value: true }],
    });
    return r === true;
  }

  // ---------- context menu ----------
  // Items: { label, icon, hint, danger, disabled, action } | '-' | null, or
  // { label, items: [...] } for a submenu that opens on hover.
  let openMenu = null;
  let openSubs = [];
  function closeSubs(from = 0) { openSubs.splice(from).forEach((m) => m.remove()); }
  function closeMenu() { closeSubs(); if (openMenu) { openMenu.remove(); openMenu = null; } }
  function buildMenu(items, level) {
    const m = h('div', { class: 'menu', role: 'menu' });
    for (const it of items) {
      if (!it) continue;
      if (it === '-') { m.appendChild(h('div', { class: 'msep' })); continue; }
      const sub = Array.isArray(it.items);
      const row = h('div', {
        class: `mi ${it.danger ? 'dn' : ''} ${it.disabled ? 'dis' : ''} ${sub ? 'has-sub' : ''}`, role: 'menuitem',
        'aria-haspopup': sub ? 'menu' : null,
        on: {
          click: () => { if (sub) return; closeMenu(); it.action(); },
          mouseenter: () => {
            closeSubs(level);
            if (!sub || it.disabled) return;
            const sm = buildMenu(it.items, level + 1);
            document.body.appendChild(sm);
            const rr = row.getBoundingClientRect(), r = sm.getBoundingClientRect();
            const right = rr.right + r.width + 4 <= innerWidth;
            sm.style.left = (right ? rr.right - 2 : Math.max(4, rr.left - r.width + 2)) + 'px';
            sm.style.top = Math.max(4, Math.min(rr.top - 5, innerHeight - r.height - 4)) + 'px';
            openSubs.push(sm);
          },
        },
      }, it.icon ? icon(it.icon) : h('span', { style: { width: '14px', flex: 'none' } }), h('span', { text: it.label }),
      it.hint ? h('span', { class: 'mhint', text: it.hint }) : null,
      sub ? h('span', { class: 'msub' }, icon('chev')) : null);
      m.appendChild(row);
    }
    return m;
  }
  function contextMenu(e, items) {
    e.preventDefault(); e.stopPropagation();
    closeMenu();
    const m = buildMenu(items, 0);
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(e.clientX, innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(e.clientY, innerHeight - r.height - 4)) + 'px';
    openMenu = m;
  }
  document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target) && !openSubs.some((m) => m.contains(e.target))) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('blur', closeMenu);

  // ---------- resizers ----------
  // Drag `handle` to resize `target` along an axis; size is saved under key.
  function resizable(handle, target, { axis = 'x', key, min = 120, max = 1200, invert = false, onResize } = {}) {
    const prop = axis === 'x' ? 'width' : 'height';
    const saved = key ? store.get(key, null) : null;
    if (saved) target.style[prop] = saved + 'px';
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const start = axis === 'x' ? e.clientX : e.clientY;
      const startSize = target.getBoundingClientRect()[prop];
      const move = (ev) => {
        const d = (axis === 'x' ? ev.clientX : ev.clientY) - start;
        const size = Math.max(min, Math.min(max, startSize + (invert ? -d : d)));
        target.style[prop] = size + 'px';
        if (onResize) onResize(size);
      };
      const up = () => {
        document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        if (key) store.set(key, Math.round(target.getBoundingClientRect()[prop]));
        if (onResize) onResize();
      };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  }

  // ---------- misc ----------
  const providerName = (host) => {
    const h0 = (host || '').toLowerCase();
    if (h0.includes('github')) return 'GitHub';
    if (h0.includes('gitlab')) return 'GitLab';
    if (h0.includes('bitbucket')) return 'Bitbucket';
    if (h0.includes('azure') || h0.includes('visualstudio')) return 'Azure';
    return h0 ? h0 : 'local';
  };
  const baseName = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;
  // Current value of a theme variable from styles.css (e.g. '--term'); fallback when unset.
  const cssVar = (name, fallback = '') => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  Object.assign(App, {
    h, append, put, clear, icon, svg, api, bus, store, toast, busy, run, modal, form, confirmDestructive,
    contextMenu, closeMenu, resizable, providerName, baseName, debounce, cssVar,
    state: { workspace: null, projects: [], repo: null, screen: 'home' },
  });
})(window.App);
