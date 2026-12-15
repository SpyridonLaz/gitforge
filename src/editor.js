'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const { resolveInRepo, MAX_UNTRACKED_DIFF } = require('./git');

const revision = bytes => createHash('sha256').update(bytes).digest('hex');
const writing = new Set();

// Only existing regular working files. Never create a path from renderer input.
async function snapshot(workspace, repo, file) {
  const abs = resolveInRepo(repo, file);
  const parts = path.relative(workspace, abs).split(path.sep);
  if (path.isAbsolute(file) || /[:\\]/.test(file) || file.split('/').some(s => !s || /^\.+$/.test(s)) ||
      parts.some(s => !s || /[. ]$|:|^(\.git|git~\d+)$/i.test(s))) throw Error('Invalid editor path.');
  let current = workspace, stat;
  for (const part of parts) {
    current = path.join(current, part);
    stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw Error('Links and junctions are read-only.');
  }
  // Windows 8.3 short names (GI2837~1 for .git) slip past the name check: check the resolved path again.
  const real = path.relative(await fs.realpath(repo), await fs.realpath(abs));
  if (!real || real.startsWith('..') || path.isAbsolute(real) || real.split(path.sep).some(s => /^\.git$/i.test(s))) {
    throw Error('Invalid editor path.');
  }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_UNTRACKED_DIFF) {
    throw Error('Editing requires a regular, unlinked file up to 2 MB.');
  }
  const bytes = await fs.readFile(abs);
  if (bytes.includes(0) || !isUtf8(bytes)) throw Error('Only UTF-8 text files can be edited.');
  const raw = bytes.toString('utf8');
  const eols = new Set(raw.match(/\r\n|\n|\r/g));
  if (eols.size > 1 || eols.has('\r')) throw Error('Mixed or unsupported line endings. Read-only.');
  return { abs, stat, raw, version: revision(bytes) };
}

async function read(workspace, repo, file) {
  const { raw, version } = await snapshot(workspace, repo, file);
  return { text: raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'), version };
}

async function save(workspace, repo, { file, text, version }) {
  if (typeof text !== 'string' || /[\0\r]/.test(text) || Buffer.byteLength(text) > MAX_UNTRACKED_DIFF) {
    throw Error('Invalid text or file too large.');
  }
  const { abs, raw, stat, version: actual } = await snapshot(workspace, repo, file);
  const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
  const stale = 'File changed on disk. Your edits are still open. Copy them before reloading.';
  if (actual !== version || writing.has(key)) throw Error(stale);
  const content = (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + (raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
  const bytes = Buffer.from(content);
  if (bytes.length > MAX_UNTRACKED_DIFF || bytes.toString() !== content) throw Error('Unsupported text or file too large.');
  const tmp = path.join(path.dirname(abs), '.gitforge-' + randomUUID() + '.tmp');
  writing.add(key);
  let created = false;
  try {
    await fs.access(abs, fs.constants.W_OK);
    const handle = await fs.open(tmp, 'wx', stat.mode & 0o777);
    created = true;
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    const latest = await snapshot(workspace, repo, file);
    if (latest.version !== version || latest.stat.ino !== stat.ino) throw Error(stale);
    await fs.rename(tmp, abs);
    created = false;
    return { version: revision(bytes) };
  } finally {
    writing.delete(key);
    if (created) await fs.unlink(tmp).catch(() => {});
  }
}

module.exports = { read, save };
