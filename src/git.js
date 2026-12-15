'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {
  FS, US, sectionOf, parseStatus, parseLog, parseBranches, parseGraphLog, parseRefs, parseStashList,
  parseRemotes, parseDiff, buildHunkPatch, parseBlame,
} = require('./git-parse');
const { layoutGraph } = require('./graph');
const { merge3 } = require('./merge3');

// Environment for every git call: never block on a terminal prompt (there is
// no TTY; Git Credential Manager shows its own window instead), and let
// "--continue" style commands accept the prepared message without an editor.
// GIT_LITERAL_PATHSPECS: file arguments are plain paths, never pathspec magic
// (":/" or "*" would otherwise match the whole repository).
const GIT_ENV = {
  ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', GIT_LITERAL_PATHSPECS: '1',
};

// Run git in `cwd` with a fixed arg array (never a shell string, so paths and
// branch names can't be interpreted by a shell). Rejects on non-zero exit.
// `input` (optional) is written to git's stdin.
// `literal: false` is only for `git stash`, which uses pathspec magic
// internally (stash -u cleans with ":/"); callers then mark their own paths
// with ":(literal)".
const { GIT_LITERAL_PATHSPECS: _lit, ...GIT_ENV_MAGIC } = GIT_ENV;
function git(cwd, args, { allowFail = false, input = null, literal = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, env: literal ? GIT_ENV : GIT_ENV_MAGIC, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && !allowFail) {
          err.stderr = stderr;
          err.stdout = stdout;
          return reject(err);
        }
        resolve({ stdout: stdout || '', stderr: stderr || '', code: err ? err.code : 0 });
      });
    if (input != null) child.stdin.end(input);
  });
}

// Resolve a repo-relative file and reject anything that escapes the repo.
// Defence-in-depth: the UI only ever passes paths git itself reported, but a
// compromised renderer must not be able to read/delete outside the repo.
function resolveInRepo(repo, file) {
  if (typeof file !== 'string' || file === '') throw new Error('Invalid file path.');
  const abs = path.resolve(repo, file);
  const rel = path.relative(repo, abs);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('File path escapes the repository.');
  }
  return abs;
}

// Reject ref/branch names that git could read as something else: a leading
// "-" (option), a leading "+" (force refspec on push/fetch), ":" (src:dst
// refspec, ":x" deletes), whitespace or control characters.
function assertSafeRef(name) {
  if (typeof name !== 'string' || name === '' || /^[-+]/.test(name) || /[:\s\x00-\x1f\x7f]/.test(name)) {
    throw new Error(`Unsafe ref name: ${JSON.stringify(name)}`);
  }
  return name;
}

const MAX_UNTRACKED_DIFF = 2 * 1024 * 1024; // 2 MB — don't load huge files into the UI

// Two paths name the same folder (symlinks / 8.3 names resolved, case-insensitive on Windows).
function samePath(a, b) {
  const norm = (p) => {
    let r = path.resolve(p);
    try { r = fs.realpathSync.native(r); } catch { /* keep resolved */ }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

// True only when `dir` is the top folder of its own repository. A plain folder
// that merely sits inside some other repo (the workspace, Documents, a parent
// project) is NOT a repo: running git there would act on the parent.
async function isRepo(dir) {
  try {
    const { stdout } = await git(dir, ['rev-parse', '--show-toplevel']);
    const top = stdout.trim();
    return !!top && samePath(top, dir);
  } catch {
    return false;
  }
}

// Folders never searched for inner repositories (dependencies, build output).
const INNER_SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'bin', 'obj', 'venv', '__pycache__']);
const INNER_DEPTH = 3;

// Repositories inside a project folder (e.g. rider-garage/api, rider-garage/app),
// each with its own .git. Returned as paths relative to `root`, '/'-separated.
async function findInnerRepos(root, rel = '', depth = 1) {
  if (depth > INNER_DEPTH) return [];
  let entries;
  try { entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return []; }
  const found = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || INNER_SKIP.has(e.name)) continue;
    const sub = rel ? `${rel}/${e.name}` : e.name;
    if (fs.existsSync(path.join(root, sub, '.git'))) found.push(sub);
    found.push(...await findInnerRepos(root, sub, depth + 1));
  }
  return found;
}

