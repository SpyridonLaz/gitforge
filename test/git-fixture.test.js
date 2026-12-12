'use strict';
const H = require('../test-support/helpers'); // must come before ../src/git
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../src/git');

test.after(() => H.cleanup());

// A fresh copy of the fixture workspace; alpha is mid-merge with src/app.js in conflict.
// The fixture takes ~3 s to build, so build it once and copy it for mutating tests.
const TEMPLATE = H.mkFixture();
const fx = () => {
  const ws = H.tmpDir('fxcopy');
  fs.cpSync(TEMPLATE, ws, { recursive: true });
  return { ws, alpha: path.join(ws, 'alpha'), beta: path.join(ws, 'beta') };
};

// ---- read-only checks on one shared fixture ----
const shared = { ws: TEMPLATE, alpha: path.join(TEMPLATE, 'alpha'), beta: path.join(TEMPLATE, 'beta') };

test('fixture status: conflicted file only in conflicted, not staged/unstaged', async () => {
  const st = await G.status(shared.alpha);
  const c = st.conflicted.find((x) => x.path === 'src/app.js');
  assert.ok(c);
  assert.equal(c.x + c.y, 'UU');
  assert.ok(!st.staged.some((x) => x.path === 'src/app.js'));
  assert.ok(!st.unstaged.some((x) => x.path === 'src/app.js'));
});
test('conflictState: merge in alpha, none in beta', async () => {
  const a = await G.conflictState(shared.alpha);
  assert.equal(a.kind, 'merge');
  assert.deepEqual(a.files, [{ path: 'src/app.js', code: 'UU' }]);
  const b = await G.conflictState(shared.beta);
  assert.equal(b.kind, null);
  assert.deepEqual(b.files, []);
});
test('listProjects: alpha merge+conflict+stashes, beta ahead, gamma not a repo', async () => {
  const list = await G.listProjects(shared.ws);
  const by = Object.fromEntries(list.map((p) => [p.name, p]));
  assert.equal(by.alpha.isRepo, true);
  assert.equal(by.alpha.operation, 'merge');
  assert.equal(by.alpha.conflicts, 1);
  assert.equal(by.alpha.stashes, 2);
  assert.equal(by.beta.ahead, 1);
  assert.equal(by.beta.operation, null);
  assert.equal(by.gamma.isRepo, false);
  assert.equal(by.gamma.branch, null);
});
test('listProjects: missing workspace returns []', async () => {
  assert.deepEqual(await G.listProjects(path.join(shared.ws, 'nope')), []);
});
test('mergeData: conflict chunk present and chunks reproduce ours/theirs/base', async () => {
  const d = await G.mergeData(shared.alpha, 'src/app.js');
  assert.equal(d.kind, 'merge');
  assert.equal(d.file, 'src/app.js');
  assert.ok(d.chunks.some((c) => c.type === 'conflict'));
  const show = async (n) => (await G.git(shared.alpha, ['show', `:${n}:src/app.js`])).stdout;
  const [base, ours, theirs] = [await show(1), await show(2), await show(3)];
  const join = (k) => d.chunks.flatMap((c) => c[k]).join('\n');
  const strip = (t) => t.split(String.fromCharCode(13)).join("").replace(new RegExp(String.fromCharCode(10)+"$"), "");
  assert.equal(join('oursLines'), strip(ours));
  assert.equal(join('theirsLines'), strip(theirs));
  assert.equal(join('baseLines'), strip(base));
});
test('mergeData: rejects a path outside the repo', async () => {
  await assert.rejects(G.mergeData(shared.alpha, '../beta/README.md'));
});
test('graph: excludes refs/stash commits and lays out one row per commit', async () => {
  const g = await G.graph(shared.alpha);
  assert.ok(g.commits.length > 3);
  assert.equal(g.rows.length, g.commits.length);
  const subjects = g.commits.map((c) => c.subject).join('|');
  assert.ok(!/WIP on|index on|untracked files on/.test(subjects));
  assert.ok(!/WIP readme tweak|WIP scratch notes/.test(subjects));
});
test('graph: resolves slash branch names to local and remote types', async () => {
  const g = await G.graph(shared.alpha);
  const all = g.commits.flatMap((c) => c.refs);
  const feat = all.find((r) => r.name === 'feature/greeting');
  assert.ok(feat);
  assert.equal(feat.type, 'local');
  const origin = all.filter((r) => /^origin\//.test(r.name));
  for (const r of origin) assert.equal(r.type, 'remote');
});
test('graph: limit is clamped and respected', async () => {
  const g = await G.graph(shared.alpha, { limit: 2 });
  assert.equal(g.commits.length, 2);
  const g2 = await G.graph(shared.alpha, { limit: -5 });
  assert.ok(g2.commits.length >= 1);
});
test('graph: file history uses a single lane', async () => {
  const g = await G.graph(shared.alpha, { file: 'README.md' });
  assert.ok(g.commits.length >= 1);
  assert.ok(g.rows.every((r) => r.col === 0));
  assert.equal(g.width, 1);
});
test('graph: unsafe file path is rejected', async () => {
  await assert.rejects(G.graph(shared.alpha, { file: '../outside' }));
});
test('commitFiles: merge commit lists first-parent changes (non-empty)', async () => {
  const g = await G.graph(shared.alpha);
  const m = g.commits.find((c) => /^Merge branch 'fix\/readme'/.test(c.subject));
  assert.ok(m, 'fixture merge commit present');
  assert.ok(m.parents.length >= 2);
  const files = await G.commitFiles(shared.alpha, m.hash);
  assert.ok(files.length > 0);
  assert.ok(files.every((f) => /^[A-Z]$/.test(f.status) && f.path));
});
test('commitFiles: root commit works and unsafe hash throws', async () => {
  const g = await G.graph(shared.alpha);
  const root = g.commits[g.commits.length - 1];
  const files = await G.commitFiles(shared.alpha, root.hash);
  assert.ok(files.length > 0);
  assert.ok(files.every((f) => f.status === 'A'));
  await assert.rejects(G.commitFiles(shared.alpha, '--all'), /Unsafe ref/);
});
test('stashList: two entries with messages', async () => {
  const l = await G.stashList(shared.alpha);
  assert.equal(l.length, 2);
  assert.equal(l[0].ref, 'stash@{0}');
  assert.match(l[0].message, /WIP readme tweak/);
  assert.match(l[1].message, /WIP scratch notes/);
});
test('stashFiles: includes the untracked file of the second stash', async () => {
  const f = await G.stashFiles(shared.alpha, 'stash@{1}');
  assert.ok(f.some((x) => x.path === 'notes.txt'), JSON.stringify(f));
});
test('stashDiff: tracked change and untracked content both shown', async () => {
  const d0 = await G.stashDiff(shared.alpha, 'stash@{0}', 'README.md');
  assert.match(d0, /^[+-]/m);
  const d1 = await G.stashDiff(shared.alpha, 'stash@{1}', 'notes.txt');
  assert.match(d1, /\+scratch notes/);
});
test('stash ops: reject bad refs and paths', async () => {
  await assert.rejects(G.stashFiles(shared.alpha, '--all'), /Invalid stash/);
  await assert.rejects(G.stashDiff(shared.alpha, 'HEAD', 'a'), /Invalid stash/);
  await assert.rejects(G.stashDiff(shared.alpha, 'stash@{0}', '../x'));
  await assert.rejects(G.stashApply(shared.alpha, 'stash@{0};x'), /Invalid stash/);
  await assert.rejects(G.stashDrop(shared.alpha, 'x'), /Invalid stash/);
});
test('refs and remotes on fixture beta', async () => {
  const r = await G.remotes(shared.beta);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, 'origin');
});

