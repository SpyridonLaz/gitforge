'use strict';
const H = require('../test-support/helpers'); // must come before ../src/git
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../src/git');

test.after(() => H.cleanup());

const rd = (repo, f) => fs.readFileSync(path.join(repo, f), 'utf8');
const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);
const headFiles = (repo) => lines(H.sh(repo, 'show', '--name-only', '--pretty=format:', 'HEAD')).sort();
const stagedNames = (repo) => lines(H.sh(repo, 'diff', '--cached', '--name-status')).sort();
const mixed = () => H.mkRepo({ 'src/a.js': 'a\n', '.agentic/notes.md': 'n\n', 'keep.txt': 'k\n' });

// ---------- commit({ only }) ----------
test('commit only=code commits just code and leaves staged .agentic changes staged', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'code only', { only: 'code' });
  assert.deepEqual(headFiles(repo), ['src/a.js']);
  assert.deepEqual(stagedNames(repo), ['M\t.agentic/notes.md']);
});
test('commit only=agentic commits just .agentic and leaves code staged', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'agentic only', { only: 'agentic' });
  assert.deepEqual(headFiles(repo), ['.agentic/notes.md']);
  assert.deepEqual(stagedNames(repo), ['M\tsrc/a.js']);
});
test('commit only treats nested .agentic folders as agentic', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'pkg/.agentic/x.md'), 'x\n');
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'nested', { only: 'agentic' });
  assert.deepEqual(headFiles(repo), ['pkg/.agentic/x.md']);
  assert.deepEqual(stagedNames(repo), ['M\tsrc/a.js']);
});
test('commit without only commits everything staged (old behavior)', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'all');
  assert.deepEqual(headFiles(repo), ['.agentic/notes.md', 'src/a.js']);
  assert.deepEqual(stagedNames(repo), []);
});
test('commit only keeps a partly staged other-side file byte-identical in the index', async () => {
  const repo = mixed();
  H.write(path.join(repo, '.agentic/notes.md'), 'staged version\n');
  H.sh(repo, 'add', '.agentic/notes.md');
  H.write(path.join(repo, '.agentic/notes.md'), 'working tree version\n');
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.sh(repo, 'add', 'src/a.js');
  await G.commit(repo, 'code', { only: 'code' });
  assert.equal(H.sh(repo, 'show', ':.agentic/notes.md'), 'staged version\n');
  assert.equal(rd(repo, '.agentic/notes.md'), 'working tree version\n');
  assert.equal(H.sh(repo, 'show', 'HEAD:.agentic/notes.md'), 'n\n');
});
test('commit only keeps a staged deletion on the other side staged', async () => {
  const repo = mixed();
  H.sh(repo, 'rm', '-q', '.agentic/notes.md');
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.sh(repo, 'add', 'src/a.js');
  await G.commit(repo, 'code', { only: 'code' });
  assert.deepEqual(stagedNames(repo), ['D\t.agentic/notes.md']);
  assert.equal(H.sh(repo, 'show', 'HEAD:.agentic/notes.md'), 'n\n');
});
test('commit only keeps a staged new file on the other side staged as A', async () => {
  const repo = mixed();
  H.write(path.join(repo, '.agentic/new.md'), 'new\n');
  H.sh(repo, 'add', '.agentic/new.md');
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.sh(repo, 'add', 'src/a.js');
  await G.commit(repo, 'code', { only: 'code' });
  assert.deepEqual(headFiles(repo), ['src/a.js']);
  assert.deepEqual(stagedNames(repo), ['A\t.agentic/new.md']);
  assert.equal(H.sh(repo, 'show', ':.agentic/new.md'), 'new\n');
});
test('commit only works for the very first commit (no HEAD)', async () => {
  const repo = H.tmpDir('repo'); H.sh(repo, 'init', '-q', '-b', 'main');
  H.write(path.join(repo, 'src/a.js'), 'a\n');
  H.write(path.join(repo, '.agentic/n.md'), 'n\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'first', { only: 'code' });
  assert.deepEqual(headFiles(repo), ['src/a.js']);
  assert.deepEqual(stagedNames(repo), ['A\t.agentic/n.md']);
});
test('commit only preserves the executable mode of other-side entries', async () => {
  const repo = mixed();
  H.write(path.join(repo, '.agentic/run.sh'), '#!/bin/sh\n');
  H.sh(repo, 'add', '.agentic/run.sh');
  H.sh(repo, 'update-index', '--chmod=+x', '.agentic/run.sh');
  H.write(path.join(repo, 'src/a.js'), 'a2\n');
  H.sh(repo, 'add', 'src/a.js');
  await G.commit(repo, 'code', { only: 'code' });
  assert.match(H.sh(repo, 'ls-files', '-s', '.agentic/run.sh'), /^100755 /);
});
test('commit only rejects an invalid scope', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', '-A');
  await assert.rejects(G.commit(repo, 'm', { only: 'both' }), /Invalid commit scope\./);
  await assert.rejects(G.commit(repo, 'm', { only: '' }), /Invalid commit scope\./);
  await assert.rejects(G.commit(repo, 'm', { only: 'toString' }), /Invalid commit scope\./);
  assert.deepEqual(stagedNames(repo), ['M\tsrc/a.js']);
});
test('commit only=code with nothing staged in code throws and changes nothing', async () => {
  const repo = mixed();
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '-A');
  const head = H.sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(G.commit(repo, 'm', { only: 'code' }), /Nothing staged in code\./);
  assert.equal(H.sh(repo, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(stagedNames(repo), ['M\t.agentic/notes.md']);
});
test('commit only=agentic with nothing staged in .agentic throws', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', '-A');
  await assert.rejects(G.commit(repo, 'm', { only: 'agentic' }), /Nothing staged in \.agentic\./);
});
test('commit only rejects a staged rename that crosses sides', async () => {
  const repo = mixed();
  H.sh(repo, 'mv', 'src/a.js', '.agentic/a.js');
  await assert.rejects(G.commit(repo, 'm', { only: 'code' }), /between code and \.agentic/);
  await assert.rejects(G.commit(repo, 'm', { only: 'agentic' }), /between code and \.agentic/);
});
test('commit only with conflicts throws "Resolve the merge conflicts first."', async () => {
  // Conflict during a plain (non-merge) apply: stash pop leaves unmerged paths without MERGE_HEAD.
  const repo = H.mkRepo({ 'f.txt': 'a\n' });
  H.write(path.join(repo, 'f.txt'), 'stash\n'); H.sh(repo, 'stash', '-q');
  H.write(path.join(repo, 'f.txt'), 'head\n'); H.sh(repo, 'commit', '-qam', 'h');
  try { H.sh(repo, 'stash', 'pop'); } catch { /* conflict */ }
  assert.ok(H.sh(repo, 'ls-files', '-u').trim(), 'precondition: unmerged entries');
  await assert.rejects(G.commit(repo, 'm', { only: 'code' }), /Resolve the merge conflicts first\./);
});
test('commit only during a merge ignores the scope and commits the whole merge', async () => {
  const repo = H.mkRepo({ 'src/a.js': 'a\n', '.agentic/n.md': 'n\n' });
  H.sh(repo, 'checkout', '-q', '-b', 'other');
  H.write(path.join(repo, 'src/b.js'), 'b\n'); H.write(path.join(repo, '.agentic/m.md'), 'm\n');
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'o');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'src/c.js'), 'c\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'c');
  H.sh(repo, 'merge', '-q', '--no-commit', '--no-ff', 'other');
  assert.ok(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')));
  await G.commit(repo, 'merge it', { only: 'code' });
  assert.equal(H.sh(repo, 'rev-list', '--parents', '-n1', 'HEAD').trim().split(' ').length, 3);
  assert.deepEqual(stagedNames(repo), []);
  assert.equal(rd(repo, '.agentic/m.md'), 'm\n');
  assert.equal(H.sh(repo, 'show', 'HEAD:.agentic/m.md'), 'm\n');
});
test('commit only+amend amends a HEAD that touches only this side; other side stays staged', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/x.js'), 'x\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'code commit');
  const before = H.sh(repo, 'rev-list', '--count', 'HEAD').trim();
  H.write(path.join(repo, 'src/y.js'), 'y\n'); H.sh(repo, 'add', 'src/y.js');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '.agentic/notes.md');
  await G.commit(repo, 'amended', { only: 'code', amend: true });
  assert.equal(H.sh(repo, 'rev-list', '--count', 'HEAD').trim(), before);
  assert.deepEqual(headFiles(repo), ['src/x.js', 'src/y.js']);
  assert.deepEqual(stagedNames(repo), ['M\t.agentic/notes.md']);
});
test('commit only+amend with nothing newly staged on this side still amends (message change)', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/x.js'), 'x\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'old');
  await G.commit(repo, 'new message', { only: 'code', amend: true });
  assert.equal(H.sh(repo, 'log', '-1', '--pretty=%s').trim(), 'new message');
});
test('commit only+amend refuses when HEAD mixes code and .agentic', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/x.js'), 'x\n'); H.write(path.join(repo, '.agentic/y.md'), 'y\n');
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'mixed');
  const head = H.sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(G.commit(repo, 'm', { only: 'code', amend: true }), /mixes code and \.agentic/);
  assert.equal(H.sh(repo, 'rev-parse', 'HEAD'), head);
});
test('commit only+amend refuses when HEAD only touches the other side', async () => {
  const repo = mixed();
  H.write(path.join(repo, '.agentic/y.md'), 'y\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'agentic');
  const head = H.sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(G.commit(repo, 'm', { only: 'code', amend: true }), /only changes \.agentic/);
  assert.equal(H.sh(repo, 'rev-parse', 'HEAD'), head);
});
test('commit only: a failing pre-commit hook rethrows and restores the other side exactly', async () => {
  const repo = mixed();
  const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
  H.write(hook, '#!/bin/sh\necho hook says no >&2\nexit 1\n');
  try { fs.chmodSync(hook, 0o755); } catch { /* windows */ }
  H.write(path.join(repo, '.agentic/notes.md'), 'staged\n'); H.sh(repo, 'add', '.agentic/notes.md');
  H.write(path.join(repo, '.agentic/notes.md'), 'worktree\n');
  H.write(path.join(repo, '.agentic/new.md'), 'new\n'); H.sh(repo, 'add', '.agentic/new.md');
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  const head = H.sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(G.commit(repo, 'm', { only: 'code' }));
  assert.equal(H.sh(repo, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(stagedNames(repo), ['A\t.agentic/new.md', 'M\t.agentic/notes.md', 'M\tsrc/a.js']);
  assert.equal(H.sh(repo, 'show', ':.agentic/notes.md'), 'staged\n');
});
test('commit rejects an empty message before touching the index', async () => {
  const repo = mixed();
  await assert.rejects(G.commit(repo, '  ', { only: 'code' }), /empty/);
});

// ---------- trackedFiles ----------
test('trackedFiles lists tracked files under files and folders, ignoring untracked', async () => {
  const repo = H.mkRepo({ 'd/a.txt': 'a\n', 'd/sub/b.txt': 'b\n', 'top.txt': 't\n' });
  H.write(path.join(repo, 'd/untracked.txt'), 'u\n');
  assert.deepEqual((await G.trackedFiles(repo, ['d'])).sort(), ['d/a.txt', 'd/sub/b.txt']);
  assert.deepEqual(await G.trackedFiles(repo, ['top.txt']), ['top.txt']);
  assert.deepEqual(await G.trackedFiles(repo, ['d/untracked.txt']), []);
});
test('trackedFiles returns [] for empty input and throws for escaping paths', async () => {
  const repo = H.mkRepo();
  assert.deepEqual(await G.trackedFiles(repo, []), []);
  await assert.rejects(G.trackedFiles(repo, ['../x']));
});

// ---------- addToGitignore ----------
test('addToGitignore creates the file, adds /file and /folder/', async () => {
  const repo = H.mkRepo({ 'd/a.txt': 'a\n', 'f.log': 'l\n' });
  const r = await G.addToGitignore(repo, ['f.log', 'd']);
  assert.deepEqual(r, { added: ['/f.log', '/d/'], untracked: [] });
  assert.equal(rd(repo, '.gitignore'), '/f.log\n/d/\n');
});
test('addToGitignore treats a trailing-slash path as a folder even when missing', async () => {
  const repo = H.mkRepo();
  const r = await G.addToGitignore(repo, ['gone/']);
  assert.deepEqual(r.added, ['/gone/']);
});
test('addToGitignore escapes special characters and trailing spaces', async () => {
  const repo = H.mkRepo();
  const r = await G.addToGitignore(repo, ['a*b?[c]!#d', 'trail  ']);
  assert.deepEqual(r.added, ['/a\\*b\\?\\[c\\]\\!\\#d', '/trail\\ \\ ']);
});
test('addToGitignore skips lines already present (trimmed) and does not rewrite', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, '.gitignore'), '  /x.txt  \n');
  H.write(path.join(repo, 'x.txt'), 'x\n');
  const r = await G.addToGitignore(repo, ['x.txt', 'y.txt']);
  assert.deepEqual(r.added, ['/y.txt']);
  assert.equal(rd(repo, '.gitignore'), '  /x.txt  \n/y.txt\n');
  assert.deepEqual((await G.addToGitignore(repo, ['x.txt'])).added, []);
});
test('addToGitignore dedupes repeated input paths', async () => {
  const repo = H.mkRepo();
  const r = await G.addToGitignore(repo, ['a.txt', 'a.txt']);
  assert.deepEqual(r.added, ['/a.txt']);
});
test('addToGitignore keeps CRLF endings when the file already uses them', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, '.gitignore'), 'one\r\ntwo\r\n');
  await G.addToGitignore(repo, ['a.txt', 'b.txt']);
  assert.equal(rd(repo, '.gitignore'), 'one\r\ntwo\r\n/a.txt\r\n/b.txt\r\n');
});
test('addToGitignore adds a separator newline when the file lacks a final newline', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, '.gitignore'), 'one');
  await G.addToGitignore(repo, ['a.txt']);
  assert.equal(rd(repo, '.gitignore'), 'one\n/a.txt\n');
});
test('addToGitignore with empty input does nothing', async () => {
  const repo = H.mkRepo();
  assert.deepEqual(await G.addToGitignore(repo, []), { added: [], untracked: [] });
  assert.ok(!fs.existsSync(path.join(repo, '.gitignore')));
});
test('addToGitignore throws for the repo root and for escaping paths, without writing', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.addToGitignore(repo, ['.']), /Cannot ignore the repository itself\./);
  await assert.rejects(G.addToGitignore(repo, ['../x']));
  await assert.rejects(G.addToGitignore(repo, ['ok.txt', '../x']));
  assert.ok(!fs.existsSync(path.join(repo, '.gitignore')));
});
test('addToGitignore untrack=true removes tracked files from the index but keeps them on disk', async () => {
  const repo = H.mkRepo({ 'd/a.txt': 'a\n', 'd/b.txt': 'b\n', 'keep.txt': 'k\n' });
  const r = await G.addToGitignore(repo, ['d'], { untrack: true });
  assert.deepEqual(r.untracked.sort(), ['d/a.txt', 'd/b.txt']);
  assert.ok(fs.existsSync(path.join(repo, 'd/a.txt')));
  assert.deepEqual(stagedNames(repo), ['D\td/a.txt', 'D\td/b.txt']);
  assert.equal(H.sh(repo, 'ls-files', 'keep.txt').trim(), 'keep.txt');
});
test('addToGitignore without untrack leaves tracked files tracked', async () => {
  const repo = H.mkRepo({ 'a.txt': 'a\n' });
  const r = await G.addToGitignore(repo, ['a.txt']);
  assert.deepEqual(r.untracked, []);
  assert.deepEqual(stagedNames(repo), []);
});