// List the workspace's projects: every immediate subfolder, plus every
// repository nested inside one ("rider-garage / api"), each as its own
// project so its changes are committed on their own.
async function listProjects(workspaceRoot) {
  let entries;
  try {
    entries = await fsp.readdir(workspaceRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  const jobs = [];
  for (const e of dirs) {
    const dir = path.join(workspaceRoot, e.name);
    jobs.push(projectInfo(dir, e.name));
    for (const rel of await findInnerRepos(dir)) {
      jobs.push(projectInfo(path.join(dir, ...rel.split('/')), `${e.name} / ${rel.split('/').join(' / ')}`, { parent: e.name }));
    }
  }
  const out = (await Promise.all(jobs)).filter((p) => !p.parent || p.isRepo);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

async function projectInfo(dir, name, { parent = null } = {}) {
  const repo = await isRepo(dir);
  const hasAgentic = fs.existsSync(path.join(dir, '.agentic'));
  const info = {
    name, path: dir, parent, isRepo: repo, hasAgentic, branch: null, upstream: null, dirty: 0,
    staged: 0, conflicts: 0, ahead: 0, behind: 0, remotes: [], lastSubject: '', lastWhen: '',
    operation: null, stashes: 0,
  };
  if (!repo) return info;
  try {
    const st = parseStatus((await git(dir, ['status', '--porcelain=v1', '-z', '-b'])).stdout);
    info.branch = st.detached ? `(detached) ${st.branch}` : st.branch;
    info.upstream = st.upstream;
    info.ahead = st.ahead; info.behind = st.behind;
    const seen = new Set();
    [...st.staged, ...st.unstaged, ...st.conflicted].forEach((c) => seen.add(c.path));
    info.dirty = seen.size;
    info.staged = st.staged.length;
    info.conflicts = st.conflicted.length;
    const [last, rem, gd, stash] = await Promise.all([
      git(dir, ['log', '-1', `--pretty=format:%s${FS}%cr`], { allowFail: true }),
      git(dir, ['remote', '-v'], { allowFail: true }),
      gitDir(dir),
      git(dir, ['stash', 'list', '--format=%gd'], { allowFail: true }),
    ]);
    const [subj, when] = last.stdout.split(FS);
    info.lastSubject = subj || ''; info.lastWhen = when || '';
    info.remotes = parseRemotes(rem.stdout).map((r) => ({ name: r.name, url: r.fetch || r.push, host: hostOf(r.fetch || r.push) }));
    info.stashes = stash.stdout.split(/\r?\n/).filter(Boolean).length;
    const has = (p) => gd && fs.existsSync(path.join(gd, p));
    if (has('rebase-merge') || has('rebase-apply')) info.operation = 'rebase';
    else if (has('MERGE_HEAD')) info.operation = 'merge';
    else if (has('CHERRY_PICK_HEAD')) info.operation = 'cherry-pick';
    else if (has('REVERT_HEAD')) info.operation = 'revert';
  } catch { /* leave what we have */ }
  return info;
}

// Host of a remote URL, for provider badges (github.com, gitlab.com, ...).
function hostOf(url) {
  if (!url) return '';
  let m = url.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i);
  if (m) return m[1].toLowerCase();
  m = url.match(/^[^@\s]+@([^:]+):/);
  return m ? m[1].toLowerCase() : '';
}

// An untracked folder that holds its own repository (git lists it as "dir/").
// Also true when a repository sits deeper inside the folder (sub/inner/.git):
// git reports only "sub/", and `git add sub/` would embed sub/inner as a gitlink.
function isNestedRepoPath(repo, file) {
  try {
    const abs = resolveInRepo(repo, file);
    return fs.statSync(abs).isDirectory() && containsRepo(abs, 0);
  } catch {
    return false;
  }
}
function containsRepo(dir, depth) {
  if (fs.existsSync(path.join(dir, '.git'))) return true;
  if (depth >= 6) return false;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  return entries.some((e) => e.isDirectory() && !e.isSymbolicLink() && e.name !== 'node_modules' && containsRepo(path.join(dir, e.name), depth + 1));
}

// Pass a (possibly long) path list on stdin instead of the command line, so a
// big selection can't overflow the Windows command-line limit.
function pathspecInput(paths) {
  return { args: ['--pathspec-from-file=-', '--pathspec-file-nul'], input: paths.join('\0') + '\0' };
}

async function status(repo) {
  const st = parseStatus((await git(repo, ['status', '--porcelain=v1', '-z', '-b'])).stdout);
  // Flag inner repositories so the UI never stages or deletes them as files.
  for (const c of st.unstaged) if (c.untracked && isNestedRepoPath(repo, c.path)) c.nestedRepo = true;
  return st;
}

async function diff(repo, file, { staged = false, untracked = false } = {}) {
  const abs = resolveInRepo(repo, file);
  if (untracked) {
    const header = `--- /dev/null\n+++ b/${file}\n`;
    let stat;
    // lstat (not stat) so a symlink is reported as itself and never followed —
    // a link inside the repo must not let us read its out-of-repo target.
    try { stat = await fsp.lstat(abs); } catch { return header + '@@ new file @@\n'; }
    if (stat.isSymbolicLink()) return header + '@@ symlink (not followed) @@\n';
    if (!stat.isFile()) return header + `@@ ${stat.isDirectory() ? 'directory' : 'special file'} @@\n`;
    if (stat.size > MAX_UNTRACKED_DIFF) {
      return header + `@@ new file @@\n(file is ${(stat.size / 1048576).toFixed(1)} MB — too large to preview)\n`;
    }
    let content = '';
    try { content = await fsp.readFile(abs, 'utf8'); } catch { content = ''; }
    const lines = content.length ? content.replace(/\n$/, '').split('\n') : [];
    return header + '@@ new file @@\n' + lines.map((l) => '+' + l).join('\n') + (lines.length ? '\n' : '');
  }
  const args = ['diff'];
  if (staged) args.push('--cached');
  args.push('--', file);
  return (await git(repo, args)).stdout;
}

// Stage files. Folders holding their own repository are skipped: `git add`
// would embed them in this repo as a gitlink. Returns { skipped: [paths] }.
async function stage(repo, files) {
  if (!files.length) return { skipped: [] };
  files.forEach((f) => resolveInRepo(repo, f));
  const skipped = files.filter((f) => isNestedRepoPath(repo, f));
  const rest = files.filter((f) => !skipped.includes(f));
  if (rest.length) await git(repo, ['add', '--', ...rest]);
  return { skipped };
}

async function unstage(repo, files) {
  if (!files.length) return;
  files.forEach((f) => resolveInRepo(repo, f));
  // Works both with and without an initial commit.
  await git(repo, ['reset', '-q', 'HEAD', '--', ...files], { allowFail: true });
}

async function discard(repo, files, untrackedFiles = []) {
  files.forEach((f) => resolveInRepo(repo, f));
  untrackedFiles.forEach((f) => resolveInRepo(repo, f));
  const inner = untrackedFiles.filter((f) => isNestedRepoPath(repo, f));
  if (inner.length) throw new Error(`Refusing to delete a folder that holds its own repository: ${inner.join(', ')}`);
  if (files.length) {
    // Check first, so one unknown path can't make the whole checkout fail
    // silently (git refuses the entire pathspec list on a single mismatch).
    const known = (await git(repo, ['ls-files', '-z', '--', ...files])).stdout.split('\0').filter(Boolean);
    const knownSet = new Set(known.map((p) => p.replace(/\\/g, '/')));
    const missing = files.filter((f) => !knownSet.has(f.replace(/\\/g, '/')));
    if (missing.length) throw new Error(`Not tracked by git, nothing to revert: ${missing.join(', ')}`);
    await git(repo, ['checkout', '--', ...files]);
  }
  for (const f of untrackedFiles) {
    const abs = resolveInRepo(repo, f); // an escaping entry throws before its own rm
    let isDir = false;
    try { isDir = (await fsp.lstat(abs)).isDirectory(); } catch { continue; }
    await fsp.rm(abs, { force: true, recursive: isDir });
  }
}

const SCOPE_LABEL = { code: 'code', agentic: '.agentic' };

// For a commit limited to one side (code or .agentic): take every staged entry
// of the other side out of the index, remembering its exact entry so it can be
// put back after the commit. Returns null when there is nothing to hide.
async function hideOtherSide(repo, only, { amend }) {
  const dir = await gitDir(repo);
  const has = (p) => dir && fs.existsSync(path.join(dir, p));
  // A merge / cherry-pick / revert commit records the whole result; it can't be split.
  if (has('MERGE_HEAD') || has('CHERRY_PICK_HEAD') || has('REVERT_HEAD')) return null;

  const st = await status(repo);
  if (st.conflicted.length) throw new Error('Resolve the merge conflicts first.');
  const other = only === 'code' ? 'agentic' : 'code';
  for (const c of st.staged) {
    if (c.orig && sectionOf(c.orig) !== sectionOf(c.path)) {
      throw new Error(`"${c.orig}" → "${c.path}" moves a file between code and .agentic. Unstage it, or stage it as a delete plus an add.`);
    }
  }
  const mine = st.staged.filter((c) => sectionOf(c.path) === only);
  if (amend) {
    const head = await commitFiles(repo, 'HEAD');
    const sides = new Set(head.flatMap((f) => [f.path, f.orig].filter(Boolean)).map(sectionOf));
    if (sides.size > 1) throw new Error('The last commit mixes code and .agentic changes, so it can\'t be amended as one side only.');
    if (sides.has(other)) throw new Error(`The last commit only changes ${SCOPE_LABEL[other]}. Switch to ${SCOPE_LABEL[other]} to amend it.`);
  } else if (!mine.length) {
    throw new Error(`Nothing staged in ${SCOPE_LABEL[only]}.`);
  }

  const others = st.staged.filter((c) => sectionOf(c.path) === other);
  if (!others.length) return null;
  const paths = [...new Set(others.flatMap((c) => (c.orig ? [c.path, c.orig] : [c.path])))];
  const want = new Set(paths);
  const entries = (await git(repo, ['ls-files', '-s', '-z'])).stdout.split('\0').filter(Boolean)
    .filter((e) => want.has(e.slice(e.indexOf('\t') + 1)));
  const present = new Set(entries.map((e) => e.slice(e.indexOf('\t') + 1)));
  const saved = { entries, absent: paths.filter((p) => !present.has(p)) };
  const hasHead = (await git(repo, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true })).code === 0;
  const ps = pathspecInput(paths);
  try {
    if (hasHead) await git(repo, ['reset', '-q', 'HEAD', ...ps.args], { input: ps.input });
    else await git(repo, ['rm', '--cached', '-q', '-r', '--ignore-unmatch', ...ps.args], { input: ps.input });
  } catch (e) {
    await restoreIndex(repo, saved);
    throw e;
  }
  return saved;
}

// Put back index entries saved by hideOtherSide, byte for byte (blob, mode),
// so partly staged files stay exactly as they were.
async function restoreIndex(repo, saved) {
  // Mode 0 in --index-info removes the entry: absent paths go out the same way.
  const lines = [...saved.entries, ...saved.absent.map((p) => `0 ${'0'.repeat(40)}\t${p}`)];
  if (lines.length) await git(repo, ['update-index', '-z', '--index-info'], { input: lines.join('\0') + '\0' });
}

// Commit what is staged. `only: 'code' | 'agentic'` commits just that side and
// leaves the other side's staged changes staged, so the two never share a commit.
async function commit(repo, message, { amend = false, signoff = false, only = null } = {}) {
  if (!message || !message.trim()) throw new Error('Commit message is empty.');
  if (only != null && !Object.hasOwn(SCOPE_LABEL, only)) throw new Error('Invalid commit scope.');
  const hidden = only ? await hideOtherSide(repo, only, { amend }) : null;
  const tmp = path.join(os.tmpdir(), `agm-commit-${process.pid}-${Date.now()}.txt`);
  let out;
  let failure = null;
  try {
    await fsp.writeFile(tmp, message, 'utf8');
    const args = ['commit', '-F', tmp];
    if (amend) args.push('--amend');
    if (signoff) args.push('--signoff');
    out = (await git(repo, args)).stdout;
  } catch (e) {
    failure = e;
  } finally {
    fsp.rm(tmp, { force: true }).catch(() => {});
  }
  if (hidden) {
    let lastErr = null;
    for (let i = 0; i < 3; i++) { // a short retry: an editor or agent may hold index.lock for a moment
      try { await restoreIndex(repo, hidden); lastErr = null; break; } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 300)); }
    }
    if (lastErr) {
      const what = failure ? 'The commit failed' : 'Committed';
      // Keep the exact blob ids, so a partly staged version can still be recovered
      // with `git update-index --index-info`.
      throw new Error(`${what}, but the other side's staged changes could not be restored (${String(lastErr.stderr || lastErr.message).trim()}). Saved index entries (mode blob stage, path): ${[...hidden.entries.map((x) => x.replace('\t', ' ')), ...hidden.absent.map((p) => `deleted ${p}`)].join('; ')}`);
    }
  }
  if (failure) throw failure;
  // Which sides the new commit touches. A hook that re-stages files (lint-staged,
  // `git add -u`) can bring the hidden side back in: report it as `mixed`.
  let sides = [];
  if (only) {
    try { sides = [...new Set((await commitFiles(repo, 'HEAD')).flatMap((f) => [f.path, f.orig].filter(Boolean)).map(sectionOf))]; } catch { /* report nothing */ }
  }
  return { output: out, sides, mixed: !!only && sides.length > 1 };
}

