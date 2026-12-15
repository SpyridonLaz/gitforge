'use strict';
const H = require('../test-support/helpers'); // must come before ../src/git
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../src/git');

test.after(() => H.cleanup());

const ROOT = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const cfg = (repo, k) => { try { return H.sh(repo, 'config', '--get', k).trim(); } catch { return ''; } };
const rev = (repo, r) => H.sh(repo, 'rev-parse', r).trim();

// A working clone of a bare remote with main pushed, plus a second clone to push new commits from.
function withRemote() {
  const bare = H.mkBare();
  const repo = H.mkRepo({ 'a.txt': 'one\n' });
  H.sh(repo, 'remote', 'add', 'origin', H.slash(bare));
  H.sh(repo, 'push', '-q', '-u', 'origin', 'main');
  const other = H.tmpDir('other');
  H.sh(other, 'clone', '-q', H.slash(bare), '.');
  const pushFrom = (file, text, msg = 'upstream') => {
    H.write(path.join(other, file), text);
    H.sh(other, 'add', '-A'); H.sh(other, 'commit', '-q', '-m', msg);
    H.sh(other, 'push', '-q', 'origin', 'HEAD');
  };
  return { bare, repo, other, pushFrom };
}

// ---------- updateBranch ----------
test('updateBranch fast-forwards the current branch', async () => {
  const { repo, pushFrom } = withRemote();
  pushFrom('b.txt', 'b\n');
  const r = await G.updateBranch(repo, 'main');
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(path.join(repo, 'b.txt')));
  assert.equal(rev(repo, 'HEAD'), rev(repo, 'origin/main'));
});
test('updateBranch fast-forwards a non-current branch without checking it out', async () => {
  const { repo, pushFrom } = withRemote();
  H.sh(repo, 'branch', 'side');           // side at the same commit as main
  H.sh(repo, 'branch', '--set-upstream-to=origin/main', 'side');
  pushFrom('b.txt', 'b\n');
  const before = rev(repo, 'side');
  const r = await G.updateBranch(repo, 'side');
  assert.equal(r.ok, true);
  assert.notEqual(rev(repo, 'side'), before);
  assert.equal(rev(repo, 'side'), rev(repo, 'origin/main'));
  assert.equal(H.sh(repo, 'symbolic-ref', '--short', 'HEAD').trim(), 'main');
  assert.ok(!fs.existsSync(path.join(repo, 'b.txt')));
});
test('updateBranch rejects a non-fast-forward update of a non-current branch', async () => {
  const { repo, pushFrom } = withRemote();
  H.sh(repo, 'branch', 'side');
  H.sh(repo, 'branch', '--set-upstream-to=origin/main', 'side');
  H.sh(repo, 'checkout', '-q', 'side');
  H.write(path.join(repo, 'local.txt'), 'l\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'local');
  H.sh(repo, 'checkout', '-q', 'main');
  pushFrom('b.txt', 'b\n');
  const before = rev(repo, 'side');
  await assert.rejects(() => G.updateBranch(repo, 'side'));
  assert.equal(rev(repo, 'side'), before);
});
test('updateBranch rejects a diverged current branch (ff-only) with git\'s fast-forward error', async () => {
  const { repo, pushFrom } = withRemote();
  H.write(path.join(repo, 'local.txt'), 'l\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'local');
  pushFrom('b.txt', 'b\n');
  const before = rev(repo, 'HEAD');
  await assert.rejects(() => G.updateBranch(repo, 'main'), /fast-forward/i);
  assert.equal(rev(repo, 'HEAD'), before);
  assert.ok(!fs.existsSync(path.join(repo, 'b.txt')));
});
test('updateBranch rejects an upstream that is not under refs/heads/', async () => {
  const { repo } = withRemote();
  H.sh(repo, 'branch', 'side');
  H.sh(repo, 'config', 'branch.side.remote', 'origin');
  H.sh(repo, 'config', 'branch.side.merge', 'refs/tags/v1');
  const before = rev(repo, 'side');
  await assert.rejects(() => G.updateBranch(repo, 'side'), /Unexpected upstream refs\/tags\/v1/);
  assert.equal(rev(repo, 'side'), before);
});
test('updateBranch rejects a non-heads upstream on the current branch too', async () => {
  const { repo } = withRemote();
  H.sh(repo, 'config', 'branch.main.merge', 'refs/remotes/origin/main');
  await assert.rejects(() => G.updateBranch(repo, 'main'), /Unexpected upstream/);
});
test('updateBranch throws when the branch has no upstream', async () => {
  const repo = H.mkRepo();
  await assert.rejects(() => G.updateBranch(repo, 'main'), /no tracked branch/);
});
test('updateBranch throws when the upstream is a local branch', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'branch', 'feat');
  H.sh(repo, 'branch', '--set-upstream-to=main', 'feat');
  await assert.rejects(() => G.updateBranch(repo, 'feat'), /tracks a local branch/);
});
test('updateBranch rejects unsafe branch names', async () => {
  const repo = H.mkRepo();
  await assert.rejects(() => G.updateBranch(repo, '--evil'), /Unsafe ref/);
  await assert.rejects(() => G.updateBranch(repo, 'a:b'), /Unsafe ref/);
});

