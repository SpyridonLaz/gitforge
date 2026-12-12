'use strict';
// Shelf tool window: git stashes, shown the IntelliJ way (shelve / unshelve).
(function (App) {
  const { h, icon, api, run, toast, confirmDestructive, contextMenu, form } = App;

  async function shelveDialog(repo, files = [], hasUntracked = false) {
    const v = await form({
      title: files.length ? `Shelve ${files.length} file(s)` : 'Shelve all changes',
      note: files.length ? files.slice(0, 8).join(', ') + (files.length > 8 ? ', …' : '') : 'Every local change (staged and unstaged) is put on the shelf and the working tree is cleaned.',
      fields: [
        { key: 'message', label: 'Name', placeholder: 'What is on this shelf?' },
        { key: 'untracked', label: 'New files', type: 'checkbox', value: hasUntracked || !files.length, hint: 'Include untracked files' },
        { key: 'keepIndex', label: 'Keep staged', type: 'checkbox', value: false, hint: 'Leave staged changes in place too' },
      ],
      ok: 'Shelve',
    });
    if (!v) return false;
    const r = await run('Shelving…', () => api('stashSave', {
      repo, message: v.message, includeUntracked: v.untracked, keepIndex: v.keepIndex, files,
    }), { okMsg: 'Changes shelved.' });
    App.bus.emit('repo:changed');
    return r !== undefined;
  }

  function create(ctx) {
    const repo = ctx.repo;
    let stashes = [];
    const expanded = new Map(); // ref -> files[]
    let selRef = null;
    const list = h('div', { class: 'scroll' });
    const el = h('section', { class: 'pane' },
      h('div', { class: 'ph' }, icon('stash'), 'Shelf',
        h('div', { class: 'act' },
          h('button', { class: 'btn xs', title: 'Shelve all local changes', on: { click: () => shelveDialog(repo) } }, icon('plus'), 'Shelve'),
          h('button', { class: 'btn xs gh sq', title: 'Refresh', on: { click: refresh } }, icon('fetch')))),
      list);

    async function refresh() {
      try { stashes = await api('stashList', { repo }); } catch (err) { App.clear(list).appendChild(h('div', { class: 'empty erx', text: err.message })); return; }
      for (const k of [...expanded.keys()]) if (!stashes.some((s) => s.ref === k)) expanded.delete(k);
      // Stash refs renumber after drop/pop: refresh expanded file lists.
      await Promise.all([...expanded.keys()].map(async (ref) => expanded.set(ref, await api('stashFiles', { repo, ref }).catch(() => []))));
      paint();
      ctx.onShelfCount(stashes.length);
    }

    function paint() {
      App.clear(list);
      if (!stashes.length) { list.appendChild(h('div', { class: 'empty', text: 'Nothing on the shelf. Shelve changes to set them aside without committing.' })); return; }
      for (const s of stashes) {
        const isOpen = expanded.has(s.ref);
        const name = s.message.replace(/^(On|WIP on) [^:]+:\s*/, '');
        const branch = (s.message.match(/^(?:On|WIP on) ([^:]+):/) || [])[1] || '';
        list.appendChild(h('div', {
          class: `r ${selRef === s.ref ? 'sel' : ''}`, title: `${s.ref} · ${s.hash} · ${s.date}`,
          on: {
            click: async () => {
              selRef = s.ref;
              if (isOpen) expanded.delete(s.ref); else expanded.set(s.ref, await api('stashFiles', { repo, ref: s.ref }).catch(() => []));
              paint();
            },
            contextmenu: (e) => menu(e, s),
          },
        }, h('span', { class: 'tw' }, icon(isOpen ? 'down' : 'chev')), icon('stash'),
        h('span', { class: 'nm', text: name || s.ref }),
        h('span', { class: 'end' },
          branch ? h('span', { class: 'mu sm', text: branch }) : null,
          h('button', { class: 'btn xs', title: 'Apply and keep on shelf', on: { click: (e) => { e.stopPropagation(); unshelve(s, false); } } }, 'Unshelve'))));
        if (isOpen) {
          (expanded.get(s.ref) || []).forEach((f) => list.appendChild(h('div', {
            class: 'r', style: { paddingLeft: '42px' }, title: f.path,
            on: { click: () => ctx.openDiff({ file: f.path, source: 'stash', ref: s.ref, preview: true }) },
          }, h('span', { class: `st st-${f.status}`, text: f.status }), h('span', { class: 'nm', text: f.path }))));
        }
      }
    }

    function menu(e, s) {
      contextMenu(e, [
        { label: 'Unshelve (apply, keep on shelf)', icon: 'undo', action: () => unshelve(s, false) },
        { label: 'Unshelve and remove from shelf (pop)', icon: 'undo', action: () => unshelve(s, true) },
        { label: 'Unshelve into a new branch…', icon: 'branch', action: () => toBranch(s) },
        '-',
        { label: 'Delete from shelf…', icon: 'trash', danger: true, action: () => drop(s) },
      ]);
    }

    async function unshelve(s, pop) {
      if (pop) {
        const ok = await confirmDestructive({
          title: 'Unshelve and remove from shelf?',
          message: `The changes of "${s.message || s.ref}" are applied to your working tree, then the shelf entry is deleted. If applying stops on conflicts, the entry is kept.`,
          affects: [s.ref], reversible: 'Until git garbage-collects it, the dropped stash commit is still in "git fsck --unreachable".', okLabel: 'Unshelve and remove',
        });
        if (!ok) return;
      }
      const r = await run('Unshelving…', () => api('stashApply', { repo, ref: s.ref, pop }));
      if (r && r.ok === false && r.conflicts) toast(`Unshelve stopped on ${r.conflicts} conflict(s). Resolve them in the merge tool. The shelf entry was kept.`, 'err');
      else if (r) toast(pop ? 'Unshelved and removed from shelf.' : 'Unshelved. The entry stays on the shelf.');
      App.bus.emit('repo:changed');
    }

    async function toBranch(s) {
      const v = await form({ title: 'Unshelve into a new branch', fields: [{ key: 'name', label: 'Branch name', placeholder: 'feature/…' }], ok: 'Create' });
      if (!v || !v.name.trim()) return;
      const ok = await confirmDestructive({
        title: `Unshelve into ${v.name.trim()}?`,
        message: `A new branch ${v.name.trim()} is created where the shelf entry was made and checked out. The changes are applied there and the shelf entry is deleted.`,
        affects: [s.ref], reversible: 'Until git garbage-collects it, the dropped stash commit is still in "git fsck --unreachable".', okLabel: 'Unshelve into branch',
      });
      if (!ok) return;
      await run('Creating branch…', async () => {
        await api('createBranch', { repo, name: v.name.trim(), from: `${s.ref}^1` });
        await api('stashApply', { repo, ref: s.ref, pop: true });
      }, { okMsg: `Unshelved into ${v.name.trim()}.` });
      App.bus.emit('repo:changed');
    }

    async function drop(s) {
      const ok = await confirmDestructive({
        title: 'Delete this shelf entry?',
        message: `"${s.message}" will be removed from the shelf.`,
        affects: [`${s.ref}  ${s.hash}`],
        reversible: `It can still be recovered for a while with: git stash apply ${s.hash}`,
        okLabel: 'Delete',
      });
      if (!ok) return;
      await run('Deleting…', () => api('stashDrop', { repo, ref: s.ref }), { okMsg: 'Shelf entry deleted.' });
      App.bus.emit('repo:changed');
    }

    refresh();
    return { el, refresh };
  }

  App.Shelf = { create, shelveDialog };
})(window.App);