// ---- conflict resolution (mutating; fresh fixtures) ----
test('resolveFile + sequencer continue: finishes the merge with a commit', async () => {
  const { alpha } = fx();
  // stash would block nothing; resolve then continue
  const before = (await G.git(alpha, ['rev-parse', 'HEAD'])).stdout.trim();
  await G.resolveFile(alpha, 'src/app.js', 'resolved\n');
  assert.equal(fs.readFileSync(path.join(alpha, 'src/app.js'), 'utf8'), 'resolved\n');
  const cs = await G.conflictState(alpha);
  assert.deepEqual(cs.files, []);
  assert.equal(cs.kind, 'merge');
  const r = await G.sequencer(alpha, 'continue');
  assert.equal(r.ok, true);
  assert.equal((await G.conflictState(alpha)).kind, null);
  const after = (await G.git(alpha, ['rev-parse', 'HEAD'])).stdout.trim();
  assert.notEqual(before, after);
  const parents = (await G.git(alpha, ['rev-list', '--parents', '-n1', 'HEAD'])).stdout.trim().split(' ');
  assert.equal(parents.length, 3);
});
test('resolveFile with stage:false leaves the conflict listed', async () => {
  const { alpha } = fx();
  await G.resolveFile(alpha, 'src/app.js', 'x\n', { stage: false });
  assert.equal((await G.conflictState(alpha)).files.length, 1);
});
test('sequencer continue with unresolved conflicts reports ok:false and keeps the merge', async () => {
  const { alpha } = fx();
  const r = await G.sequencer(alpha, 'continue');
  assert.equal(r.ok, false);
  assert.equal(r.conflicts, 1);
  assert.equal((await G.conflictState(alpha)).kind, 'merge');
});
test('sequencer abort: clears the merge and the conflict', async () => {
  const { alpha } = fx();
  const r = await G.sequencer(alpha, 'abort');
  assert.equal(r.ok, true);
  const cs = await G.conflictState(alpha);
  assert.equal(cs.kind, null);
  assert.deepEqual(cs.files, []);
});
test('sequencer: nothing in progress, unknown action and merge skip throw', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.sequencer(repo, 'continue'), /in progress/);
  await assert.rejects(G.sequencer(repo, 'explode'), /Unknown action/);
  const { alpha } = fx();
  await assert.rejects(G.sequencer(alpha, 'skip'), /Cannot skip/);
});
test('checkoutSide ours and theirs resolve to the chosen content and stage it', async () => {
  for (const side of ['ours', 'theirs']) {
    const { alpha } = fx();
    const want = (await G.git(alpha, ['show', `:${side === 'ours' ? 2 : 3}:src/app.js`])).stdout;
    await G.checkoutSide(alpha, 'src/app.js', side);
    assert.equal(fs.readFileSync(path.join(alpha, 'src/app.js'), 'utf8'), want);
    assert.deepEqual((await G.conflictState(alpha)).files, []);
  }
});
test('checkoutSide: invalid side and escaping path are refused', async () => {
  const { alpha } = fx();
  await assert.rejects(G.checkoutSide(alpha, 'src/app.js', 'base'), /ours or theirs/);
  await assert.rejects(G.checkoutSide(alpha, '../x', 'ours'));
  await assert.rejects(G.checkoutSide(alpha, 'src/app.js', '--ours'));
});
test('resolveFile: refuses paths outside the repo and non-string text', async () => {
  const { alpha, ws } = fx();
  const outside = path.join(ws, 'gamma', 'evil.txt');
  await assert.rejects(G.resolveFile(alpha, '../gamma/evil.txt', 'x'));
  await assert.rejects(G.resolveFile(alpha, outside, 'x'));
  assert.ok(!fs.existsSync(outside));
  await assert.rejects(G.resolveFile(alpha, 'src/app.js', undefined), /Resolved text missing/);
  await assert.rejects(G.resolveFile(alpha, 'src/app.js', 5), /Resolved text missing/);
});
test('resolveFile: refuses to write through a symlink', async (t) => {
  const { alpha, ws } = fx();
  const target = path.join(ws, 'gamma', 'victim.txt');
  fs.writeFileSync(target, 'safe');
  const link = path.join(alpha, 'link.txt');
  try { fs.symlinkSync(target, link); } catch (e) { return t.skip('symlinks unavailable: ' + e.code); }
  await assert.rejects(G.resolveFile(alpha, 'link.txt', 'pwned'), /symlink/i);
  assert.equal(fs.readFileSync(target, 'utf8'), 'safe');
});