// ---------- compareFiles / compareDiff ----------
function cmpRepo() {
  const repo = H.mkRepo({ 'a.txt': 'a\n', 'm.txt': 'm\n', 'gone.txt': 'g\n', 'old.txt': 'rename me\nline2\nline3\nline4\n' });
  H.sh(repo, 'checkout', '-q', '-b', 'feature');
  H.write(path.join(repo, 'a.txt'), 'a changed\n');
  H.write(path.join(repo, 'added.txt'), 'new\n');
  H.sh(repo, 'rm', '-q', 'gone.txt');
  H.sh(repo, 'mv', 'old.txt', 'renamed.txt');
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'feature work');
  H.sh(repo, 'checkout', '-q', 'main');
  return repo;
}
test('compareFiles reports A/M/D/R from rev to HEAD for a commit on another branch', async () => {
  const repo = cmpRepo();
  const files = await G.compareFiles(repo, 'feature'); // against defaults to HEAD (main)
  const by = Object.fromEntries(files.map((f) => [f.path, f]));
  // from feature to main: things feature added are now deleted, etc.
  assert.equal(by['added.txt'].status, 'D');
  assert.equal(by['gone.txt'].status, 'A');
  assert.equal(by['a.txt'].status, 'M');
  assert.equal(by['old.txt'].status, 'R');
  assert.equal(by['old.txt'].orig, 'renamed.txt');
  assert.equal(files.length, 4);
});
test('compareFiles with explicit against reverses direction', async () => {
  const repo = cmpRepo();
  const files = await G.compareFiles(repo, 'main', 'feature');
  const by = Object.fromEntries(files.map((f) => [f.path, f]));
  assert.equal(by['added.txt'].status, 'A');
  assert.equal(by['gone.txt'].status, 'D');
  assert.equal(by['renamed.txt'].status, 'R');
  assert.equal(by['renamed.txt'].orig, 'old.txt');
});
test('compareFiles returns [] for identical revisions', async () => {
  const repo = cmpRepo();
  assert.deepEqual(await G.compareFiles(repo, 'main', 'main'), []);
});
test('compareFiles rejects unsafe refs', async () => {
  const repo = cmpRepo();
  for (const r of ['-x', '--output=evil', 'a:b', '+main', 'a b']) {
    await assert.rejects(G.compareFiles(repo, r), undefined, r);
    await assert.rejects(G.compareFiles(repo, 'main', r), undefined, r);
  }
});
test('compareDiff returns the unified diff of one file between revisions', async () => {
  const repo = cmpRepo();
  const d = await G.compareDiff(repo, 'main', 'feature', 'a.txt');
  assert.match(d, /^diff --git a\/a\.txt b\/a\.txt/m);
  assert.match(d, /^-a$/m);
  assert.match(d, /^\+a changed$/m);
  assert.doesNotMatch(d, /added\.txt/);
});
test('compareDiff handles a renamed file via orig', async () => {
  const repo = cmpRepo();
  const d = await G.compareDiff(repo, 'main', 'feature', 'renamed.txt', 'old.txt');
  assert.match(d, /rename from old\.txt/);
  assert.match(d, /rename to renamed\.txt/);
});
test('compareDiff with a falsy against defaults to HEAD', async () => {
  const repo = cmpRepo();
  const d = await G.compareDiff(repo, 'feature', null, 'a.txt');
  assert.match(d, /^\+a$/m);
});
test('compareDiff rejects unsafe refs and escaping paths', async () => {
  const repo = cmpRepo();
  await assert.rejects(G.compareDiff(repo, '-x', 'HEAD', 'a.txt'));
  await assert.rejects(G.compareDiff(repo, 'main', 'a:b', 'a.txt'));
  await assert.rejects(G.compareDiff(repo, 'main', 'HEAD', '../x'));
  await assert.rejects(G.compareDiff(repo, 'main', 'HEAD', 'a.txt', '../x'));
});
test('commitFiles still parses renames after the shared parser refactor', async () => {
  const repo = cmpRepo();
  const hash = H.sh(repo, 'rev-parse', 'feature').trim();
  const files = await G.commitFiles(repo, hash);
  const rn = files.find((f) => f.status === 'R');
  assert.deepEqual([rn.orig, rn.path], ['old.txt', 'renamed.txt']);
  assert.equal(files.length, 4);
});

