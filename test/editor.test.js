'use strict';
const H = require('../test-support/helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const E = require('../src/editor');

test.after(() => H.cleanup());

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
// workspace/repo layout, as main.js uses WORKSPACE + repo
function setup(files = {}) {
  const ws = H.tmpDir('ws');
  const repo = path.join(ws, 'proj');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'config'), 'x');
  for (const [f, t] of Object.entries(files)) H.write(path.join(repo, f), t);
  return { ws, repo, p: f => path.join(repo, f) };
}
const strays = repo => fs.readdirSync(repo).filter(n => n.endsWith('.tmp'));

// ---- read ----
test('read: returns text and sha256 version of disk bytes', async () => {
  const { ws, repo } = setup({ 'a.txt': 'hello\nworld\n' });
  const r = await E.read(ws, repo, 'a.txt');
  assert.equal(r.text, 'hello\nworld\n');
  assert.equal(r.version, sha(Buffer.from('hello\nworld\n')));
});
test('read: empty file is ok', async () => {
  const { ws, repo } = setup({ 'e.txt': '' });
  assert.equal((await E.read(ws, repo, 'e.txt')).text, '');
});
test('read: strips BOM and normalizes CRLF but version covers raw bytes', async () => {
  const raw = '\uFEFFa\r\nb\r\n';
  const { ws, repo } = setup({ 'b.txt': raw });
  const r = await E.read(ws, repo, 'b.txt');
  assert.equal(r.text, 'a\nb\n');
  assert.equal(r.version, sha(Buffer.from(raw)));
});
test('read: nested file works', async () => {
  const { ws, repo } = setup({ 'src/deep/x.js': 'x' });
  assert.equal((await E.read(ws, repo, 'src/deep/x.js')).text, 'x');
});
test('read: UTF-8 multibyte content', async () => {
  const { ws, repo } = setup({ 'u.txt': 'héllo 日本 😀\n' });
  assert.equal((await E.read(ws, repo, 'u.txt')).text, 'héllo 日本 😀\n');
});
test('read: rejects .. escape', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  fs.writeFileSync(path.join(ws, 'outside.txt'), 'secret');
  await assert.rejects(E.read(ws, repo, '../outside.txt'));
  await assert.rejects(E.read(ws, repo, 'sub/../../outside.txt'));
});
test('read: rejects absolute path outside repo', async () => {
  const { ws, repo } = setup();
  const out = path.join(ws, 'outside.txt'); fs.writeFileSync(out, 's');
  await assert.rejects(E.read(ws, repo, out));
});
test('read: rejects absolute path even when inside repo', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  await assert.rejects(E.read(ws, repo, p('a.txt')), /Invalid editor path/);
});
test('read: rejects backslash and drive-colon paths', async () => {
  const { ws, repo } = setup({ 'sub/a.txt': 'x' });
  await assert.rejects(E.read(ws, repo, 'sub\\a.txt'), /Invalid editor path/);
  await assert.rejects(E.read(ws, repo, 'a.txt:stream'), /Invalid editor path/);
});
test('read: rejects empty, non-string, dot segments', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  for (const f of ['', undefined, null, 5, '.', './a.txt', 'a//b', 'sub/./a.txt']) {
    await assert.rejects(E.read(ws, repo, f), undefined, JSON.stringify(f));
  }
});
test('read: rejects anything inside .git (any case)', async () => {
  const { ws, repo } = setup();
  for (const f of ['.git/config', '.GIT/config', '.Git/config']) {
    await assert.rejects(E.read(ws, repo, f), undefined, f);
  }
});
test('read: rejects git~1 short-name alias of .git', async () => {
  const { ws, repo } = setup();
  await assert.rejects(E.read(ws, repo, 'git~1/config'));
});
test('read: rejects trailing dot/space names (Windows aliasing)', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  await assert.rejects(E.read(ws, repo, 'a.txt.'), /Invalid editor path/);
  await assert.rejects(E.read(ws, repo, 'a.txt '), /Invalid editor path/);
});
test('read: missing file rejects', async () => {
  const { ws, repo } = setup();
  await assert.rejects(E.read(ws, repo, 'nope.txt'));
});
test('read: directory rejected', async () => {
  const { ws, repo } = setup({ 'd/a.txt': 'x' });
  await assert.rejects(E.read(ws, repo, 'd'), /regular/);
});
test('read: binary (NUL) rejected', async () => {
  const { ws, repo, p } = setup();
  fs.writeFileSync(p('bin.dat'), Buffer.from([0x61, 0, 0x62]));
  await assert.rejects(E.read(ws, repo, 'bin.dat'), /UTF-8/);
});
test('read: invalid UTF-8 rejected', async () => {
  const { ws, repo, p } = setup();
  fs.writeFileSync(p('bad.txt'), Buffer.from([0xff, 0xfe, 0x41, 0x80]));
  await assert.rejects(E.read(ws, repo, 'bad.txt'), /UTF-8/);
});
test('read: exactly 2 MB allowed, 2 MB + 1 rejected', async () => {
  const { ws, repo, p } = setup();
  fs.writeFileSync(p('ok.txt'), 'a'.repeat(2 * 1024 * 1024));
  fs.writeFileSync(p('big.txt'), 'a'.repeat(2 * 1024 * 1024 + 1));
  assert.equal((await E.read(ws, repo, 'ok.txt')).text.length, 2 * 1024 * 1024);
  await assert.rejects(E.read(ws, repo, 'big.txt'), /2 MB/);
});
test('read: mixed line endings rejected as read-only', async () => {
  const { ws, repo } = setup({ 'm.txt': 'a\r\nb\nc\n' });
  await assert.rejects(E.read(ws, repo, 'm.txt'), /line endings/);
});
test('read: lone CR line endings rejected', async () => {
  const { ws, repo } = setup({ 'cr.txt': 'a\rb\r' });
  await assert.rejects(E.read(ws, repo, 'cr.txt'), /line endings/);
});
test('read: hard-linked file rejected', async (t) => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  try { fs.linkSync(p('a.txt'), p('b.txt')); } catch { return t.skip('hard links unavailable'); }
  await assert.rejects(E.read(ws, repo, 'a.txt'), /unlinked/);
  await assert.rejects(E.read(ws, repo, 'b.txt'), /unlinked/);
});
test('read: symlinked file rejected', async (t) => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  try { fs.symlinkSync(p('a.txt'), p('l.txt')); } catch { return t.skip('symlinks unavailable'); }
  await assert.rejects(E.read(ws, repo, 'l.txt'), /Links/);
});
test('read: file under a symlinked directory rejected', async (t) => {
  const { ws, repo, p } = setup({ 'real/a.txt': 'x' });
  try { fs.symlinkSync(p('real'), p('linkdir'), 'junction'); } catch { return t.skip('links unavailable'); }
  await assert.rejects(E.read(ws, repo, 'linkdir/a.txt'), /Links/);
});

