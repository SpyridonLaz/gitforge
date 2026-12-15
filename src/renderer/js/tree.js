'use strict';
// Project tool window: the repository's file tree (tracked + untracked,
// ignored files hidden), with change markers.
(function (App) {
  const { h, icon, api, contextMenu, store } = App;

  function buildTree(files) {
    const root = { name: '', path: '', dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.split('/');
      let node = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts.slice(0, i + 1).join('/');
        if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { name: parts[i], path: p, dirs: new Map(), files: [] });
        node = node.dirs.get(parts[i]);
      }
      node.files.push({ name: parts[parts.length - 1], path: f });
    }
    return root;
  }

  function create(ctx) {
    const repo = ctx.repo;
    let files = [];
    let marks = new Map(); // path -> letter
    let status = null;
    const open = new Set(store.get(`treeOpen:${repo}`, ['.agentic']));
    let filter = '';
    let selPath = null;

    const search = h('input', { class: 'in', placeholder: 'Filter files', spellcheck: 'false', style: { height: '24px', width: '100%' } });
    search.addEventListener('input', () => { filter = search.value.trim().toLowerCase(); paint(); });
    const list = h('div', { class: 'scroll' });
    const el = h('section', { class: 'pane' },
      h('div', { class: 'ph' }, icon('tree'), 'Project',
        h('div', { class: 'act' },
          h('button', { class: 'btn xs gh', title: 'Collapse all', on: { click: () => { open.clear(); save(); paint(); } } }, icon('up')),
          h('button', { class: 'btn xs gh sq', title: 'Refresh', on: { click: refresh } }, icon('fetch')))),
      h('div', { style: { padding: '6px 8px', flex: 'none' } }, search),
      list);

    function save() { store.set(`treeOpen:${repo}`, [...open].slice(0, 500)); }

    async function refresh() {
      try { files = await api('listFiles', { repo }); } catch (err) { App.clear(list).appendChild(h('div', { class: 'empty erx', text: err.message })); return; }
      paint();
    }

    function setStatus(st) {
      status = st;
      marks = new Map();
      st.unstaged.forEach((c) => marks.set(c.path, c.untracked ? '?' : c.y));
      st.staged.forEach((c) => { if (!marks.has(c.path)) marks.set(c.path, c.x); });
      st.conflicted.forEach((c) => marks.set(c.path, 'U'));
      paint();
    }

    function dirMark(node) {
      for (const f of node.files) if (marks.has(f.path)) return true;
      for (const d of node.dirs.values()) if (dirMark(d)) return true;
      return false;
    }

    function paint() {
      App.clear(list);
      const shown = filter ? files.filter((f) => f.toLowerCase().includes(filter)) : files;
      const tree = buildTree(shown);
      const walk = (node, depth) => {
        const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
        for (const d of dirs) {
          const isOpen = filter ? true : open.has(d.path);
          const changed = dirMark(d);
          // git lists an untracked folder holding its own repository as "dir/".
          const innerRepo = d.files.some((f) => f.name === '');
          list.appendChild(h('div', {
            class: 'r', style: { paddingLeft: `${8 + depth * 14}px` }, title: innerRepo ? `${d.path}: separate repository` : d.path,
            on: {
              click: () => { if (open.has(d.path)) open.delete(d.path); else open.add(d.path); save(); paint(); },
              contextmenu: (e) => contextMenu(e, [
                { label: 'Add to .gitignore', icon: 'x', action: () => App.GitOps.ignore(repo, [`${d.path}/`]) },
                { label: 'Copy path', icon: 'list', action: () => navigator.clipboard.writeText(d.path).catch(() => {}) },
              ]),
            },
          }, h('span', { class: 'tw' }, icon(isOpen ? 'down' : 'chev')), icon('folder'),
          h('span', { class: `nm ${changed ? 'wax' : ''}`, text: d.name }),
          d.name === '.agentic' ? h('span', { class: 'chip ac', text: 'agentic' }) : null,
          innerRepo ? h('span', { class: 'chip', text: 'repo' }) : null));
          if (isOpen) walk(d, depth + 1);
        }
        const fs = node.files.filter((f) => f.name !== '').sort((a, b) => a.name.localeCompare(b.name));
        for (const f of fs) {
          const m = marks.get(f.path);
          list.appendChild(h('div', {
            class: `r ${selPath === f.path ? 'sel' : ''}`, style: { paddingLeft: `${22 + depth * 14}px` }, title: f.path,
            on: {
              click: () => { selPath = f.path; paint(); ctx.openFile(f.path, true); },
              dblclick: () => ctx.openFile(f.path, false),
              contextmenu: (e) => contextMenu(e, [
                { label: 'Open', icon: 'eye', action: () => ctx.openFile(f.path) },
                m ? { label: 'Show differences', icon: 'diff', action: () => openFile(f.path, m, false) } : null,
                { label: 'Show history', icon: 'clock', action: () => App.bus.emit('log:file', f.path) },
                { label: 'Annotate (blame)', icon: 'list', action: () => ctx.openBlame(f.path) },
                { label: 'Copy path', icon: 'list', action: () => navigator.clipboard.writeText(f.path).catch(() => {}) },
                '-',
                { label: 'Add to .gitignore', icon: 'x', action: () => App.GitOps.ignore(repo, [f.path]) },
                m && m !== 'U' ? { label: 'Rollback changes…', icon: 'trash', danger: true, action: () => App.GitOps.rollback(repo, changesFor(f.path)) } : null,
              ]),
            },
          }, h('span', { class: `st st-${m || ''}`, text: m || '' }),
          h('span', { class: `nm ${m === '?' || m === 'A' ? 'okx' : m === 'U' || m === 'D' ? 'erx' : m ? 'wax' : ''}`, text: f.name })));
        }
      };
      walk(tree, 0);
      if (!shown.length) list.appendChild(h('div', { class: 'empty', text: filter ? 'No files match.' : 'No files.' }));
    }

    // Status entries for one path, in the shape GitOps.rollback expects.
    function changesFor(p) {
      if (!status) return [];
      return [
        ...status.staged.filter((c) => c.path === p).map((c) => ({ kind: 'staged', path: p, change: c })),
        ...status.unstaged.filter((c) => c.path === p).map((c) => ({ kind: 'unstaged', path: p, change: c })),
      ];
    }

    function openFile(p, m, preview) {
      if (m === 'U') ctx.openMerge(p);
      else if (m === '?') ctx.openDiff({ file: p, source: 'untracked', preview });
      else if (m && m !== ' ') ctx.openDiff({ file: p, source: 'working', preview });
      else ctx.openFile(p, preview);
    }

    refresh();
    return { el, refresh, setStatus };
  }

  App.Tree = { create, buildTree };
})(window.App);