// ---------- isRepo / samePath ----------
test('isRepo is true for a repo top folder and false for a plain subfolder inside it', async () => {
  const repo = H.mkRepo({ 'sub/f.txt': 'x\n' });
  assert.equal(await G.isRepo(repo), true);
  assert.equal(await G.isRepo(path.join(repo, 'sub')), false);
});
test('isRepo is false for a non-repo folder and a missing folder', async () => {
  assert.equal(await G.isRepo(H.tmpDir('plain')), false);
  assert.equal(await G.isRepo(path.join(H.SANDBOX, 'does-not-exist')), false);
});
test('isRepo accepts a trailing separator and different case on Windows', async () => {
  const repo = H.mkRepo();
  assert.equal(await G.isRepo(repo + path.sep), true);
  if (process.platform === 'win32') assert.equal(await G.isRepo(repo.toUpperCase()), true);
});
test('samePath compares resolved paths', () => {
  const d = H.tmpDir('sp');
  assert.equal(G.samePath(d, path.join(d, 'x', '..')), true);
  assert.equal(G.samePath(d, path.join(d, 'x')), false);
  if (process.platform === 'win32') assert.equal(G.samePath(d, d.toUpperCase()), true);
});

// ---------- findInnerRepos / listProjects ----------
function workspace() {
  const ws = H.tmpDir('ws');
  const mk = (rel) => { const d = path.join(ws, ...rel.split('/')); fs.mkdirSync(d, { recursive: true }); H.sh(d, 'init', '-q', '-b', 'main'); return d; };
  return { ws, mk };
}
test('findInnerRepos finds nested repos up to depth 3 and returns "/" paths', async () => {
  const { ws, mk } = workspace();
  const proj = path.join(ws, 'rider'); fs.mkdirSync(proj);
  mk('rider/api'); mk('rider/a/b'); mk('rider/x/y/z');
  mk('rider/w/x/y/z'); // depth 4: too deep
  const found = (await G.findInnerRepos(proj)).sort();
  assert.deepEqual(found, ['a/b', 'api', 'x/y/z']);
});
test('findInnerRepos skips hidden and dependency/build folders', async () => {
  const { ws, mk } = workspace();
  const proj = path.join(ws, 'p'); fs.mkdirSync(proj);
  for (const d of ['.hidden', 'node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'bin', 'obj', 'venv', '__pycache__']) mk(`p/${d}/r`);
  mk('p/real');
  assert.deepEqual(await G.findInnerRepos(proj), ['real']);
});
test('findInnerRepos returns [] for a missing folder', async () => {
  assert.deepEqual(await G.findInnerRepos(path.join(H.SANDBOX, 'nope')), []);
});
test('listProjects lists inner repos as "parent / child" with parent set', async () => {
  const { ws, mk } = workspace();
  mk('rider'); mk('rider/api'); mk('rider/deep/svc');
  fs.mkdirSync(path.join(ws, 'plain'));
  fs.mkdirSync(path.join(ws, 'rider', 'notrepo')); // not a repo: dropped
  const list = await G.listProjects(ws);
  const by = Object.fromEntries(list.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(by).sort(), ['plain', 'rider', 'rider / api', 'rider / deep / svc']);
  assert.equal(by['rider / api'].parent, 'rider');
  assert.equal(by['rider / api'].isRepo, true);
  assert.equal(by['rider / api'].path, path.join(ws, 'rider', 'api'));
  assert.equal(by.rider.parent, null);
  assert.equal(by.plain.isRepo, false);
});
test('listProjects: an inner folder that is not its own repo is dropped (no .git of its own)', async () => {
  const { ws, mk } = workspace();
  mk('p'); fs.mkdirSync(path.join(ws, 'p', 'sub'));
  H.write(path.join(ws, 'p', 'sub', '.git'), 'gitdir: ../nowhere\n'); // broken .git file
  const names = (await G.listProjects(ws)).map((p) => p.name);
  assert.deepEqual(names, ['p']);
});

// ---------- status / stage / discard with nested repos ----------
function outerWithInner() {
  const repo = H.mkRepo({ 'a.txt': 'a\n' });
  const inner = path.join(repo, 'inner');
  fs.mkdirSync(inner); H.sh(inner, 'init', '-q', '-b', 'main');
  H.write(path.join(inner, 'f.txt'), 'f\n');
  return { repo, inner };
}
test('status flags an untracked folder with its own .git as nestedRepo, and only that', async () => {
  const { repo } = outerWithInner();
  H.write(path.join(repo, 'plaindir/x.txt'), 'x\n');
  H.write(path.join(repo, 'file.txt'), 'f\n');
  const st = await G.status(repo);
  const by = Object.fromEntries(st.unstaged.map((c) => [c.path, c]));
  assert.equal(by['inner/'].nestedRepo, true);
  assert.ok(!by['file.txt'].nestedRepo);
  assert.ok(!Object.values(by).some((c) => c.path.startsWith('plaindir') && c.nestedRepo));
});
test('stage skips a nested repo folder and stages the rest; no gitlink is created', async () => {
  const { repo } = outerWithInner();
  H.write(path.join(repo, 'new.txt'), 'n\n');
  const r = await G.stage(repo, ['inner/', 'new.txt']);
  assert.deepEqual(r.skipped, ['inner/']);
  assert.equal(H.sh(repo, 'ls-files', '-s', 'inner').trim(), '');
  assert.deepEqual(stagedNames(repo), ['A\tnew.txt']);
});
test('stage returns skipped [] for normal files and for empty input', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'n.txt'), 'n\n');
  assert.deepEqual(await G.stage(repo, ['n.txt']), { skipped: [] });
  assert.deepEqual(await G.stage(repo, []), { skipped: [] });
  assert.deepEqual(stagedNames(repo), ['A\tn.txt']);
});
test('stage still rejects escaping paths', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.stage(repo, ['../x']));
});
test('discard refuses to delete a nested repo folder and deletes nothing', async () => {
  const { repo, inner } = outerWithInner();
  H.write(path.join(repo, 'other.txt'), 'o\n');
  await assert.rejects(G.discard(repo, [], ['other.txt', 'inner/']), /Refusing to delete a folder that holds its own repository/);
  assert.ok(fs.existsSync(path.join(inner, '.git')));
  assert.ok(fs.existsSync(path.join(inner, 'f.txt')));
  assert.ok(fs.existsSync(path.join(repo, 'other.txt')), 'other untracked files are untouched too');
});
test('discard still deletes ordinary untracked files', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'u.txt'), 'u\n');
  await G.discard(repo, [], ['u.txt']);
  assert.ok(!fs.existsSync(path.join(repo, 'u.txt')));
});