async function lastCommitMessage(repo) {
  return (await git(repo, ['log', '-1', '--pretty=%B'], { allowFail: true })).stdout.replace(/\n+$/, '');
}

async function log(repo, limit = 100) {
  const fmt = ['%H', '%h', '%an', '%ad', '%D', '%s'].join(FS) + US;
  const r = await git(repo, ['log', `--pretty=format:${fmt}`, '--date=short', '-n', String(limit)],
    { allowFail: true });
  return parseLog(r.stdout);
}

// Commit graph over all refs, with lanes already laid out.
async function graph(repo, { limit = 400, all = true, file = null } = {}) {
  const lim = Math.max(1, Math.min(5000, parseInt(limit, 10) || 400));
  const fmt = ['%H', '%h', '%P', '%an', '%ad', '%D', '%s'].join(FS) + US;
  const args = ['log', '--topo-order', `--pretty=format:${fmt}`, '--date=format:%Y-%m-%d %H:%M', '-n', String(lim)];
  // Branches, remote branches, tags and HEAD — but not refs/stash, whose
  // internal commits would clutter the graph (the shelf shows stashes).
  if (all) args.splice(1, 0, '--branches', '--remotes', '--tags', 'HEAD');
  if (file) { resolveInRepo(repo, file); args.push('--follow', '--', file); }
  const r = await git(repo, args, { allowFail: true });
  const commits = parseGraphLog(r.stdout);
  // %D can't tell a local branch with a slash (feature/x) from a remote
  // branch (origin/x); settle it with the real ref list.
  if (commits.some((c) => c.refs.some((x) => x.type === 'ref'))) {
    const known = await refs(repo);
    const locals = new Set(known.locals.map((x) => x.name));
    for (const c of commits) for (const x of c.refs) if (x.type === 'ref') x.type = locals.has(x.name) ? 'local' : 'remote';
  }
  const { rows, width } = file ? { rows: commits.map((c) => ({ hash: c.hash, col: 0, color: 0, segments: [] })), width: 1 } : layoutGraph(commits);
  return { commits, rows, width };
}

