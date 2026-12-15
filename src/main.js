'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const G = require('./git');
const Editor = require('./editor');
const { kickoff } = require('./kickoff');
const A = require('./accounts');
const { ConsoleManager } = require('./console');

const W = require('./workspace');
const T = require('./tray');
const TB = require('./titlebar');

// The workspace is the folder that holds all projects. Set once at startup
// (see resolveWorkspace in workspace.js); never changes while running.
let WORKSPACE = null;

// Guard: a repo path handed from the renderer must sit inside the workspace.
function assertInWorkspace(p) {
  if (typeof p !== 'string' || p === '') throw new Error('Repository path missing.');
  const abs = path.resolve(p);
  const rel = path.relative(WORKSPACE, abs);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('Path is outside the workspace.');
  }
  return abs;
}

let accounts = null;
const consoles = new ConsoleManager();

// ---- window, close-to-tray ----
let mainWin = null;
let tray = null;
let quitting = false; // the app is shutting down: closing the window must not ask or hide
let asking = false;   // the close prompt is open
let trayHintShown = false;

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const savedCloseChoice = () => T.normalizeChoice(W.readSetting(settingsFile(), 'closeBehavior'));
function saveCloseChoice(choice) {
  try { W.saveSetting(settingsFile(), 'closeBehavior', T.normalizeChoice(choice)); } catch { /* not fatal: we ask again */ }
}

function quitApp() {
  quitting = true;
  app.quit();
}

// Unsaved editor text: hold the quit, show the window and let the renderer save first.
// The renderer calls editor:quit once everything is on disk.
let editorDirty = false;
function holdQuitForEditor() {
  if (!editorDirty || !mainWin || mainWin.isDestroyed() || mainWin.webContents.isCrashed()) return false;
  quitting = false;
  showWindow();
  mainWin.webContents.send('editor:flush');
  return true;
}

function showWindow() {
  if (!mainWin || mainWin.isDestroyed()) { createWindow(); return; }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(T.menuTemplate(savedCloseChoice(), {
    open: showWindow,
    quit: quitApp,
    setChoice: (c) => { saveCloseChoice(c); refreshTrayMenu(); },
  })));
}

function ensureTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.setToolTip('GitForge');
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  refreshTrayMenu();
}

function hideToTray(win) {
  // No tray (icon failed to load, no tray on this desktop): minimize instead,
  // so the window can still be put away.
  try { ensureTray(); } catch { tray = null; win.minimize(); return; }
  win.hide();
  if (!trayHintShown && process.platform === 'win32') {
    trayHintShown = true;
    try { tray.displayBalloon({ title: 'GitForge is still running', content: 'Click the tray icon to open it. Right-click it to quit.', noSound: true }); } catch { /* balloons are optional */ }
  }
}

// Closing the window: stay in the tray, quit, or ask (with "Remember my choice").
function onClose(win, e) {
  const act = T.closeAction(savedCloseChoice(), quitting);
  if (act === 'quit') {
    if (holdQuitForEditor()) { e.preventDefault(); return; }
    if (!quitting) quitApp();
    return;
  } // quit the app (macOS too), not just the window
  e.preventDefault();
  if (act === 'tray') { hideToTray(win); return; }
  if (asking) return;
  asking = true;
  dialog.showMessageBox(win, T.PROMPT).then((r) => {
    const res = T.promptResult(r);
    if (res.remember) { saveCloseChoice(res.remember); refreshTrayMenu(); }
    if (res.action === 'tray') hideToTray(win);
    else if (res.action === 'quit') quitApp();
  }).catch(() => {}).finally(() => { asking = false; });
}

