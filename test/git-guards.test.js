'use strict';
const H = require('../test-support/helpers'); // must come before ../src/git
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../src/git');

test.after(() => H.cleanup());

// assertSafeName
test('assertSafeName: accepts plain names', () => {
  for (const n of ['origin', 'up-stream', 'a.b_c', 'R2', 'x'.repeat(100)]) assert.equal(G.assertSafeName(n), n);
});
test('assertSafeName: rejects option-like, spaced, slashed, empty and non-string', () => {
  for (const n of ['-x', '--upload-pack=x', 'a b', 'a/b', 'a\\b', '', '.hidden', '_x', 'a;b', 'a\nb', 'x'.repeat(101), undefined, null, 5, {}]) {
    assert.throws(() => G.assertSafeName(n), /Invalid name/, JSON.stringify(n));
  }
});

// assertSafeRef
test('assertSafeRef: accepts typical refs and hashes', () => {
  for (const r of ['main', 'feature/x', 'v1.0', 'HEAD~2', 'abc1234', 'origin/main']) assert.equal(G.assertSafeRef(r), r);
});
test('assertSafeRef: rejects leading dash and non-strings', () => {
  for (const r of ['-d', '--force', '--upload-pack=x', '', undefined, null, 1]) assert.throws(() => G.assertSafeRef(r), /Unsafe ref/);
});

// assertStashRef
test('assertStashRef: accepts stash@{n} only', () => {
  assert.equal(G.assertStashRef('stash@{0}'), 'stash@{0}');
  assert.equal(G.assertStashRef('stash@{12}'), 'stash@{12}');
  for (const r of ['stash@{}', 'stash@{-1}', 'stash@{0} ', ' stash@{0}', 'stash', 'HEAD', '--all', 'stash@{0}\nx', 'stash@{a}', undefined, 0]) {
    assert.throws(() => G.assertStashRef(r), /stash/i, JSON.stringify(r));
  }
});

// assertRemoteUrl
test('assertRemoteUrl: accepts https, ssh, git and scp-style', () => {
  for (const u of ['https://github.com/o/r.git', 'HTTPS://Host/x', 'ssh://git@host:2222/o/r.git', 'git://host/o/r.git', 'git@github.com:o/r.git', 'user@host.example:path/to/repo']) {
    assert.equal(G.assertRemoteUrl(u), u);
  }
});
test('assertRemoteUrl: trims surrounding whitespace', () => {
  assert.equal(G.assertRemoteUrl('  https://h/x.git \n'), 'https://h/x.git');
});
test('assertRemoteUrl: rejects dangerous or local transports', () => {
  const bad = [
    '--upload-pack=touch /tmp/x', '-oProxyCommand=x', 'ext::sh -c touch% /tmp/x', 'file:///etc/passwd', 'file://C:/x',
    '/local/path', 'C:\\repo', 'C:/repo', './rel', '../rel', 'http://insecure/x', 'ftp://h/x', 'https://', 'https://host', 'ssh://host',
    'https://h/a b', 'https://h/a\nb', 'git@host://x', '-git@host:x', 'javascript:alert(1)', '', '   ',
    'https://h/' + 'a'.repeat(2100), undefined, null, 5,
  ];
  for (const u of bad) assert.throws(() => G.assertRemoteUrl(u), undefined, JSON.stringify(String(u).slice(0, 40)));
});

// hostOf
test('hostOf: extracts host from URL styles', () => {
  assert.equal(G.hostOf('https://github.com/o/r.git'), 'github.com');
  assert.equal(G.hostOf('https://user:pw@GitLab.com/o/r'), 'gitlab.com');
  assert.equal(G.hostOf('ssh://git@host.io:2222/o/r'), 'host.io');
  assert.equal(G.hostOf('git@bitbucket.org:o/r.git'), 'bitbucket.org');
  assert.equal(G.hostOf(''), '');
  assert.equal(G.hostOf(null), '');
  assert.equal(G.hostOf('/just/a/path'), '');
});