// ---- mergeData metadata ----
function conflictRepo(oursText, theirsText, baseText = 'a\nb\nc\n') {
  const repo = H.mkRepo({ 'f.txt': baseText });
  H.sh(repo, 'checkout', '-q', '-b', 'other');
  H.write(path.join(repo, 'f.txt'), theirsText);
  H.sh(repo, 'commit', '-qam', 'theirs');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'f.txt'), oursText);
  H.sh(repo, 'commit', '-qam', 'ours');
  try { H.sh(repo, 'merge', 'other'); } catch { /* expected conflict */ }
  return repo;
}
test('mergeData: CRLF content sets crlf and eofNewline', async () => {
  const repo = conflictRepo('a\r\nOURS\r\nc\r\n', 'a\r\nTHEIRS\r\nc\r\n', 'a\r\nb\r\nc\r\n');
  const d = await G.mergeData(repo, 'f.txt');
  assert.equal(d.crlf, true);
  assert.equal(d.eofNewline, true);
  assert.ok(d.chunks.some((c) => c.type === 'conflict'));
});
test('mergeData: LF content without trailing newline sets eofNewline false', async () => {
  const repo = conflictRepo('a\nOURS\nc', 'a\nTHEIRS\nc', 'a\nb\nc');
  const d = await G.mergeData(repo, 'f.txt');
  assert.equal(d.crlf, false);
  assert.equal(d.eofNewline, false);
});

