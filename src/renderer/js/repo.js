'use strict';
// Repository screen (IntelliJ layout): tool-window toggles on the left rail
// (Project tree, Commit with Stage / Shelve tabs), editor tabs in the middle (Log, diffs,
// files, Merge), console docked at the bottom.
(function (App) {
  const { h, icon, api, run, toast, form, modal, confirmDestructive, contextMenu, store, debounce } = App;

  let S = null; // state of the open repository screen

  function render(container, repo, opts = {}) {
    if (S) S.dispose();
    const tools = store.get('tools', { tree: false, commit: true, shelf: false });
    S = {
      repo, status: null, tools, tabs: [], active: null, preview: null, panels: {}, offs: [],
      dispose() { this.offs.forEach((f) => f()); },
    };
    const rail = h('nav', { class: 'rail', 'aria-label': 'Tool windows' });
    const dock = h('div', { class: 'dock' });
    const dockSplit = h('div', { class: 'splitter-v' });
    const tabBar = h('div', { class: 'tabs', role: 'tablist' });
    const banner = h('div', { class: 'banner hidden' });
    const editor = h('div', { class: 'col grow' });
    const center = h('div', { class: 'col grow pane' }, banner, tabBar, editor);
    container.append(h('div', { class: 'row grow', style: { alignItems: 'stretch', gap: '0' } }, rail, dock, dockSplit, center));
    Object.assign(S, { rail, dock, dockSplit, tabBar, banner, editor });
    App.resizable(dockSplit, dock, { axis: 'x', key: 'dockW', min: 220, max: 700 });

    // Callbacks from panels ignore results that arrive after the user switched
    // to another repository, so one repo's status never repaints another's screen.
    const mine = () => S && S.ctx === ctx;
    const ctx = {
      repo,
      openDiff, openFile, openMerge, openConflicts: () => openMerge(), openCompare,
      onStatus: (st) => { if (mine()) onStatus(st); },
      onShelfCount: (n) => { if (mine()) { S.shelfCount = n; paintRail(); paintCommitTabs(); } },
      isCurrent: mine,
      sequencer,
    };
    S.ctx = ctx;
    S.panels.changes = App.Changes.create(ctx);
    S.panels.tree = App.Tree.create(ctx);
    S.panels.shelf = App.Shelf.create(ctx);
    S.panels.commit = makeCommitWindow();
    paintRail();
    paintDock();

    S.log = App.Log.create(ctx);
    addTab({ id: 'log', title: 'Log', icon: 'commit', el: S.log.el, refresh: S.log.refresh, pinned: true });
    activate('log');
    if (opts.tab === 'merge') openMerge();

    const refreshAll = debounce(() => refresh(), 150);
    S.offs.push(App.bus.on('repo:changed', refreshAll));
    S.offs.push(App.bus.on('console:activity', refreshAll));
    S.offs.push(App.bus.on('log:file', (file) => { activate('log'); S.log.setFile(file); }));
    S.offs.push(App.bus.on('console:toggle', () => paintRail()));
  }

  // ---------- rail and dock ----------
  const TOOLS = [
    { key: 'tree', label: 'Project files', icon: 'tree' },
    { key: 'commit', label: 'Commit', icon: 'commit' },
  ];

  // Commit tool window: two tabs, Stage (the changes list and commit box) and
  // Shelve (stashes). The active tab is remembered.
  function makeCommitWindow() {
    const tabs = h('div', { class: 'tabs sm', role: 'tablist' });
    const { changes, shelf } = S.panels;
    const body = h('div', { class: 'ctw-body' }, changes.el, shelf.el);
    const el = h('section', { class: 'pane ctw' }, tabs, body);
    S.commitTabs = tabs;
    S.commitTab = store.get('commitTab', 'stage') === 'shelve' ? 'shelve' : 'stage';
    paintCommitTabs();
    return { el, refresh: () => Promise.all([changes.refresh(), shelf.refresh()]) };
  }

  function paintCommitTabs() {
    if (!S || !S.commitTabs) return;
    const { changes, shelf } = S.panels;
    const n = S.status ? S.status.staged.length + S.status.unstaged.length + S.status.conflicted.length : 0;
    const items = [['stage', 'Stage', 'commit', n], ['shelve', 'Shelve', 'stash', S.shelfCount || 0]];
    App.clear(S.commitTabs);
    for (const [k, label, ic, count] of items) {
      S.commitTabs.appendChild(h('div', {
        class: `tab ${S.commitTab === k ? 'on' : ''}`, role: 'tab', 'aria-selected': String(S.commitTab === k),
        on: { click: () => { S.commitTab = k; store.set('commitTab', k); paintCommitTabs(); } },
      }, icon(ic), label, count ? h('span', { class: 'mu sm', text: String(count) }) : null));
    }
    changes.el.classList.toggle('hidden', S.commitTab !== 'stage');
    shelf.el.classList.toggle('hidden', S.commitTab !== 'shelve');
  }

  function paintRail() {
    if (!S) return;
    App.clear(S.rail);
    for (const t of TOOLS) {
      const badge = t.key === 'commit' && S.status ? S.status.staged.length + S.status.unstaged.length + S.status.conflicted.length : 0;
      S.rail.appendChild(h('button', {
        class: `rb ${S.tools[t.key] ? 'on' : ''}`, title: `${t.label} (toggle)`, 'aria-pressed': String(!!S.tools[t.key]), dataset: { tool: t.key },
        on: { click: () => toggleTool(t.key) },
      }, icon(t.icon, ''), badge ? h('span', { class: 'badge', text: badge > 99 ? '99+' : String(badge) }) : null));
    }
    S.rail.appendChild(h('div', { class: 'spacer' }));
    const conflicts = S.status ? S.status.conflicted.length : 0;
    S.rail.appendChild(h('button', { class: 'rb', title: 'Merge conflicts', on: { click: () => openMerge() } },
      icon('merge', ''), conflicts ? h('span', { class: 'badge', text: String(conflicts) }) : null));
    S.rail.appendChild(h('button', { class: `rb ${App.Console.isOpen() ? 'on' : ''}`, title: 'Console (Ctrl+`)', dataset: { tool: 'console' }, on: { click: () => App.Console.toggle() } }, icon('term', '')));
    S.rail.appendChild(h('button', { class: 'rb', title: 'Remotes & Accounts', on: { click: () => App.Settings.open() } }, icon('user', '')));
  }

  function toggleTool(key) {
    S.tools[key] = !S.tools[key];
    store.set('tools', S.tools);
    paintRail();
    paintDock();
  }

  function paintDock() {
    App.clear(S.dock);
    const shown = TOOLS.filter((t) => S.tools[t.key]);
    S.dock.classList.toggle('hidden', !shown.length);
    S.dockSplit.classList.toggle('hidden', !shown.length);
    shown.forEach((t) => S.dock.appendChild(S.panels[t.key].el));
  }

  // ---------- editor tabs ----------
  function addTab(t) {
    S.tabs.push(t);
    t.el.classList.add('hidden');
    S.editor.appendChild(t.el);
    paintTabs();
  }

  function paintTabs() {
    App.clear(S.tabBar);
    for (const t of S.tabs) {
      S.tabBar.appendChild(h('div', {
        class: `tab ${t.id === S.active ? 'on' : ''}`, role: 'tab', title: t.tip || t.title,
        on: {
          click: () => activate(t.id),
          dblclick: () => { if (S.preview === t.id) { S.preview = null; paintTabs(); } },
          auxclick: (e) => { if (e.button === 1 && !t.pinned) closeTab(t.id); },
          contextmenu: (e) => contextMenu(e, [
            !t.pinned ? { label: 'Close', icon: 'x', action: () => closeTab(t.id) } : null,
            { label: 'Close others', icon: 'x', action: () => S.tabs.filter((x) => !x.pinned && x.id !== t.id).map((x) => x.id).forEach(closeTab) },
            { label: 'Close all', icon: 'x', action: () => S.tabs.filter((x) => !x.pinned).map((x) => x.id).forEach(closeTab) },
          ]),
        },
      }, icon(t.icon || 'diff'), h('span', { class: S.preview === t.id ? 'ell' : 'ell', style: S.preview === t.id ? { fontStyle: 'italic' } : null, text: t.title }),
      t.pinned ? null : h('span', { class: 'x', title: 'Close', on: { click: (e) => { e.stopPropagation(); closeTab(t.id); } } }, icon('x'))));
    }
  }

  function activate(id) {
    S.active = id;
    S.tabs.forEach((t) => t.el.classList.toggle('hidden', t.id !== id));
    paintTabs();
  }

  function closeTab(id) {
    const i = S.tabs.findIndex((t) => t.id === id);
    if (i < 0 || S.tabs[i].pinned) return;
    const [t] = S.tabs.splice(i, 1);
    t.el.remove();
    if (S.preview === id) S.preview = null;
    if (S.active === id) activate((S.tabs[i] || S.tabs[i - 1] || S.tabs[0]).id); else paintTabs();
  }

  // Open (or focus) a tab. Single-click opens a "preview" tab that the next
  // preview replaces; double-click or editing keeps it.
  function openTab(id, factory, preview) {
    const existing = S.tabs.find((t) => t.id === id);
    if (existing) {
      if (!preview && S.preview === id) S.preview = null;
      activate(id);
      if (existing.refresh) existing.refresh();
      return existing;
    }
    if (preview && S.preview) closeTab(S.preview);
    const made = factory();
    const t = { id, ...made };
    addTab(t);
    if (preview) S.preview = id;
    activate(id);
    return t;
  }

  // Tab listing the files that differ between a commit (any branch) and HEAD.
  function openCompare(commit) {
    const short = commit.shortHash || String(commit.hash).slice(0, 7);
    openTab(`compare:${commit.hash}`, () => {
      const list = h('div', { class: 'scroll' });
      const info = h('span', { class: 'mu sm' });
      const el = h('div', { class: 'col grow' },
        h('div', { class: 'toolbar' }, h('span', { class: 'chip ac', text: `${short} ↔ HEAD` }),
          h('span', { class: 'ell', text: commit.subject || '' }), h('span', { class: 'spacer' }), info,
          h('button', { class: 'btn xs gh sq', title: 'Refresh', on: { click: () => refreshCompare() } }, icon('fetch'))),
        list);
      async function refreshCompare() {
        let files;
        try { files = await api('compareFiles', { repo: S.repo, rev: commit.hash, against: 'HEAD' }); } catch (e) { App.clear(list).appendChild(h('div', { class: 'empty erx', text: e.message })); return; }
        App.clear(list);
        info.textContent = `${files.length} file${files.length === 1 ? '' : 's'} differ`;
        if (!files.length) { list.appendChild(h('div', { class: 'empty', text: `No differences: ${short} and HEAD have the same files.` })); return; }
        for (const f of files) {
          const name = f.path.split('/').pop();
          const dir = f.path.slice(0, f.path.length - name.length).replace(/\/$/, '');
          list.appendChild(h('div', {
            class: 'r', title: f.orig ? `${f.orig} → ${f.path}` : f.path,
            on: { click: () => openDiff({ file: f.path, orig: f.orig, source: 'compare', hash: commit.hash, preview: true }) },
          }, h('span', { class: `st st-${f.status}`, text: f.status }), h('span', { class: 'nm', text: name }), dir ? h('span', { class: 'mu sm ell', text: dir }) : null));
        }
      }
      refreshCompare();
      return { title: `${short} ↔ HEAD`, icon: 'commit', el, refresh: refreshCompare, tip: `Compare ${short} with HEAD` };
    }, false);
  }

  function openDiff({ file, source, hash, ref, orig, preview }) {
    const id = `diff:${source}:${hash || ref || ''}:${file}`;
    openTab(id, () => {
      const v = App.DiffView.openDiffTab({ repo: S.repo, file, source, hash, ref, orig });
      return { title: v.title, icon: v.icon, el: v.el, refresh: v.refresh, tip: `${file} (${source})` };
    }, preview);
  }

  function openFile(file, preview) {
    openTab(`file:${file}`, () => {
      const v = App.DiffView.openFileTab({ repo: S.repo, file });
      return { title: v.title, icon: 'eye', el: v.el, refresh: v.refresh, tip: file };
    }, preview);
  }

  function openMerge(file) {
    const t = openTab('merge', () => {
      S.merge = App.Merge.create(S.ctx);
      return { title: 'Merge', icon: 'merge', el: S.merge.el, refresh: () => S.merge.refresh() };
    }, false);
    if (file && S.merge) S.merge.open(file);
    return t;
  }

  // ---------- status, banner, refresh ----------
  function onStatus(st) {
    S.status = st;
    S.panels.tree.setStatus(st);
    paintRail();
    paintCommitTabs();
    renderAppbar();
    renderStatusbar();
    paintBanner();
  }

  async function paintBanner() {
    let cs;
    try { cs = await api('conflictState', { repo: S.repo }); } catch { return; }
    const b = S.banner;
    App.clear(b);
    const n = cs.files.length;
    if (!cs.kind && !n) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden');
    if (!cs.kind) {
      // Conflicts left by a squash merge or an unshelve: nothing to continue
      // or abort; resolve the files, then commit as usual.
      App.put(b, icon('merge'), h('span', { class: 'b', text: 'Unresolved conflicts' }),
        h('span', { class: 'erx', text: `${n} file(s) — resolve them, then commit` }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn xs pri', on: { click: () => openMerge() } }, 'Resolve…'));
      return;
    }
    App.put(b, icon('merge'), h('span', { class: 'b', text: `${cs.kind[0].toUpperCase() + cs.kind.slice(1)} in progress` }),
      h('span', { class: n ? 'erx' : 'okx', text: n ? `${n} file(s) with conflicts` : 'all conflicts resolved' }),
      h('span', { class: 'spacer' }),
      n ? h('button', { class: 'btn xs pri', on: { click: () => openMerge() } }, 'Resolve…') : null,
      h('button', { class: `btn xs ${n ? '' : 'pri'}`, disabled: n > 0, on: { click: () => sequencer('continue') } }, 'Continue'),
      cs.kind === 'rebase' || cs.kind === 'cherry-pick' ? h('button', { class: 'btn xs', on: { click: () => sequencer('skip') } }, 'Skip') : null,
      h('button', { class: 'btn xs dn', on: { click: () => sequencer('abort') } }, 'Abort…'));
  }

  async function sequencer(action) {
    let cs;
    try { cs = await api('conflictState', { repo: S.repo }); } catch (e) { toast(e.message, 'err'); return; }
    if (!cs.kind) { toast('Nothing is in progress.', 'info'); return; }
    if (action === 'abort') {
      const ok = await confirmDestructive({
        title: `Abort the ${cs.kind}?`,
        message: `The repository goes back to how it was before the ${cs.kind} started. Conflict resolutions made so far are lost.`,
        affects: cs.files.map((f) => f.path), reversible: false, okLabel: `Abort ${cs.kind}`,
      });
      if (!ok) return;
    }
    if (action === 'skip') {
      const ok = await confirmDestructive({
        title: 'Skip this commit?', message: 'The commit being applied is left out of the result.', affects: [], reversible: 'git reflog keeps the original commits.', okLabel: 'Skip',
      });
      if (!ok) return;
    }
    const r = await run(`${action[0].toUpperCase() + action.slice(1)}…`, () => api('sequencer', { repo: S.repo, action }));
    if (r && r.ok === false && r.conflicts) { toast(`Stopped again on ${r.conflicts} conflict(s).`, 'err'); openMerge(); }
    else if (r) toast(`${cs.kind} ${action === 'abort' ? 'aborted' : action === 'skip' ? 'skipped a commit' : 'continued'}.`);
    App.bus.emit('repo:changed');
  }

  async function refresh() {
    if (!S) return;
    await Promise.all([
      S.panels.changes.refresh(), S.panels.shelf.refresh(), S.panels.tree.refresh(),
      S.log.refresh(), S.merge && S.merge.el.isConnected ? S.merge.refresh() : null,
    ].filter(Boolean)).catch(() => {});
    const t = S.tabs.find((x) => x.id === S.active);
    if (t && t.refresh && t.id !== 'log' && t.id !== 'merge') t.refresh();
  }

  // ---------- app bar / status bar ----------
  // "rider-garage / api" for an inner repository, else the folder name.
  function projectName(repo) {
    const p = (App.state.projects || []).find((x) => x.path === repo);
    return p ? p.name : App.baseName(repo);
  }

  function renderAppbar() {
    const bar = document.getElementById('appbar');
    App.clear(bar);
    const st = S.status || { branch: '…', ahead: 0, behind: 0, staged: [], unstaged: [], conflicted: [] };
    App.put(bar,
      h('span', { class: 'logo' }),
      h('button', { class: 'btn gh', title: 'Projects overview', on: { click: () => App.goHome() } }, icon('home'), 'Projects'),
      h('span', { class: 'mu', text: '/' }),
      h('button', { class: 'btn gh', title: 'Switch project', on: { click: (e) => projectMenu(e) } }, icon('folder'), h('span', { class: 'b', text: projectName(S.repo) }), icon('down')),
      h('button', { class: 'btn gh', title: 'Branches', on: { click: (e) => branchMenu(e) } }, icon('branch'), h('span', { class: 'mono', text: st.branch || '—' }),
        st.ahead ? h('span', { class: 'chip ok', text: `↑${st.ahead}` }) : null, st.behind ? h('span', { class: 'chip wa', text: `↓${st.behind}` }) : null, icon('down')),
      h('span', { class: 'sep' }),
      h('button', { class: 'btn gh', title: 'Fetch all remotes', on: { click: doFetch } }, icon('fetch'), 'Fetch'),
      h('button', { class: 'btn gh', title: 'Pull (fast-forward only)', on: { click: (e) => pullMenu(e) } }, icon('pull'), 'Pull'),
      h('button', { class: 'btn gh', title: 'Push…', on: { click: () => pushDialog(S.repo) } }, icon('push'), 'Push'),
      h('button', { class: 'btn gh', title: 'Shelve all changes', on: { click: () => App.Shelf.shelveDialog(S.repo) } }, icon('stash'), 'Shelve'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn gh', on: { click: () => App.Settings.open() } }, icon('remote'), 'Remotes & Accounts'),
      h('button', { class: 'btn gh sq', title: 'Open folder', on: { click: () => api('reveal', { repo: S.repo }) } }, icon('folder')),
      App.themeButton());
  }

  function renderStatusbar() {
    const sb = document.getElementById('statusbar');
    App.clear(sb);
    const st = S.status;
    if (!st) return;
    App.put(sb,
      h('span', { class: 'row' }, icon('branch'), st.branch || '—', st.upstream ? h('span', { class: 'mu2', text: `→ ${st.upstream}` }) : null),
      h('span', { class: 'row' }, icon('push'), String(st.ahead), icon('pull'), String(st.behind)),
      h('span', { text: `${st.staged.length} staged · ${st.unstaged.length} changed` }),
      st.conflicted.length ? h('span', { class: 'row erx' }, icon('warn'), `${st.conflicted.length} conflict(s)`) : null,
      h('span', { class: 'spacer' }),
      h('span', { class: 'mu2', text: 'F5 refresh · Ctrl+` console · Ctrl+Enter commit' }));
  }

  function projectMenu(e) {
    const ps = (App.state.projects || []).filter((p) => p.isRepo);
    contextMenu(e, [
      { label: 'Projects overview', icon: 'home', action: () => App.goHome() }, '-',
      ...ps.map((p) => ({ label: p.name, icon: p.path === S.repo ? 'check' : 'folder', action: () => App.openRepo(p.path) })),
    ]);
  }

  async function branchMenu(e) {
    const ev = { preventDefault() {}, stopPropagation() {}, clientX: e.clientX, clientY: e.clientY };
    let refs;
    try { refs = await api('refs', { repo: S.repo }); } catch (err) { toast(err.message, 'err'); return; }
    contextMenu(ev, [
      { label: 'New branch…', icon: 'plus', action: () => newBranchQuick() },
      '-',
      ...refs.locals.slice(0, 30).map((b) => ({
        label: b.name, icon: b.current ? 'check' : 'branch', hint: [b.ahead ? `↑${b.ahead}` : '', b.behind ? `↓${b.behind}` : ''].join(' ').trim() || null,
        action: async () => { if (!b.current && await run(`Checking out ${b.name}…`, () => api('checkout', { repo: S.repo, branch: b.name }), { okMsg: `Checked out ${b.name}.` }) !== undefined) App.bus.emit('repo:changed'); },
      })),
    ]);
  }

  async function newBranchQuick() {
    const v = await form({ title: 'New branch', fields: [{ key: 'name', label: 'Name', placeholder: 'feature/…' }], ok: 'Create and checkout' });
    if (!v || !v.name.trim()) return;
    if (await run('Creating branch…', () => api('createBranch', { repo: S.repo, name: v.name.trim() }), { okMsg: `On ${v.name.trim()}.` }) !== undefined) App.bus.emit('repo:changed');
  }

  async function doFetch() {
    await run('Fetching…', () => api('fetch', { repo: S.repo }), { okMsg: 'Fetched all remotes.' });
    App.bus.emit('repo:changed');
  }

  function pullMenu(e) {
    contextMenu(e, [
      { label: 'Pull (fast-forward only)', icon: 'pull', action: () => doPull(false) },
      { label: 'Pull with rebase…', icon: 'branch', action: () => doPull(true) },
    ]);
  }

  async function doPull(rebase) {
    if (rebase) {
      const ok = await confirmDestructive({
        title: 'Pull with rebase?', message: 'Your local commits are replayed on top of the remote branch (rewritten).',
        affects: [S.status ? S.status.branch : ''], reversible: 'git reflog keeps the old commits.', okLabel: 'Pull with rebase',
      });
      if (!ok) return;
    }
    const r = await run('Pulling…', () => api('pull', { repo: S.repo, rebase }));
    if (r && r.ok === false && r.conflicts) { toast(`Pull stopped on ${r.conflicts} conflict(s).`, 'err'); openMerge(); }
    else if (r) toast(r.output || 'Pulled.');
    App.bus.emit('repo:changed');
  }

  // Push dialog: remote picker, upstream, force-with-lease (confirmed), tags.
  async function pushDialog(repo, branchName) {
    let remotes, st;
    try { [remotes, st] = await Promise.all([api('remotes', { repo }), api('status', { repo })]); } catch (e) { toast(e.message, 'err'); return; }
    if (!remotes.length) {
      const go = await modal({ title: 'No remote', body: h('div', { text: 'This repository has no remote yet. Add one (GitHub, GitLab, …) first.' }), buttons: [{ label: 'Cancel', value: null }, { label: 'Add remote…', kind: 'pri', value: true }] });
      if (go) App.Settings.open('remotes');
      return;
    }
    const branch = branchName || st.branch;
    const upRemote = st.upstream && branch === st.branch ? st.upstream.split('/')[0] : null;
    const v = await form({
      title: `Push ${branch}`,
      fields: [
        { key: 'remote', label: 'Remote', type: 'select', value: upRemote || remotes[0].name, options: remotes.map((r) => ({ value: r.name, label: `${r.name}  —  ${r.push || r.fetch}` })) },
        { key: 'setUpstream', label: 'Track', type: 'checkbox', value: !st.upstream, hint: 'Set as upstream (-u)' },
        { key: 'tags', label: 'Tags', type: 'checkbox', value: false, hint: 'Also push tags' },
        { key: 'force', label: 'Force', type: 'checkbox', value: false, hint: 'Force with lease (overwrite remote history)' },
      ],
      ok: 'Push',
      note: branch === st.branch ? `${st.ahead} commit(s) ahead of ${st.upstream || 'no upstream'}.` : null,
    });
    if (!v) return;
    if (v.force) {
      const ok = await confirmDestructive({
        title: 'Force push?', message: `Commits on ${v.remote}/${branch} that you don't have locally will be overwritten. --force-with-lease refuses if someone pushed since your last fetch.`,
        affects: [`${v.remote}/${branch}`], reversible: false, okLabel: 'Force push',
      });
      if (!ok) return;
    }
    const r = await run(`Pushing to ${v.remote}…`, () => api('push', {
      repo, remote: v.remote, branch, setUpstream: v.setUpstream, forceWithLease: v.force, tags: v.tags,
    }));
    if (r !== undefined) toast(typeof r === 'string' && r.trim() ? r.trim().split(/\r?\n/).slice(-2).join(' · ') : 'Pushed.');
    App.bus.emit('repo:changed');
    if (App.state.screen === 'home') App.Home.refresh();
  }

  App.Repo = {
    render, refresh, pushDialog,
    dispose() { if (S) { S.dispose(); S = null; } },
    current: () => (S ? S.repo : null),
  };
})(window.App);