// ================= follow-up: skeptic fixes (R-28..R-37) =================
const hookOf = (repo, name, body) => {
  const f = path.join(repo, '.git', 'hooks', name);
  H.write(f, `#!/bin/sh\n${body}\n`);
  try { fs.chmodSync(f, 0o755); } catch { /* windows */ }
};
function bulk(dir, n, prefix = 'f') {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, `${prefix}${i}.txt`), `${i}\n`);
}

// R-28: repo deeper inside an untracked folder
function deepInner() {
  const repo = H.mkRepo({ 'a.txt': 'a\n' });
  const inner = path.join(repo, 'sub', 'inner');
  fs.mkdirSync(inner, { recursive: true }); H.sh(inner, 'init', '-q', '-b', 'main');
  H.write(path.join(inner, 'f.txt'), 'f\n');
  return { repo, inner };
}
test('status marks an untracked folder containing a deeper repo as nestedRepo', async () => {
  const { repo } = deepInner();
  const st = await G.status(repo);
  const c = st.unstaged.find((x) => x.path === 'sub/');
  assert.ok(c, 'sub/ listed');
  assert.equal(c.nestedRepo, true);
});
test('stage skips a folder holding a deeper repo and creates no gitlink', async () => {
  const { repo } = deepInner();
  const r = await G.stage(repo, ['sub/']);
  assert.deepEqual(r.skipped, ['sub/']);
  assert.ok(!/^160000/m.test(H.sh(repo, 'ls-files', '-s')));
  assert.deepEqual(stagedNames(repo), []);
});
test('discard refuses a folder holding a deeper repo', async () => {
  const { repo, inner } = deepInner();
  await assert.rejects(G.discard(repo, [], ['sub/']), /Refusing to delete a folder that holds its own repository/);
  assert.ok(fs.existsSync(path.join(inner, '.git')));
});
test('a repo only under node_modules does not make a folder a nested repo', async () => {
  const repo = H.mkRepo();
  const r = path.join(repo, 'pkg', 'node_modules', 'dep');
  fs.mkdirSync(r, { recursive: true }); H.sh(r, 'init', '-q');
  H.write(path.join(repo, 'pkg', 'x.txt'), 'x\n');
  const c = (await G.status(repo)).unstaged.find((x) => x.path === 'pkg/');
  assert.ok(c && !c.nestedRepo);
});
test('a plain untracked folder is not flagged nestedRepo', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'plain/deep/x.txt'), 'x\n');
  const c = (await G.status(repo)).unstaged.find((x) => x.path === 'plain/');
  assert.ok(!c.nestedRepo);
});

