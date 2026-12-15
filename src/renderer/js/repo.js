'use strict';
// Repository screen (IntelliJ layout): four dockable tool windows (Project tree,
// Editor tabs, Commit with Stage / Shelve tabs, Git log). Each window's icon on a
// side rail toggles it; dragging the icon to a corner moves the window there.
// The console stays docked at the bottom of the screen.
(function (App) {
  const { h, icon, api, run, toast, form, modal, confirmDestructive, contextMenu, store, debounce } = App;

  let S = null; // state of the open repository screen

  const DOCK_DEFAULTS = {
    pos: { tree: 'tl', editor: 'tr', commit: 'bl', git: 'bl' },
    hidden: ['commit'], width: { tl: 24, tr: 24, bl: 24, br: 24 }, height: 380, ratios: {}, outer: {},
  };

  function render(container, repo, opts = {}) {
    if (S) S.dispose();
    S = {
      repo, status: null, tabs: [], active: null, preview: null, panels: {}, offs: [],
      dispose() { this.offs.forEach((f) => f()); },
    };
    const tabBar = h('div', { class: 'tabs', role: 'tablist' });
    const banner = h('div', { class: 'banner hidden' });
    const empty = h('div', { class: 'ed-empty' }, icon('diff'), h('span', { text: 'No open files' }),
      h('span', { class: 'mu2 sm', text: 'Click a file in Project to open it here.' }));
    const editor = h('div', { class: 'ed-body' }, empty);
    const editorWin = h('section', { class: 'pane ed-win' }, banner, tabBar, editor);
    Object.assign(S, { tabBar, banner, editor, empty });

    // Callbacks from panels ignore results that arrive after the user switched
    // to another repository, so one repo's status never repaints another's screen.
    const mine = () => S && S.ctx === ctx;
    const ctx = {
      repo,
      openDiff, openFile, openBlame, openMerge, openConflicts: () => openMerge(), openCompare,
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
    S.log = App.Log.create(ctx);
    const gitWin = h('section', { class: 'pane git-win' }, S.log.el);

    const changeCount = () => (S && S.status ? S.status.staged.length + S.status.unstaged.length + S.status.conflicted.length : 0);
    S.dock = App.Docking.create({
      key: 'dock',
      defaults: DOCK_DEFAULTS,
      exclusive: [['commit', 'git']],
      windows: [
        { id: 'tree', title: 'Project', icon: 'tree', el: S.panels.tree.el, narrow: true },
        { id: 'editor', title: 'Editor', icon: 'diff', el: editorWin },
        { id: 'commit', title: 'Commit', icon: 'commit', el: S.panels.commit.el, badge: changeCount },
        { id: 'git', title: 'Git', icon: 'branch', el: gitWin },
      ],
      railExtras,
    });
    container.append(S.dock.el);
    paintTabs();
    if (opts.tab === 'merge') openMerge();

    const refreshAll = debounce(() => refresh(), 150);
    S.offs.push(App.bus.on('repo:changed', refreshAll));
    S.offs.push(App.bus.on('console:activity', refreshAll));
    S.offs.push(App.bus.on('log:file', (file) => { S.dock.show('git'); S.log.setFile(file); }));
    S.offs.push(App.bus.on('console:toggle', () => paintRail()));
  }

  // ---------- rail and tool windows ----------
  // Buttons under the movable window icons on the left rail.
  function railExtras() {
    const conflicts = S && S.status ? S.status.conflicted.length : 0;
    return [
      h('button', { class: 'rb', title: 'Merge conflicts', on: { click: () => openMerge() } },
        icon('merge', ''), conflicts ? h('span', { class: 'badge', text: String(conflicts) }) : null),
      h('button', { class: `rb ${App.Console.isOpen() ? 'on' : ''}`, title: 'Console (Ctrl+`)', dataset: { tool: 'console' }, on: { click: () => App.Console.toggle() } }, icon('term', '')),
      h('button', { class: 'rb', title: 'Remotes & Accounts', on: { click: () => App.Settings.open() } }, icon('user', '')),
    ];
  }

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
    if (S && S.dock) S.dock.paintRails();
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
    S.empty.classList.toggle('hidden', S.tabs.length > 0);
    S.tabBar.classList.toggle('hidden', !S.tabs.length);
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
      }, icon(t.icon || 'diff'), h('span', { class: 'ell', style: S.preview === t.id ? { fontStyle: 'italic' } : null, text: t.title }),
      t.pinned ? null : h('span', { class: 'x', title: 'Close', on: { click: (e) => { e.stopPropagation(); closeTab(t.id); } } }, icon('x'))));
    }
  }

  function activate(id) {
    S.active = id;
    S.tabs.forEach((t) => t.el.classList.toggle('hidden', t.id !== id));
    paintTabs();
  }

  // A file tab with edits still saving is saved first; if the save fails the
  // tab stays open so the edits aren't lost.
  async function closeTab(id) {
    const t = S.tabs.find((x) => x.id === id);
    if (!t || t.pinned) return;
    if (t.dirty && t.dirty()) {
      const screen = S;
      await t.save();
      if (S !== screen) return; // the screen went away while saving
      if (t.dirty()) { activate(id); toast(`${t.title} has unsaved edits. Fix the error or reload from disk, then close it.`, 'err'); return; }
    }
    const i = S.tabs.indexOf(t);
    if (i < 0) return;
    S.tabs.splice(i, 1);
    t.el.remove();
    if (S.preview === id) S.preview = null;
    if (S.active === id) {
      const next = S.tabs[i] || S.tabs[i - 1];
      if (next) activate(next.id); else { S.active = null; paintTabs(); }
    } else paintTabs();
  }

  // Open (or focus) a tab in the Editor window (shown if hidden). Single-click
  // opens a "preview" tab that the next preview replaces; double-click or
  // editing keeps it.
  function openTab(id, factory, preview) {
    S.dock.show('editor');
    const existing = S.tabs.find((t) => t.id === id);
    if (existing) {
      if (!preview && S.preview === id) S.preview = null;
      activate(id);
      if (existing.refresh) existing.refresh();
      return existing;
    }
    if (preview && S.preview) {
      const old = S.tabs.find((t) => t.id === S.preview);
      if (old && !(old.dirty && old.dirty())) closeTab(S.preview); else S.preview = null;
    }
    const made = factory();
    const t = { id, ...made };
    addTab(t);
    if (preview) S.preview = id;
    activate(id);
    return t;
  }

  // Tab listing the files that differ between two revisions.
  // Accepts a commit ({ hash, shortHash, subject }) or { rev, against, label, subject }.
  // `against` defaults to HEAD; null means the working tree.
  function openCompare(spec) {
    const rev = spec.rev || spec.hash;
    const against = spec.against === undefined ? 'HEAD' : spec.against;
    const short = spec.label || spec.shortHash || (/^[0-9a-f]{40}$/i.test(String(rev)) ? String(rev).slice(0, 7) : String(rev));
    const other = against === null ? 'Working tree' : against;
    const title = `${short} ↔ ${other}`;
    openTab(`compare:${rev}:${against === null ? '<wt>' : against}`, () => {
      const list = h('div', { class: 'scroll' });
      const info = h('span', { class: 'mu sm' });
      const el = h('div', { class: 'col grow' },
        h('div', { class: 'toolbar' }, h('span', { class: 'chip ac', text: title }),
          h('span', { class: 'ell', text: spec.subject || '' }), h('span', { class: 'spacer' }), info,
          h('button', { class: 'btn xs gh sq', title: 'Refresh', on: { click: () => refreshCompare() } }, icon('fetch'))),
        list);
      async function refreshCompare() {
        let files;
        try { files = await api('compareFiles', { repo: S.repo, rev, against }); } catch (e) { App.clear(list).appendChild(h('div', { class: 'empty erx', text: e.message })); return; }
        App.clear(list);
        info.textContent = `${files.length} file${files.length === 1 ? '' : 's'} differ`;
        if (!files.length) { list.appendChild(h('div', { class: 'empty', text: `No differences: ${short} and ${other} have the same files.` })); return; }
        for (const f of files) {
          const name = f.path.split('/').pop();
          const dir = f.path.slice(0, f.path.length - name.length).replace(/\/$/, '');
          list.appendChild(h('div', {
            class: 'r', title: f.orig ? `${f.orig} → ${f.path}` : f.path,
            on: { click: () => openDiff({ file: f.path, orig: f.orig, source: 'compare', hash: rev, against, preview: true }) },
          }, h('span', { class: `st st-${f.status}`, text: f.status }), h('span', { class: 'nm', text: name }), dir ? h('span', { class: 'mu sm ell', text: dir }) : null));
        }
      }
      refreshCompare();
      return { title, icon: 'commit', el, refresh: refreshCompare, tip: `Compare ${short} with ${other}` };
    }, false);
  }

  function openDiff({ file, source, hash, ref, orig, preview, against }) {
    const ag = against === undefined ? 'HEAD' : against;
    const id = `diff:${source}:${hash || ref || ''}${source === 'compare' ? ':' + (ag === null ? '<wt>' : ag) : ''}:${file}`;
    openTab(id, () => {
      const v = App.DiffView.openDiffTab({ repo: S.repo, file, source, hash, ref, orig, against: ag });
      return { title: v.title, icon: v.icon, el: v.el, refresh: v.refresh, tip: `${file} (${source})` };
    }, preview);
  }

  function openFile(file, preview) {
    const id = `file:${file}`;
    const pin = () => { if (S && S.preview === id) { S.preview = null; paintTabs(); } };
    openTab(id, () => App.Editor.create(S.repo, file, pin), preview);
  }

  function openBlame(file) {
    openTab(`blame:${file}`, () => {
      const v = App.DiffView.openFileTab({ repo: S.repo, file, annotate: true });
      return { title: v.title, icon: v.icon, el: v.el, refresh: v.refresh, tip: `${file} (blame)` };
    }, false);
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
      h('button', { class: 'btn gh', title: 'Update project (pull, fast-forward only)', on: { click: (e) => pullMenu(e) } }, icon('pull'), 'Update'),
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
      { label: 'Update (fast-forward only)', icon: 'pull', action: () => doPull(false) },
      { label: 'Update with rebase…', icon: 'branch', action: () => doPull(true) },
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
    const r = await run('Updating…', () => api('pull', { repo: S.repo, rebase }));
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
    dispose() {
      if (!S) return;
      S.dispose(); S = null;
    },
    current: () => (S ? S.repo : null),
  };
})(window.App);
