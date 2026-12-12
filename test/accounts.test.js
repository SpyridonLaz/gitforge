'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../src/accounts');

const ABS_KEY = path.resolve(os.tmpdir(), 'id_ed25519');
const base = (o = {}) => ({ label: 'Work', provider: 'github', ...o });

test('PROVIDERS: known keys and hosts', () => {
  assert.deepEqual(Object.keys(A.PROVIDERS).sort(), ['azure', 'bitbucket', 'custom', 'github', 'gitlab']);
  assert.equal(A.PROVIDERS.github.host, 'github.com');
  assert.equal(A.PROVIDERS.custom.host, '');
});

test('providerOf: known hosts, subdomains, ports, case', () => {
  assert.equal(A.providerOf('github.com'), 'github');
  assert.equal(A.providerOf('GitHub.com'), 'github');
  assert.equal(A.providerOf('gist.github.com'), 'github');
  assert.equal(A.providerOf('gitlab.com:443'), 'gitlab');
  assert.equal(A.providerOf('bitbucket.org'), 'bitbucket');
  assert.equal(A.providerOf('dev.azure.com'), 'azure');
  assert.equal(A.providerOf('ssh.dev.azure.com'), 'azure');
  assert.equal(A.providerOf('acme.visualstudio.com'), 'azure');
});
test('providerOf: lookalikes and empties are custom', () => {
  assert.equal(A.providerOf('notgithub.com'), 'custom');
  assert.equal(A.providerOf('github.com.evil.io'), 'custom');
  assert.equal(A.providerOf(''), 'custom');
  assert.equal(A.providerOf(undefined), 'custom');
});

// normalizeAccount
test('normalizeAccount: minimal account gets defaults', () => {
  const a = A.normalizeAccount(base());
  assert.equal(a.host, 'github.com');
  assert.equal(a.protocol, 'https');
  assert.equal(a.username, '');
  assert.equal(a.sshKey, '');
  assert.match(a.id, /^[a-f0-9-]{8,40}$/);
});
test('normalizeAccount: unknown provider becomes custom and needs a host', () => {
  assert.throws(() => A.normalizeAccount({ label: 'x', provider: 'nope' }));
  const a = A.normalizeAccount({ label: 'x', provider: 'nope', host: 'git.example.com' });
  assert.equal(a.provider, 'custom');
});
test('normalizeAccount: inherited property names are not providers', () => {
  const a = A.normalizeAccount({ label: 'x', provider: 'toString', host: 'h.example.com' });
  assert.equal(a.provider, 'custom');
});
test('normalizeAccount: trims, lowercases host, keeps valid id', () => {
  const a = A.normalizeAccount({ label: '  L  ', host: ' Git.Example.COM ', provider: 'custom', id: 'abcdef12-3456' });
  assert.equal(a.label, 'L');
  assert.equal(a.host, 'git.example.com');
  assert.equal(a.id, 'abcdef12-3456');
});
test('normalizeAccount: invalid id is replaced', () => {
  assert.notEqual(A.normalizeAccount(base({ id: '../../x' })).id, '../../x');
});
test('normalizeAccount: null input throws on missing label', () => {
  assert.throws(() => A.normalizeAccount(null));
  assert.throws(() => A.normalizeAccount(undefined));
});
test('normalizeAccount: accepts host with port', () => {
  assert.equal(A.normalizeAccount(base({ provider: 'custom', host: 'git.example.com:2222' })).host, 'git.example.com:2222');
});
for (const bad of ['has space.com', 'a/b.com', 'evil.com/path', '-leading.com', 'a b', 'host\nname', 'ho$t.com', '.com', 'a..b']) {
  test(`normalizeAccount: rejects host ${JSON.stringify(bad)}`, () => {
    assert.throws(() => A.normalizeAccount(base({ provider: 'custom', host: bad })), /host/i);
  });
}
test('normalizeAccount: rejects label problems', () => {
  assert.throws(() => A.normalizeAccount(base({ label: '' })));
  assert.throws(() => A.normalizeAccount(base({ label: '   ' })));
  assert.throws(() => A.normalizeAccount(base({ label: 'a'.repeat(61) })));
  assert.throws(() => A.normalizeAccount(base({ label: 'a\nb' })));
  assert.throws(() => A.normalizeAccount(base({ label: 5 })));
  assert.equal(A.normalizeAccount(base({ label: 'a'.repeat(60) })).label.length, 60);
});
test('normalizeAccount: username rules', () => {
  assert.equal(A.normalizeAccount(base({ username: 'jo.smith-1' })).username, 'jo.smith-1');
  for (const u of ['-dash', 'a b', 'a\nb', 'a"b', 'a/b', 'x'.repeat(101)]) {
    assert.throws(() => A.normalizeAccount(base({ username: u })), undefined, u);
  }
});
test('normalizeAccount: commit name rules', () => {
  assert.equal(A.normalizeAccount(base({ name: 'Jo Smith' })).name, 'Jo Smith');
  for (const n of ['a\nb', 'a<b', 'a>b', 'x'.repeat(101), 'a\rb']) assert.throws(() => A.normalizeAccount(base({ name: n })));
});
test('normalizeAccount: email rules', () => {
  assert.equal(A.normalizeAccount(base({ email: 'a@b.co' })).email, 'a@b.co');
  for (const e of ['nope', 'a@', '@b', 'a b@c.d', 'a@b\nc', '<a@b.c>', 'a"@b.c']) {
    assert.throws(() => A.normalizeAccount(base({ email: e })), undefined, e);
  }
});
test('normalizeAccount: sshKey must be absolute and free of quote/shell characters', () => {
  assert.equal(A.normalizeAccount(base({ sshKey: ABS_KEY })).sshKey, ABS_KEY);
  const bads = ['id_rsa', '~/.ssh/id_rsa', './key', `${ABS_KEY}"`, `${ABS_KEY}'`, `${ABS_KEY}\nProxyCommand x`, `${ABS_KEY}\`x\``, `${ABS_KEY}$HOME`];
  for (const k of bads) assert.throws(() => A.normalizeAccount(base({ sshKey: k })), /absolute path/, JSON.stringify(k));
});
test('normalizeAccount: protocol defaults to https unless exactly ssh', () => {
  assert.equal(A.normalizeAccount(base({ protocol: 'ssh' })).protocol, 'ssh');
  assert.equal(A.normalizeAccount(base({ protocol: 'ftp' })).protocol, 'https');
  assert.equal(A.normalizeAccount(base({ protocol: 'SSH' })).protocol, 'https');
});
test('normalizeAccount: non-string fields are treated as empty', () => {
  const a = A.normalizeAccount(base({ username: 5, name: {}, email: [], sshKey: 1 }));
  assert.equal(a.username, ''); assert.equal(a.name, ''); assert.equal(a.email, ''); assert.equal(a.sshKey, '');
});