// ---- save ----
test('save: writes text and returns new version matching disk', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'old\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  const r = await E.save(ws, repo, { file: 'a.txt', text: 'new\n', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'new\n');
  assert.equal(r.version, sha(fs.readFileSync(p('a.txt'))));
  assert.notEqual(r.version, version);
  assert.deepEqual(strays(repo), []);
});
test('save: returned version allows a consecutive save', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'a' });
  let { version } = await E.read(ws, repo, 'a.txt');
  ({ version } = await E.save(ws, repo, { file: 'a.txt', text: 'b', version }));
  await E.save(ws, repo, { file: 'a.txt', text: 'c', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'c');
});
test('save: external change causes conflict and does not overwrite', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'old\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  fs.writeFileSync(p('a.txt'), 'external\n');
  await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'mine\n', version }), /changed on disk/);
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'external\n');
  assert.deepEqual(strays(repo), []);
});
test('save: bogus or missing version is a conflict', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  for (const v of [undefined, '', 'abc', null]) {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version: v }), /changed on disk/);
  }
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
});
test('save: preserves UTF-8 BOM', async () => {
  const { ws, repo, p } = setup({ 'a.txt': '\uFEFFhi\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: 'yo\n', version });
  const b = fs.readFileSync(p('a.txt'));
  assert.deepEqual([...b.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
  assert.equal(b.subarray(3).toString(), 'yo\n');
});
test('save: does not add a BOM when original had none', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'hi\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: 'yo\n', version });
  assert.equal(fs.readFileSync(p('a.txt'))[0], 0x79);
});
test('save: preserves CRLF line endings', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'a\r\nb\r\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: 'a\nb\nc\n', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'a\r\nb\r\nc\r\n');
});
test('save: LF file stays LF', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'a\nb\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: 'x\ny\n', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x\ny\n');
});
test('save: BOM+CRLF round trip is byte-identical when text unchanged', async () => {
  const raw = '\uFEFFl1\r\nl2\r\n';
  const { ws, repo, p } = setup({ 'a.txt': raw });
  const { text, version } = await E.read(ws, repo, 'a.txt');
  const r = await E.save(ws, repo, { file: 'a.txt', text, version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), raw);
  assert.equal(r.version, version);
});
test('save: empty text is allowed', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: '', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), '');
});
test('save: multibyte content round-trips', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await E.save(ws, repo, { file: 'a.txt', text: 'é日😀\n', version });
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'é日😀\n');
});
test('save: rejects non-string text, NUL and CR in text', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  for (const text of [undefined, null, 5, 'a\0b', 'a\rb', 'a\r\nb']) {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text, version }), /Invalid text/, JSON.stringify(text));
  }
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
});
test('save: text over 2 MB rejected, exactly 2 MB accepted', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'a'.repeat(2 * 1024 * 1024 + 1), version }), /too large/);
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
  const r = await E.save(ws, repo, { file: 'a.txt', text: 'a'.repeat(2 * 1024 * 1024), version });
  assert.ok(r.version);
});
test('save: CRLF expansion pushing a file over 2 MB is rejected, file untouched', async () => {
  const line = 'a'.repeat(99) + '\r\n';
  const raw = line.repeat(Math.floor(2 * 1024 * 1024 / 101));
  const { ws, repo, p } = setup({ 'a.txt': raw });
  const { text, version } = await E.read(ws, repo, 'a.txt');
  const bigger = text + '\n'.repeat(2 * 1024 * 1024 - Buffer.byteLength(text));
  await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: bigger, version }));
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), raw);
  assert.deepEqual(strays(repo), []);
});
test('save: rejects .. escape and does not write outside', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  const out = path.join(ws, 'outside.txt'); fs.writeFileSync(out, 'safe');
  await assert.rejects(E.save(ws, repo, { file: '../outside.txt', text: 'pwn', version: sha(Buffer.from('safe')) }));
  assert.equal(fs.readFileSync(out, 'utf8'), 'safe');
});
test('save: rejects absolute path', async () => {
  const { ws, repo } = setup();
  const out = path.join(ws, 'outside.txt'); fs.writeFileSync(out, 'safe');
  await assert.rejects(E.save(ws, repo, { file: out, text: 'pwn', version: sha(Buffer.from('safe')) }));
  assert.equal(fs.readFileSync(out, 'utf8'), 'safe');
});
test('save: rejects .git files and leaves them intact', async () => {
  const { ws, repo, p } = setup();
  const v = sha(Buffer.from('x'));
  await assert.rejects(E.save(ws, repo, { file: '.git/config', text: 'pwn', version: v }));
  assert.equal(fs.readFileSync(p('.git/config'), 'utf8'), 'x');
});
test('save: does not create nonexistent files', async () => {
  const { ws, repo, p } = setup();
  await assert.rejects(E.save(ws, repo, { file: 'new.txt', text: 'x', version: sha(Buffer.alloc(0)) }));
  assert.equal(fs.existsSync(p('new.txt')), false);
});
test('save: rejects binary target', async () => {
  const { ws, repo, p } = setup();
  const b = Buffer.from([1, 0, 2]); fs.writeFileSync(p('b.bin'), b);
  await assert.rejects(E.save(ws, repo, { file: 'b.bin', text: 'x', version: sha(b) }), /UTF-8/);
  assert.deepEqual(fs.readFileSync(p('b.bin')), b);
});
test('save: rejects hard-linked target without touching the other link', async (t) => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  try { fs.linkSync(p('a.txt'), p('b.txt')); } catch { return t.skip('hard links unavailable'); }
  await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version: sha(Buffer.from('x')) }), /unlinked/);
  assert.equal(fs.readFileSync(p('b.txt'), 'utf8'), 'x');
});
test('save: rejects symlink target and leaves link target untouched', async (t) => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  try { fs.symlinkSync(p('a.txt'), p('l.txt')); } catch { return t.skip('symlinks unavailable'); }
  await assert.rejects(E.save(ws, repo, { file: 'l.txt', text: 'y', version: sha(Buffer.from('x')) }), /Links/);
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
  assert.ok(fs.lstatSync(p('l.txt')).isSymbolicLink());
});
test('save: read-only file fails cleanly with no temp left', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  fs.chmodSync(p('a.txt'), 0o444);
  try {
    const { version } = await E.read(ws, repo, 'a.txt');
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version }));
    assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
    assert.deepEqual(strays(repo), []);
  } finally { fs.chmodSync(p('a.txt'), 0o644); }
});
test('save: concurrent saves with same version, exactly one wins', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  const res = await Promise.allSettled([
    E.save(ws, repo, { file: 'a.txt', text: 'one', version }),
    E.save(ws, repo, { file: 'a.txt', text: 'two', version }),
  ]);
  assert.equal(res.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(['one', 'two'].includes(fs.readFileSync(p('a.txt'), 'utf8')));
  assert.deepEqual(strays(repo), []);
});
test('save: write lock is released after a failure', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version: 'bad' }));
  await E.save(ws, repo, { file: 'a.txt', text: 'y', version });
});