async function commitFiles(repo, hash) {
  assertSafeRef(hash);
  // Files changed in one commit, with status letters. For merges, list the
  // changes against the first parent.
  const r = await git(repo, ['diff-tree', '-r', '-M', '--root', '-m', '--first-parent', '--no-commit-id', '--name-status', '-z', hash],
    { allowFail: true });
  return parseNameStatusZ(r.stdout);
}

// `--name-status -z` output → [{ status, path, orig? }].
function parseNameStatusZ(out) {
  const toks = out.split('\0').filter((t) => t !== '' && t !== '\n');
  const files = [];
  for (let i = 0; i < toks.length; i++) {
    const code = toks[i].trim();
    if (/^[RC]\d*$/.test(code)) { files.push({ status: code[0], path: toks[i + 2], orig: toks[i + 1] }); i += 2; }
    else if (/^[A-Z]\d*$/.test(code)) { files.push({ status: code[0], path: toks[i + 1] }); i += 1; }
  }
  return files;
}

// Files that differ between two revisions (any branch), e.g. a commit vs HEAD.
// Status letters read "from rev to against": A = added since rev.
// `against` null = the working tree.
async function compareFiles(repo, rev, against = 'HEAD') {
  assertSafeRef(rev); if (against !== null) assertSafeRef(against);
  const r = await git(repo, ['diff', '--name-status', '-M', '-z', rev, ...(against === null ? [] : [against]), '--']);
  return parseNameStatusZ(r.stdout);
}

// Diff of one file between two revisions. `orig` is the old name of a rename.
async function compareDiff(repo, rev, against, file, orig = null) {
  assertSafeRef(rev); if (against !== null) assertSafeRef(against || 'HEAD');
  resolveInRepo(repo, file);
  const files = [file];
  if (orig) { resolveInRepo(repo, orig); files.unshift(orig); }
  return (await git(repo, ['diff', '-M', rev, ...(against === null ? [] : [against || 'HEAD']), '--', ...files])).stdout;
}

// Which of `paths` (files or folders) git tracks: the tracked files under them.
async function trackedFiles(repo, paths) {
  if (!paths.length) return [];
  paths.forEach((p) => resolveInRepo(repo, p));
  const r = await git(repo, ['ls-files', '-z', '--', ...paths]);
  return r.stdout.split('\0').filter(Boolean);
}