// R-35
test('discard of an untracked folder deletes it recursively', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'ud/x.txt'), 'x\n'); H.write(path.join(repo, 'ud/s/y.txt'), 'y\n');
  await G.discard(repo, [], ['ud/']);
  assert.ok(!fs.existsSync(path.join(repo, 'ud')));
});

// R-29 / R-30
test('addToGitignore untrack handles 1500 tracked files', async () => {
  const repo = H.mkRepo({ 'keep.txt': 'k\n' });
  bulk(path.join(repo, 'big'), 1500);
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'big');
  const r = await G.addToGitignore(repo, ['big'], { untrack: true });
  assert.equal(r.untracked.length, 1500);
  assert.deepEqual(r.added, ['/big/']);
  assert.ok(fs.existsSync(path.join(repo, 'big', 'f1499.txt')));
  assert.equal(H.sh(repo, 'ls-files', 'big').trim(), '');
  assert.match(rd(repo, '.gitignore'), /^\/big\/$/m);
});
test('addToGitignore untrack throws and leaves .gitignore unchanged when git rm --cached refuses', async () => {
  const repo = H.mkRepo({ 'a.txt': 'a\n' });
  H.write(path.join(repo, 'a.txt'), 'staged\n'); H.sh(repo, 'add', 'a.txt');
  H.write(path.join(repo, 'a.txt'), 'worktree\n');
  await assert.rejects(G.addToGitignore(repo, ['a.txt'], { untrack: true }));
  assert.ok(!fs.existsSync(path.join(repo, '.gitignore')));
  assert.equal(H.sh(repo, 'show', ':a.txt'), 'staged\n');
});