// ---- wiring ----
test('wiring: preload whitelists editor channels and main registers handlers', () => {
  const root = path.join(__dirname, '..');
  const pre = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  for (const c of ['editor:read', 'editor:save']) {
    assert.ok(pre.includes(`'${c}'`), c + ' in preload');
    assert.ok(main.includes(`handle('${c}'`), c + ' in main');
  }
});

// ---- save guards (deterministic, via patched fs.promises) ----
const fsp = require('node:fs/promises');
function patch(name, wrap) {
  const orig = fsp[name];
  fsp[name] = wrap(orig);
  return () => { fsp[name] = orig; };
}
const tmpName = n => /[\\/]\.gitforge-[0-9a-f-]+\.tmp$/.test(String(n));

test('save: re-check before rename catches an in-place change made after the temp write', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'old\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  const restore = patch('open', open => async (f, ...r) => {
    const h = await open(f, ...r);
    if (tmpName(f)) fs.writeFileSync(p('a.txt'), 'external\n'); // same inode, new bytes
    return h;
  });
  try {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'mine\n', version }), /changed on disk/);
  } finally { restore(); }
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'external\n');
  assert.deepEqual(strays(repo), []);
});
test('save: inode check catches the file being replaced by one with identical bytes', async (t) => {
  const { ws, repo, p } = setup({ 'a.txt': 'same\n' });
  const { version } = await E.read(ws, repo, 'a.txt');
  const ino0 = fs.statSync(p('a.txt')).ino;
  let swapped = true;
  const restore = patch('open', open => async (f, ...r) => {
    const h = await open(f, ...r);
    if (tmpName(f)) {
      fs.writeFileSync(p('copy.tmpx'), 'same\n');
      fs.unlinkSync(p('a.txt'));
      fs.renameSync(p('copy.tmpx'), p('a.txt'));
      if (fs.statSync(p('a.txt')).ino === ino0) swapped = false;
    }
    return h;
  });
  try {
    if (!swapped) return t.skip('filesystem reuses inode numbers');
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'mine\n', version }), /changed on disk/).catch(e => {
      if (!swapped) return; throw e;
    });
  } finally { restore(); }
  if (!swapped) return t.skip('filesystem reuses inode numbers');
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'same\n');
  assert.deepEqual(strays(repo), []);
});
test('save: lone surrogate text is rejected and file untouched', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  for (const text of ['\uD800', 'a\uDC00b']) {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text, version }), /Unsupported text/);
  }
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
  assert.deepEqual(strays(repo), []);
});
test('save: read-only file fails the W_OK check before any temp file is created', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  fs.chmodSync(p('a.txt'), 0o444);
  const opened = [];
  const restore = patch('open', open => (f, ...r) => { opened.push(String(f)); return open(f, ...r); });
  try {
    const { version } = await E.read(ws, repo, 'a.txt');
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version }));
    assert.deepEqual(opened.filter(tmpName), []);
  } finally { restore(); fs.chmodSync(p('a.txt'), 0o644); }
});
test('save: temp file is removed when rename fails, and the lock is released afterwards', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  let sawTmp = false;
  const restore = patch('rename', () => async (from) => {
    sawTmp = fs.existsSync(from) && tmpName(from);
    throw Error('boom');
  });
  try {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version }), /boom/);
  } finally { restore(); }
  assert.ok(sawTmp, 'temp file existed when rename was attempted');
  assert.deepEqual(strays(repo), []);
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'x');
  await E.save(ws, repo, { file: 'a.txt', text: 'y', version }); // lock was released
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'y');
});
test('save: temp file is removed when the write fails', async () => {
  const { ws, repo } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  const restore = patch('open', open => async (f, ...r) => {
    const h = await open(f, ...r);
    if (tmpName(f)) h.sync = async () => { throw Error('disk full'); };
    return h;
  });
  try {
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'y', version }), /disk full/);
  } finally { restore(); }
  assert.deepEqual(strays(repo), []);
});
test('save: write lock rejects a second save while the first is in flight (deterministic)', async () => {
  const { ws, repo, p } = setup({ 'a.txt': 'x' });
  const { version } = await E.read(ws, repo, 'a.txt');
  let release, entered;
  const gate = new Promise(r => { release = r; });
  const inFlight = new Promise(r => { entered = r; });
  let first = true;
  const restore = patch('open', open => async (f, ...r) => {
    if (tmpName(f) && first) { first = false; entered(); await gate; }
    return open(f, ...r);
  });
  try {
    const s1 = E.save(ws, repo, { file: 'a.txt', text: 'one', version });
    await inFlight;
    await assert.rejects(E.save(ws, repo, { file: 'a.txt', text: 'two', version }), /changed on disk/);
    release();
    await s1;
  } finally { release(); restore(); }
  assert.equal(fs.readFileSync(p('a.txt'), 'utf8'), 'one');
  assert.deepEqual(strays(repo), []);
});