// One .gitignore line matching exactly this repo-relative path.
function gitignoreLine(file, isDir) {
  let p = file.replace(/\\/g, '/').replace(/\/+$/, '');
  p = p.replace(/([\\*?[\]!#])/g, '\\$1').replace(/ +$/, (s) => s.replace(/ /g, '\\ '));
  return `/${p}${isDir ? '/' : ''}`;
}

// Add paths to the repo's root .gitignore (no duplicates, keeps the file's
// line endings). With `untrack`, files git already tracks are removed from the
// index (`git rm --cached`) but stay on disk. Returns { added, untracked }.
async function addToGitignore(repo, paths, { untrack = false } = {}) {
  if (!paths.length) return { added: [], untracked: [] };
  const lines = paths.map((p) => {
    const abs = resolveInRepo(repo, p);
    if (path.relative(repo, abs) === '') throw new Error('Cannot ignore the repository itself.');
    let isDir = /[\\/]$/.test(p);
    try { isDir = isDir || fs.statSync(abs).isDirectory(); } catch { /* deleted path: treat as file */ }
    return gitignoreLine(p, isDir);
  });
  // Untrack first: if git refuses, .gitignore is left as it was.
  let untracked = [];
  if (untrack) {
    untracked = await trackedFiles(repo, paths);
    if (untracked.length) {
      const ps = pathspecInput(untracked);
      await git(repo, ['rm', '--cached', '-r', '-q', ...ps.args], { input: ps.input });
    }
  }
  const file = path.join(repo, '.gitignore');
  let text = '';
  try { text = await fsp.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
  const added = [...new Set(lines)].filter((l) => !have.has(l));
  if (added.length) {
    const sep = text && !text.endsWith('\n') ? eol : '';
    await fsp.writeFile(file, text + sep + added.join(eol) + eol, 'utf8');
  }
  return { added, untracked };
}

async function commitDetails(repo, hash) {
  assertSafeRef(hash);
  const fmt = ['%H', '%h', '%P', '%an', '%ae', '%ad', '%D', '%B'].join(FS);
  const r = await git(repo, ['show', '--no-patch', `--pretty=format:${fmt}`, '--date=format:%Y-%m-%d %H:%M', hash]);
  const f = r.stdout.split(FS);
  return {
    hash: f[0], shortHash: f[1], parents: (f[2] || '').trim() ? f[2].trim().split(/\s+/) : [],
    author: f[3], email: f[4], date: f[5], refs: f[6], message: (f[7] || '').replace(/\n+$/, ''),
    files: await commitFiles(repo, hash),
  };
}

async function commitDiff(repo, hash, file) {
  assertSafeRef(hash);
  resolveInRepo(repo, file);
  return (await git(repo, ['show', '--first-parent', '-m', '--pretty=format:', hash, '--', file], { allowFail: true })).stdout;
}

// Text of a file at a revision ('' when it doesn't exist there).
// rev may be a commit hash/ref, or ':0' ':1' ':2' ':3' for index stages.
async function showFile(repo, rev, file) {
  resolveInRepo(repo, file);
  const spec = /^:[0-3]$/.test(rev) ? `${rev}:${file.replace(/\\/g, '/')}` : `${assertSafeRef(rev)}:${file.replace(/\\/g, '/')}`;
  const r = await git(repo, ['show', spec], { allowFail: true });
  return r.code === 0 ? r.stdout : '';
}

// Read a working-tree file for the viewer (size-capped, symlinks not followed).
async function readWorkingFile(repo, file) {
  const abs = resolveInRepo(repo, file);
  let stat;
  try { stat = await fsp.lstat(abs); } catch { return { exists: false, text: '' }; }
  if (stat.isSymbolicLink()) return { exists: true, text: '', note: 'Symlink (not followed).' };
  if (!stat.isFile()) return { exists: true, text: '', note: 'Not a regular file.' };
  if (stat.size > MAX_UNTRACKED_DIFF) return { exists: true, text: '', note: `File is ${(stat.size / 1048576).toFixed(1)} MB, too large to show.` };
  const buf = await fsp.readFile(abs);
  if (buf.includes(0)) return { exists: true, text: '', note: 'Binary file.' };
  return { exists: true, text: buf.toString('utf8') };
}

// Every tracked and untracked (not ignored) file, for the project tree.
async function listFiles(repo) {
  const r = await git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { allowFail: true });
  return [...new Set(r.stdout.split('\0').filter(Boolean))].sort();
}

async function blame(repo, file) {
  resolveInRepo(repo, file);
  return parseBlame((await git(repo, ['blame', '--porcelain', '--', file])).stdout);
}

// ---- Hunk staging ----
async function fileDiff(repo, file, { staged = false, context = 3 } = {}) {
  resolveInRepo(repo, file);
  const ctx = Math.max(0, Math.min(100000, parseInt(context, 10) || 0));
  const args = ['diff', `-U${ctx}`];
  if (staged) args.push('--cached');
  args.push('--', file);
  return (await git(repo, args)).stdout;
}

// Stage, unstage or discard one hunk of a file's diff.
//   mode 'stage'   – hunk from the unstaged diff, applied to the index
//   mode 'unstage' – hunk from the staged diff, reversed out of the index
//   mode 'discard' – hunk from the unstaged diff, reversed out of the working tree
// `expect` is the hunk text the user is looking at (header + lines). The file
// may have changed since (an agent in the console, an editor), so the hunk is
// only applied when the current one is identical. Required for 'discard',
// which can't be undone.
async function applyHunk(repo, file, index, mode, { expect = null } = {}) {
  if (!['stage', 'unstage', 'discard'].includes(mode)) throw new Error('Unknown hunk mode.');
  if (mode === 'discard' && typeof expect !== 'string') throw new Error('Discarding a hunk needs the hunk shown on screen.');
  const raw = await fileDiff(repo, file, { staged: mode === 'unstage' });
  const parsed = parseDiff(raw);
  if (parsed.binary) throw new Error('Binary files cannot be staged by hunk.');
  const h = parsed.hunks[index];
  if (expect != null) {
    const norm = (t) => String(t).replace(/\r/g, '');
    if (!h || norm([h.header, ...h.lines].join('\n')) !== norm(expect)) {
      throw new Error(`${file} changed since this diff was shown. It has been refreshed; check the change and try again.`);
    }
  }
  const patch = buildHunkPatch(parsed, index);
  const args = ['apply', '--whitespace=nowarn'];
  if (mode !== 'discard') args.push('--cached');
  if (mode !== 'stage') args.push('-R');
  args.push('-');
  await git(repo, args, { input: patch });
}

// ---- Branches, tags ----
async function refs(repo) {
  const fmt = ['%(refname)', '%(objectname:short)', '%(upstream:short)', '%(upstream:track)', '%(HEAD)',
    '%(committerdate:iso8601)', '%(contents:subject)'].join(FS);
  const [r, rn] = await Promise.all([
    git(repo, ['for-each-ref', `--format=${fmt}`, 'refs/heads', 'refs/remotes', 'refs/tags'], { allowFail: true }),
    git(repo, ['remote'], { allowFail: true }),
  ]);
  // remoteNames: every configured remote, including ones with no fetched branches yet
  return { ...parseRefs(r.stdout), remoteNames: rn.stdout.split('\n').map((x) => x.trim()).filter(Boolean) };
}

async function branches(repo) {
  const local = await git(repo, ['branch', `--format=%(refname:short)${FS}%(HEAD)`], { allowFail: true });
  const remote = await git(repo, ['branch', '-r', '--format=%(refname:short)'], { allowFail: true });
  return parseBranches(local.stdout, remote.stdout);
}

async function checkout(repo, branch) {
  assertSafeRef(branch);
  await git(repo, ['checkout', branch]);
}

// Check out a remote branch as a new local tracking branch.
async function checkoutRemote(repo, remoteBranch, localName) {
  assertSafeRef(remoteBranch); assertSafeRef(localName);
  await git(repo, ['checkout', '-b', localName, '--track', remoteBranch]);
}

async function createBranch(repo, name, { from = null, checkout: co = true } = {}) {
  assertSafeRef(name);
  if (from) assertSafeRef(from);
  if (co) await git(repo, from ? ['checkout', '-b', name, from] : ['checkout', '-b', name]);
  else await git(repo, from ? ['branch', name, from] : ['branch', name]);
}

async function deleteBranch(repo, name, { force = false } = {}) {
  assertSafeRef(name);
  await git(repo, ['branch', force ? '-D' : '-d', name]);
}

async function deleteRemoteBranch(repo, remote, branch) {
  assertSafeName(remote); assertSafeRef(branch);
  await git(repo, ['push', remote, '--delete', branch]);
}

async function renameBranch(repo, from, to) {
  assertSafeRef(from); assertSafeRef(to);
  await git(repo, ['branch', '-m', from, to]);
}

async function merge(repo, ref, { noFf = false, squash = false } = {}) {
  assertSafeRef(ref);
  const args = ['merge'];
  if (noFf) args.push('--no-ff');
  if (squash) args.push('--squash');
  args.push(ref);
  return runSequencer(repo, args);
}

// With `branch`, git checks that branch out first and rebases it onto `onto`.
async function rebase(repo, onto, branch = null) {
  assertSafeRef(onto);
  if (branch) assertSafeRef(branch);
  return runSequencer(repo, branch ? ['rebase', onto, branch] : ['rebase', onto]);
}

// Set (or with upstream null, remove) the branch a local branch tracks.
async function setUpstream(repo, branch, upstream) {
  assertSafeRef(branch);
  if (upstream === null) await git(repo, ['branch', '--unset-upstream', branch]);
  else { assertSafeRef(upstream); await git(repo, ['branch', `--set-upstream-to=${upstream}`, branch]); }
}

// Fast-forward a local branch from its upstream. The current branch is pulled
// (--ff-only); any other branch is fetched straight into its ref, which git
// refuses unless it is a fast-forward.
async function updateBranch(repo, branch) {
  assertSafeRef(branch);
  const cur = (await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true })).stdout.trim();
  const remote = (await git(repo, ['config', '--get', `branch.${branch}.remote`], { allowFail: true })).stdout.trim();
  const merge = (await git(repo, ['config', '--get', `branch.${branch}.merge`], { allowFail: true })).stdout.trim();
  if (!remote || !merge) throw new Error(`${branch} has no tracked branch.`);
  if (remote === '.') throw new Error(`${branch} tracks a local branch; update that branch instead.`);
  assertSafeName(remote); assertSafeRef(merge);
  if (!merge.startsWith('refs/heads/')) throw new Error(`Unexpected upstream ${merge}.`);
  if (branch === cur) return runSequencer(repo, ['pull', '--ff-only', remote, merge]);
  const r = await git(repo, ['fetch', remote, `${merge}:refs/heads/${branch}`]);
  return { ok: true, output: (r.stdout + r.stderr).trim() };
}

// git worktree add [-b newBranch] <dir> <ref>. The caller checks dir is allowed.
async function addWorktree(repo, dir, ref, { newBranch = null } = {}) {
  assertSafeRef(ref);
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Worktree folder must be an absolute path.');
  // Resolve links on the deepest existing ancestor, then refuse anything inside a
  // .git folder or the repository's git dir: files checked out there (hooks, config)
  // would become live git configuration.
  let base = path.resolve(dir); const tail = [];
  while (!fs.existsSync(base)) { const up = path.dirname(base); if (up === base) break; tail.unshift(path.basename(base)); base = up; }
  const real = path.join(fs.realpathSync.native(base), ...tail);
  const norm = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
  if (real.split(/[\\/]+/).some((seg) => norm(seg) === '.git')) throw new Error('A worktree cannot be created inside a .git folder.');
  const gitDirs = (await git(repo, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])).stdout.split(/\r?\n/).filter(Boolean);
  for (const g of gitDirs) {
    const gr = norm(fs.realpathSync.native(g));
    const rr = norm(real);
    if (rr === gr || rr.startsWith(gr + path.sep)) throw new Error("A worktree cannot be created inside the repository's git folder.");
  }
  if (fs.existsSync(real) && !fs.statSync(real).isDirectory()) throw new Error('That path is a file, not a folder.');
  if (fs.existsSync(real) && fs.readdirSync(real).length) throw new Error('That folder already exists and is not empty.');
  dir = real;
  const args = ['worktree', 'add'];
  if (newBranch) { assertSafeRef(newBranch); args.push('-b', newBranch); }
  args.push('--', dir, ref);
  const r = await git(repo, args);
  return (r.stdout + r.stderr).trim();
}