// setLocalConfig key regex (needs a repo)
test('setLocalConfig: sets, reads and unsets valid keys', async () => {
  const repo = H.mkRepo();
  await G.setLocalConfig(repo, 'user.name', 'Local Name');
  assert.equal(await G.getLocalConfig(repo, 'user.name'), 'Local Name');
  await G.setLocalConfig(repo, 'core.sshCommand', 'ssh -i "C:/k" -o IdentitiesOnly=yes');
  assert.equal(await G.getLocalConfig(repo, 'core.sshCommand'), 'ssh -i "C:/k" -o IdentitiesOnly=yes');
  await G.setLocalConfig(repo, 'credential.https://github.com.username', 'jo');
  assert.equal(await G.getLocalConfig(repo, 'credential.https://github.com.username'), 'jo');
  await G.setLocalConfig(repo, 'user.name', null);
  assert.equal(await G.getLocalConfig(repo, 'user.name'), '');
});
test('setLocalConfig: unsetting a key that is not set does not throw', async () => {
  const repo = H.mkRepo();
  await G.setLocalConfig(repo, 'user.email', null);
});
test('setLocalConfig: numbers are stringified', async () => {
  const repo = H.mkRepo();
  await G.setLocalConfig(repo, 'core.abbrev', 9);
  assert.equal(await G.getLocalConfig(repo, 'core.abbrev'), '9');
});
test('setLocalConfig: rejects keys that are not plain section.key', async () => {
  const repo = H.mkRepo();
  for (const k of ['', 'user', '--global', '-c.x.y', 'user name', 'a=b.c', 'USER.name', 'user.na me', 'user.name\n', '1a.b', 'a.b-c', undefined]) {
    await assert.rejects(G.setLocalConfig(repo, k, 'v'), /Invalid config key/, JSON.stringify(k));
  }
});
test('setLocalConfig: a config value with a newline does not inject a second key', async () => {
  const repo = H.mkRepo();
  await G.setLocalConfig(repo, 'user.name', 'A\n[core]\n\teditor = evil');
  assert.equal(await G.getLocalConfig(repo, 'core.editor'), '');
});

// resolveInRepo with real symlink-free paths already covered in guards-and-status.test.js

// ---- clone ----
test('clone: refuses bad folder names', async () => {
  const ws = H.tmpDir('ws');
  const url = 'https://example.invalid/x.git';
  for (const d of ['', '.', '..', '../evil', 'a/b', 'a\\b', '.hidden', '-x', 'a..b', 'name.', 'name ', ' name', 'a:b', 'a\nb', undefined, null, 5, 'x'.repeat(101)]) {
    await assert.rejects(G.clone(ws, url, d), undefined, JSON.stringify(d));
  }
  assert.deepEqual(fs.readdirSync(ws), []);
});
test('clone: refuses dangerous URLs before touching git or the disk', async () => {
  const ws = H.tmpDir('ws');
  for (const u of ['--upload-pack=touch x', 'file:///etc', 'ext::sh -c x', '-u', '/abs/path', 'C:\\x', '', undefined]) {
    await assert.rejects(G.clone(ws, u, 'proj'), undefined, JSON.stringify(u));
  }
  assert.deepEqual(fs.readdirSync(ws), []);
});
test('clone: refuses an existing folder (file or directory)', async () => {
  const ws = H.tmpDir('ws');
  fs.mkdirSync(path.join(ws, 'taken'));
  await assert.rejects(G.clone(ws, 'https://example.invalid/x.git', 'taken'), /already exists/);
  fs.writeFileSync(path.join(ws, 'afile'), 'x');
  await assert.rejects(G.clone(ws, 'https://example.invalid/x.git', 'afile'), /already exists/);
});
test('clone: allows a name with an inner space and clones into <workspace>/<dir>', async () => {
  const bare = H.mkBare();
  const seed = H.mkRepo({ 'hello.txt': 'hi\n' });
  H.sh(seed, 'remote', 'add', 'origin', bare);
  H.sh(seed, 'push', '-q', 'origin', 'main');
  H.mapUrl('https://example.invalid/hello.git', bare);
  const ws = H.tmpDir('ws');
  const target = await G.clone(ws, 'https://example.invalid/hello.git', 'my proj');
  assert.equal(target, path.join(ws, 'my proj'));
  assert.ok(fs.existsSync(path.join(target, 'hello.txt')));
  assert.equal(await G.isRepo(target), true);
  const rem = await G.remotes(target);
  assert.equal(rem.length, 1);
  assert.equal(rem[0].name, 'origin');
});
test('clone: a failed clone rejects and the error carries git output', async () => {
  const ws = H.tmpDir('ws');
  await assert.rejects(G.clone(ws, 'https://example.invalid/definitely-not-mapped.git', 'proj2'), (e) => typeof e.stderr === 'string');
});
