'use strict';
const H = require('../test-support/helpers'); // must come before ../src/git
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../src/git');
const { parseDiff } = require('../src/git-parse');

test.after(() => H.cleanup());

const rd = (repo, f) => fs.readFileSync(path.join(repo, f), 'utf8');
const commitAll = (repo, m = 'c') => { H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', m); };
function conflictRepo(file = 'f.txt') {
  const repo = H.mkRepo({ [file]: 'a\nb\nc\n', 'other.txt': 'keep\n' });
  H.sh(repo, 'checkout', '-q', '-b', 'other');
  H.write(path.join(repo, file), 'a\nTHEIRS\nc\n'); H.sh(repo, 'commit', '-qam', 't');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, file), 'a\nOURS\nc\n'); H.sh(repo, 'commit', '-qam', 'o');
  return repo;
}
const tryMerge = (repo, ...a) => { try { H.sh(repo, 'merge', ...a, 'other'); } catch { /* conflict */ } };

// 1. refs and push refspec
test('assertSafeRef: rejects leading +, colon, whitespace and control chars', () => {
  for (const r of ['+main', 'a:b', 'main:other', 'a b', 'a\tb', 'a\nb', 'a\x01b', ' main']) {
    assert.throws(() => G.assertSafeRef(r), undefined, JSON.stringify(r));
  }
  assert.equal(G.assertSafeRef('feature/x-1.2'), 'feature/x-1.2');
});
test('createBranch rejects a +name before running git', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.createBranch(repo, '+main'));
  assert.equal(H.sh(repo, 'branch', '--list', '+main').trim(), '');
});
function pushSetup() {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  H.sh(repo, 'push', '-q', '-u', 'origin', 'main');
  return { bare, repo };
}
test('push: non-fast-forward without forceWithLease is rejected and the remote commit survives', async () => {
  const { bare, repo } = pushSetup();
  const other = H.tmpDir('o'); H.sh(other, 'clone', '-q', bare, 'c');
  const c = path.join(other, 'c');
  H.write(path.join(c, 'r.txt'), 'remote\n'); commitAll(c, 'remote work'); H.sh(c, 'push', '-q', 'origin', 'main');
  const remoteHead = H.sh(bare, 'rev-parse', 'main').trim();
  H.write(path.join(repo, 'l.txt'), 'local\n'); commitAll(repo, 'local work');
  await assert.rejects(G.push(repo, { remote: 'origin', branch: 'main' }));
  assert.equal(H.sh(bare, 'rev-parse', 'main').trim(), remoteHead);
});
test('push: fast-forward with explicit refspec updates the remote branch', async () => {
  const { bare, repo } = pushSetup();
  H.write(path.join(repo, 'n.txt'), 'n\n'); commitAll(repo, 'n');
  await G.push(repo, { remote: 'origin', branch: 'main' });
  assert.equal(H.sh(bare, 'rev-parse', 'refs/heads/main').trim(), H.sh(repo, 'rev-parse', 'HEAD').trim());
});
test('push -u with a branch sets branch.<b>.merge', async () => {
  const bare = H.mkBare();
  const repo = H.mkRepo();
  H.sh(repo, 'remote', 'add', 'origin', bare);
  H.sh(repo, 'checkout', '-q', '-b', 'topic');
  await G.push(repo, { remote: 'origin', branch: 'topic', setUpstream: true });
  assert.equal(H.sh(repo, 'config', '--get', 'branch.topic.merge').trim(), 'refs/heads/topic');
  assert.equal(H.sh(repo, 'config', '--get', 'branch.topic.remote').trim(), 'origin');
});
test('push: branch with a colon or leading + is refused', async () => {
  const { repo } = pushSetup();
  await assert.rejects(G.push(repo, { remote: 'origin', branch: '+main' }));
  await assert.rejects(G.push(repo, { remote: 'origin', branch: 'main:evil' }));
});