async function cherryPick(repo, hash) {
  assertSafeRef(hash);
  return runSequencer(repo, ['cherry-pick', hash]);
}

async function revert(repo, hash) {
  assertSafeRef(hash);
  return runSequencer(repo, ['revert', '--no-edit', hash]);
}

// merge / rebase / cherry-pick / revert may stop on conflicts. That is not
// an error for the UI: report it so the resolver can open.
async function runSequencer(repo, args) {
  // git stash (apply/pop) relies on pathspec magic internally.
  const r = await git(repo, args, { allowFail: true, literal: args[0] !== 'stash' });
  if (r.code === 0) return { ok: true, output: (r.stdout + r.stderr).trim() };
  const state = await conflictState(repo);
  // Squash merges and stash apply/pop leave conflicts without a MERGE_HEAD:
  // still report them as conflicts (kind stays null: there is nothing to
  // continue or abort; resolve the files, then commit).
  if (state.kind || state.files.length) {
    return { ok: false, conflicts: state.files.length, state, output: (r.stdout + r.stderr).trim() };
  }
  const err = new Error((r.stderr || r.stdout || 'git failed').trim());
  err.stderr = r.stderr || r.stdout;
  throw err;
}

async function reset(repo, hash, mode) {
  assertSafeRef(hash);
  if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error('Unknown reset mode.');
  await git(repo, ['reset', `--${mode}`, hash]);
}

async function createTag(repo, name, { target = null, message = '' } = {}) {
  assertSafeRef(name);
  if (target) assertSafeRef(target);
  const args = ['tag'];
  if (message && message.trim()) args.push('-a', '-m', message);
  args.push(name);
  if (target) args.push(target);
  await git(repo, args);
}

async function deleteTag(repo, name) {
  assertSafeRef(name);
  await git(repo, ['tag', '-d', name]);
}

async function pushTag(repo, remote, name) {
  assertSafeName(remote); assertSafeRef(name);
  return (await git(repo, ['push', remote, `refs/tags/${name}`])).stderr;
}

// ---- Stash ("shelf") ----
function assertStashRef(ref) {
  if (typeof ref !== 'string' || !/^stash@\{\d+\}$/.test(ref)) throw new Error('Invalid stash reference.');
  return ref;
}