// ---- operations on plain repos ----
test('applyHunk: stage, unstage and discard exactly one of two hunks', async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line${i + 1}`);
  const repo = H.mkRepo({ 'big.txt': lines.join('\n') + '\n' });
  const edited = lines.slice(); edited[0] = 'FIRST'; edited[24] = 'LATE';
  H.write(path.join(repo, 'big.txt'), edited.join('\n') + '\n');
  const nHunks = async (staged) => (await G.git(repo, ['diff', ...(staged ? ['--cached'] : []), '--', 'big.txt'])).stdout.split('\n').filter((l) => l.startsWith('@@')).length;
  assert.equal(await nHunks(false), 2);

  await G.applyHunk(repo, 'big.txt', 0, 'stage');
  assert.equal(await nHunks(true), 1);
  assert.equal(await nHunks(false), 1);
  assert.match((await G.git(repo, ['diff', '--cached'])).stdout, /\+FIRST/);

  await G.applyHunk(repo, 'big.txt', 0, 'unstage');
  assert.equal(await nHunks(true), 0);
  assert.equal(await nHunks(false), 2);

  const h1 = require('../src/git-parse').parseDiff(await G.fileDiff(repo, 'big.txt')).hunks[1];
  await G.applyHunk(repo, 'big.txt', 1, 'discard', { expect: [h1.header, ...h1.lines].join(String.fromCharCode(10)) });
  const now = fs.readFileSync(path.join(repo, 'big.txt'), 'utf8');
  assert.match(now, /FIRST/);
  assert.doesNotMatch(now, /LATE/);
  assert.match(now, /line25/);
});
test('applyHunk: bad mode, bad index and binary are errors', async () => {
  const repo = H.mkRepo({ 'a.txt': 'x\n' });
  H.write(path.join(repo, 'a.txt'), 'y\n');
  await assert.rejects(G.applyHunk(repo, 'a.txt', 0, 'nuke'), /Unknown hunk mode/);
  await assert.rejects(G.applyHunk(repo, 'a.txt', 5, 'stage'));
  fs.writeFileSync(path.join(repo, 'b.bin'), Buffer.from([0, 1, 2, 0, 3]));
  H.sh(repo, 'add', 'b.bin'); H.sh(repo, 'commit', '-qm', 'bin');
  fs.writeFileSync(path.join(repo, 'b.bin'), Buffer.from([0, 9, 9, 0, 3, 4]));
  await assert.rejects(G.applyHunk(repo, 'b.bin', 0, 'stage'));
});
test('stashSave/stashApply/stashDrop: tracked change round trip', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'a.txt'), 'changed\n');
  await G.stashSave(repo, { message: 'my stash' });
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n');
  const l = await G.stashList(repo);
  assert.equal(l.length, 1);
  assert.match(l[0].message, /my stash/);
  const r = await G.stashApply(repo, 'stash@{0}');
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'changed\n');
  assert.equal((await G.stashList(repo)).length, 1);
  await G.stashDrop(repo, 'stash@{0}');
  assert.equal((await G.stashList(repo)).length, 0);
});
test('stashApply pop removes the stash; includeUntracked stashes new files', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'new.txt'), 'brand new\n');
  await G.stashSave(repo, { includeUntracked: true });
  assert.ok(!fs.existsSync(path.join(repo, 'new.txt')));
  await G.stashApply(repo, 'stash@{0}', { pop: true });
  assert.ok(fs.existsSync(path.join(repo, 'new.txt')));
  assert.equal((await G.stashList(repo)).length, 0);
});
test('stashSave without includeUntracked leaves untracked files; files[] limits scope', async () => {
  const repo = H.mkRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  H.write(path.join(repo, 'a.txt'), 'A\n');
  H.write(path.join(repo, 'b.txt'), 'B\n');
  H.write(path.join(repo, 'u.txt'), 'u\n');
  await G.stashSave(repo, { files: ['a.txt'] });
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'a\n');
  assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'B\n');
  assert.ok(fs.existsSync(path.join(repo, 'u.txt')));
  await assert.rejects(G.stashSave(repo, { files: ['../escape'] }));
});

test('createBranch / checkout / renameBranch / deleteBranch', async () => {
  const repo = H.mkRepo();
  await G.createBranch(repo, 'feat/x');
  assert.equal((await G.status(repo)).branch, 'feat/x');
  await G.createBranch(repo, 'side', { from: 'main', checkout: false });
  assert.equal((await G.status(repo)).branch, 'feat/x');
  await G.renameBranch(repo, 'side', 'side2');
  await G.checkout(repo, 'main');
  await G.deleteBranch(repo, 'side2');
  await G.deleteBranch(repo, 'feat/x');
  const b = await G.git(repo, ['branch', '--format=%(refname:short)']);
  assert.equal(b.stdout.trim(), 'main');
});
test('deleteBranch needs force for an unmerged branch', async () => {
  const repo = H.mkRepo();
  await G.createBranch(repo, 'un');
  H.write(path.join(repo, 'n.txt'), 'n\n');
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'unmerged');
  await G.checkout(repo, 'main');
  await assert.rejects(G.deleteBranch(repo, 'un'), /not fully merged/);
  await G.deleteBranch(repo, 'un', { force: true });
  assert.equal((await G.git(repo, ['branch', '--list', 'un'])).stdout.trim(), '');
});
test('branch ops reject option-looking names before running git', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.createBranch(repo, '--orphan'), /Unsafe ref/);
  await assert.rejects(G.createBranch(repo, 'ok', { from: '-x' }), /Unsafe ref/);
  await assert.rejects(G.deleteBranch(repo, '-D'), /Unsafe ref/);
  await assert.rejects(G.renameBranch(repo, 'main', '-m'), /Unsafe ref/);
  await assert.rejects(G.checkout(repo, '--force'), /Unsafe ref/);
  await assert.rejects(G.createTag(repo, '-d'), /Unsafe ref/);
});
test('createTag lightweight and annotated, deleteTag', async () => {
  const repo = H.mkRepo();
  await G.createTag(repo, 'light');
  await G.createTag(repo, 'ann', { message: 'release notes' });
  assert.equal((await G.git(repo, ['cat-file', '-t', 'light'])).stdout.trim(), 'commit');
  assert.equal((await G.git(repo, ['cat-file', '-t', 'ann'])).stdout.trim(), 'tag');
  await G.deleteTag(repo, 'light');
  await G.deleteTag(repo, 'ann');
  assert.equal((await G.git(repo, ['tag'])).stdout.trim(), '');
  await assert.rejects(G.deleteTag(repo, 'missing'));
});
test('createTag on a target commit', async () => {
  const repo = H.mkRepo();
  const first = (await G.git(repo, ['rev-parse', 'HEAD'])).stdout.trim();
  H.write(path.join(repo, 'z.txt'), 'z\n'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'second');
  await G.createTag(repo, 'old', { target: first });
  assert.equal((await G.git(repo, ['rev-parse', 'old^{commit}'])).stdout.trim(), first);
});

test('reset soft/mixed/hard move HEAD and treat index and tree as documented', async () => {
  const repo = H.mkRepo();
  const first = (await G.git(repo, ['rev-parse', 'HEAD'])).stdout.trim();
  const second = async () => { H.write(path.join(repo, 'a.txt'), 'two\n'); H.sh(repo, 'commit', '-qam', 'two'); };
  await second();
  await G.reset(repo, first, 'soft');
  assert.equal((await G.git(repo, ['rev-parse', 'HEAD'])).stdout.trim(), first);
  assert.equal((await G.status(repo)).staged.length, 1);
  H.sh(repo, 'commit', '-qam', 'two');
  await G.reset(repo, first, 'mixed');
  let st = await G.status(repo);
  assert.equal(st.staged.length, 0);
  assert.equal(st.unstaged.length, 1);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'two\n');
  await G.reset(repo, first, 'hard');
  st = await G.status(repo);
  assert.equal(st.unstaged.length, 0);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n');
});
test('reset: invalid mode and unsafe hash are rejected', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.reset(repo, 'HEAD', 'merge'), /Unknown reset mode/);
  await assert.rejects(G.reset(repo, 'HEAD', undefined), /Unknown reset mode/);
  await assert.rejects(G.reset(repo, '--hard', 'hard'), /Unsafe ref/);
});

test('remote ops: add, rename, set-url (fetch and push), remove', async () => {
  const repo = H.mkRepo();
  await G.addRemote(repo, 'origin', 'https://example.com/o/r.git');
  let r = await G.remotes(repo);
  assert.equal(r[0].fetch, 'https://example.com/o/r.git');
  await G.renameRemote(repo, 'origin', 'up');
  await G.setRemoteUrl(repo, 'up', 'ssh://git@example.com/o/r.git');
  await G.setRemoteUrl(repo, 'up', 'git@example.com:o/push.git', { push: true });
  r = await G.remotes(repo);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, 'up');
  assert.equal(r[0].fetch, 'ssh://git@example.com/o/r.git');
  assert.equal(r[0].push, 'git@example.com:o/push.git');
  await G.removeRemote(repo, 'up');
  assert.deepEqual(await G.remotes(repo), []);
});
test('remote ops: unsafe names and URLs are refused and change nothing', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.addRemote(repo, '-x', 'https://h/x.git'), /Invalid name/);
  await assert.rejects(G.addRemote(repo, 'ok', '--upload-pack=x'));
  await assert.rejects(G.addRemote(repo, 'ok', 'ext::sh -c x'));
  await assert.rejects(G.addRemote(repo, 'ok', 'file:///etc'));
  await assert.rejects(G.addRemote(repo, 'ok', '/local/path'));
  await G.addRemote(repo, 'origin', 'https://h/x.git');
  await assert.rejects(G.setRemoteUrl(repo, 'origin', 'file:///etc'));
  await assert.rejects(G.setRemoteUrl(repo, '--x', 'https://h/y.git'));
  await assert.rejects(G.renameRemote(repo, 'origin', '-bad'));
  await assert.rejects(G.removeRemote(repo, '-bad'));
  const r = await G.remotes(repo);
  assert.equal(r.length, 1);
  assert.equal(r[0].fetch, 'https://h/x.git');
});

test('push to a bare repo, then fetch/pull ff-only from a second clone', async () => {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  const out = await G.push(repo, { remote: 'origin', branch: 'main', setUpstream: true });
  assert.equal(typeof out, 'string');
  assert.equal(H.sh(bare, 'rev-parse', 'main').trim(), H.sh(repo, 'rev-parse', 'HEAD').trim());
  assert.equal((await G.status(repo)).upstream, 'origin/main');

  const other = H.tmpDir('other');
  H.sh(other, 'clone', '-q', bare, 'c');
  const c = path.join(other, 'c');
  H.write(path.join(c, 'new.txt'), 'n\n');
  H.sh(c, 'add', '-A'); H.sh(c, 'commit', '-qm', 'remote work'); H.sh(c, 'push', '-q', 'origin', 'main');

  await G.fetch(repo, { remote: 'origin' });
  assert.equal((await G.status(repo)).behind, 1);
  const p = await G.pull(repo, { remote: 'origin', branch: 'main' });
  assert.equal(p.ok, true);
  assert.ok(fs.existsSync(path.join(repo, 'new.txt')));
  assert.equal((await G.status(repo)).behind, 0);
});
test('push: tags flag pushes tags; rejected non-ff push throws', async () => {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  await G.push(repo, { remote: 'origin', branch: 'main' });
  await G.createTag(repo, 'v9');
  await G.push(repo, { remote: 'origin', tags: true });
  assert.match(H.sh(bare, 'tag'), /v9/);
  // diverge
  const other = H.tmpDir('o2'); H.sh(other, 'clone', '-q', bare, 'c');
  const c = path.join(other, 'c'); H.write(path.join(c, 'x'), '1'); H.sh(c, 'add', '-A'); H.sh(c, 'commit', '-qm', 'x'); H.sh(c, 'push', '-q', 'origin', 'main');
  H.write(path.join(repo, 'y'), '2'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'y');
  await assert.rejects(G.push(repo, { remote: 'origin', branch: 'main' }));
});
test('pull ff-only refuses diverged history with an error (not a conflict result)', async () => {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  H.sh(repo, 'push', '-q', '-u', 'origin', 'main');
  const other = H.tmpDir('o3'); H.sh(other, 'clone', '-q', bare, 'c');
  const c = path.join(other, 'c'); H.write(path.join(c, 'x'), '1'); H.sh(c, 'add', '-A'); H.sh(c, 'commit', '-qm', 'x'); H.sh(c, 'push', '-q', 'origin', 'main');
  H.write(path.join(repo, 'y'), '2'); H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'y');
  await assert.rejects(G.pull(repo, { remote: 'origin', branch: 'main' }));
});
test('fetch prune: removes tracking refs of deleted remote branches', async () => {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  H.sh(repo, 'push', '-q', 'origin', 'main');
  H.sh(repo, 'checkout', '-q', '-b', 'tmp'); H.sh(repo, 'push', '-q', 'origin', 'tmp');
  H.sh(repo, 'checkout', '-q', 'main');
  await G.fetch(repo);
  assert.match(H.sh(repo, 'branch', '-r'), /origin\/tmp/);
  H.sh(bare, 'branch', '-D', 'tmp');
  await G.fetch(repo, { prune: false });
  assert.match(H.sh(repo, 'branch', '-r'), /origin\/tmp/);
  await G.fetch(repo, { prune: true });
  assert.doesNotMatch(H.sh(repo, 'branch', '-r'), /origin\/tmp/);
  await assert.rejects(G.fetch(repo, { remote: '--all' }), /Invalid name/);
});
test('merge via G.merge reports conflicts as ok:false with state', async () => {
  const repo = conflictRepo('a\nOURS\nc\n', 'a\nTHEIRS\nc\n');
  H.sh(repo, 'merge', '--abort');
  const r = await G.merge(repo, 'other');
  assert.equal(r.ok, false);
  assert.equal(r.conflicts, 1);
  assert.equal(r.state.kind, 'merge');
});