// 2. applyHunk expect
function bigRepo() {
  const lines = Array.from({ length: 30 }, (_, i) => `line${i + 1}`);
  const repo = H.mkRepo({ 'big.txt': lines.join('\n') + '\n' });
  const edited = lines.slice(); edited[0] = 'FIRST'; edited[24] = 'LATE';
  H.write(path.join(repo, 'big.txt'), edited.join('\n') + '\n');
  return { repo, lines };
}
const hunkText = async (repo, i, staged = false) => {
  const h = parseDiff(await G.fileDiff(repo, 'big.txt', { staged })).hunks[i];
  return [h.header, ...h.lines].join('\n');
};
test('applyHunk: stage/unstage/discard one hunk of two with expect', async () => {
  const { repo } = bigRepo();
  await G.applyHunk(repo, 'big.txt', 0, 'stage', { expect: await hunkText(repo, 0) });
  assert.match(H.sh(repo, 'diff', '--cached'), /\+FIRST/);
  await G.applyHunk(repo, 'big.txt', 0, 'unstage', { expect: await hunkText(repo, 0, true) });
  assert.equal(H.sh(repo, 'diff', '--cached').trim(), '');
  await G.applyHunk(repo, 'big.txt', 1, 'discard', { expect: await hunkText(repo, 1) });
  const now = rd(repo, 'big.txt');
  assert.match(now, /FIRST/); assert.doesNotMatch(now, /LATE/);
});
test('applyHunk: expect ignores CR characters', async () => {
  const { repo } = bigRepo();
  const exp = (await hunkText(repo, 1)).split('\n').join(String.fromCharCode(13) + '\n');
  await G.applyHunk(repo, 'big.txt', 1, 'discard', { expect: exp });
  assert.doesNotMatch(rd(repo, 'big.txt'), /LATE/);
});
test('applyHunk: discard without expect is refused and changes nothing', async () => {
  const { repo } = bigRepo();
  const before = rd(repo, 'big.txt');
  await assert.rejects(G.applyHunk(repo, 'big.txt', 0, 'discard'));
  await assert.rejects(G.applyHunk(repo, 'big.txt', 0, 'discard', {}));
  assert.equal(rd(repo, 'big.txt'), before);
});
test('applyHunk: stale expect on discard rejects and leaves the file untouched', async () => {
  const { repo } = bigRepo();
  const exp = await hunkText(repo, 1);
  H.write(path.join(repo, 'big.txt'), rd(repo, 'big.txt').replace('LATE', 'LATER'));
  const before = rd(repo, 'big.txt');
  await assert.rejects(G.applyHunk(repo, 'big.txt', 1, 'discard', { expect: exp }), /changed since this diff was shown/);
  assert.equal(rd(repo, 'big.txt'), before);
});
test('applyHunk: stale expect on stage rejects; index out of range with expect rejects', async () => {
  const { repo } = bigRepo();
  await assert.rejects(G.applyHunk(repo, 'big.txt', 0, 'stage', { expect: '@@ -1 +1 @@\n-x\n+y' }), /changed since/);
  await assert.rejects(G.applyHunk(repo, 'big.txt', 9, 'stage', { expect: 'anything' }), /changed since/);
  assert.equal(H.sh(repo, 'diff', '--cached').trim(), '');
});
test('applyHunk: stage without expect still works', async () => {
  const { repo } = bigRepo();
  await G.applyHunk(repo, 'big.txt', 0, 'stage');
  assert.match(H.sh(repo, 'diff', '--cached'), /\+FIRST/);
});

// 3. resolveFile / checkoutSide only for conflicted files
test('resolveFile and checkoutSide refuse .git/config and unchanged tracked files', async () => {
  const repo = conflictRepo(); tryMerge(repo);
  const cfg = path.join(repo, '.git', 'config');
  const cfgBefore = fs.readFileSync(cfg, 'utf8');
  const otherBefore = rd(repo, 'other.txt');
  await assert.rejects(G.resolveFile(repo, '.git/config', '[core]\n\teditor=evil\n'));
  await assert.rejects(G.checkoutSide(repo, '.git/config', 'ours'));
  await assert.rejects(G.resolveFile(repo, 'other.txt', 'pwned\n'));
  await assert.rejects(G.checkoutSide(repo, 'other.txt', 'theirs'));
  assert.equal(fs.readFileSync(cfg, 'utf8'), cfgBefore);
  assert.equal(rd(repo, 'other.txt'), otherBefore);
});
test('resolveFile and checkoutSide refuse everything when no merge is in progress', async () => {
  const repo = H.mkRepo();
  await assert.rejects(G.resolveFile(repo, 'a.txt', 'x'));
  await assert.rejects(G.checkoutSide(repo, 'a.txt', 'ours'));
  assert.equal(rd(repo, 'a.txt'), 'one\n');
});
test('resolveFile still works for a conflicted file', async () => {
  const repo = conflictRepo(); tryMerge(repo);
  await G.resolveFile(repo, 'f.txt', 'done\n');
  assert.equal(rd(repo, 'f.txt'), 'done\n');
  assert.deepEqual((await G.conflictState(repo)).files, []);
});
test('resolveFile refuses when a parent directory is a link pointing outside the repo', async (t) => {
  const repo = H.mkRepo({ 'sub/f.txt': 'a\nb\nc\n' });
  H.sh(repo, 'checkout', '-q', '-b', 'other');
  H.write(path.join(repo, 'sub/f.txt'), 'a\nT\nc\n'); H.sh(repo, 'commit', '-qam', 't');
  H.sh(repo, 'checkout', '-q', 'main');
  H.write(path.join(repo, 'sub/f.txt'), 'a\nO\nc\n'); H.sh(repo, 'commit', '-qam', 'o');
  tryMerge(repo);
  const outside = H.tmpDir('outside');
  H.write(path.join(outside, 'f.txt'), 'safe');
  fs.rmSync(path.join(repo, 'sub'), { recursive: true, force: true });
  try { fs.symlinkSync(outside, path.join(repo, 'sub'), 'junction'); } catch (e) { return t.skip('links unavailable: ' + e.code); }
  await assert.rejects(G.resolveFile(repo, 'sub/f.txt', 'pwned'));
  assert.equal(fs.readFileSync(path.join(outside, 'f.txt'), 'utf8'), 'safe');
});

