'use strict';
// Log tab: branch tree | commit graph | commit details.
(function (App) {
  const { h, icon, svg, api, run, toast, form, modal, confirmDestructive, contextMenu, store } = App;
  const LANE = 14;

  function create(ctx) {
    const repo = ctx.repo;
    let data = null, refsData = null, limit = 400, fileFilter = null, query = '';
    let selHash = null;
    let selRef = null; // { kind, name } of the highlighted branch row (F2 renames it)
    const openFolders = new Set(store.get(`refsOpen:${repo}`, ['local', 'remote', 'tag']));

    // ---- layout ----
    const refsList = h('div', { class: 'scroll', tabindex: '0' });
    refsList.addEventListener('keydown', (e) => {
      if (e.key !== 'F2' || !selRef || selRef.kind !== 'local') return;
      if (!refsList.querySelector(`[data-ref="${CSS.escape(`local:${selRef.name}`)}"]`)) return; // hidden by the filter or gone
      e.preventDefault();
      renameBranch(selRef.name);
    });
    const refsSearch = h('input', { class: 'in', placeholder: 'Filter branches', spellcheck: 'false', style: { height: '24px', width: '100%' } });
    refsSearch.addEventListener('input', paintRefs);
    const refsPane = h('section', { class: 'pane br refs-pane' },
      h('div', { class: 'ph' }, icon('branch'), 'Branches',
        h('div', { class: 'act' }, h('button', { class: 'btn xs gh sq', title: 'New branch', on: { click: () => newBranch(null) } }, icon('plus')))),
      h('div', { style: { padding: '6px 8px', flex: 'none' } }, refsSearch), refsList);
    const refsSplit = h('div', { class: 'splitter-v' });

    const search = h('input', { class: 'in', placeholder: 'Search message, author or hash', spellcheck: 'false', style: { width: '260px', height: '24px' } });
    search.addEventListener('input', App.debounce(() => { query = search.value.trim().toLowerCase(); paintRows(); }, 150));
    const fileBanner = h('div', { class: 'banner info hidden' });
    const head = h('div', { class: 'ghead' }, h('div', { text: 'Graph' }), h('div', { text: 'Message' }), h('div', { text: 'Author' }), h('div', { text: 'Date' }), h('div', { text: 'Hash' }));
    const rowsBox = h('div', { class: 'scroll' });
    const gtable = h('section', { class: 'gtable pane' },
      h('div', { class: 'toolbar' }, search, h('span', { class: 'spacer' }),
        h('span', { class: 'mu sm', id: 'logcount', style: { whiteSpace: 'nowrap' } }),
        h('button', { class: 'btn xs', on: { click: () => { limit += 600; refresh(); } } }, 'Load more'),
        h('button', { class: 'btn xs gh sq', title: 'Refresh', on: { click: refresh } }, icon('fetch'))),
      fileBanner, head, rowsBox);
    const detSplit = h('div', { class: 'splitter-v' });
    const details = h('section', { class: 'pane bl details' }, h('div', { class: 'ph' }, 'Commit'), h('div', { class: 'empty', text: 'Select a commit.' }));
    const el = h('div', { class: 'log-wrap' }, refsPane, refsSplit, gtable, detSplit, details);
    App.resizable(refsSplit, refsPane, { axis: 'x', key: 'refsW', min: 160, max: 500 });
    App.resizable(detSplit, details, { axis: 'x', key: 'detailsW', min: 260, max: 800, invert: true });

    // ---- data ----
    async function refresh() {
      try {
        [data, refsData] = await Promise.all([
          api('graph', { repo, limit, file: fileFilter }),
          api('refs', { repo }),
        ]);
      } catch (err) {
        App.clear(rowsBox).appendChild(h('div', { class: 'empty erx', text: err.message }));
        return;
      }
      paintRefs();
      paintRows();
      if (selHash && data.commits.some((c) => c.hash === selHash)) showDetails(selHash);
    }

    function setFile(file) {
      fileFilter = file;
      App.clear(fileBanner);
      fileBanner.classList.toggle('hidden', !file);
      if (file) App.put(fileBanner, icon('clock'), h('span', {}, 'History of ', h('span', { class: 'mono', text: file })), h('span', { class: 'spacer' }),
        h('button', { class: 'btn xs', text: 'Show all commits', on: { click: () => setFile(null) } }));
      refresh();
    }

    // ---- branch tree ----
    function paintRefs() {
      App.clear(refsList);
      if (!refsData) return;
      const q = refsSearch.value.trim().toLowerCase();
      const match = (n) => !q || n.toLowerCase().includes(q);
      const folder = (id, label, count, kids, menu) => {
        const isOpen = q ? true : openFolders.has(id);
        refsList.appendChild(h('div', { class: 'grp', on: { click: () => { if (openFolders.has(id)) openFolders.delete(id); else openFolders.add(id); store.set(`refsOpen:${repo}`, [...openFolders]); paintRefs(); }, contextmenu: menu || null } },
          h('span', { class: 'tw' }, icon(isOpen ? 'down' : 'chev')), h('span', { text: `${label} · ${count}` })));
        if (isOpen) kids();
      };
      // Local branches as a tree split on "/".
      const locals = refsData.locals.filter((b) => match(b.name));
      folder('local', 'Local', locals.length, () => tree(locals, 'local', 1));
      const byRemote = new Map();
      // remotes without any fetched branch still get a row (so they can be fetched/edited)
      (refsData.remoteNames || []).forEach((n) => { if (!q) byRemote.set(n, []); });
      refsData.remotes.filter((b) => match(b.name)).forEach((b) => { if (!byRemote.has(b.remote)) byRemote.set(b.remote, []); byRemote.get(b.remote).push(b); });
      folder('remote', 'Remote', refsData.remotes.length, () => {
        for (const [remote, list] of byRemote) {
          const id = `remote:${remote}`;
          const isOpen = q ? true : openFolders.has(id);
          refsList.appendChild(h('div', { class: 'r', style: { paddingLeft: '14px' }, on: { click: () => { if (openFolders.has(id)) openFolders.delete(id); else openFolders.add(id); store.set(`refsOpen:${repo}`, [...openFolders]); paintRefs(); }, contextmenu: (e) => remoteMenu(e, remote) } },
            h('span', { class: 'tw' }, icon(isOpen ? 'down' : 'chev')), icon('remote'), h('span', { class: 'nm b', text: remote })));
          if (isOpen) tree(list.map((b) => ({ ...b, short: b.branch })), 'remote', 2);
        }
      }, remoteGroupMenu);
      const tags = refsData.tags.filter((t) => match(t.name));
      folder('tag', 'Tags', tags.length, () => tags.forEach((t) => refsList.appendChild(refRow('tag', t, t.name, 1))));
      markSelRef();
    }

    function markSelRef() {
      refsList.querySelectorAll('.r.sel').forEach((x) => x.classList.remove('sel'));
      if (!selRef) return;
      const list = selRef.kind === 'local' ? refsData.locals : selRef.kind === 'remote' ? refsData.remotes : refsData.tags;
      if (!list.some((x) => x.name === selRef.name)) { selRef = null; return; } // renamed or deleted
      const r = refsList.querySelector(`[data-ref="${CSS.escape(`${selRef.kind}:${selRef.name}`)}"]`);
      if (r) r.classList.add('sel');
    }

    function tree(branches, kind, depth) {
      const root = { dirs: new Map(), items: [] };
      for (const b of branches) {
        const name = kind === 'remote' ? b.short : b.name;
        const parts = name.split('/');
        let node = root;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { dirs: new Map(), items: [], path: parts.slice(0, i + 1).join('/') });
          node = node.dirs.get(parts[i]);
        }
        node.items.push({ b, leaf: parts[parts.length - 1] });
      }
      const walk = (node, d, prefix) => {
        for (const [name, sub] of [...node.dirs.entries()].sort()) {
          const id = `${kind}:${prefix}${sub.path}`;
          const isOpen = refsSearch.value.trim() ? true : !openFolders.has(`closed:${id}`);
          refsList.appendChild(h('div', { class: 'r', style: { paddingLeft: `${d * 14}px` }, on: { click: () => { const k = `closed:${id}`; if (openFolders.has(k)) openFolders.delete(k); else openFolders.add(k); store.set(`refsOpen:${repo}`, [...openFolders]); paintRefs(); } } },
            h('span', { class: 'tw' }, icon(isOpen ? 'down' : 'chev')), icon('folder'), h('span', { class: 'nm', text: name })));
          if (isOpen) walk(sub, d + 1, prefix);
        }
        node.items.sort((a, b) => a.leaf.localeCompare(b.leaf)).forEach(({ b, leaf }) => refsList.appendChild(refRow(kind, b, leaf, d)));
      };
      walk(root, depth, kind === 'remote' ? `${branches[0] ? branches[0].remote : ''}/` : '');
    }

    function refRow(kind, b, label, depth) {
      const cur = kind === 'local' && b.current;
      return h('div', {
        class: 'r', style: { paddingLeft: `${depth * 14 + 12}px` }, title: `${b.name}${b.upstream ? ' → ' + b.upstream : ''}\n${b.subject || ''}`,
        dataset: { ref: `${kind}:${b.name}` },
        on: {
          click: () => { selRef = { kind, name: b.name }; markSelRef(); selectRef(b); },
          dblclick: () => { if (kind === 'local' && !cur) checkout(b.name); },
          contextmenu: (e) => refMenu(e, kind, b),
        },
      }, icon(kind === 'tag' ? 'tag' : 'branch'), h('span', { class: `nm ${cur ? 'b acx' : ''}`, text: label }),
      h('span', { class: 'end' },
        cur ? h('span', { class: 'chip fill', text: 'HEAD' }) : null,
        b.ahead ? h('span', { class: 'okx sm', text: `↑${b.ahead}` }) : null,
        b.behind ? h('span', { class: 'wax sm', text: `↓${b.behind}` }) : null,
        b.gone ? h('span', { class: 'erx sm', text: 'gone' }) : null));
    }

    function selectRef(b) {
      if (!data) return;
      const c = data.commits.find((x) => x.hash.startsWith(b.hash));
      if (c) { select(c.hash); scrollTo(c.hash); } else toast('That commit is not in the loaded history. Use "Load more".', 'info');
    }

    function refMenu(e, kind, b) {
      selRef = { kind, name: b.name };
      markSelRef();
      const current = refsData.current;
      const other = !(kind === 'local' && b.current);
      const cur = current || 'HEAD';
      const noCur = !current; // detached HEAD: items that act on the current branch are disabled
      const name = b.name;
      const hasUp = kind === 'local' && !!b.upstream && !b.gone;
      const showDiffWT = { label: 'Show Diff with Working Tree', icon: 'diff', action: () => ctx.openCompare({ rev: name, against: null, label: name }) };
      const worktree = { label: `New Worktree from '${name}'…`, icon: 'folder', action: () => newWorktree(kind, b) };
      if (kind === 'local') {
        const trackItems = [
          { label: 'None', icon: !b.upstream ? 'check' : null, disabled: !b.upstream, action: () => setUpstream(b, null) },
          ...(refsData.remotes.length ? ['-'] : []),
          ...refsData.remotes.map((r) => ({ label: r.name, icon: r.name === b.upstream ? 'check' : null, disabled: r.name === b.upstream, action: () => setUpstream(b, r.name) })),
        ];
        const tracked = { label: b.upstream ? `Tracked Branch '${b.upstream}'` : 'Tracked Branch', icon: 'remote', items: trackItems };
        const update = { label: 'Update', icon: 'pull', disabled: !hasUp, action: () => updateBranch(b) };
        const push = { label: 'Push…', icon: 'push', action: () => App.Repo.pushDialog(repo, name) };
        const rename = { label: 'Rename…', icon: 'list', hint: 'F2', action: () => renameBranch(name) };
        if (!other) {
          contextMenu(e, [
            { label: `New Branch from '${name}'…`, icon: 'plus', action: () => newBranch(name) },
            showDiffWT, worktree, '-', update, push, '-', tracked, rename,
          ]);
        } else {
          contextMenu(e, [
            { label: 'Checkout', icon: 'check', action: () => checkout(name) },
            { label: `New Branch from '${name}'…`, icon: 'plus', action: () => newBranch(name) },
            { label: `Checkout and Rebase onto '${cur}'`, icon: 'branch', disabled: noCur, action: () => checkoutRebase(name) },
            { label: 'Checkout and Update', icon: 'pull', disabled: !hasUp, action: () => checkoutUpdate(b) },
            '-',
            { label: `Compare with '${cur}'`, icon: 'diff', action: () => ctx.openCompare({ rev: cur, against: name, label: cur }) },
            showDiffWT,
            '-',
            { label: `Rebase '${cur}' onto '${name}'`, icon: 'branch', disabled: noCur, action: () => rebaseOnto(name) },
            { label: `Merge '${name}' into '${cur}'`, icon: 'merge', disabled: noCur, action: () => mergeRef(name) },
            '-', worktree, '-', update, push, '-', tracked, rename,
            { label: 'Delete', icon: 'trash', danger: true, action: () => deleteBranch(b) },
          ]);
        }
      } else if (kind === 'remote') {
        contextMenu(e, [
          { label: 'Checkout', icon: 'check', action: () => checkoutRemote(b) },
          { label: `New Branch from '${name}'…`, icon: 'plus', action: () => newBranch(name) },
          { label: `Checkout and Rebase onto '${cur}'`, icon: 'branch', disabled: noCur, action: () => checkoutRemoteRebase(b) },
          '-',
          { label: `Compare with '${cur}'`, icon: 'diff', action: () => ctx.openCompare({ rev: cur, against: name, label: cur }) },
          showDiffWT,
          '-',
          { label: `Rebase '${cur}' onto '${name}'`, icon: 'branch', disabled: noCur, action: () => rebaseOnto(name) },
          { label: `Merge '${name}' into '${cur}'`, icon: 'merge', disabled: noCur, action: () => mergeRef(name) },
          { label: `Pull into '${cur}'…`, icon: 'pull', disabled: noCur, action: () => pullInto(b) },
          '-', worktree, '-',
          { label: 'Delete', icon: 'trash', danger: true, action: () => deleteRemote(b) },
        ]);
      } else {
        contextMenu(e, [
          { label: 'Checkout (detached)', icon: 'check', action: () => checkout(name) },
          { label: `New Branch from '${name}'…`, icon: 'plus', action: () => newBranch(name) },
          showDiffWT,
          '-',
          { label: 'Push tag…', icon: 'push', action: () => pushTag(name) },
          { label: 'Delete tag…', icon: 'trash', danger: true, action: () => deleteTag(name) },
        ]);
      }
    }

    // "Remote" group (as in IntelliJ): Manage Remotes…, plus Fetch All / Add Remote…
    function remoteGroupMenu(e) {
      contextMenu(e, [
        { label: 'Manage Remotes…', icon: 'gear', action: () => App.Settings.open('remotes') },
        '-',
        { label: 'Fetch All', icon: 'fetch', action: () => fetchRemote(null) },
        { label: 'Add Remote…', icon: 'plus', action: () => remoteAction('addRemoteDialog', null) },
      ]);
    }
    // One remote (e.g. "origin"): Edit Remote…, Remove Remote…, plus Fetch / Rename…
    function remoteMenu(e, remote) {
      contextMenu(e, [
        { label: 'Edit Remote…', icon: 'gear', action: () => remoteAction('editUrl', remote) },
        { label: 'Remove Remote…', icon: 'trash', danger: true, action: () => remoteAction('removeRemote', remote) },
        '-',
        { label: `Fetch '${remote}'`, icon: 'fetch', action: () => fetchRemote(remote) },
        { label: 'Rename…', icon: 'list', action: () => remoteAction('renameRemote', remote) },
      ]);
    }
    async function fetchRemote(remote) {
      const r = await run(remote ? `Fetching ${remote}…` : 'Fetching all remotes…', () => api('fetch', { repo, remote }), { okMsg: 'Fetched.' });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function remoteAction(fn, remote) {
      let list;
      try { list = await api('remotes', { repo }); } catch (err) { toast(err.message, 'err'); return; }
      let changed;
      if (fn === 'addRemoteDialog') changed = await App.Settings.addRemoteDialog(repo, list);
      else {
        const r = list.find((x) => x.name === remote);
        if (!r) { toast(`Remote ${remote} no longer exists.`, 'err'); App.bus.emit('repo:changed'); return; }
        changed = await App.Settings[fn](repo, r);
      }
      if (changed) App.bus.emit('repo:changed');
    }

    // ---- graph rows ----
    function laneColor(i) { return `var(--g${i % 8})`; }
    function graphCell(row, width, ROW) {
      const w = Math.max(1, Math.min(width, 16)) * LANE + 6;
      const s = svg('svg', { width: w, height: ROW });
      const x = (c) => c * LANE + LANE / 2 + 2;
      const y = (p) => (p === 'top' ? 0 : p === 'mid' ? ROW / 2 : ROW);
      for (const seg of row.segments) {
        if (seg.from > 15 || seg.to > 15) continue;
        const x1 = x(seg.from), y1 = y(seg.fromY), x2 = x(seg.to), y2 = y(seg.toY);
        const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
        const p = svg('path', { d, fill: 'none', 'stroke-width': '2', 'stroke-linecap': 'round' });
        p.setAttribute('style', `stroke:${laneColor(seg.color)}`);
        s.appendChild(p);
      }
      if (row.col <= 15) {
        const cx = x(row.col), cy = ROW / 2, col = laneColor(row.color);
        // soft halo in the panel colour keeps the lines from touching the node
        const halo = svg('circle', { cx, cy, r: 6.5 });
        halo.setAttribute('style', 'fill:var(--p1);stroke:none');
        s.appendChild(halo);
        const ring = svg('circle', { cx, cy, r: 4.5, 'stroke-width': '2' });
        ring.setAttribute('style', row.merge ? `fill:var(--p1);stroke:${col}` : `fill:${col};stroke:${col}`);
        s.appendChild(ring);
        if (row.merge) {
          const dot = svg('circle', { cx, cy, r: 1.6 });
          dot.setAttribute('style', `fill:${col};stroke:none`);
          s.appendChild(dot);
        }
      }
      return s;
    }

    function refChips(c) {
      return c.refs.filter((r) => r.type !== 'head').map((r) => h('span', {
        class: `refchip ${r.type} ${r.current ? 'cur' : ''}`, title: r.name,
      }, r.type === 'tag' ? icon('tag') : null, r.name));
    }

    function paintRows() {
      App.clear(rowsBox);
      if (!data) return;
      const width = Math.max(1, Math.min(data.width, 16));
      const gw = width * LANE + 6;
      const rowH = parseFloat(App.cssVar('--size-row', '24')) || 24; // graph cells match the theme's row height
      el.style.setProperty('--gcols', `${gw}px minmax(160px, 1fr) minmax(70px, 120px) 118px 66px`);
      const frag = document.createDocumentFragment();
      let shown = 0;
      data.commits.forEach((c, i) => {
        if (query && !(`${c.subject} ${c.author} ${c.hash}`.toLowerCase().includes(query))) return;
        shown++;
        const row = data.rows[i];
        frag.appendChild(h('div', {
          class: `grow2 ${c.hash === selHash ? 'sel' : ''}`, dataset: { hash: c.hash },
          on: { click: () => select(c.hash), contextmenu: (e) => commitMenu(e, c) },
        }, h('div', { class: 'gcell' }, query ? null : graphCell(row, width, rowH)),
        h('div', { class: 'msg' }, refChips(c), h('span', { class: 's', title: c.subject, text: c.subject })),
        h('div', { class: 'mu', text: c.author }), h('div', { class: 'mu', text: c.date }), h('div', { class: 'mono mu sm', text: c.shortHash })));
      });
      rowsBox.appendChild(frag);
      const cnt = el.querySelector('#logcount');
      if (cnt) cnt.textContent = `${shown} of ${data.commits.length} commits`;
      if (!data.commits.length) rowsBox.appendChild(h('div', { class: 'empty', text: 'No commits yet.' }));
    }

    function scrollTo(hash) {
      const r = rowsBox.querySelector(`[data-hash="${CSS.escape(hash)}"]`);
      if (r) r.scrollIntoView({ block: 'center' });
    }

    function select(hash) {
      selHash = hash;
      rowsBox.querySelectorAll('.grow2.sel').forEach((x) => x.classList.remove('sel'));
      const r = rowsBox.querySelector(`[data-hash="${CSS.escape(hash)}"]`);
      if (r) r.classList.add('sel');
      showDetails(hash);
    }

    async function showDetails(hash) {
      let d;
      try { d = await api('commitDetails', { repo, hash }); } catch (err) { return; }
      if (selHash !== hash) return;
      const [subject, ...bodyLines] = d.message.split('\n');
      App.put(App.clear(details),
        h('div', { class: 'ph' }, 'Commit', h('div', { class: 'act' },
          h('button', { class: 'btn xs gh', text: 'Copy hash', on: { click: () => navigator.clipboard.writeText(d.hash).catch(() => {}) } }))),
        h('div', { class: 'scroll' },
          h('div', { style: { padding: '10px 10px 4px', fontWeight: '600', fontSize: '14px' }, class: 'selectable', text: subject }),
          bodyLines.join('\n').trim() ? h('div', { class: 'msgbody', text: bodyLines.join('\n').trim() }) : null,
          h('div', { class: 'kv' },
            h('span', { class: 'k', text: 'Hash' }), h('span', { class: 'mono selectable', text: d.hash.slice(0, 12) }),
            h('span', { class: 'k', text: 'Author' }), h('span', { class: 'selectable', text: `${d.author} <${d.email}>` }),
            h('span', { class: 'k', text: 'Date' }), h('span', { text: d.date }),
            h('span', { class: 'k', text: 'Parents' }), h('span', { class: 'mono', text: d.parents.map((p) => p.slice(0, 7)).join(', ') || '—' }),
            d.refs ? h('span', { class: 'k', text: 'Refs' }) : null, d.refs ? h('span', { class: 'sm', text: d.refs }) : null),
          h('div', { class: 'grp', text: `Changed files · ${d.files.length}${d.parents.length > 1 ? ' (vs first parent)' : ''}` }),
          d.files.map((f) => h('div', {
            class: 'r', title: f.orig ? `${f.orig} → ${f.path}` : f.path,
            on: { click: () => ctx.openDiff({ file: f.path, source: 'commit', hash: d.hash, preview: true }) },
          }, h('span', { class: `st st-${f.status}`, text: f.status }), h('span', { class: 'nm', text: f.path })))));
    }

    function commitMenu(e, c) {
      select(c.hash);
      const current = refsData && refsData.current;
      contextMenu(e, [
        { label: 'Compare with HEAD', icon: 'diff', action: () => ctx.openCompare(c) },
        '-',
        { label: 'Copy hash', icon: 'list', action: () => navigator.clipboard.writeText(c.hash).catch(() => {}) },
        { label: 'New branch here…', icon: 'branch', action: () => newBranch(c.hash) },
        { label: 'New tag here…', icon: 'tag', action: () => newTag(c.hash) },
        { label: 'Checkout this commit (detached)…', icon: 'check', action: () => checkoutDetached(c) },
        '-',
        { label: `Cherry-pick into ${current || 'HEAD'}`, icon: 'commit', action: () => seq('cherryPick', c, 'Cherry-picking…') },
        { label: 'Revert commit', icon: 'undo', action: () => revertCommit(c) },
        { label: `Reset ${current || 'HEAD'} to here…`, icon: 'warn', danger: true, action: () => resetTo(c) },
      ]);
    }

    // ---- actions ----
    async function after(r, label) {
      if (r && r.ok === false && r.conflicts) {
        toast(`${label} stopped on ${r.conflicts} conflict(s). Opening the merge tool.`, 'err');
        App.bus.emit('repo:changed');
        ctx.openConflicts();
        return;
      }
      App.bus.emit('repo:changed');
    }
    async function checkout(name) {
      const r = await run(`Checking out ${name}…`, () => api('checkout', { repo, branch: name }), { okMsg: `Checked out ${name}.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function checkoutDetached(c) {
      const ok = await confirmDestructive({
        title: 'Check out a single commit?',
        message: 'You will be in "detached HEAD" state. New commits are not on any branch until you create one.',
        affects: [`${c.shortHash}  ${c.subject}`], reversible: 'Check out a branch again to leave this state.', okLabel: 'Checkout',
      });
      if (ok) checkout(c.hash);
    }
    async function checkoutRemote(b) {
      const v = await form({ title: `Checkout ${b.name}`, fields: [{ key: 'name', label: 'Local branch', value: b.branch }], ok: 'Checkout' });
      if (!v || !v.name.trim()) return;
      const r = await run('Checking out…', () => api('checkoutRemote', { repo, remoteBranch: b.name, localName: v.name.trim() }), { okMsg: `Now on ${v.name.trim()}.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function newBranch(from) {
      const v = await form({
        title: from ? `New branch from ${String(from).length === 40 ? from.slice(0, 7) : from}` : 'New branch',
        fields: [{ key: 'name', label: 'Name', placeholder: 'feature/…' }, { key: 'checkout', label: 'Checkout', type: 'checkbox', value: true, hint: 'Switch to the new branch' }],
        ok: 'Create',
      });
      if (!v || !v.name.trim()) return;
      const r = await run('Creating branch…', () => api('createBranch', { repo, name: v.name.trim(), from, checkout: v.checkout }), { okMsg: `Branch ${v.name.trim()} created.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function renameBranch(name) {
      const v = await form({ title: `Rename ${name}`, fields: [{ key: 'to', label: 'New name', value: name }], ok: 'Rename' });
      if (!v || !v.to.trim() || v.to.trim() === name) return;
      const r = await run('Renaming…', () => api('renameBranch', { repo, from: name, to: v.to.trim() }), { okMsg: 'Branch renamed.' });
      if (r === undefined) return;
      if (selRef && selRef.kind === 'local' && selRef.name === name) selRef.name = v.to.trim();
      App.bus.emit('repo:changed');
    }
    async function deleteBranch(b) {
      const unmerged = b.ahead > 0 || !b.upstream;
      const ok = await confirmDestructive({
        title: `Delete branch ${b.name}?`,
        message: unmerged ? 'This branch may have commits that exist nowhere else. They become unreachable.' : 'The local branch is removed. Its upstream is not touched.',
        affects: [`${b.name}  ${b.hash}`], reversible: `Recreate it with: git branch ${b.name} ${b.hash}`, okLabel: 'Delete',
      });
      if (!ok) return;
      let r = await api('deleteBranch', { repo, name: b.name, force: false }).then(() => true).catch((e) => e);
      if (r instanceof Error) {
        if (!/not fully merged/i.test(r.message)) { toast(r.message, 'err'); return; }
        const force = await confirmDestructive({
          title: `${b.name} is not fully merged`, message: 'Delete it anyway? Its unmerged commits will only be reachable through the reflog.',
          affects: [b.name], reversible: `git branch ${b.name} ${b.hash}`, okLabel: 'Force delete',
        });
        if (!force) return;
        r = await run('Deleting…', () => api('deleteBranch', { repo, name: b.name, force: true }));
        if (r === undefined) return;
      }
      toast(`Deleted ${b.name}.`);
      App.bus.emit('repo:changed');
    }
    async function deleteRemote(b) {
      const ok = await confirmDestructive({
        title: `Delete ${b.branch} on ${b.remote}?`, message: 'The branch is deleted on the server for everyone.',
        affects: [b.name], reversible: false, okLabel: 'Delete on remote',
      });
      if (!ok) return;
      const r = await run('Deleting remote branch…', () => api('deleteRemoteBranch', { repo, remote: b.remote, branch: b.branch }), { okMsg: 'Remote branch deleted.' });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function mergeRef(name) {
      const current = refsData.current;
      const v = await form({
        title: `Merge ${name} into ${current}`,
        fields: [{ key: 'noFf', label: 'Merge commit', type: 'checkbox', value: false, hint: 'Always create a merge commit (--no-ff)' },
          { key: 'squash', label: 'Squash', type: 'checkbox', value: false, hint: 'Squash into one change, commit yourself' }],
        ok: 'Merge',
      });
      if (!v) return;
      const r = await run(`Merging ${name}…`, () => api('merge', { repo, ref: name, noFf: v.noFf, squash: v.squash }), { okMsg: (x) => (x && x.ok ? `Merged ${name}.` : null) });
      after(r, 'Merge');
    }
    async function rebaseOnto(name) {
      const ok = await confirmDestructive({
        title: `Rebase ${refsData.current} onto ${name}?`,
        message: 'Your commits are rewritten on top of the other branch. Already-pushed commits will need a force push.',
        affects: [refsData.current], reversible: 'git reflog keeps the old commits; "git rebase --abort" works while it is in progress.', okLabel: 'Rebase',
      });
      if (!ok) return;
      const r = await run('Rebasing…', () => api('rebase', { repo, onto: name }));
      after(r, 'Rebase');
    }
    async function setUpstream(b, upstream) {
      const r = await run('Updating tracked branch…', () => api('setUpstream', { repo, branch: b.name, upstream }),
        { okMsg: upstream ? `${b.name} now tracks ${upstream}.` : `${b.name} no longer tracks a branch.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function updateBranch(b) {
      const r = await run(`Updating ${b.name}…`, () => api('updateBranch', { repo, branch: b.name }), { okMsg: (x) => (x && x.ok ? `${b.name} is up to date with ${b.upstream}.` : null) });
      after(r, 'Update');
      return r;
    }
    async function checkoutUpdate(b) {
      const r = await run(`Checking out ${b.name}…`, () => api('checkout', { repo, branch: b.name }));
      if (r === undefined) return;
      App.bus.emit('repo:changed');
      await updateBranch(b);
    }
    async function confirmRebase(branch, onto) {
      return confirmDestructive({
        title: `Rebase ${branch} onto ${onto}?`,
        message: `${branch} is checked out and its commits are rewritten on top of ${onto}. Already-pushed commits will need a force push.`,
        affects: [branch], reversible: 'git reflog keeps the old commits; "git rebase --abort" works while it is in progress.', okLabel: 'Checkout and Rebase',
      });
    }
    async function checkoutRebase(name) {
      const onto = refsData.current;
      if (!(await confirmRebase(name, onto))) return;
      const r = await run('Rebasing…', () => api('rebase', { repo, onto, branch: name }), { okMsg: (x) => (x && x.ok ? `Rebased ${name} onto ${onto}.` : null) });
      after(r, 'Rebase');
    }
    async function checkoutRemoteRebase(b) {
      const onto = refsData.current;
      const v = await form({ title: `Checkout ${b.name} and rebase onto ${onto}`, fields: [{ key: 'name', label: 'Local branch', value: b.branch }], ok: 'Continue' });
      if (!v || !v.name.trim()) return;
      const local = v.name.trim();
      if (!(await confirmRebase(local, onto))) return;
      const c = await run('Checking out…', () => api('checkoutRemote', { repo, remoteBranch: b.name, localName: local }));
      if (c === undefined) return;
      const r = await run('Rebasing…', () => api('rebase', { repo, onto }), { okMsg: (x) => (x && x.ok ? `Rebased ${local} onto ${onto}.` : null) });
      after(r, 'Rebase');
    }
    async function pullInto(b) {
      const current = refsData.current;
      const mode = await modal({
        title: `Pull ${b.name} into ${current}`,
        body: [h('div', { class: 'mu sm', text: 'Fast-forward only fails if the branches have diverged. Rebase replays your commits on top of the remote branch.' })],
        buttons: [{ label: 'Cancel', value: null }, { label: 'Fast-forward only', value: 'ff' }, { label: 'Rebase', kind: 'pri', value: 'rebase' }],
      });
      if (!mode) return;
      const r = await run(`Pulling ${b.name}…`, () => api('pull', { repo, remote: b.remote, branch: b.branch, rebase: mode === 'rebase' }), { okMsg: (x) => (x && x.ok ? `Pulled ${b.name}.` : null) });
      after(r, 'Pull');
    }
    async function newWorktree(kind, b) {
      const slug = (kind === 'remote' ? b.branch : b.name).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'worktree';
      const base = repo.replace(/[\\/]+$/, '');
      const fields = [{ key: 'dir', label: 'Folder', value: `${base}-${slug}`, hint: 'Must be empty or not exist yet' }];
      if (kind === 'remote') fields.push({ key: 'newBranch', label: 'New branch', value: b.branch, hint: 'A local branch to create for the worktree' });
      else if (kind === 'tag') fields.push({ key: 'newBranch', label: 'New branch', placeholder: 'Leave empty for a detached checkout' });
      else if (b.current) fields.push({ key: 'newBranch', label: 'New branch', value: `${b.name}-wt`, hint: `${b.name} is checked out here, so the worktree needs its own branch` });
      else fields.push({ key: 'newBranch', label: 'New branch', placeholder: `Leave empty to check out ${b.name}` });
      const v = await form({ title: `New worktree from ${b.name}`, fields, ok: 'Create' });
      if (!v || !v.dir.trim()) return;
      const newBranch = (v.newBranch || '').trim() || null;
      if ((kind === 'remote' || b.current) && !newBranch) { toast('This worktree needs a new branch name.', 'err'); return; }
      const r = await run('Creating worktree…', () => api('addWorktree', { repo, dir: v.dir.trim(), ref: b.name, newBranch }), { okMsg: `Worktree created at ${v.dir.trim()}.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function seq(op, c, label) {
      const r = await run(label, () => api(op, { repo, hash: c.hash }), { okMsg: (x) => (x && x.ok ? 'Done.' : null) });
      after(r, label.replace('…', ''));
    }
    async function revertCommit(c) {
      const ok = await confirmDestructive({
        title: 'Revert this commit?', message: 'A new commit is created that undoes its changes.',
        affects: [`${c.shortHash}  ${c.subject}`], reversible: 'Revert the revert commit, or reset it away before pushing.', okLabel: 'Revert',
      });
      if (ok) seq('revert', c, 'Reverting…');
    }
    async function resetTo(c) {
      const current = refsData.current || 'HEAD';
      const mode = await modal({
        title: `Reset ${current} to ${c.shortHash}`,
        body: [h('div', { text: c.subject }), h('div', { class: 'mu sm', text: 'Soft keeps all changes staged. Mixed keeps them as unstaged changes. Hard throws away every local change.' })],
        buttons: [{ label: 'Cancel', value: null }, { label: 'Soft', value: 'soft' }, { label: 'Mixed', value: 'mixed' }, { label: 'Hard…', kind: 'dn', value: 'hard' }],
      });
      if (!mode) return;
      const ok = await confirmDestructive({
        title: `${mode[0].toUpperCase() + mode.slice(1)} reset ${current}?`,
        message: mode === 'hard' ? 'All uncommitted changes and every commit after this one are discarded from the branch.' : 'Commits after this one are removed from the branch; their changes stay in your working copy.',
        affects: [`${current} → ${c.shortHash}  ${c.subject}`],
        reversible: mode === 'hard' ? 'Commits can be found in git reflog; uncommitted changes cannot be recovered.' : 'git reflog has the old position.',
        okLabel: `Reset (${mode})`,
      });
      if (!ok) return;
      const r = await run('Resetting…', () => api('reset', { repo, hash: c.hash, mode }), { okMsg: 'Branch reset.' });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function newTag(target) {
      const v = await form({
        title: 'New tag', fields: [{ key: 'name', label: 'Name', placeholder: 'v1.0.0' }, { key: 'message', label: 'Message', placeholder: 'Leave empty for a lightweight tag' }], ok: 'Create',
      });
      if (!v || !v.name.trim()) return;
      const r = await run('Tagging…', () => api('createTag', { repo, name: v.name.trim(), target, message: v.message }), { okMsg: `Tagged ${v.name.trim()}.` });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function deleteTag(name) {
      const ok = await confirmDestructive({ title: `Delete tag ${name}?`, message: 'The local tag is removed. Tags already pushed stay on the remote.', affects: [name], reversible: 'Recreate it at the same commit.', okLabel: 'Delete' });
      if (!ok) return;
      const r = await run('Deleting tag…', () => api('deleteTag', { repo, name }), { okMsg: 'Tag deleted.' });
      if (r !== undefined) App.bus.emit('repo:changed');
    }
    async function pushTag(name) {
      const remotes = await api('remotes', { repo }).catch(() => []);
      if (!remotes.length) { toast('This repository has no remotes.', 'info'); return; }
      const v = await form({ title: `Push tag ${name}`, fields: [{ key: 'remote', label: 'Remote', type: 'select', value: remotes[0].name, options: remotes.map((r) => ({ value: r.name, label: r.name })) }], ok: 'Push' });
      if (!v) return;
      await run('Pushing tag…', () => api('pushTag', { repo, remote: v.remote, name }), { okMsg: 'Tag pushed.' });
    }

    refresh();
    return { el, refresh, setFile, title: 'Log' };
  }

  App.Log = { create };
})(window.App);
