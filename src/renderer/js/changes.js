'use strict';
// Commit tool window: conflicts, staged and unstaged changes (code and
// .agentic side by side), and the commit box.
(function (App) {
  const { h, icon, api, run, toast, confirmDestructive, contextMenu, store } = App;

  function create(ctx) {
    const repo = ctx.repo;
    let status = null;
    let sel = new Set(); // keys "staged:path" | "unstaged:path" | "conflict:path"
    let lastClicked = null;
    const collapsed = store.get('collapsedGroups', {});

    const list = h('div', { class: 'scroll' });
    const msg = h('textarea', { class: 'in', placeholder: 'Commit message', spellcheck: 'true' });
    msg.value = store.get(`draft:${repo}`, '');
    msg.addEventListener('input', () => store.set(`draft:${repo}`, msg.value));
    msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); doCommit(false); } });
    const amend = h('input', { type: 'checkbox' });
    const signoff = h('input', { type: 'checkbox' });
    const accountChip = h('span', { class: 'chip', title: 'Account used for this repository' });
    const commitBtn = h('button', { class: 'btn pri', on: { click: () => doCommit(false) } }, 'Commit');
    const commitPushBtn = h('button', { class: 'btn', on: { click: () => doCommit(true) } }, 'Commit and Push…');
    amend.addEventListener('change', async () => {
      if (amend.checked && !msg.value.trim()) msg.value = await api('lastCommitMessage', { repo }).catch(() => '');
      commitBtn.textContent = amend.checked ? 'Amend' : 'Commit';
    });

    const el = h('section', { class: 'pane' },
      h('div', { class: 'ph' }, icon('commit'), 'Commit',
        h('div', { class: 'act' },
          h('button', { class: 'btn xs gh sq', title: 'Refresh (F5)', on: { click: refresh } }, icon('fetch')),
          h('button', { class: 'btn xs gh sq', title: 'Stage all', on: { click: stageAll } }, icon('plus')),
          h('button', { class: 'btn xs gh sq', title: 'Shelve selected changes', on: { click: shelveSelected } }, icon('stash')),
          h('button', { class: 'btn xs gh sq', title: 'Rollback (discard) selected changes', on: { click: discardSelected } }, icon('undo')))),
      list,
      h('div', { class: 'commit-box' },
        msg,
        h('div', { class: 'row', style: { gap: '12px' } },
          h('label', { class: 'check sm' }, amend, 'Amend'),
          h('label', { class: 'check sm' }, signoff, 'Sign-off'),
          h('span', { class: 'spacer' }), accountChip),
        h('div', { class: 'row' }, commitBtn, commitPushBtn)));

    function key(kind, p) { return `${kind}:${p}`; }

    async function refresh() {
      try { status = await api('status', { repo }); } catch (err) { App.clear(list).appendChild(h('div', { class: 'empty erx', text: err.message })); return; }
      const valid = new Set([...status.staged.map((c) => key('staged', c.path)), ...status.unstaged.map((c) => key('unstaged', c.path)), ...status.conflicted.map((c) => key('conflict', c.path))]);
      sel = new Set([...sel].filter((k) => valid.has(k)));
      paint();
      ctx.onStatus(status);
      api('accounts:forRepo', { repo }).then(async (a) => {
        const accs = await api('accounts:list').catch(() => []);
        const acc = accs.find((x) => x.id === a.id);
        accountChip.textContent = acc ? `${acc.label} · ${acc.host}` : (a.email ? a.email : 'global identity');
        accountChip.className = `chip ${acc ? 'ac' : ''}`;
      }).catch(() => {});
    }

    function paint() {
      App.clear(list);
      if (!status) return;
      const { staged, unstaged, conflicted } = status;
      if (!staged.length && !unstaged.length && !conflicted.length) {
        list.appendChild(h('div', { class: 'empty', text: 'No local changes.' }));
      }
      if (conflicted.length) group('conflict', 'Merge conflicts', conflicted, 'erx');
      group('staged', 'Staged', staged);
      group('unstaged', 'Changes', unstaged);
      commitBtn.disabled = !staged.length && !amend.checked;
    }

    function group(kind, title, items, cls) {
      if (!items.length && kind === 'conflict') return;
      const gk = `${kind}`;
      const isCol = !!collapsed[gk];
      const allChecked = items.length && kind !== 'conflict';
      list.appendChild(h('div', { class: 'grp', on: { click: () => { collapsed[gk] = !isCol; store.set('collapsedGroups', collapsed); paint(); } } },
        h('span', { class: 'tw' }, icon(isCol ? 'chev' : 'down')),
        h('span', { class: cls || '', text: `${title} · ${items.length}` }),
        h('span', { class: 'end' },
          kind === 'staged' && items.length ? h('button', { class: 'btn xs gh', text: 'Unstage all', on: { click: (e) => { e.stopPropagation(); bulk('unstage', items.map((c) => c.path)); } } }) : null,
          kind === 'unstaged' && allChecked ? h('button', { class: 'btn xs gh', text: 'Stage all', on: { click: (e) => { e.stopPropagation(); stageAll(); } } }) : null)));
      if (isCol) return;
      for (const section of ['code', 'agentic']) {
        const part = items.filter((c) => c.section === section);
        if (!part.length) continue;
        list.appendChild(h('div', { class: 'r mu sm', style: { height: '20px', paddingLeft: '20px' } },
          section === 'agentic' ? h('span', { class: 'chip ac', text: '.agentic' }) : h('span', { class: 'chip', text: 'code' }),
          h('span', { text: String(part.length) })));
        part.forEach((c) => list.appendChild(row(kind, c)));
      }
    }

    function row(kind, c) {
      const k = key(kind, c.path);
      const letter = kind === 'conflict' ? 'U' : kind === 'staged' ? c.x : (c.untracked ? '?' : c.y);
      const name = c.path.split('/').pop();
      const dir = c.path.slice(0, c.path.length - name.length).replace(/\/$/, '');
      const cb = kind === 'conflict' ? null : h('input', {
        type: 'checkbox', checked: kind === 'staged', title: kind === 'staged' ? 'Unstage' : 'Stage',
        on: { click: (e) => { e.stopPropagation(); bulk(kind === 'staged' ? 'unstage' : 'stage', [c.path]); } },
      });
      return h('div', {
        class: `r ${sel.has(k) ? 'sel' : ''}`, style: { paddingLeft: '22px' }, title: c.orig ? `${c.orig} → ${c.path}` : c.path,
        on: {
          click: (e) => select(k, e),
          dblclick: () => open(kind, c),
          contextmenu: (e) => { if (!sel.has(k)) { sel = new Set([k]); paint(); } menu(e, kind, c); },
        },
      }, cb, h('span', { class: `st st-${letter}`, text: letter }), h('span', { class: 'nm', text: name }),
      dir ? h('span', { class: 'mu sm ell', text: dir }) : null,
      kind === 'conflict' ? h('span', { class: 'end' }, h('button', { class: 'btn xs', text: 'Resolve', on: { click: (e) => { e.stopPropagation(); ctx.openMerge(c.path); } } })) : null);
    }

    function orderedKeys() {
      if (!status) return [];
      const ks = [];
      const push = (kind, items) => ['code', 'agentic'].forEach((s) => items.filter((c) => c.section === s).forEach((c) => ks.push(key(kind, c.path))));
      push('conflict', status.conflicted); push('staged', status.staged); push('unstaged', status.unstaged);
      return ks;
    }

    function select(k, e) {
      if (e.shiftKey && lastClicked) {
        const ks = orderedKeys();
        const a = ks.indexOf(lastClicked), b = ks.indexOf(k);
        if (a >= 0 && b >= 0) { sel = new Set(ks.slice(Math.min(a, b), Math.max(a, b) + 1)); paint(); return; }
      }
      if (e.ctrlKey) { if (sel.has(k)) sel.delete(k); else sel.add(k); } else sel = new Set([k]);
      lastClicked = k;
      paint();
      if (!e.ctrlKey && !e.shiftKey) {
        const [kind, ...rest] = k.split(':');
        const p = rest.join(':');
        const c = findChange(kind, p);
        if (c) open(kind, c, true);
      }
    }

    function findChange(kind, p) {
      const src = kind === 'staged' ? status.staged : kind === 'conflict' ? status.conflicted : status.unstaged;
      return src.find((c) => c.path === p);
    }

    function open(kind, c, preview) {
      if (kind === 'conflict') { ctx.openMerge(c.path); return; }
      const source = kind === 'staged' ? 'staged' : c.untracked ? 'untracked' : 'working';
      ctx.openDiff({ file: c.path, source, preview });
    }

    function selected() {
      return [...sel].map((k) => { const [kind, ...rest] = k.split(':'); const p = rest.join(':'); return { kind, path: p, change: findChange(kind, p) }; }).filter((x) => x.change);
    }

    function menu(e, kind, c) {
      const items = selected();
      const paths = [...new Set(items.map((x) => x.path))];
      contextMenu(e, [
        { label: 'Show diff', icon: 'diff', action: () => open(kind, c) },
        { label: 'Open file', icon: 'eye', action: () => ctx.openFile(c.path) },
        { label: 'Show history', icon: 'clock', action: () => App.bus.emit('log:file', c.path) },
        '-',
        kind === 'conflict' ? { label: 'Resolve in merge tool', icon: 'merge', action: () => ctx.openMerge(c.path) } : null,
        kind === 'unstaged' ? { label: paths.length > 1 ? `Stage ${paths.length} files` : 'Stage', icon: 'plus', action: () => bulk('stage', paths) } : null,
        kind === 'staged' ? { label: paths.length > 1 ? `Unstage ${paths.length} files` : 'Unstage', icon: 'undo', action: () => bulk('unstage', paths) } : null,
        kind !== 'conflict' ? { label: 'Shelve…', icon: 'stash', action: shelveSelected } : null,
        '-',
        kind !== 'conflict' ? { label: 'Rollback (discard)…', icon: 'trash', danger: true, action: discardSelected } : null,
      ]);
    }

    async function bulk(op, files) {
      if (!files.length) return;
      await run(op === 'stage' ? 'Staging…' : 'Unstaging…', () => api(op, { repo, files }));
      App.bus.emit('repo:changed');
    }

    async function stageAll() {
      if (!status) return;
      await bulk('stage', status.unstaged.map((c) => c.path));
    }

    async function discardSelected() {
      const items = selected().filter((x) => x.kind !== 'conflict');
      if (!items.length) { toast('Select changes in the list first.', 'info'); return; }
      // A newly added (staged "A") file becomes untracked once unstaged, so
      // rolling it back means deleting it, like an untracked file.
      const isNew = (x) => x.change.untracked || (x.kind === 'staged' && x.change.x === 'A');
      const untracked = [...new Set(items.filter(isNew).map((x) => x.path))];
      const tracked = [...new Set(items.filter((x) => !isNew(x)).map((x) => x.path))].filter((p) => !untracked.includes(p));
      const ok = await confirmDestructive({
        title: `Rollback ${tracked.length + untracked.length} file(s)?`,
        message: 'Local changes in these files will be thrown away. New (untracked) files will be deleted. Staged changes are unstaged first.',
        affects: [...tracked.map((p) => `revert  ${p}`), ...untracked.map((p) => `delete  ${p}`)],
        reversible: false, okLabel: 'Rollback',
      });
      if (!ok) return;
      await run('Rolling back…', async () => {
        const stagedPaths = items.filter((x) => x.kind === 'staged').map((x) => x.path);
        if (stagedPaths.length) await api('unstage', { repo, files: stagedPaths });
        await api('discard', { repo, files: tracked, untracked });
      }, { okMsg: 'Changes rolled back.' });
      App.bus.emit('repo:changed');
    }

    async function shelveSelected() {
      const items = selected().filter((x) => x.kind !== 'conflict');
      const files = [...new Set(items.map((x) => x.path))];
      await App.Shelf.shelveDialog(repo, files, items.some((x) => x.change.untracked));
    }

    async function doCommit(andPush) {
      const message = msg.value;
      if (!message.trim()) { toast('Write a commit message first.', 'info'); msg.focus(); return; }
      if (status && status.conflicted.length) { toast('Resolve the merge conflicts first.', 'err'); return; }
      if (amend.checked) {
        const ok = await confirmDestructive({
          title: 'Amend the last commit?',
          message: 'The last commit will be replaced. If it was already pushed, the remote history will differ and pushing needs force.',
          reversible: 'The old commit stays reachable through git reflog.', okLabel: 'Amend',
        });
        if (!ok) return;
      }
      const r = await run(amend.checked ? 'Amending…' : 'Committing…',
        () => api('commit', { repo, message, amend: amend.checked, signoff: signoff.checked }), { okMsg: 'Committed.' });
      if (r === undefined) return;
      msg.value = ''; store.set(`draft:${repo}`, '');
      amend.checked = false; commitBtn.textContent = 'Commit';
      App.bus.emit('repo:changed');
      if (andPush) App.Repo.pushDialog(repo);
    }

    refresh();
    return { el, refresh, selected };
  }

  App.Changes = { create };
})(window.App);