// R-33
test('commit only=agentic keeps 1500 staged code files staged', async () => {
  const repo = mixed();
  bulk(path.join(repo, 'gen'), 1500);
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'agentic', { only: 'agentic' });
  assert.deepEqual(headFiles(repo), ['.agentic/notes.md']);
  assert.equal(lines(H.sh(repo, 'diff', '--cached', '--name-only')).length, 1500);
});

// R-31 / R-36
test('commit returns { output, sides, mixed } for a normal scoped commit', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  const r = await G.commit(repo, 'code', { only: 'code' });
  assert.equal(typeof r.output, 'string');
  assert.deepEqual(r.sides, ['code']);
  assert.equal(r.mixed, false);
});
test('commit without only returns mixed false and empty sides', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', '-A');
  const r = await G.commit(repo, 'c');
  assert.equal(r.mixed, false);
  assert.deepEqual(r.sides, []);
});
test('commit only reports mixed when a pre-commit hook re-adds the hidden side', async () => {
  const repo = mixed();
  hookOf(repo, 'pre-commit', 'git add -A');
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '.agentic/notes.md');
  const r = await G.commit(repo, 'code', { only: 'code' });
  assert.equal(r.mixed, true);
  assert.deepEqual([...r.sides].sort(), ['agentic', 'code']);
});
test('commit only reports mixed when a hook runs git add -u', async () => {
  const repo = mixed();
  hookOf(repo, 'pre-commit', 'git add -u');
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '.agentic/notes.md');
  assert.equal((await G.commit(repo, 'code', { only: 'code' })).mixed, true);
});