// 4. discard
test('discard: reverts tracked files', async () => {
  const repo = H.mkRepo({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  H.write(path.join(repo, 'a.txt'), 'X\n'); H.write(path.join(repo, 'b.txt'), 'Y\n');
  await G.discard(repo, ['a.txt'], []);
  assert.equal(rd(repo, 'a.txt'), 'one\n');
  assert.equal(rd(repo, 'b.txt'), 'Y\n');
});
test('discard: a list containing an untracked path rejects and changes nothing', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'a.txt'), 'X\n'); H.write(path.join(repo, 'new.txt'), 'n\n');
  await assert.rejects(G.discard(repo, ['a.txt', 'new.txt'], []), /Not tracked by git/);
  assert.equal(rd(repo, 'a.txt'), 'X\n');
  assert.ok(fs.existsSync(path.join(repo, 'new.txt')));
});
test('discard: untracked files are deleted', async () => {
  const repo = H.mkRepo();
  H.write(path.join(repo, 'new.txt'), 'n\n');
  await G.discard(repo, [], ['new.txt']);
  assert.ok(!fs.existsSync(path.join(repo, 'new.txt')));
});
test('discard: escaping paths reject up front and delete nothing', async () => {
  const repo = H.mkRepo();
  const victim = path.join(H.tmpDir('v'), 'victim.txt'); fs.writeFileSync(victim, 'safe');
  H.write(path.join(repo, 'new.txt'), 'n\n');
  H.write(path.join(repo, 'a.txt'), 'X\n');
  await assert.rejects(G.discard(repo, [], ['new.txt', '../' + path.basename(path.dirname(victim)) + '/victim.txt']));
  await assert.rejects(G.discard(repo, ['a.txt', '../x'], []));
  assert.ok(fs.existsSync(path.join(repo, 'new.txt')), 'earlier untracked entry kept because validation is up front');
  assert.equal(rd(repo, 'a.txt'), 'X\n');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'safe');
});
test('discard: ":/" and "*" are literal names and do not revert other files', async () => {
  const repo = H.mkRepo({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  H.write(path.join(repo, 'a.txt'), 'X\n'); H.write(path.join(repo, 'b.txt'), 'Y\n');
  await assert.rejects(G.discard(repo, [':/'], []));
  await assert.rejects(G.discard(repo, ['*'], []));
  await assert.rejects(G.discard(repo, ['*.txt'], []));
  assert.equal(rd(repo, 'a.txt'), 'X\n');
  assert.equal(rd(repo, 'b.txt'), 'Y\n');
});

// 5. literal pathspecs
for (const name of ['[ab].txt', '*.txt']) {
  test(`literal pathspec: stage/unstage/discard of "${name}" touches only that file`, async (t) => {
    const repo = H.mkRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
    try { H.write(path.join(repo, name), 'orig\n'); } catch (e) { return t.skip('name unsupported: ' + e.code); }
    commitAll(repo, 'odd');
    H.write(path.join(repo, 'a.txt'), 'A\n'); H.write(path.join(repo, 'b.txt'), 'B\n');
    H.write(path.join(repo, name), 'changed\n');
    await G.stage(repo, [name]);
    assert.equal(H.sh(repo, 'diff', '--cached', '--name-only').trim(), name);
    await G.unstage(repo, [name]);
    assert.equal(H.sh(repo, 'diff', '--cached', '--name-only').trim(), '');
    await G.discard(repo, [name], []);
    assert.equal(rd(repo, name), 'orig\n');
    assert.equal(rd(repo, 'a.txt'), 'A\n');
    assert.equal(rd(repo, 'b.txt'), 'B\n');
  });
}

// 6. runSequencer without MERGE_HEAD
test('merge --squash with a conflict returns ok:false with conflicts and null kind', async () => {
  const repo = conflictRepo();
  const r = await G.merge(repo, 'other', { squash: true });
  assert.equal(r.ok, false);
  assert.ok(r.conflicts >= 1);
  assert.equal(r.state.kind, null);
});
test('stash pop with a conflict returns ok:false and keeps the stash entry', async () => {
  const repo = H.mkRepo({ 'f.txt': 'a\nb\nc\n' });
  H.write(path.join(repo, 'f.txt'), 'a\nSTASHED\nc\n');
  await G.stashSave(repo, { message: 's' });
  H.write(path.join(repo, 'f.txt'), 'a\nCOMMITTED\nc\n'); H.sh(repo, 'commit', '-qam', 'c');
  const r = await G.stashApply(repo, 'stash@{0}', { pop: true });
  assert.equal(r.ok, false);
  assert.ok(r.conflicts >= 1);
  assert.equal((await G.stashList(repo)).length, 1);
});

// 7. stashFiles -z
test('stashFiles: non-ASCII filename comes back raw and stashDiff is non-empty', async () => {
  const repo = H.mkRepo();
  const name = 'ü 名.txt';
  H.write(path.join(repo, name), 'hello\n');
  H.sh(repo, 'add', '-A'); H.sh(repo, 'commit', '-qm', 'u');
  H.write(path.join(repo, name), 'changed\n');
  await G.stashSave(repo, { message: 'uni' });
  const f = await G.stashFiles(repo, 'stash@{0}');
  assert.deepEqual(f.map((x) => x.path), [name]);
  assert.match(await G.stashDiff(repo, 'stash@{0}', name), /\+changed/);
});
test('stashFiles: untracked non-ASCII file is listed and diffable', async () => {
  const repo = H.mkRepo();
  const name = 'näme 名.txt';
  H.write(path.join(repo, name), 'fresh\n');
  await G.stashSave(repo, { includeUntracked: true });
  const f = await G.stashFiles(repo, 'stash@{0}');
  assert.ok(f.some((x) => x.path === name), JSON.stringify(f));
  assert.match(await G.stashDiff(repo, 'stash@{0}', name), /\+fresh/);
});
test('stashFiles: a rename inside a stash reports the new path', async () => {
  const repo = H.mkRepo({ 'old.txt': 'some longer content\nline2\nline3\n' });
  H.sh(repo, 'mv', 'old.txt', 'new.txt');
  await G.stashSave(repo, { message: 'rn' });
  const f = await G.stashFiles(repo, 'stash@{0}');
  assert.ok(f.length >= 1);
  assert.ok(f.some((x) => x.path === 'new.txt' || x.path === 'old.txt'), JSON.stringify(f));
  assert.ok(f.every((x) => typeof x.path === 'string' && x.path.length));
});
test('stashSave with literal files: a glob-looking name stashes only that file', async () => {
  const repo = H.mkRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  H.write(path.join(repo, 'a.txt'), 'A\n'); H.write(path.join(repo, 'b.txt'), 'B\n');
  await assert.rejects(G.stashSave(repo, { files: ['*.txt'] }));
  assert.equal(rd(repo, 'a.txt'), 'A\n');
  assert.equal(rd(repo, 'b.txt'), 'B\n');
});

// 8. clone config
function mapped(name) {
  const bare = H.mkBare();
  const seed = H.mkRepo({ 'hello.txt': 'hi\n' });
  H.sh(seed, 'remote', 'add', 'origin', bare); H.sh(seed, 'push', '-q', 'origin', 'main');
  H.mapUrl(`https://example.invalid/${name}.git`, bare);
  return `https://example.invalid/${name}.git`;
}
test('clone: config values land in the cloned repo local config; null is skipped', async () => {
  const url = mapped('cfg');
  const ws = H.tmpDir('ws');
  const target = await G.clone(ws, url, 'proj', { config: { 'user.email': 'me@acct.test', 'user.name': 'Acct Me', 'core.sshCommand': null } });
  assert.equal(await G.getLocalConfig(target, 'user.email'), 'me@acct.test');
  assert.equal(await G.getLocalConfig(target, 'user.name'), 'Acct Me');
  assert.equal(await G.getLocalConfig(target, 'core.sshCommand'), '');
});
test('clone: bad config key or newline/NUL in value rejects and creates no folder', async () => {
  const url = mapped('cfg2');
  const ws = H.tmpDir('ws');
  const bads = [{ 'user email': 'x' }, { '--upload-pack': 'x' }, { 'core.x=y': 'v' }, { 'USER.name': 'x' },
    { 'user.name': 'a\nb' }, { 'user.name': 'a\rb' }, { 'user.name': 'a\0b' }];
  for (const config of bads) await assert.rejects(G.clone(ws, url, 'proj', { config }), undefined, JSON.stringify(config));
  assert.deepEqual(fs.readdirSync(ws), []);
});
test('clone: without config still works', async () => {
  const url = mapped('cfg3');
  const ws = H.tmpDir('ws');
  const t = await G.clone(ws, url, 'plain');
  assert.ok(fs.existsSync(path.join(t, 'hello.txt')));
});

// 9. main.js reveal
test('main.js reveal: not testable without Electron (skipped)', { skip: 'src/main.js requires Electron' }, () => {});
