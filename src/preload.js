'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Explicit allowlist of invoke channels the renderer may use. No Node, no fs.
const CHANNELS = new Set([
  'workspace', 'projects',
  'status', 'diff', 'fileDiff', 'applyHunk', 'stage', 'unstage', 'discard', 'commit', 'lastCommitMessage',
  'trackedFiles', 'addToGitignore',
  'cleanPreview', 'clean', 'listFiles', 'readFile', 'showFile', 'blame',
  'editor:read', 'editor:save',
  'graph', 'commitDetails', 'commitDiff', 'compareFiles', 'compareDiff', 'cherryPick', 'revert', 'reset',
  'refs', 'checkout', 'checkoutRemote', 'createBranch', 'deleteBranch', 'deleteRemoteBranch', 'renameBranch',
  'merge', 'rebase', 'setUpstream', 'updateBranch', 'addWorktree', 'createTag', 'deleteTag', 'pushTag',
  'stashList', 'stashSave', 'stashApply', 'stashDrop', 'stashFiles', 'stashDiff',
  'conflictState', 'sequencer', 'mergeData', 'resolveFile', 'checkoutSide',
  'remotes', 'addRemote', 'removeRemote', 'renameRemote', 'setRemoteUrl',
  'init', 'fetch', 'pull', 'push', 'clone',
  'accounts:providers', 'accounts:list', 'accounts:save', 'accounts:remove', 'accounts:buildUrl',
  'accounts:forRepo', 'accounts:apply', 'accounts:pickKey',
  'term:info', 'term:create', 'term:kill',
  'kickoff', 'reveal', 'openExternal',
]);

contextBridge.exposeInMainWorld('agm', {
  // call('status', { repo }) -> { ok, data } | { ok: false, error }
  call: (channel, payload) => {
    if (!CHANNELS.has(channel)) return Promise.resolve({ ok: false, error: `Unknown channel ${channel}` });
    return ipcRenderer.invoke(channel, payload);
  },
  // Title bar buttons follow the theme: { color: '#rrggbb', symbolColor: '#rrggbb' }.
  setTitleBar: (colors) => ipcRenderer.send('window:titlebar', colors),
  // Quit waits for the editor: main asks for a flush, the renderer answers with quit().
  editor: {
    setDirty: (dirty) => ipcRenderer.send('editor:dirty', !!dirty),
    onFlush: (fn) => ipcRenderer.on('editor:flush', () => fn()),
    quit: () => ipcRenderer.send('editor:quit'),
  },
  term: {
    write: (id, data) => ipcRenderer.send('term:write', { id, data }),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', { id, cols, rows }),
    onData: (fn) => {
      const h = (_e, msg) => fn(msg);
      ipcRenderer.on('term:data', h);
      return () => ipcRenderer.removeListener('term:data', h);
    },
    onExit: (fn) => {
      const h = (_e, msg) => fn(msg);
      ipcRenderer.on('term:exit', h);
      return () => ipcRenderer.removeListener('term:exit', h);
    },
  },
});