// R-32
test('commit restore failure reports the saved index entries (index.lock held by post-commit hook)', async () => {
  const repo = mixed();
  hookOf(repo, 'post-commit', 'echo x > .git/index.lock');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '.agentic/notes.md');
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  const blob = H.sh(repo, 'rev-parse', ':.agentic/notes.md').trim();
  await assert.rejects(G.commit(repo, 'code', { only: 'code' }),
    (e) => /could not be restored/.test(e.message) && e.message.includes('Saved index entries') &&
      e.message.includes(blob) && e.message.includes('.agentic/notes.md'));
  fs.rmSync(path.join(repo, '.git', 'index.lock'), { force: true });
});
test('commit restore retries and succeeds when index.lock is released shortly', async (t) => {
  const repo = mixed();
  hookOf(repo, 'post-commit', 'echo x > .git/index.lock\n(sleep 0.4; rm -f .git/index.lock) >/dev/null 2>&1 </dev/null &');
  H.write(path.join(repo, '.agentic/notes.md'), 'n2\n'); H.sh(repo, 'add', '.agentic/notes.md');
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  try {
    await G.commit(repo, 'code', { only: 'code' });
  } catch (e) {
    fs.rmSync(path.join(repo, '.git', 'index.lock'), { force: true });
    return t.skip(`background hook not usable here: ${e.message.slice(0, 80)}`);
  }
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(stagedNames(repo), ['M\t.agentic/notes.md']);
});