// ---------- setUpstream ----------
test('setUpstream sets the tracked branch', async () => {
  const { repo } = withRemote();
  H.sh(repo, 'branch', 'feat');
  await G.setUpstream(repo, 'feat', 'origin/main');
  assert.equal(cfg(repo, 'branch.feat.remote'), 'origin');
  assert.equal(cfg(repo, 'branch.feat.merge'), 'refs/heads/main');
});
test('setUpstream with null unsets the upstream', async () => {
  const { repo } = withRemote();
  assert.equal(cfg(repo, 'branch.main.remote'), 'origin');
  await G.setUpstream(repo, 'main', null);
  assert.equal(cfg(repo, 'branch.main.remote'), '');
  assert.equal(cfg(repo, 'branch.main.merge'), '');
});
test('setUpstream rejects bad refs without touching config', async () => {
  const { repo } = withRemote();
  for (const bad of ['-x', 'a:b', 'a b', '']) {
    await assert.rejects(() => G.setUpstream(repo, 'main', bad), /Unsafe ref/);
    await assert.rejects(() => G.setUpstream(repo, bad, 'origin/main'), /Unsafe ref/);
  }
  assert.equal(cfg(repo, 'branch.main.merge'), 'refs/heads/main');
});
test('setUpstream fails for a nonexistent upstream', async () => {
  const repo = H.mkRepo();
  await assert.rejects(() => G.setUpstream(repo, 'main', 'origin/nope'));
});

// ---------- addWorktree ----------
test('addWorktree creates a new branch in a new folder', async () => {
  const repo = H.mkRepo();
  const dir = path.join(H.tmpDir('wt'), 'new');
  await G.addWorktree(repo, dir, 'main', { newBranch: 'wt-new' });
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
  assert.equal(H.sh(dir, 'symbolic-ref', '--short', 'HEAD').trim(), 'wt-new');
});
test('addWorktree checks out an existing branch', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'branch', 'other');
  const dir = path.join(H.tmpDir('wt'), 'o');
  await G.addWorktree(repo, dir, 'other');
  assert.equal(H.sh(dir, 'symbolic-ref', '--short', 'HEAD').trim(), 'other');
});
test('addWorktree accepts an existing empty folder', async () => {
  const repo = H.mkRepo();
  const dir = H.tmpDir('wt-empty');
  await G.addWorktree(repo, dir, 'main', { newBranch: 'e1' });
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
});
test('addWorktree rejects a non-empty folder', async () => {
  const repo = H.mkRepo();
  const dir = H.tmpDir('wt-full');
  H.write(path.join(dir, 'x'), 'x');
  await assert.rejects(() => G.addWorktree(repo, dir, 'main', { newBranch: 'n' }), /not empty/);
  assert.equal(H.sh(repo, 'branch', '--list', 'n').trim(), '');
});
test('addWorktree rejects a relative folder', async () => {
  const repo = H.mkRepo();
  await assert.rejects(() => G.addWorktree(repo, 'rel/dir', 'main'), /absolute/);
});
test('addWorktree rejects unsafe ref and newBranch', async () => {
  const repo = H.mkRepo();
  const dir = path.join(H.tmpDir('wt'), 'x');
  await assert.rejects(() => G.addWorktree(repo, dir, '-evil'), /Unsafe ref/);
  await assert.rejects(() => G.addWorktree(repo, dir, 'main', { newBranch: '-b' }), /Unsafe ref/);
  assert.ok(!fs.existsSync(dir));
});