// ---- 8.3 short names ----
test('read/save: Windows 8.3 short-name alias of .git is rejected', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  // Decoys first (spaces force 8.3 aliases GIT~1..GIT~4); then .git gets a hashed alias (e.g. GI2837~1)
  // that the plain name regex does not match, so only the realpath check can reject it.
  const ws = H.tmpDir('ws');
  const repo = path.join(ws, 'proj');
  fs.mkdirSync(repo, { recursive: true });
  for (const d of ['g it', 'gi t', 'g i t', '.g it']) fs.mkdirSync(path.join(repo, d));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.writeFileSync(path.join(repo, '.git', 'config'), 'x');
  const { execFileSync } = require('node:child_process');
  const out = execFileSync('cmd', ['/c', 'dir', '/x', '/a'], { cwd: repo }).toString();
  const m = out.split(/\r?\n/).map(l => /(\S+~\d+)\s+\.git\s*$/i.exec(l)).find(Boolean);
  if (!m) return t.skip('8.3 names disabled');
  if (/^git~\d+$/i.test(m[1])) return t.skip('.git alias ' + m[1] + ' is a plain GIT~N name, so it would not exercise the realpath check');
  const alias = m[1] + '/config';
  await assert.rejects(E.read(ws, repo, alias), /Invalid editor path\./);
  await assert.rejects(E.save(ws, repo, { file: alias, text: 'pwn', version: sha(Buffer.from('x')) }), /Invalid editor path\./);
  assert.equal(fs.readFileSync(path.join(repo, '.git', 'config'), 'utf8'), 'x');
});