async function stashList(repo) {
  const r = await git(repo, ['stash', 'list', `--format=%gd${FS}%h${FS}%ci${FS}%s`], { allowFail: true });
  return parseStashList(r.stdout);
}

async function stashSave(repo, { message = '', includeUntracked = false, files = [], keepIndex = false } = {}) {
  const args = ['stash', 'push'];
  if (includeUntracked) args.push('--include-untracked');
  if (keepIndex) args.push('--keep-index');
  if (message && message.trim()) args.push('-m', message.trim());
  if (files && files.length) {
    files.forEach((f) => resolveInRepo(repo, f));
    args.push('--', ...files.map((f) => `:(literal)${f}`));
  }
  return (await git(repo, args, { literal: false })).stdout;
}

async function stashApply(repo, ref, { pop = false, index = false } = {}) {
  assertStashRef(ref);
  const args = ['stash', pop ? 'pop' : 'apply'];
  if (index) args.push('--index');
  args.push(ref);
  return runSequencer(repo, args);
}

async function stashDrop(repo, ref) {
  assertStashRef(ref);
  await git(repo, ['stash', 'drop', ref], { literal: false });
}

async function stashFiles(repo, ref) {
  assertStashRef(ref);
  // -z: raw (unquoted) paths, so non-ASCII names round-trip into stashDiff.
  // Records are STATUS\0path\0, or for renames/copies STATUS\0old\0new\0.
  const r = await git(repo, ['stash', 'show', '--include-untracked', '--name-status', '-z', ref], { allowFail: true });
  const tok = r.stdout.split('\0');
  const out = [];
  for (let i = 0; i < tok.length && tok[i];) {
    const code = tok[i];
    const two = code[0] === 'R' || code[0] === 'C';
    const p = two ? tok[i + 2] : tok[i + 1];
    if (p) out.push({ status: code[0], path: p });
    i += two ? 3 : 2;
  }
  return out;
}

async function stashDiff(repo, ref, file) {
  assertStashRef(ref);
  resolveInRepo(repo, file);
  const r = await git(repo, ['diff', `${ref}^1`, ref, '--', file], { allowFail: true });
  if (r.stdout) return r.stdout;
  // Untracked files live in the stash's third parent.
  const u = await git(repo, ['show', `${ref}^3`, '--pretty=format:', '--', file], { allowFail: true });
  return u.stdout;
}

// ---- Working tree ----
async function cleanPreview(repo) {
  const r = await git(repo, ['clean', '-nd']);
  return r.stdout.split('\n').filter(Boolean).map((l) => l.replace(/^Would remove /, ''));
}

async function clean(repo) {
  return (await git(repo, ['clean', '-fd'])).stdout;
}

// ---- Conflicts ----
async function gitDir(repo) {
  const r = await git(repo, ['rev-parse', '--absolute-git-dir'], { allowFail: true });
  return r.stdout.trim();
}

async function conflictState(repo) {
  const dir = await gitDir(repo);
  const has = (p) => dir && fs.existsSync(path.join(dir, p));
  let kind = null;
  if (has('rebase-merge') || has('rebase-apply')) kind = 'rebase';
  else if (has('MERGE_HEAD')) kind = 'merge';
  else if (has('CHERRY_PICK_HEAD')) kind = 'cherry-pick';
  else if (has('REVERT_HEAD')) kind = 'revert';
  const st = await status(repo);
  return { kind, files: st.conflicted.map((c) => ({ path: c.path, code: c.x + c.y })) };
}

async function sequencer(repo, action) {
  if (!['continue', 'abort', 'skip'].includes(action)) throw new Error('Unknown action.');
  const { kind } = await conflictState(repo);
  if (!kind) throw new Error('No merge, rebase, cherry-pick or revert is in progress.');
  if (action === 'skip' && kind !== 'rebase' && kind !== 'cherry-pick') throw new Error(`Cannot skip during a ${kind}.`);
  if (kind === 'merge' && action === 'continue') return runSequencer(repo, ['commit', '--no-edit']);
  return runSequencer(repo, [kind, `--${action}`]);
}

// Everything the 3-pane resolver needs for one conflicted file.
async function mergeData(repo, file) {
  resolveInRepo(repo, file);
  const [base, ours, theirs] = await Promise.all([
    showFile(repo, ':1', file), showFile(repo, ':2', file), showFile(repo, ':3', file),
  ]);
  const st = await conflictState(repo);
  const crlf = /\r\n/.test(ours) || /\r\n/.test(theirs);
  const eofNewline = /\n$/.test(ours || theirs || base);
  return { file, kind: st.kind, crlf, eofNewline, ...merge3(base, ours, theirs) };
}

// Write the resolved text and mark the file resolved.
// Only files git currently reports as conflicted can be written here; that
// keeps this from becoming a general "write any file" (e.g. .git/config).
async function assertConflicted(repo, file) {
  const st = await status(repo);
  const norm = (p) => p.replace(/\\/g, '/');
  if (!st.conflicted.some((c) => norm(c.path) === norm(file))) throw new Error(`${file} is not a conflicted file.`);
}

async function resolveFile(repo, file, text, { stage: doStage = true } = {}) {
  const abs = resolveInRepo(repo, file);
  if (typeof text !== 'string') throw new Error('Resolved text missing.');
  await assertConflicted(repo, file);
  // A symlinked/junction parent folder must not redirect the write elsewhere.
  const [realRepo, realParent] = await Promise.all([fsp.realpath(repo), fsp.realpath(path.dirname(abs))]);
  const relParent = path.relative(realRepo, realParent);
  if (relParent === '..' || relParent.startsWith('..' + path.sep) || path.isAbsolute(relParent)) {
    throw new Error('Refusing to write outside the repository.');
  }
  const st = await fsp.lstat(abs).catch(() => null);
  if (st && st.isSymbolicLink()) throw new Error('Refusing to write through a symlink.');
  await fsp.writeFile(abs, text, 'utf8');
  if (doStage) await git(repo, ['add', '--', file]);
}

async function checkoutSide(repo, file, side) {
  resolveInRepo(repo, file);
  if (side !== 'ours' && side !== 'theirs') throw new Error('Side must be ours or theirs.');
  await assertConflicted(repo, file);
  await git(repo, ['checkout', `--${side}`, '--', file]);
  await git(repo, ['add', '--', file]);
}

