'use strict';
// Four-corner tool-window docking (IntelliJ style). Each window has an icon on a
// side rail: click toggles it, dragging the icon onto a corner (or right-click →
// Move to) places it there. Upper corners share the top band, lower corners the
// bottom band. Narrow windows (e.g. the Project tree) sit in a stack whose width is
// a percentage; wide windows flex. The layout is kept in the store.
(function (App) {
  const { h, icon, store, contextMenu } = App;
  const CORNERS = { tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right' };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Saved layout → a safe layout: unknown ids, corners and out-of-range sizes fall
  // back to the defaults, and windows of one exclusive group never share a corner.
  function normalize(s, defaults, ids, exclusive = []) {
    const d = JSON.parse(JSON.stringify(defaults));
    if (!s || typeof s !== 'object') return d;
    for (const id of ids) if (s.pos && typeof s.pos[id] === 'string' && Object.hasOwn(CORNERS, s.pos[id])) d.pos[id] = s.pos[id];
    if (Array.isArray(s.hidden)) d.hidden = s.hidden.filter((id) => ids.includes(id));
    for (const k in CORNERS) if (s.width && Number.isFinite(s.width[k])) d.width[k] = clamp(s.width[k], 12, 45);
    if (Number.isFinite(s.height)) d.height = clamp(s.height, 120, 2000);
    if (s.ratios && typeof s.ratios === 'object') for (const r of ['t', 'b']) if (Number.isFinite(s.ratios[r])) d.ratios[r] = clamp(s.ratios[r], 0.15, 0.85);
    if (s.outer && typeof s.outer === 'object') for (const k in CORNERS) if (ids.includes(s.outer[k])) d.outer[k] = s.outer[k];
    for (const group of exclusive) {
      const seen = new Set();
      for (const id of group) {
        if (!ids.includes(id) || d.hidden.includes(id)) continue;
        if (seen.has(d.pos[id])) d.hidden.push(id); else seen.add(d.pos[id]);
      }
    }
    return d;
  }

  // windows: [{ id, title, icon, el, narrow, badge() }]
  // exclusive: groups of ids that never show side by side in one corner.
  function create({ windows, defaults, key = 'dock', exclusive = [], railExtras, onChange }) {
    const ids = windows.map((w) => w.id);
    const byId = Object.fromEntries(windows.map((w) => [w.id, w]));
    const layout = load();
    const rails = { l: h('nav', { class: 'dk-rail l', 'aria-label': 'Tool windows' }), r: h('nav', { class: 'dk-rail r', 'aria-label': 'Tool windows' }) };
    const bands = { t: h('div', { class: 'dk-band t' }), b: h('div', { class: 'dk-band b' }) };
    const midSplit = splitter('y', (d) => {
      layout.height = clamp(layout.height + d, 120, Math.max(160, center.clientHeight - 120));
      bands.t.style.height = layout.height + 'px';
    });
    const targets = h('div', { class: 'dk-targets hidden' },
      ...Object.entries(CORNERS).map(([k, label]) => h('div', { dataset: { corner: k } }, h('b', { text: label }))));
    const center = h('div', { class: 'dk-center' }, bands.t, midSplit, bands.b, targets);
    const el = h('div', { class: 'dk' }, rails.l, center, rails.r);
    const wraps = Object.fromEntries(windows.map((w) => [w.id, h('div', { class: 'dk-win', dataset: { win: w.id } }, w.el)]));

    function load() { return normalize(store.get(key, null), defaults, ids, exclusive); }
    const save = () => store.set(key, layout);

    const isShown = (id) => !layout.hidden.includes(id);
    function show(id, visible = true) {
      if (!byId[id] || isShown(id) === visible) return;
      layout.hidden = layout.hidden.filter((k) => k !== id);
      if (!visible) layout.hidden.push(id);
      else {
        for (const group of exclusive) {
          if (!group.includes(id)) continue;
          for (const other of group) {
            if (other !== id && layout.pos[other] === layout.pos[id] && isShown(other)) layout.hidden.push(other);
          }
        }
      }
      save(); paint();
      if (onChange) onChange();
    }
    function place(id, corner) {
      layout.pos[id] = corner;
      layout.outer[corner] = id;
      layout.hidden = layout.hidden.filter((k) => k !== id);
      show(id, false); show(id, true); // re-run the exclusive rule for the new corner
    }
    function reset() {
      Object.assign(layout, JSON.parse(JSON.stringify(defaults)));
      save(); paint();
      if (onChange) onChange();
    }

    function moveMenu(e, id) {
      contextMenu(e, [
        ...Object.entries(CORNERS).map(([k, label]) => ({ label: `Move to ${label.toLowerCase()}`, icon: k === layout.pos[id] ? 'check' : 'max', action: () => place(id, k) })),
        '-',
        { label: isShown(id) ? `Hide ${byId[id].title}` : `Show ${byId[id].title}`, icon: isShown(id) ? 'min' : 'eye', action: () => show(id, !isShown(id)) },
        { label: 'Reset window layout', icon: 'undo', action: reset },
      ]);
    }

    function corner(p) {
      const r = targets.getBoundingClientRect();
      const x = p.clientX - r.left, y = p.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
      return (y < r.height / 2 ? 't' : 'b') + (x < r.width / 2 ? 'l' : 'r');
    }

    function railButton(id) {
      const w = byId[id];
      const n = w.badge ? w.badge() : 0;
      const b = h('button', {
        class: `rb ${isShown(id) ? 'on' : ''}`, title: `${w.title} · ${CORNERS[layout.pos[id]]}\nClick to show or hide · drag to another corner · right-click for options`,
        'aria-label': w.title, 'aria-pressed': String(isShown(id)), dataset: { tool: id },
      }, icon(w.icon, ''), n ? h('span', { class: 'badge', text: n > 99 ? '99+' : String(n) }) : null);
      let dragged = false;
      b.addEventListener('contextmenu', (e) => moveMenu(e, id));
      b.addEventListener('click', (e) => { if (!dragged || !e.detail) show(id, !isShown(id)); dragged = false; });
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragged = false;
        b.setPointerCapture(e.pointerId);
        const zones = [...targets.children];
        const move = (p) => {
          if (!dragged && Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 5) return;
          dragged = true;
          targets.classList.remove('hidden');
          const k = corner(p);
          zones.forEach((z) => z.classList.toggle('over', z.dataset.corner === k));
        };
        const up = (p) => {
          const k = dragged && !targets.classList.contains('hidden') ? corner(p) : null;
          targets.classList.add('hidden');
          if (k) place(id, k);
        };
        const end = () => {
          targets.classList.add('hidden');
          b.removeEventListener('pointermove', move); b.removeEventListener('pointerup', up); b.removeEventListener('lostpointercapture', end);
        };
        b.addEventListener('pointermove', move); b.addEventListener('pointerup', up); b.addEventListener('lostpointercapture', end);
      });
      return b;
    }

    function paintRails() {
      for (const side of ['l', 'r']) {
        const rail = App.clear(rails[side]);
        for (const row of ['t', 'b']) {
          const k = row + side;
          if (row === 'b') rail.appendChild(h('div', { class: 'spacer' }));
          const group = h('div', { class: 'dk-group', dataset: { corner: k } }, ...ids.filter((id) => layout.pos[id] === k).map(railButton));
          rail.appendChild(group);
        }
        if (side === 'l' && railExtras) {
          const extra = railExtras();
          if (extra && extra.length) rail.append(h('div', { class: 'dk-sep' }), ...extra);
        }
      }
    }

    // A divider; drag reports the pointer movement in px since the last event.
    function splitter(axis, onMove) {
      const d = h('div', { class: `dk-split ${axis}` });
      d.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        d.setPointerCapture(e.pointerId);
        d.classList.add('drag');
        let last = axis === 'y' ? e.clientY : e.clientX;
        const move = (p) => { const now = axis === 'y' ? p.clientY : p.clientX; onMove(now - last); last = now; };
        const end = () => {
          d.classList.remove('drag');
          d.removeEventListener('pointermove', move); d.removeEventListener('lostpointercapture', end);
          save();
        };
        d.addEventListener('pointermove', move); d.addEventListener('lostpointercapture', end);
      });
      return d;
    }

    function paintBand(row) {
      const band = bands[row];
      const parts = [];
      for (const side of ['l', 'r']) {
        const k = row + side;
        const group = ids.filter((id) => isShown(id) && layout.pos[id] === k);
        const wide = group.filter((id) => !byId[id].narrow);
        const narrow = group.filter((id) => byId[id].narrow);
        // The window placed last in a corner goes to the outer edge.
        wide.sort((a, b) => ((b === layout.outer[k]) - (a === layout.outer[k])) * (side === 'l' ? 1 : -1));
        const panes = wide.map((id) => wraps[id]);
        panes.forEach((p) => { p.style.flex = ''; p.style.width = ''; });
        if (narrow.length) {
          const stack = h('div', { class: 'dk-stack', dataset: { corner: k } });
          stack.style.width = layout.width[k] + '%';
          narrow.forEach((id, i) => {
            if (i) stack.appendChild(h('div', { class: 'dk-split y static' }));
            wraps[id].style.flex = '1 1 0';
            stack.appendChild(wraps[id]);
          });
          const outerIsWide = wide.includes(layout.outer[k]);
          if ((side === 'l') !== outerIsWide) panes.unshift(stack); else panes.push(stack);
        }
        parts.push(...panes);
      }
      App.clear(band);
      band.classList.toggle('hidden', !parts.length);
      const wides = parts.filter((p) => p.classList.contains('dk-win'));
      const ratio = layout.ratios[row] != null ? layout.ratios[row] : 0.5;
      wides.forEach((p, i) => { p.style.flex = `${wides.length === 1 ? 1 : i ? 1 - ratio : ratio} 1 0`; });
      if (!wides.length && parts.length) parts[parts.length - 1].style.flex = '1 1 0';
      parts.forEach((pane, i) => {
        if (i) {
          const prev = parts[i - 1];
          band.appendChild(splitter('x', (delta) => {
            const stack = prev.classList.contains('dk-stack') ? prev : pane.classList.contains('dk-stack') ? pane : null;
            if (!stack) {
              const r = clamp((prev.offsetWidth + delta) / (prev.offsetWidth + pane.offsetWidth), 0.15, 0.85);
              layout.ratios[row] = wides.indexOf(prev) === 0 ? r : 1 - r;
              prev.style.flex = `${r} 1 0`; pane.style.flex = `${1 - r} 1 0`;
              return;
            }
            const k = stack.dataset.corner;
            layout.width[k] = clamp(layout.width[k] + (stack === prev ? 1 : -1) * (100 * delta) / band.clientWidth, 12, 45);
            stack.style.width = layout.width[k] + '%';
          }));
        }
        band.appendChild(pane);
      });
    }

    // Re-attaching panes resets scroll and drops focus: put both back.
    function paint() {
      const kept = [...center.querySelectorAll('*')].filter((n) => n.scrollTop || n.scrollLeft).map((n) => [n, n.scrollTop, n.scrollLeft]);
      const focused = document.activeElement;
      paintRails();
      paintBand('t');
      paintBand('b');
      const both = !bands.t.classList.contains('hidden') && !bands.b.classList.contains('hidden');
      midSplit.classList.toggle('hidden', !both);
      bands.t.classList.toggle('solo', !both);
      bands.b.classList.toggle('solo', !both);
      bands.t.style.height = both ? layout.height + 'px' : '';
      kept.forEach(([n, top, left]) => { n.scrollTop = top; n.scrollLeft = left; });
      if (focused && focused !== document.activeElement && focused.isConnected && center.contains(focused)) focused.focus({ preventScroll: true });
    }

    paint();
    return { el, show, isShown, place, reset, paint, paintRails, position: (id) => layout.pos[id] };
  }

  App.Docking = { create, normalize, CORNERS };
})(window.App);