// buildRemoteUrl
test('buildRemoteUrl: https and ssh for github', () => {
  assert.equal(A.buildRemoteUrl({ provider: 'github', repoPath: 'o/r' }), 'https://github.com/o/r.git');
  assert.equal(A.buildRemoteUrl({ provider: 'github', repoPath: 'o/r', protocol: 'ssh' }), 'git@github.com:o/r.git');
});
test('buildRemoteUrl: strips .git suffix and slashes', () => {
  assert.equal(A.buildRemoteUrl({ provider: 'gitlab', repoPath: '/o/r.git/' }), 'https://gitlab.com/o/r.git');
});
test('buildRemoteUrl: gitlab subgroups allowed up to 5 segments', () => {
  assert.equal(A.buildRemoteUrl({ provider: 'gitlab', repoPath: 'g/s/t/r' }), 'https://gitlab.com/g/s/t/r.git');
  assert.throws(() => A.buildRemoteUrl({ provider: 'gitlab', repoPath: 'a/b/c/d/e/f' }));
});
test('buildRemoteUrl: custom host with port', () => {
  assert.equal(A.buildRemoteUrl({ provider: 'custom', host: 'git.x.io:2222', repoPath: 'o/r', protocol: 'ssh' }), 'ssh://git@git.x.io:2222/o/r.git');
  assert.equal(A.buildRemoteUrl({ provider: 'custom', host: 'git.x.io:8443', repoPath: 'o/r' }), 'https://git.x.io:8443/o/r.git');
  assert.equal(A.buildRemoteUrl({ provider: 'custom', host: 'git.x.io', repoPath: 'o/r', protocol: 'ssh' }), 'git@git.x.io:o/r.git');
});
test('buildRemoteUrl: azure https and ssh', () => {
  assert.equal(A.buildRemoteUrl({ provider: 'azure', repoPath: 'org/proj/repo' }), 'https://dev.azure.com/org/proj/_git/repo');
  assert.equal(A.buildRemoteUrl({ provider: 'azure', repoPath: 'org/proj/repo', protocol: 'ssh' }), 'git@ssh.dev.azure.com:v3/org/proj/repo');
});
test('buildRemoteUrl: azure needs exactly three parts', () => {
  assert.throws(() => A.buildRemoteUrl({ provider: 'azure', repoPath: 'org/repo' }), /organization/);
  assert.throws(() => A.buildRemoteUrl({ provider: 'azure', repoPath: 'a/b/c/d' }));
});
test('buildRemoteUrl: rejects bad paths, hosts, and no args', () => {
  for (const p of ['', 'onlyone', 'o/r with space', 'o/r;rm', 'o/r\nx', 'o/r?x', 'o//r']) {
    assert.throws(() => A.buildRemoteUrl({ provider: 'github', repoPath: p }), undefined, JSON.stringify(p));
  }
  assert.throws(() => A.buildRemoteUrl({ provider: 'custom', host: '', repoPath: 'o/r' }));
  assert.throws(() => A.buildRemoteUrl({ provider: 'custom', host: 'a b', repoPath: 'o/r' }));
  assert.throws(() => A.buildRemoteUrl());
});