function createWindow() {
  const win = new BrowserWindow({
    icon: path.join(__dirname, 'assets', 'icon.png'),
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 620,
    backgroundColor: '#090a0d', // = --bg (dark) in styles.css, so the first frame matches the theme
    title: 'GitForge',
    // One bar: the app bar is the title bar; Windows draws only its buttons over it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...TB.DARK, height: TB.OVERLAY_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  // Never let the window navigate away or open new windows from content.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const wc = win.webContents;
  mainWin = win;
  win.on('close', (e) => onClose(win, e));
  // A dead or frozen page can't answer the flush request: don't let it block quitting.
  wc.on('render-process-gone', () => { if (mainWin === win) editorDirty = false; });
  win.on('unresponsive', () => { if (mainWin === win) editorDirty = false; });
  // Reloading the page (Ctrl+R) would drop editor text that is not saved yet.
  wc.on('before-input-event', (e, input) => {
    if (editorDirty && input.type === 'keyDown' && (input.control || input.meta) && input.key.toLowerCase() === 'r') e.preventDefault();
  });
  win.on('closed', () => { consoles.killAllFor(wc); if (mainWin === win) { mainWin = null; editorDirty = false; } });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---- IPC: every handler is a thin, validated wrapper over the git layer ----
function wrap(fn) {
  return async (e, payload = {}) => {
    try {
      const data = await fn(payload || {}, e);
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.message || err).trim() };
    }
  };
}

const handle = (ch, fn) => ipcMain.handle(ch, wrap(fn));
const R = (p) => assertInWorkspace(p.repo);

function registerIpc() {
  handle('workspace', async () => ({ root: WORKSPACE }));
  handle('projects', async () => G.listProjects(WORKSPACE));

  // Working tree
  handle('status', (p) => G.status(R(p)));
  handle('diff', (p) => G.diff(R(p), p.file, { staged: !!p.staged, untracked: !!p.untracked }));
  handle('fileDiff', (p) => G.fileDiff(R(p), p.file, { staged: !!p.staged, context: p.context }));
  handle('applyHunk', (p) => G.applyHunk(R(p), p.file, p.index, p.mode, { expect: p.expect }));
  handle('stage', (p) => G.stage(R(p), arr(p.files)));
  handle('unstage', (p) => G.unstage(R(p), arr(p.files)));
  handle('discard', (p) => G.discard(R(p), arr(p.files), arr(p.untracked)));
  handle('commit', (p) => G.commit(R(p), p.message, { amend: !!p.amend, signoff: !!p.signoff, only: p.only || null }));
  handle('trackedFiles', (p) => G.trackedFiles(R(p), arr(p.files)));
  handle('addToGitignore', (p) => G.addToGitignore(R(p), arr(p.files), { untrack: !!p.untrack }));
  handle('lastCommitMessage', (p) => G.lastCommitMessage(R(p)));
  handle('cleanPreview', (p) => G.cleanPreview(R(p)));
  handle('clean', (p) => G.clean(R(p)));
  handle('listFiles', (p) => G.listFiles(R(p)));
  handle('readFile', (p) => G.readWorkingFile(R(p), p.file));
  handle('editor:read', p => Editor.read(WORKSPACE, R(p), p.file));
  handle('editor:save', p => Editor.save(WORKSPACE, R(p), p));
  handle('showFile', (p) => G.showFile(R(p), p.rev, p.file));
  handle('blame', (p) => G.blame(R(p), p.file));

  // History
  handle('graph', (p) => G.graph(R(p), { limit: p.limit, all: p.all !== false, file: p.file || null }));
  handle('commitDetails', (p) => G.commitDetails(R(p), p.hash));
  handle('commitDiff', (p) => G.commitDiff(R(p), p.hash, p.file));
  handle('compareFiles', (p) => G.compareFiles(R(p), p.rev, p.against === null ? null : p.against || 'HEAD'));
  handle('compareDiff', (p) => G.compareDiff(R(p), p.rev, p.against === null ? null : p.against || 'HEAD', p.file, p.orig || null));
  handle('cherryPick', (p) => G.cherryPick(R(p), p.hash));
  handle('revert', (p) => G.revert(R(p), p.hash));
  handle('reset', (p) => G.reset(R(p), p.hash, p.mode));

  // Branches and tags
  handle('refs', (p) => G.refs(R(p)));
  handle('checkout', (p) => G.checkout(R(p), p.branch));
  handle('checkoutRemote', (p) => G.checkoutRemote(R(p), p.remoteBranch, p.localName));
  handle('createBranch', (p) => G.createBranch(R(p), p.name, { from: p.from || null, checkout: p.checkout !== false }));
  handle('deleteBranch', (p) => G.deleteBranch(R(p), p.name, { force: !!p.force }));
  handle('deleteRemoteBranch', (p) => G.deleteRemoteBranch(R(p), p.remote, p.branch));
  handle('renameBranch', (p) => G.renameBranch(R(p), p.from, p.to));
  handle('merge', (p) => G.merge(R(p), p.ref, { noFf: !!p.noFf, squash: !!p.squash }));
  handle('rebase', (p) => G.rebase(R(p), p.onto, p.branch || null));
  handle('setUpstream', (p) => G.setUpstream(R(p), p.branch, p.upstream || null));
  handle('updateBranch', (p) => G.updateBranch(R(p), p.branch));
  handle('addWorktree', (p) => G.addWorktree(R(p), assertInWorkspace(p.dir), p.ref, { newBranch: p.newBranch || null }));
  handle('createTag', (p) => G.createTag(R(p), p.name, { target: p.target || null, message: p.message || '' }));
  handle('deleteTag', (p) => G.deleteTag(R(p), p.name));
  handle('pushTag', (p) => G.pushTag(R(p), p.remote, p.name));

  // Shelf (stash)
  handle('stashList', (p) => G.stashList(R(p)));
  handle('stashSave', (p) => G.stashSave(R(p), {
    message: p.message || '', includeUntracked: !!p.includeUntracked, files: arr(p.files), keepIndex: !!p.keepIndex,
  }));
  handle('stashApply', (p) => G.stashApply(R(p), p.ref, { pop: !!p.pop, index: !!p.index }));
  handle('stashDrop', (p) => G.stashDrop(R(p), p.ref));
  handle('stashFiles', (p) => G.stashFiles(R(p), p.ref));
  handle('stashDiff', (p) => G.stashDiff(R(p), p.ref, p.file));

  // Conflicts
  handle('conflictState', (p) => G.conflictState(R(p)));
  handle('sequencer', (p) => G.sequencer(R(p), p.action));
  handle('mergeData', (p) => G.mergeData(R(p), p.file));
  handle('resolveFile', (p) => G.resolveFile(R(p), p.file, p.text));
  handle('checkoutSide', (p) => G.checkoutSide(R(p), p.file, p.side));

  // Remotes and sync
  handle('remotes', (p) => G.remotes(R(p)));
  handle('addRemote', (p) => G.addRemote(R(p), p.name, p.url));
  handle('removeRemote', (p) => G.removeRemote(R(p), p.name));
  handle('renameRemote', (p) => G.renameRemote(R(p), p.from, p.to));
  handle('setRemoteUrl', (p) => G.setRemoteUrl(R(p), p.name, p.url, { push: !!p.push }));
  handle('init', (p) => G.init(R(p)));
  handle('fetch', (p) => G.fetch(R(p), { remote: p.remote || null }));
  handle('pull', (p) => G.pull(R(p), { remote: p.remote || null, branch: p.branch || null, rebase: !!p.rebase }));
  handle('push', (p) => G.push(R(p), {
    remote: p.remote || null, branch: p.branch || null, setUpstream: !!p.setUpstream,
    forceWithLease: !!p.forceWithLease, tags: !!p.tags,
  }));
  handle('clone', async (p) => {
    let config = null;
    if (p.account) {
      const acc = await accounts.get(String(p.account));
      if (!acc) throw new Error('Account not found.');
      config = A.repoConfigFor(acc);
    }
    return G.clone(WORKSPACE, p.url, p.dir, { config });
  });

  // Accounts
  handle('accounts:providers', async () => A.PROVIDERS);
  handle('accounts:list', async () => (await accounts.list()).map((a) => ({ ...a, sshKeyFound: A.sshKeyExists(a.sshKey) })));
  handle('accounts:save', (p) => accounts.save(p.account));
  handle('accounts:remove', (p) => accounts.remove(String(p.id || '')));
  handle('accounts:buildUrl', async (p) => A.buildRemoteUrl(p));
  handle('accounts:forRepo', async (p) => {
    const repo = R(p);
    const id = await G.getLocalConfig(repo, 'agm.account');
    const [name, email] = await Promise.all([G.getLocalConfig(repo, 'user.name'), G.getLocalConfig(repo, 'user.email')]);
    return { id: id || null, name, email };
  });
  handle('accounts:apply', async (p) => {
    const repo = R(p);
    const acc = await accounts.get(String(p.id || ''));
    if (!acc) throw new Error('Account not found.');
    for (const [k, v] of Object.entries(A.repoConfigFor(acc))) await G.setLocalConfig(repo, k, v);
    return acc;
  });
  handle('accounts:pickKey', async (_p, e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose SSH private key',
      defaultPath: path.join(app.getPath('home'), '.ssh'),
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  // Console
  handle('term:info', async () => consoles.info());
  handle('term:create', async (p, e) => consoles.create(e.sender, {
    shell: p.shell, cwd: p.repo ? R(p) : WORKSPACE, cols: p.cols, rows: p.rows,
  }));
  ipcMain.on('term:write', (e, p) => { try { consoles.write(e.sender, p.id, p.data); } catch { /* gone */ } });
  ipcMain.on('editor:dirty', (e, dirty) => { if (mainWin && e.sender === mainWin.webContents) editorDirty = dirty === true; });
  ipcMain.on('editor:quit', (e) => {
    if (!mainWin || e.sender !== mainWin.webContents) return;
    editorDirty = false;
    quitApp();
  });
  ipcMain.on('window:titlebar', (e, p) => {
    const c = TB.overlayColors(p);
    const win = BrowserWindow.fromWebContents(e.sender);
    if (c && win && !win.isDestroyed()) { try { win.setTitleBarOverlay(c); } catch { /* not supported here */ } }
  });
  ipcMain.on('term:resize', (e, p) => consoles.resize(e.sender, p.id, p.cols, p.rows));
  handle('term:kill', async (p, e) => consoles.kill(e.sender, p.id));

  // Agentic + OS
  handle('kickoff', (p) => kickoff(WORKSPACE, R(p), p.type));
  // Folders only: opening a file would run it (.bat, .exe) with its default handler.
  handle('reveal', async (p) => {
    const dir = R(p);
    const st = await fsp.stat(dir).catch(() => null);
    if (!st || !st.isDirectory()) throw new Error('Only folders can be opened.');
    await shell.openPath(dir);
    return true;
  });
  handle('openExternal', async (p) => {
    const url = String(p.url || '');
    if (!/^https:\/\/[^\s]+$/.test(url)) throw new Error('Only https links can be opened.');
    await shell.openExternal(url);
    return true;
  });
}

function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }

// Pick the workspace before any window or IPC exists. Packaged builds remember
// the folder in userData/settings.json; if nothing is found, ask once.
function askForWorkspace(documentsDir) {
  for (;;) {
    const res = dialog.showOpenDialogSync({
      title: 'Choose the folder that holds your projects',
      defaultPath: documentsDir || undefined,
      properties: ['openDirectory'],
    });
    const dir = res && res[0];
    if (!dir) return null;
    const c = W.checkPicked(dir);
    if (!c.ok) {
      dialog.showMessageBoxSync({ type: 'warning', title: 'GitForge', message: c.reason });
      continue;
    }
    if (c.marker) return dir;
    const use = dialog.showMessageBoxSync({
      type: 'question',
      title: 'GitForge',
      message: `"${dir}" has no .agentic\\AGENT.md, so it may not be your projects folder.`,
      detail: 'The app can only read and change repositories inside this folder.',
      buttons: ['Pick another folder', 'Use this folder'],
      defaultId: 0,
      cancelId: 0,
    });
    if (use === 1) return dir;
  }
}

function pickWorkspace() {
  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  let documentsDir = null;
  try { documentsDir = app.getPath('documents'); } catch { /* no Documents folder */ }
  const r = W.resolveWorkspace({
    packaged: app.isPackaged,
    srcDir: __dirname,
    exeDir: process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath),
    documentsDir,
    settingsFile,
  });
  const dir = r.dir || askForWorkspace(documentsDir);
  if (!dir) return null;
  if (W.shouldSave(r.source)) {
    try { W.save(settingsFile, dir); } catch { /* not fatal: we ask again next time */ }
  }
  return path.resolve(dir);
}

// One GitForge at a time: launching it again brings back the window, even
// from the tray, instead of starting a second copy.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else app.on('second-instance', () => { if (WORKSPACE) showWindow(); });

if (gotLock) app.whenReady().then(() => {
  WORKSPACE = pickWorkspace();
  if (!WORKSPACE) { app.quit(); return; }
  accounts = new A.AccountStore(path.join(app.getPath('userData'), 'accounts.json'));
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(); else showWindow();
  });
});

// Windows logoff/shutdown skips before-quit: stop the consoles here too.
app.on('session-end', () => consoles.killAll());

app.on('before-quit', (e) => {
  if (holdQuitForEditor()) { e.preventDefault(); return; }
  quitting = true;
  consoles.killAll();
  if (tray) { tray.destroy(); tray = null; }
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
