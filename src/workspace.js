'use strict';
// Decide which folder is the workspace (the folder that holds all projects).
// The workspace is also the IPC boundary (main.js assertInWorkspace), so it
// must never be a drive root, the home folder, or anything above home.
// Pure apart from file-system checks, so it can be tested without Electron.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// A workspace is recognised by its .agentic/AGENT.md file.
function isWorkspace(dir) {
  try { return fs.statSync(path.join(dir, '.agentic', 'AGENT.md')).isFile(); } catch { return false; }
}

function isDir(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

// The real folder behind a path (junctions, symlinks, 8.3 names, \\?\ forms).
function real(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

// `outer` is `inner` or one of its ancestors.
function contains(outer, inner) {
  const rel = path.relative(outer, inner);
  return rel === '' || !(rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel));
}

// Windows admin shares (\\host\C$\...) expose a whole drive.
const ADMIN_SHARE = /^[\\/]{2}[^\\/]+[\\/][^\\/]+\$([\\/]|$)/;

function broadByText(abs, home) {
  if (path.dirname(abs) === abs) return true;
  if (ADMIN_SHARE.test(abs)) return true;
  return home ? contains(abs, home) : false;
}

// True for a filesystem root, an admin share, the home folder, or any folder
// that contains home: by the path as written and by the real folder behind it.
function isTooBroad(dir, homeDir = os.homedir()) {
  const abs = path.resolve(dir);
  const home = homeDir ? path.resolve(homeDir) : null;
  return broadByText(abs, home) || broadByText(real(abs), home && real(home));
}

// Walk up from `start` (inclusive) and return the first workspace folder that
// is not too broad.
function findUp(start, { homeDir = os.homedir() } = {}) {
  if (!start) return null;
  let dir = path.resolve(start);
  for (;;) {
    if (!isTooBroad(dir, homeDir) && isWorkspace(dir)) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function readSettings(settingsFile) {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^﻿/, ''));
    return isPlainObject(data) ? data : null;
  } catch { return null; }
}

function readSaved(settingsFile, homeDir) {
  const v = (readSettings(settingsFile) || {}).workspace;
  if (typeof v !== 'string' || !v || !path.isAbsolute(v) || isTooBroad(v, homeDir)) return null;
  return v;
}

function save(settingsFile, dir) {
  const data = readSettings(settingsFile) || {};
  data.workspace = dir;
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(data, null, 2));
}

// Any other value kept next to the workspace in settings.json (e.g. closeBehavior).
function readSetting(settingsFile, key) {
  return (readSettings(settingsFile) || {})[key];
}

function saveSetting(settingsFile, key, value) {
  if (key === 'workspace') throw new Error('Use save() for the workspace.');
  const data = readSettings(settingsFile) || {};
  data[key] = value;
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(data, null, 2));
}

// Only folders the app found or the user picked are remembered; an env
// override or the source-tree default never is.
function shouldSave(source) {
  return source === 'found' || source === 'ask';
}

// Check a folder the user picked in the dialog.
// -> { ok:false, reason } when refused, else { ok:true, marker } (marker: has .agentic/AGENT.md).
function checkPicked(dir, { homeDir = os.homedir() } = {}) {
  if (!dir || !isDir(dir)) return { ok: false, reason: 'That folder does not exist.' };
  if (isTooBroad(dir, homeDir)) {
    return { ok: false, reason: 'Pick the folder that holds your projects, not a drive root, your home folder or a folder above it.' };
  }
  return { ok: true, marker: isWorkspace(dir) };
}

// Order:
// 1. AGM_WORKSPACE env var (always wins; the user set it explicitly).
// 2. Running from source: the parent of the app folder (<workspace>/agentic-git-manager/src).
// 3. Packaged: the folder saved on an earlier run, if it still exists and is not too broad.
// 4. Packaged: walk up from the portable .exe's folder, then try <Documents>/Projects.
// Returns { dir, source } or { dir: null, source: 'ask' } when the user has to pick one.
function resolveWorkspace({ env = process.env, packaged, srcDir, exeDir, documentsDir, settingsFile, homeDir = os.homedir() }) {
  if (env.AGM_WORKSPACE) return { dir: path.resolve(env.AGM_WORKSPACE), source: 'env' };
  if (!packaged) return { dir: path.resolve(srcDir, '..', '..'), source: 'source' };
  const saved = readSaved(settingsFile, homeDir);
  if (saved && isDir(saved)) return { dir: path.resolve(saved), source: 'saved' };
  const docs = documentsDir ? path.join(documentsDir, 'Projects') : null;
  const found = findUp(exeDir, { homeDir })
    || (docs && !isTooBroad(docs, homeDir) && isWorkspace(docs) ? docs : null);
  if (found) return { dir: found, source: 'found' };
  return { dir: null, source: 'ask' };
}

module.exports = { resolveWorkspace, save, readSetting, saveSetting, shouldSave, checkPicked, isWorkspace, isTooBroad, findUp };
