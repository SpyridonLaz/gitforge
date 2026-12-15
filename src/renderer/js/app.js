'use strict';
// Bootstrap: screens (projects overview <-> repository), theme, shortcuts.
(function (App) {
  const { h, icon, api, store, debounce } = App;
  const body = () => document.getElementById('screen-body');

  function applyTheme(t) {
    document.documentElement.classList.toggle('light', t === 'light');
    store.set('theme', t);
    App.bus.emit('theme:changed', t);
    // Windows draws the min / max / close buttons over the app bar: give them the bar's colours.
    if (window.agm && window.agm.setTitleBar) window.agm.setTitleBar({ color: App.cssVar('--p1'), symbolColor: App.cssVar('--tx') });
  }
  App.themeButton = () => h('button', {
    class: 'btn gh sq', title: 'Switch light / dark',
    on: { click: () => applyTheme(document.documentElement.classList.contains('light') ? 'dark' : 'light') },
  }, icon('moon'));

  function homeAppbar() {
    const bar = document.getElementById('appbar');
    App.put(App.clear(bar),
      h('span', { class: 'logo' }), h('span', { class: 'b', text: 'GitForge' }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn gh', on: { click: () => App.Console.toggle() } }, icon('term'), 'Console'),
      h('button', { class: 'btn gh', on: { click: () => App.Settings.open('accounts') } }, icon('user'), 'Accounts'),
      App.themeButton());
    const sb = document.getElementById('statusbar');
    const ps = App.state.projects || [];
    App.put(App.clear(sb),
      h('span', { class: 'row' }, icon('folder'), App.state.workspace || ''),
      h('span', { text: `${ps.length} folders · ${ps.filter((p) => p.isRepo).length} repositories` }),
      h('span', { class: 'spacer' }),
      h('span', { class: 'mu2', text: 'F5 refresh · Ctrl+` console' }));
  }

  // Leaving a repository saves the editor first. A failed save keeps the screen,
  // so the edits stay reachable (Reload / copy).
  async function leaveRepo() {
    if (!App.Repo.current() || !App.Editor.dirty()) return true;
    try { await App.Editor.flush(); return true; } catch (e) { App.toast(e.message, 'err'); return false; }
  }

  async function goHome() {
    if (!await leaveRepo()) return;
    App.Repo.dispose();
    App.state.repo = null;
    App.state.screen = 'home';
    store.set('lastRepo', null);
    App.clear(body());
    homeAppbar();
    App.Home.render(body());
    App.bus.emit('screen', 'home');
  }

  async function openRepo(path, opts) {
    if (!await leaveRepo()) return;
    App.Repo.dispose();
    App.state.repo = path;
    App.state.screen = 'repo';
    store.set('lastRepo', path);
    App.clear(body());
    App.Repo.render(body(), path, opts);
    App.bus.emit('screen', 'repo');
  }

  App.bus.on('screen', () => { if (App.state.screen === 'home') homeAppbar(); });

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === '`') { e.preventDefault(); App.Console.toggle(); return; }
    if (e.key === 'F5') {
      e.preventDefault();
      if (App.state.screen === 'repo') App.bus.emit('repo:changed'); else App.Home.refresh();
    }
  });

  // Coming back to the window (e.g. after using git elsewhere) refreshes.
  window.addEventListener('focus', debounce(() => {
    if (App.state.screen === 'repo') App.bus.emit('repo:changed');
  }, 300));

  async function boot() {
    applyTheme(store.get('theme', 'dark'));
    try { App.state.workspace = (await api('workspace')).root; } catch { /* shown on home */ }
    try { App.state.projects = await api('projects'); } catch { App.state.projects = []; }
    // The projects overview is always the first screen.
    goHome();
    App.Console.restore();
  }

  Object.assign(App, { goHome, openRepo });
  boot();
})(window.App);