test('addWorktree rejects a path inside .git (existing hooks folder) and creates nothing', async () => {
  const repo = H.mkRepo();
  const dir = path.join(repo, '.git', 'hooks');
  const before = fs.readdirSync(dir).sort();
  await assert.rejects(() => G.addWorktree(repo, dir, 'main', { newBranch: 'g1' }), /inside a \.git folder/);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
  assert.equal(H.sh(repo, 'branch', '--list', 'g1').trim(), '');
});
test('addWorktree rejects a non-existing path deep inside .git and creates nothing', async () => {
  const repo = H.mkRepo();
  const dir = path.join(repo, '.git', 'x', 'y');
  await assert.rejects(() => G.addWorktree(repo, dir, 'main', { newBranch: 'g2' }), /inside a \.git folder/);
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'x')));
  assert.equal(H.sh(repo, 'branch', '--list', 'g2').trim(), '');
});
test('addWorktree rejects .git segments case-insensitively on win32', { skip: process.platform !== 'win32' }, async () => {
  const repo = H.mkRepo();
  const dir = path.join(repo, '.GIT', 'hooks', 'z');
  await assert.rejects(() => G.addWorktree(repo, dir, 'main', { newBranch: 'g3' }), /inside a \.git folder/);
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'hooks', 'z')));
});
test('addWorktree rejects a path reached through a link into the git dir', async (t) => {
  const repo = H.mkRepo();
  const link = path.join(H.tmpDir('lnk'), 'link');
  try { fs.symlinkSync(path.join(repo, '.git'), link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (e) { t.skip('cannot create link: ' + e.code); return; }
  await assert.rejects(() => G.addWorktree(repo, path.join(link, 'x', 'y'), 'main', { newBranch: 'g4' }), /inside a \.git folder|git folder/);
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'x')));
  await assert.rejects(() => G.addWorktree(repo, path.join(link, 'hooks'), 'main', { newBranch: 'g5' }), /git folder/);
  assert.equal(H.sh(repo, 'branch', '--list', 'g4').trim(), '');
});
test('addWorktree rejects a path inside a linked worktree\'s git dir (git-dir differs from common dir)', async () => {
  const repo = H.mkRepo();
  const wt = path.join(H.tmpDir('wtA'), 'a');
  await G.addWorktree(repo, wt, 'main', { newBranch: 'wa' });
  const gd = H.sh(wt, 'rev-parse', '--absolute-git-dir').trim();
  await assert.rejects(() => G.addWorktree(wt, path.join(gd, 'sub'), 'main', { newBranch: 'wb' }), /git folder/);
  assert.ok(!fs.existsSync(path.join(gd, 'sub')));
});
test('addWorktree rejects an existing file path', async () => {
  const repo = H.mkRepo();
  const f = path.join(H.tmpDir('wt-file'), 'afile');
  H.write(f, 'x');
  await assert.rejects(() => G.addWorktree(repo, f, 'main', { newBranch: 'f1' }), /is a file, not a folder/);
  assert.equal(fs.readFileSync(f, 'utf8'), 'x');
  assert.equal(H.sh(repo, 'branch', '--list', 'f1').trim(), '');
});
test('addWorktree still works for a sibling folder next to the repo', async () => {
  const repo = H.mkRepo();
  const dir = path.join(path.dirname(repo), path.basename(repo) + '-sibling');
  await G.addWorktree(repo, dir, 'main', { newBranch: 'sib' });
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
  assert.equal(H.sh(dir, 'symbolic-ref', '--short', 'HEAD').trim(), 'sib');
});
test('addWorktree works for a nested non-existing folder outside the repo', async () => {
  const repo = H.mkRepo();
  const dir = path.join(H.tmpDir('wt-deep'), 'p', 'q');
  await G.addWorktree(repo, dir, 'main', { newBranch: 'deep' });
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
});

