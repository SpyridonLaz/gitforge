'use strict';
// Git actions shared by the Commit window and the Project files tree:
// Rollback changes and Add to .gitignore.
(function (App) {
  const { api, run, toast, confirmDestructive } = App;

  // items: [{ kind: 'staged' | 'unstaged', path, change }] (change = status entry)
  async function rollback(repo, items) {
    items = items.filter((x) => x.kind !== 'conflict' && x.change);
    if (!items.length) { toast('Select changes in the list first.', 'info'); return false; }
    if (items.some((x) => x.change.nestedRepo)) {
      toast('A folder that holds its own repository is never rolled back (deleted) from here.', 'err');
      return false;
    }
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
    if (!ok) return false;
    const r = await run('Rolling back…', async () => {
      const stagedPaths = [...new Set(items.filter((x) => x.kind === 'staged').map((x) => x.path))];
      if (stagedPaths.length) await api('unstage', { repo, files: stagedPaths });
      await api('discard', { repo, files: tracked, untracked });
      return true;
    }, { okMsg: 'Changes rolled back.' });
    App.bus.emit('repo:changed');
    return r !== undefined;
  }

  // Add files or folders to the repo's .gitignore. Files git already tracks are
  // also untracked (kept on disk), after a confirmation.
  async function ignore(repo, paths) {
    paths = [...new Set(paths)].filter(Boolean);
    if (!paths.length) return false;
    let tracked;
    try { tracked = await api('trackedFiles', { repo, files: paths }); } catch (e) { toast(e.message, 'err'); return false; }
    if (tracked.length) {
      const ok = await confirmDestructive({
        title: `Ignore and stop tracking ${tracked.length} file(s)?`,
        message: 'These files are in git. They will be added to .gitignore and removed from the repository (git rm --cached) in the next commit. The files stay on disk.',
        affects: tracked.map((p) => `untrack  ${p}`),
        reversible: 'Remove the line from .gitignore and stage the files again.', okLabel: 'Ignore and untrack',
      });
      if (!ok) return false;
    }
    const r = await run('Updating .gitignore…', () => api('addToGitignore', { repo, files: paths, untrack: tracked.length > 0 }));
    if (r) {
      toast(r.added.length ? `Added to .gitignore: ${r.added.join(', ')}` : 'Already in .gitignore.', r.added.length ? 'ok' : 'info');
    }
    App.bus.emit('repo:changed');
    return r !== undefined;
  }

  App.GitOps = { rollback, ignore };
})(window.App);