// ---- docking.normalize ----
const vm = require('node:vm');
const Docking = (() => {
  const window = { App: { h() {}, icon() {}, store: {}, contextMenu() {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/js/docking.js'), 'utf8'), { window });
  return window.App.Docking;
})();
const clone = o => JSON.parse(JSON.stringify(o));
const DEF = () => ({ pos: { tree: 'tl', editor: 'tr', commit: 'bl', git: 'bl' }, hidden: ['commit'],
  width: { tl: 24, tr: 24, bl: 24, br: 24 }, height: 380, ratios: {}, outer: {} });
const IDS = ['tree', 'editor', 'commit', 'git'];
const EX = [['commit', 'git']];
const norm = s => clone(Docking.normalize(s, DEF(), IDS, EX));


test('normalize: null/non-object gives an equal but distinct copy of defaults', () => {
  const defaults = DEF();
  for (const s of [null, undefined, 5, 'x']) {
    const r = Docking.normalize(s, defaults, IDS, EX);
    assert.deepEqual(clone(r), defaults);
    assert.notEqual(r, defaults); assert.notEqual(r.pos, defaults.pos);
  }
});
test('normalize: accepts valid corners for known ids only', () => {
  const r = norm({ pos: { tree: 'br', editor: 'zz', ghost: 'tl', git: 'tr' } });
  assert.equal(r.pos.tree, 'br');
  assert.equal(r.pos.editor, 'tr');
  assert.equal(r.pos.git, 'tr');
  assert.equal('ghost' in r.pos, false);
});
test('normalize: hidden filtered to known ids; non-array keeps default', () => {
  assert.deepEqual(norm({ hidden: ['tree', 'ghost'] }).hidden, ['tree', 'git']);
  assert.deepEqual(norm({ hidden: 'tree' }).hidden, ['commit']);
});
test('normalize: widths clamp to 12-45 and non-finite are ignored', () => {
  const r = norm({ width: { tl: 5, tr: 99, bl: NaN, br: 30 } });
  assert.deepEqual(r.width, { tl: 12, tr: 45, bl: 24, br: 30 });
  assert.equal(norm({ width: { tl: 'x', tr: Infinity } }).width.tl, 24);
});
test('normalize: height clamps to 120-2000', () => {
  assert.equal(norm({ height: 10 }).height, 120);
  assert.equal(norm({ height: 99999 }).height, 2000);
  assert.equal(norm({ height: 500 }).height, 500);
  assert.equal(norm({ height: NaN }).height, 380);
});
test('normalize: ratios t/b clamp to 0.15-0.85, others ignored', () => {
  const r = norm({ ratios: { t: 0, b: 2, x: 0.5 } });
  assert.deepEqual(clone(r.ratios), { t: 0.15, b: 0.85 });
  assert.deepEqual(clone(norm({ ratios: { t: 0.5 } }).ratios), { t: 0.5 });
});
test('normalize: outer only for known ids', () => {
  const r = norm({ outer: { tl: 'tree', tr: 'ghost', bl: 5 } });
  assert.deepEqual(clone(r.outer), { tl: 'tree' });
});
test('normalize: exclusive group in the same corner hides the later one', () => {
  const r = norm({ hidden: [], pos: { commit: 'bl', git: 'bl' } });
  assert.deepEqual(r.hidden, ['git']);
});
test('normalize: exclusive group in different corners hides nothing', () => {
  assert.deepEqual(norm({ hidden: [], pos: { commit: 'bl', git: 'br' } }).hidden, []);
});
test('normalize: exclusive ignores already hidden windows', () => {
  assert.deepEqual(norm({ hidden: ['commit'], pos: { commit: 'bl', git: 'bl' } }).hidden, ['commit']);
});
test('normalize: does not mutate defaults', () => {
  const defaults = DEF();
  Docking.normalize({ height: 999, hidden: [], pos: { tree: 'br' } }, defaults, IDS, EX);
  assert.deepEqual(clone(defaults), DEF());
});

test('normalize: prototype-chain keys in pos are ignored, default kept', () => {
  for (const bad of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) {
    const r = norm({ pos: { tree: bad, editor: bad } });
    assert.equal(r.pos.tree, 'tl'); assert.equal(r.pos.editor, 'tr');
  }
});
test('normalize: non-string corner values are ignored', () => {
  const r = norm({ pos: { tree: ['tl'], editor: {}, commit: null, git: 5 } });
  assert.deepEqual(r.pos, DEF().pos);
});
test('normalize: unknown ids are dropped from hidden, pos and outer', () => {
  const r = norm({ hidden: ['ghost', 'tree'], pos: { ghost: 'tl' }, outer: { tl: 'ghost' } });
  assert.deepEqual(r.hidden, ['tree', 'git']); // git hidden by the exclusive rule (commit no longer hidden)
  assert.equal('ghost' in r.pos, false);
  assert.deepEqual(clone(r.outer), {});
});
test('normalize: exclusive group never has two visible in one corner', () => {
  const r = norm({ hidden: [], pos: { commit: 'tr', git: 'tr' } });
  const shown = ['commit', 'git'].filter(id => !r.hidden.includes(id));
  assert.equal(shown.length, 1);
});
test('normalize: garbage input falls back to defaults', () => {
  for (const s of [null, undefined, 'junk', 0, false, 42]) assert.deepEqual(norm(s), DEF());
  assert.deepEqual(norm({ pos: 'x', hidden: 7, width: 'w', height: 'h', ratios: 3, outer: 'o' }), DEF());
});

// ---- quit handshake wiring ----
test('wiring: quit handshake in preload and main', () => {
  const root = path.join(__dirname, '..');
  const pre = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  assert.match(pre, /setDirty:[^\n]*send\('editor:dirty'/);
  assert.match(pre, /onFlush:[^\n]*on\('editor:flush'/);
  assert.match(pre, /quit:[^\n]*send\('editor:quit'/);
  assert.match(main, /ipcMain\.on\('editor:dirty'[^\n]*e\.sender === mainWin\.webContents/);
  assert.match(main, /ipcMain\.on\('editor:quit'/);
  assert.match(main, /holdQuitForEditor\(\)[\s\S]{0,400}send\('editor:flush'\)/);
  assert.match(main, /before-quit', \(e\) => \{\s*if \(holdQuitForEditor\(\)\) \{ e\.preventDefault\(\); return; \}\s*quitting = true/);
  assert.match(main, /act === 'quit'\) \{\s*if \(holdQuitForEditor\(\)\)/);
  const fn = main.slice(main.indexOf('function holdQuitForEditor'), main.indexOf('function showWindow'));
  assert.ok(fn.indexOf('quitting = false') < fn.indexOf('showWindow()'));
});