// ---------- rebase with branch ----------
test('rebase with branch rebases that branch onto the target and checks it out', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'checkout', '-q', '-b', 'feat');
  H.write(path.join(repo, 'f.txt'), 'f\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'feat');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'm.txt'), 'm\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'main2');
  const r = await G.rebase(repo, 'main', 'feat');
  assert.equal(r.ok, true);
  assert.equal(H.sh(repo, 'symbolic-ref', '--short', 'HEAD').trim(), 'feat');
  assert.equal(H.sh(repo, 'merge-base', 'main', 'feat').trim(), rev(repo, 'main'));
  assert.ok(fs.existsSync(path.join(repo, 'm.txt')) && fs.existsSync(path.join(repo, 'f.txt')));
});
test('rebase without branch still rebases the current branch', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'checkout', '-q', '-b', 'feat');
  H.write(path.join(repo, 'f.txt'), 'f\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'feat');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'm.txt'), 'm\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-q', '-m', 'main2');
  H.sh(repo, 'checkout', '-q', 'feat');
  const r = await G.rebase(repo, 'main');
  assert.equal(r.ok, true);
  assert.equal(H.sh(repo, 'merge-base', 'main', 'feat').trim(), rev(repo, 'main'));
});
test('rebase with branch reports conflicts', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'checkout', '-q', '-b', 'feat');
  H.write(path.join(repo, 'a.txt'), 'feat\n'); H.sh(repo, 'commit', '-q', '-am', 'feat');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'a.txt'), 'main\n'); H.sh(repo, 'commit', '-q', '-am', 'main2');
  const r = await G.rebase(repo, 'main', 'feat');
  assert.equal(r.ok, false);
  assert.ok(r.conflicts >= 1);
  assert.equal(r.state.kind, 'rebase');
});
test('rebase rejects unsafe branch', async () => {
  const repo = H.mkRepo();
  await assert.rejects(() => G.rebase(repo, 'main', '--exec=x'), /Unsafe ref/);
});

// ---------- compare against working tree ----------
function compareRepo() {
  const repo = H.mkRepo({ 'a.txt': 'one\n', 'b.txt': 'b\n' });
  H.write(path.join(repo, 'a.txt'), 'two\n'); H.sh(repo, 'commit', '-q', '-am', 'second');
  return repo;
}
test('compareFiles with against null includes uncommitted working-tree edits', async () => {
  const repo = compareRepo();
  H.write(path.join(repo, 'b.txt'), 'edited\n');
  const withHead = await G.compareFiles(repo, 'HEAD~1');
  assert.deepEqual(withHead.map((f) => f.path), ['a.txt']);
  const wt = await G.compareFiles(repo, 'HEAD~1', null);
  assert.deepEqual(wt.map((f) => f.path).sort(), ['a.txt', 'b.txt']);
});
test('compareFiles against null with a clean tree equals comparing to HEAD', async () => {
  const repo = compareRepo();
  assert.deepEqual(await G.compareFiles(repo, 'HEAD~1', null), await G.compareFiles(repo, 'HEAD~1', 'HEAD'));
});
test('compareFiles still rejects unsafe against', async () => {
  const repo = compareRepo();
  await assert.rejects(() => G.compareFiles(repo, 'HEAD', '-x'), /Unsafe ref/);
  await assert.rejects(() => G.compareFiles(repo, '-x', null), /Unsafe ref/);
});
test('compareDiff with against null shows a working-tree edit', async () => {
  const repo = compareRepo();
  H.write(path.join(repo, 'b.txt'), 'edited\n');
  const d = await G.compareDiff(repo, 'HEAD', null, 'b.txt');
  assert.match(d, /-b\n\+edited/);
  assert.equal(await G.compareDiff(repo, 'HEAD', 'HEAD', 'b.txt'), '');
});
test('compareDiff with undefined or empty against still means HEAD', async () => {
  const repo = compareRepo();
  H.write(path.join(repo, 'b.txt'), 'edited\n');
  assert.equal(await G.compareDiff(repo, 'HEAD~1', undefined, 'b.txt'), '');
  assert.equal(await G.compareDiff(repo, 'HEAD~1', '', 'a.txt'), await G.compareDiff(repo, 'HEAD~1', 'HEAD', 'a.txt'));
});
test('compareDiff against null follows renames with orig', async () => {
  const repo = H.mkRepo({ 'old.txt': 'line1\nline2\nline3\nline4\n' });
  H.sh(repo, 'mv', 'old.txt', 'new.txt');
  const d = await G.compareDiff(repo, 'HEAD', null, 'new.txt', 'old.txt');
  assert.match(d, /rename from old\.txt/);
});
test('compareDiff against null rejects paths outside the repo', async () => {
  const repo = compareRepo();
  await assert.rejects(() => G.compareDiff(repo, 'HEAD', null, '../x'));
});