// ---- Remotes ----
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
function assertSafeName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error(`Invalid name: ${JSON.stringify(name)}`);
  return name;
}

// Only network URLs git can fetch without running anything locally:
// https://, ssh://, git://, and scp-style user@host:path. No ext::, file://,
// local paths or option-looking strings.
function assertRemoteUrl(url) {
  if (typeof url !== 'string') throw new Error('Remote URL missing.');
  const u = url.trim();
  if (u.length > 2048 || /\s/.test(u)) throw new Error('Remote URL is not valid.');
  if (/^https:\/\/[^/\s]+\/.+/i.test(u)) return u;
  if (/^ssh:\/\/[^/\s]+\/.+/i.test(u)) return u;
  if (/^git:\/\/[^/\s]+\/.+/i.test(u)) return u;
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:(?!\/\/)[^\s]+$/.test(u) && !u.startsWith('-')) return u;
  throw new Error('Remote URL must start with https://, ssh://, git:// or be user@host:path.');
}

async function remotes(repo) {
  return parseRemotes((await git(repo, ['remote', '-v'], { allowFail: true })).stdout);
}
async function addRemote(repo, name, url) {
  assertSafeName(name); assertRemoteUrl(url);
  await git(repo, ['remote', 'add', name, url.trim()]);
}
async function removeRemote(repo, name) {
  assertSafeName(name);
  await git(repo, ['remote', 'remove', name]);
}
async function renameRemote(repo, from, to) {
  assertSafeName(from); assertSafeName(to);
  await git(repo, ['remote', 'rename', from, to]);
}
async function setRemoteUrl(repo, name, url, { push = false } = {}) {
  assertSafeName(name); assertRemoteUrl(url);
  const args = ['remote', 'set-url'];
  if (push) args.push('--push');
  args.push(name, url.trim());
  await git(repo, args);
}

async function init(repo) {
  await git(repo, ['init']);
}

async function fetch(repo, { remote = null, prune = true } = {}) {
  const args = ['fetch'];
  if (remote) args.push(assertSafeName(remote)); else args.push('--all');
  if (prune) args.push('--prune');
  return (await git(repo, args)).stderr;
}

async function pull(repo, { remote = null, branch = null, rebase: useRebase = false } = {}) {
  const args = ['pull', useRebase ? '--rebase' : '--ff-only'];
  if (remote) { args.push(assertSafeName(remote)); if (branch) args.push(assertSafeRef(branch)); }
  return runSequencer(repo, args);
}

async function push(repo, { remote = null, branch = null, setUpstream = false, forceWithLease = false, tags = false } = {}) {
  const args = ['push'];
  if (setUpstream) args.push('-u');
  if (forceWithLease) args.push('--force-with-lease');
  if (tags) args.push('--tags');
  if (remote) {
    args.push(assertSafeName(remote));
    // Explicit, non-forcing refspec: the branch name can never add a "+".
    if (branch) { assertSafeRef(branch); args.push(`refs/heads/${branch}:refs/heads/${branch}`); }
  }
  const r = await git(repo, args);
  return (r.stdout + r.stderr).trim();
}

// Clone into <workspace>/<dir>. The caller passes the workspace root.
// `config` (optional): { key: value } set in the new repo AND used during the
// clone itself (git clone -c), so an account's SSH key / credential user
// applies to the clone, not only afterwards.
async function clone(workspaceRoot, url, dir, { config = null } = {}) {
  const cfgArgs = [];
  for (const [k, v] of Object.entries(config || {})) {
    if (v === null || v === undefined) continue;
    if (!CONFIG_KEY_RE.test(k)) throw new Error('Invalid config key.');
    if (/[\r\n\0]/.test(String(v))) throw new Error('Invalid config value.');
    cfgArgs.push('-c', `${k}=${v}`);
  }
  assertRemoteUrl(url);
  if (typeof dir !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/.test(dir) || /\.\.|[. ]$/.test(dir)) {
    throw new Error('Folder name may use letters, digits, space, dot, dash and underscore.');
  }
  const target = path.join(workspaceRoot, dir);
  if (path.dirname(target) !== path.resolve(workspaceRoot)) throw new Error('Folder must be directly inside the workspace.');
  if (fs.existsSync(target)) throw new Error(`A folder named "${dir}" already exists.`);
  await git(workspaceRoot, ['clone', ...cfgArgs, '--', url.trim(), dir]);
  return target;
}

// Local config values the accounts screen sets and shows.
async function getLocalConfig(repo, key) {
  return (await git(repo, ['config', '--local', '--get', key], { allowFail: true })).stdout.trim();
}
const CONFIG_KEY_RE = /^[a-z]+(\.[^\s=]+)?\.[A-Za-z]+$/;
async function setLocalConfig(repo, key, value) {
  if (!CONFIG_KEY_RE.test(key)) throw new Error('Invalid config key.');
  if (value === null) await git(repo, ['config', '--local', '--unset', key], { allowFail: true });
  else await git(repo, ['config', '--local', key, String(value)]);
}

module.exports = {
  git, isRepo, listProjects, status, diff, stage, unstage, discard, commit, lastCommitMessage,
  log, graph, commitFiles, commitDetails, commitDiff, compareFiles, compareDiff, trackedFiles, addToGitignore,
  findInnerRepos, samePath, showFile, readWorkingFile, listFiles, blame,
  fileDiff, applyHunk,
  refs, branches, checkout, checkoutRemote, createBranch, deleteBranch, deleteRemoteBranch, renameBranch,
  merge, rebase, setUpstream, updateBranch, addWorktree, cherryPick, revert, reset, createTag, deleteTag, pushTag,
  stashList, stashSave, stashApply, stashDrop, stashFiles, stashDiff,
  cleanPreview, clean, conflictState, sequencer, mergeData, resolveFile, checkoutSide,
  remotes, addRemote, removeRemote, renameRemote, setRemoteUrl,
  init, fetch, pull, push, clone, getLocalConfig, setLocalConfig,
  hostOf, resolveInRepo, assertSafeRef, assertSafeName, assertRemoteUrl, assertStashRef, MAX_UNTRACKED_DIFF,
};