// repoConfigFor
test('repoConfigFor: full account', () => {
  const acc = A.normalizeAccount(base({ username: 'jo', name: 'Jo', email: 'jo@x.io', sshKey: ABS_KEY }));
  const cfg = A.repoConfigFor(acc);
  assert.equal(cfg['agm.account'], acc.id);
  assert.equal(cfg['user.name'], 'Jo');
  assert.equal(cfg['user.email'], 'jo@x.io');
  assert.equal(cfg['credential.https://github.com.username'], 'jo');
  assert.equal(cfg['core.sshCommand'], `ssh -i "${ABS_KEY.replace(/\\/g, '/')}" -o IdentitiesOnly=yes`);
});
test('repoConfigFor: empty optional values map to null and no credential entry', () => {
  const cfg = A.repoConfigFor(base());
  assert.equal(cfg['user.name'], null);
  assert.equal(cfg['user.email'], null);
  assert.equal(cfg['core.sshCommand'], null);
  assert.ok(!Object.keys(cfg).some((k) => k.startsWith('credential.')));
});
test('repoConfigFor: azure credential host and port stripping', () => {
  assert.ok('credential.https://dev.azure.com.username' in A.repoConfigFor(base({ provider: 'azure', username: 'u' })));
  const cfg = A.repoConfigFor(base({ provider: 'custom', host: 'git.x.io:8443', username: 'u' }));
  assert.ok('credential.https://git.x.io.username' in cfg);
});
test('repoConfigFor: validates input', () => {
  assert.throws(() => A.repoConfigFor({ label: 'x', provider: 'github', sshKey: 'relative' }));
});

// AccountStore
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-acc-'));
  return { dir, file: path.join(dir, 'sub', 'accounts.json') };
}
test('AccountStore: list is empty when file is missing or corrupt', async () => {
  const { dir, file } = tmpFile();
  try {
    const s = new A.AccountStore(file);
    assert.deepEqual(await s.list(), []);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{not json');
    assert.deepEqual(await s.list(), []);
    fs.writeFileSync(file, JSON.stringify({ accounts: 'x' }));
    assert.deepEqual(await s.list(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AccountStore: save, get, update by id, remove; no temp file left behind', async () => {
  const { dir, file } = tmpFile();
  try {
    const s = new A.AccountStore(file);
    const a = await s.save(base({ label: 'One' }));
    const b = await s.save(base({ label: 'Two', provider: 'gitlab' }));
    assert.equal((await s.list()).length, 2);
    assert.equal((await s.get(a.id)).label, 'One');
    const a2 = await s.save({ ...a, label: 'One renamed' });
    assert.equal(a2.id, a.id);
    const all = await s.list();
    assert.equal(all.length, 2);
    assert.equal(all.find((x) => x.id === a.id).label, 'One renamed');
    await s.remove(b.id);
    assert.deepEqual((await s.list()).map((x) => x.id), [a.id]);
    assert.equal(await s.get(b.id), null);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['accounts.json']);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AccountStore: save rejects invalid input and leaves the file untouched', async () => {
  const { dir, file } = tmpFile();
  try {
    const s = new A.AccountStore(file);
    await s.save(base());
    const before = fs.readFileSync(file, 'utf8');
    await assert.rejects(s.save(base({ host: 'a b', provider: 'custom' })));
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AccountStore: invalid entries in the file are skipped on list', async () => {
  const { dir, file } = tmpFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ accounts: [{ label: 'ok', provider: 'github' }, { label: '', provider: 'github' }, { label: 'x', sshKey: 'rel' }] }));
    assert.deepEqual((await new A.AccountStore(file).list()).map((x) => x.label), ['ok']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AccountStore: remove of an unknown id is harmless', async () => {
  const { dir, file } = tmpFile();
  try {
    const s = new A.AccountStore(file);
    await s.save(base());
    await s.remove('deadbeef-0000');
    assert.equal((await s.list()).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sshKeyExists: file yes, dir/missing/empty no', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-key-'));
  try {
    const f = path.join(dir, 'k'); fs.writeFileSync(f, 'x');
    assert.equal(A.sshKeyExists(f), true);
    assert.equal(A.sshKeyExists(dir), false);
    assert.equal(A.sshKeyExists(path.join(dir, 'nope')), false);
    assert.equal(A.sshKeyExists(''), false);
    assert.equal(A.sshKeyExists(undefined), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