// ---------- refs().remoteNames ----------
test('refs remoteNames lists remotes with no fetched branches', async () => {
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'empty', H.slash(H.mkBare()));
  const r = await G.refs(repo);
  assert.deepEqual(r.remoteNames, ['empty']);
});
test('refs remoteNames is empty without remotes and keeps local branches', async () => {
  const repo = H.mkRepo();
  const r = await G.refs(repo);
  assert.deepEqual(r.remoteNames, []);
  assert.ok(JSON.stringify(r).includes('main'));
});
test('refs remoteNames lists several remotes', async () => {
  const { repo } = withRemote();
  H.sh(repo, 'remote', 'add', 'zeta', H.slash(H.mkBare()));
  const r = await G.refs(repo);
  assert.deepEqual([...r.remoteNames].sort(), ['origin', 'zeta']);
});

// ---------- wiring ----------
test('preload whitelists the new channels', () => {
  const p = src('src/preload.js');
  for (const ch of ['setUpstream', 'updateBranch', 'addWorktree']) assert.match(p, new RegExp(`'${ch}'`));
});
test('main registers handlers for the new channels', () => {
  const m = src('src/main.js');
  assert.match(m, /handle\('setUpstream',.*G\.setUpstream\(R\(p\), p\.branch, p\.upstream \|\| null\)/);
  assert.match(m, /handle\('updateBranch',.*G\.updateBranch\(R\(p\), p\.branch\)/);
  assert.match(m, /handle\('addWorktree',.*assertInWorkspace\(p\.dir\)/);
  assert.match(m, /handle\('rebase',.*p\.branch/);
  assert.match(m, /handle\('compareFiles',.*p\.against === null \? null/);
  assert.match(m, /handle\('compareDiff',.*p\.against === null \? null/);
});
test('every handler channel in main is whitelisted in preload', () => {
  const m = src('src/main.js'); const p = src('src/preload.js');
  for (const ch of ['setUpstream', 'updateBranch', 'addWorktree', 'rebase', 'compareFiles', 'compareDiff']) {
    assert.ok(m.includes(`handle('${ch}'`), ch);
    assert.ok(p.includes(`'${ch}'`), ch);
  }
});

// ---------- renderer static checks (log.js refMenu) ----------
function refMenuSrc() {
  const t = src('src/renderer/js/log.js');
  const i = t.indexOf('function refMenu(');
  assert.ok(i >= 0, 'refMenu not found');
  const j = t.indexOf('\n    function ', i + 10);
  return t.slice(i, j > 0 ? j : undefined);
}
test('refMenu computes other from kind/current-flag only, not from the current branch name', () => {
  const m = refMenuSrc();
  const line = m.split('\n').find((l) => /\bconst other\s*=/.test(l));
  assert.ok(line, 'other declaration');
  assert.doesNotMatch(line, /\bcurrent\b/);
  assert.match(line, /b\.current/);
});
test('refMenu disables current-branch actions with noCur when HEAD is detached', () => {
  const m = refMenuSrc();
  assert.match(m, /const noCur = !current/);
  for (const lbl of ['Checkout and Rebase onto', 'Rebase', 'Merge']) {
    const lines = m.split('\n').filter((l) => l.includes('label: `' + lbl));
    assert.ok(lines.length >= 1, lbl);
    for (const l of lines) assert.match(l, /disabled: noCur/, l.trim());
  }
  assert.match(m, /Pull into '\$\{cur\}'.*disabled: noCur/);
});
test('refMenu labels never interpolate the raw current branch (use cur with HEAD fallback)', () => {
  const m = refMenuSrc();
  assert.match(m, /const cur = current \|\| 'HEAD'/);
  assert.doesNotMatch(m, /'\$\{current\}'/);
});