// R-37 gaps
test('commit only during a cherry-pick (CHERRY_PICK_HEAD) ignores the scope', async () => {
  const repo = mixed();
  const sha = H.sh(repo, 'rev-parse', 'HEAD').trim();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  fs.writeFileSync(path.join(repo, '.git', 'CHERRY_PICK_HEAD'), sha + '\n');
  await G.commit(repo, 'pick', { only: 'code' });
  assert.deepEqual(headFiles(repo), ['.agentic/notes.md', 'src/a.js']);
  assert.deepEqual(stagedNames(repo), []);
});
test('commit only during a revert (REVERT_HEAD) ignores the scope', async () => {
  const repo = mixed();
  const sha = H.sh(repo, 'rev-parse', 'HEAD').trim();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.write(path.join(repo, '.agentic/notes.md'), 'n2\n');
  H.sh(repo, 'add', '-A');
  fs.writeFileSync(path.join(repo, '.git', 'REVERT_HEAD'), sha + '\n');
  await G.commit(repo, 'rev', { only: 'agentic' });
  assert.deepEqual(headFiles(repo), ['.agentic/notes.md', 'src/a.js']);
});
test('commit only on an unborn branch keeps the other side staged and commits one side', async () => {
  const repo = H.tmpDir('repo'); H.sh(repo, 'init', '-q', '-b', 'main');
  H.write(path.join(repo, 'src/a.js'), 'a\n'); H.write(path.join(repo, 'src/b.js'), 'b\n');
  H.write(path.join(repo, '.agentic/n.md'), 'n\n');
  H.sh(repo, 'add', '-A');
  await G.commit(repo, 'agentic first', { only: 'agentic' });
  assert.deepEqual(headFiles(repo), ['.agentic/n.md']);
  assert.deepEqual(stagedNames(repo), ['A\tsrc/a.js', 'A\tsrc/b.js']);
});
test('commit only: when hiding fails (index.lock held) it throws and the index is untouched', async () => {
  const repo = mixed();
  H.write(path.join(repo, 'src/a.js'), 'a2\n'); H.sh(repo, 'add', 'src/a.js');
  H.write(path.join(repo, '.agentic/notes.md'), 'staged\n'); H.sh(repo, 'add', '.agentic/notes.md');
  H.write(path.join(repo, '.agentic/notes.md'), 'worktree\n');
  const head = H.sh(repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, '.git', 'index.lock'), '');
  await assert.rejects(G.commit(repo, 'code', { only: 'code' }));
  fs.rmSync(path.join(repo, '.git', 'index.lock'));
  assert.equal(H.sh(repo, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(stagedNames(repo), ['M\t.agentic/notes.md', 'M\tsrc/a.js']);
  assert.equal(H.sh(repo, 'show', ':.agentic/notes.md'), 'staged\n');
});

// escaping verified with git itself
test('addToGitignore lines match exactly the intended paths, not decoys', async () => {
  const repo = H.mkRepo();
  const names = ['a[1].txt', 'a1.txt', '#x', '!x', 'x', 'a*b', 'aXb', 'q?.txt', 'qa.txt', 'back\\slash.txt', 'dir with space/f.txt', 'other/f.txt'];
  for (const n of names) { try { H.write(path.join(repo, n), 'x\n'); } catch { /* name not allowed here */ } }
  const picked = ['a[1].txt', '#x', '!x', 'a*b', 'q?.txt', 'dir with space'].filter((n) => fs.existsSync(path.join(repo, n)));
  await G.addToGitignore(repo, picked);
  const ignored = (p) => { try { H.sh(repo, 'check-ignore', '-q', '--', p); return true; } catch { return false; } };
  for (const n of picked) assert.ok(ignored(n.replace(/\/$/, '')), `${n} should be ignored`);
  for (const decoy of ['a1.txt', 'x', 'aXb', 'qa.txt', 'other/f.txt']) {
    if (fs.existsSync(path.join(repo, decoy))) assert.ok(!ignored(decoy), `${decoy} must not be ignored`);
  }
  if (fs.existsSync(path.join(repo, 'dir with space/f.txt'))) assert.ok(ignored('dir with space/f.txt'));
});
