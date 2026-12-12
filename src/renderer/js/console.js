'use strict';
// Console panel: real terminals (PowerShell, pwsh, cmd, Git Bash) in xterm.js.
// Pinned  -> stays open across screens and when you click elsewhere.
// Unpinned -> hides when you click outside it or switch screens.
(function (App) {
  const { h, icon, api, store, toast, debounce, cssVar } = App;
  // xterm colours come from the theme variables, so the console follows light / dark.
  const termTheme = () => {
    const fg = cssVar('--tfg', '#dddfe4');
    return { background: cssVar('--term', '#0d0e12'), foreground: fg, cursor: fg, cursorAccent: cssVar('--term', '#0d0e12'), selectionBackground: cssVar('--tsel', '#657bd255') };
  };
  App.bus.on('theme:changed', () => { const theme = termTheme(); S.terms.forEach((t) => { t.term.options.theme = theme; }); });
  const panel = () => document.getElementById('console');
  const split = () => document.getElementById('console-split');

  const S = {
    info: null, terms: [], active: null, pinned: store.get('consolePinned', true), open: false,
    shell: store.get('consoleShell', null), built: false, max: false,
  };
  const els = {};

  const activity = debounce(() => App.bus.emit('console:activity'), 1200);

  async function ensureInfo() {
    if (!S.info) S.info = await api('term:info');
    if (!S.shell || !S.info.shells.some((s) => s.key === S.shell)) {
      const pref = S.info.shells.find((s) => s.key === 'pwsh') || S.info.shells.find((s) => s.key === 'powershell') || S.info.shells[0];
      S.shell = pref ? pref.key : null;
    }
  }

  function build() {
    if (S.built) return;
    S.built = true;
    const p = panel();
    els.tabs = h('div', { class: 'row', style: { gap: '0', height: '100%', alignItems: 'stretch', overflow: 'hidden' } });
    els.shellSel = h('select', { class: 'in', style: { height: '22px', fontSize: '11px' }, title: 'Shell for new terminals', on: { change: () => { S.shell = els.shellSel.value; store.set('consoleShell', S.shell); } } });
    els.pin = h('button', { class: 'btn xs gh sq', on: { click: togglePin } }, icon('pin'));
    els.max = h('button', { class: 'btn xs gh sq', title: 'Maximize', on: { click: toggleMax } }, icon('max'));
    const bar = h('div', { class: 'tabs sm' },
      els.tabs,
      h('button', { class: 'btn xs gh sq', title: 'New terminal', style: { alignSelf: 'center', marginLeft: '4px' }, on: { click: () => newTerm() } }, icon('plus')),
      h('div', { class: 'row', style: { marginLeft: 'auto', padding: '0 6px', gap: '4px' } },
        els.shellSel,
        h('button', { class: 'btn xs', title: 'Type "claude" and Enter in this terminal', on: { click: runClaude } }, icon('play'), 'claude'),
        h('button', { class: 'btn xs gh sq', title: 'Clear', on: { click: () => { const t = cur(); if (t) t.term.clear(); } } }, icon('list')),
        els.pin, els.max,
        h('button', { class: 'btn xs gh sq', title: 'Hide console (Ctrl+`)', on: { click: hide } }, icon('min'))));
    els.host = h('div', { class: 'termhost' });
    p.append(bar, els.host);
    App.resizable(split(), p, { axis: 'y', key: 'consoleH', min: 120, max: 1400, invert: true, onResize: fitActive });
    if (!store.get('consoleH', null)) p.style.height = '260px';
    new ResizeObserver(() => fitActive()).observe(els.host);
    window.agm.term.onData(({ id, data }) => {
      const t = S.terms.find((x) => x.id === id);
      if (t) { t.term.write(data); activity(); }
    });
    window.agm.term.onExit(({ id, exitCode }) => {
      const t = S.terms.find((x) => x.id === id);
      if (t) { t.exited = true; t.term.write(`\r\n\x1b[90m[process exited with code ${exitCode}]\x1b[0m\r\n`); renderTabs(); }
      App.bus.emit('console:activity');
    });
    // Unpinned: clicking outside hides the console.
    document.addEventListener('mousedown', (e) => {
      if (!S.open || S.pinned) return;
      const t = e.target;
      if (panel().contains(t) || split().contains(t) || t.closest('.modal-back, .menu, .rb[data-tool="console"], #toasts')) return;
      hide();
    }, true);
    updatePin();
  }

  function cur() { return S.terms.find((t) => t.id === S.active) || null; }

  function fitActive() {
    const t = cur();
    if (!t || !S.open) return;
    try {
      t.fit.fit();
      window.agm.term.resize(t.id, t.term.cols, t.term.rows);
    } catch { /* not visible yet */ }
  }

  function renderTabs() {
    App.clear(els.tabs);
    S.terms.forEach((t) => {
      els.tabs.appendChild(h('div', {
        class: `tab ${t.id === S.active ? 'on' : ''}`, title: t.cwd,
        on: { click: () => activate(t.id), auxclick: (e) => { if (e.button === 1) closeTerm(t.id); } },
      }, icon('term'), h('span', { class: t.exited ? 'mu' : '', text: t.title }),
      h('span', { class: 'x', title: 'Close', on: { click: (e) => { e.stopPropagation(); closeTerm(t.id); } } }, icon('x'))));
    });
    App.clear(els.shellSel);
    (S.info ? S.info.shells : []).forEach((s) => els.shellSel.appendChild(h('option', { value: s.key, text: s.label, selected: s.key === S.shell })));
  }

  function activate(id) {
    S.active = id;
    S.terms.forEach((t) => t.el.classList.toggle('hidden', t.id !== id));
    renderTabs();
    requestAnimationFrame(() => { fitActive(); const t = cur(); if (t) t.term.focus(); });
  }

  async function newTerm({ cwd } = {}) {
    build();
    await ensureInfo();
    if (!S.info.available) { toast(`Terminal support is not available: ${S.info.error}`, 'err'); return null; }
    if (!S.open) show({ spawn: false }); // this call creates the terminal itself
    const repo = cwd !== undefined ? cwd : App.state.repo;
    const term = new window.Terminal({
      fontFamily: 'Cascadia Mono, Cascadia Code, Consolas, monospace', fontSize: 13, lineHeight: 1.15,
      cursorBlink: true, scrollback: 10000, allowProposedApi: false,
      // xterm's default ANSI colours are made for dark backgrounds; keep coloured output readable on the light console too
      minimumContrastRatio: 4.5,
      theme: termTheme(),
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    const el = h('div', { class: 'hidden' });
    els.host.appendChild(el);
    term.open(el);
    // Keep app shortcuts working, copy with Ctrl+C when text is selected,
    // and let the browser deliver Ctrl+V as a paste event.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      if (e.ctrlKey && e.key === '`') return false;
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        return false;
      }
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'v') return false;
      return true;
    });
    let info;
    try {
      el.classList.remove('hidden');
      fit.fit();
      info = await api('term:create', { repo: repo || null, shell: S.shell, cols: term.cols, rows: term.rows });
    } catch (err) {
      term.dispose(); el.remove();
      toast(err.message, 'err');
      return null;
    }
    const t = { id: info.id, term, fit, el, cwd: info.cwd, title: `${info.label.replace('Windows ', '')} · ${App.baseName(info.cwd)}`, exited: false };
    term.onData((d) => { if (!t.exited) window.agm.term.write(t.id, d); });
    S.terms.push(t);
    activate(t.id);
    return t;
  }

  async function closeTerm(id) {
    const i = S.terms.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [t] = S.terms.splice(i, 1);
    if (!t.exited) await api('term:kill', { id }).catch(() => {});
    t.term.dispose(); t.el.remove();
    if (S.active === id) {
      const next = S.terms[Math.min(i, S.terms.length - 1)];
      if (next) activate(next.id); else { S.active = null; renderTabs(); hide(); }
    } else renderTabs();
  }

  function runClaude() {
    const t = cur();
    if (!t || t.exited) { newTerm().then((nt) => { if (nt) setTimeout(() => window.agm.term.write(nt.id, 'claude\r'), 700); }); return; }
    window.agm.term.write(t.id, 'claude\r');
    t.term.focus();
  }

  function show({ spawn = true } = {}) {
    build();
    S.open = true;
    panel().classList.remove('hidden');
    split().classList.remove('hidden');
    store.set('consoleOpen', true);
    App.bus.emit('console:toggle', true);
    if (!S.terms.length) { if (spawn) newTerm(); return; }
    if (spawn && followRepo()) return;
    requestAnimationFrame(() => { fitActive(); const t = cur(); if (t) t.term.focus(); });
  }

  // On a repository screen the console works in that repository: focus its
  // tab, or open one. Returns true when it switched or created a tab.
  const normPath = (p) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  const samePath = (a, b) => !!a && !!b && normPath(a) === normPath(b);
  function followRepo() {
    const repo = App.state.screen === 'repo' ? App.state.repo : null;
    if (!repo) return false;
    const c = cur();
    if (c && !c.exited && samePath(c.cwd, repo)) return false;
    const t = S.terms.find((x) => !x.exited && samePath(x.cwd, repo));
    if (t) { activate(t.id); return true; }
    newTerm({ cwd: repo });
    return true;
  }

  function hide() {
    if (S.max) toggleMax();
    S.open = false;
    panel().classList.add('hidden');
    split().classList.add('hidden');
    store.set('consoleOpen', false);
    App.bus.emit('console:toggle', false);
  }

  function toggle() { if (S.open) hide(); else show(); }

  function togglePin() { S.pinned = !S.pinned; store.set('consolePinned', S.pinned); updatePin(); }
  function updatePin() {
    if (!els.pin) return;
    els.pin.classList.toggle('on', S.pinned);
    els.pin.title = S.pinned ? 'Pinned: stays open on every screen. Click to unpin.' : 'Unpinned: hides when you click elsewhere. Click to pin.';
  }
  function toggleMax() {
    S.max = !S.max;
    panel().classList.toggle('max', S.max);
    els.max.classList.toggle('on', S.max);
    requestAnimationFrame(fitActive);
  }

  // Unpinned consoles close when the user moves to another screen.
  App.bus.on('screen', () => {
    if (!S.open) return;
    if (!S.pinned) hide(); else followRepo();
  });

  App.Console = {
    show, hide, toggle, newTerm,
    isOpen: () => S.open, isPinned: () => S.pinned,
    restore() { if (store.get('consoleOpen', false) && S.pinned) show(); },
  };
})(window.App);
