'use strict';
const CR = String.fromCharCode(13);
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { ConsoleManager, availableShells } = require('../src/console');

// An owner looks like an Electron webContents: send() and isDestroyed().
function fakeOwner() {
  const o = { sent: [], destroyed: false, send(ch, p) { o.sent.push([ch, p]); }, isDestroyed() { return o.destroyed; } };
  return o;
}
function fakeProc() {
  const p = { writes: [], resizes: [], killed: 0, write(d) { p.writes.push(d); }, resize(c, r) { p.resizes.push([c, r]); }, kill() { p.killed++; } };
  return p;
}
function withTerm(m, owner, id = 1) {
  const proc = fakeProc();
  m.terms.set(id, { proc, owner });
  return proc;
}

test('availableShells: every entry has key, label, file, args', () => {
  const s = availableShells();
  assert.ok(s.length > 0);
  for (const x of s) {
    assert.equal(typeof x.key, 'string');
    assert.equal(typeof x.label, 'string');
    assert.equal(typeof x.file, 'string');
    assert.ok(Array.isArray(x.args));
  }
  assert.equal(new Set(s.map((x) => x.key)).size, s.length, 'keys are unique');
});

test('info: lists shells by key and label only (no executable paths)', () => {
  const info = new ConsoleManager().info();
  assert.equal(typeof info.available, 'boolean');
  for (const s of info.shells) assert.deepEqual(Object.keys(s).sort(), ['key', 'label']);
});

test('write: sends data to the owner\'s terminal', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  m.write(o, 1, "echo hi"+CR);
  assert.deepEqual(p.writes, ['echo hi' + CR]);
});

test('write: rejected for a terminal owned by someone else', () => {
  const m = new ConsoleManager(), a = fakeOwner(), b = fakeOwner();
  const p = withTerm(m, a);
  assert.throws(() => m.write(b, 1, 'rm -rf'), /No such terminal/);
  assert.deepEqual(p.writes, []);
});

test('write: rejected for an unknown terminal id', () => {
  const m = new ConsoleManager();
  assert.throws(() => m.write(fakeOwner(), 42, 'x'), /No such terminal/);
});

test('write: exactly 1 MB is accepted, 1 MB + 1 is dropped', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  m.write(o, 1, 'a'.repeat(1024 * 1024));
  assert.equal(p.writes.length, 1);
  m.write(o, 1, 'a'.repeat(1024 * 1024 + 1));
  assert.equal(p.writes.length, 1);
});

test('write: non-string data is ignored', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  for (const v of [undefined, null, 5, {}, ['x'], Buffer.from('x')]) m.write(o, 1, v);
  assert.deepEqual(p.writes, []);
});

test('resize: clamps to 10..500 columns and 4..200 rows', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  m.resize(o, 1, 80, 30);
  m.resize(o, 1, 1, 1);
  m.resize(o, 1, 99999, 99999);
  m.resize(o, 1, '120', '40');
  assert.deepEqual(p.resizes, [[80, 30], [10, 4], [500, 200], [120, 40]]);
});

test('resize: garbage sizes fall back to the minimum', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  m.resize(o, 1, 'abc', undefined);
  m.resize(o, 1, -50, -5);
  assert.deepEqual(p.resizes, [[10, 4], [10, 4]]);
});

test('resize: wrong owner or unknown id does not throw and does nothing', () => {
  const m = new ConsoleManager(), a = fakeOwner(), b = fakeOwner();
  const p = withTerm(m, a);
  assert.doesNotThrow(() => m.resize(b, 1, 80, 24));
  assert.doesNotThrow(() => m.resize(a, 9, 80, 24));
  assert.deepEqual(p.resizes, []);
});

test('resize: a pty that throws (already exited) is swallowed', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  p.resize = () => { throw new Error('exited'); };
  assert.doesNotThrow(() => m.resize(o, 1, 80, 24));
});

test('kill: owner can kill, terminal is removed', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  m.kill(o, 1);
  assert.equal(p.killed, 1);
  assert.equal(m.terms.size, 0);
  assert.throws(() => m.write(o, 1, 'x'), /No such terminal/);
});

test('kill: another owner cannot kill it', () => {
  const m = new ConsoleManager(), a = fakeOwner(), b = fakeOwner();
  const p = withTerm(m, a);
  m.kill(b, 1);
  assert.equal(p.killed, 0);
  assert.equal(m.terms.size, 1);
});

test('kill: a pty that throws on kill is swallowed', () => {
  const m = new ConsoleManager(), o = fakeOwner();
  const p = withTerm(m, o);
  p.kill = () => { throw new Error('gone'); };
  assert.doesNotThrow(() => m.kill(o, 1));
  assert.equal(m.terms.size, 0);
});

test('killAllFor: kills only that owner\'s terminals', () => {
  const m = new ConsoleManager(), a = fakeOwner(), b = fakeOwner();
  const pa1 = withTerm(m, a, 1), pa2 = withTerm(m, a, 2), pb = withTerm(m, b, 3);
  m.killAllFor(a);
  assert.equal(pa1.killed, 1);
  assert.equal(pa2.killed, 1);
  assert.equal(pb.killed, 0);
  assert.deepEqual([...m.terms.keys()], [3]);
});

test('killAll: kills everything', () => {
  const m = new ConsoleManager(), a = fakeOwner(), b = fakeOwner();
  const p1 = withTerm(m, a, 1), p2 = withTerm(m, b, 2);
  m.killAll();
  assert.equal(p1.killed + p2.killed, 2);
  assert.equal(m.terms.size, 0);
});


// ---- real pty scenarios (run in a child process; see test-support/pty-scenarios.js) ----
const { execFile } = require('node:child_process');
const path = require('node:path');

let scenarios = null;
function runScenarios() {
  if (!scenarios) {
    scenarios = new Promise((resolve, reject) => {
      execFile(process.execPath, [path.join(__dirname, '..', 'test-support', 'pty-scenarios.js')],
        { timeout: 90000, windowsHide: true }, (err, stdout, stderr) => {
          try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`pty scenarios failed: ${err && err.message}\n${stdout}\n${stderr}`)); }
        });
    });
  }
  return scenarios;
}

test('create: renderer cannot pick an executable by path; only listed shells are spawned', async (t) => {
  const r = await runScenarios();
  if (r.error) assert.fail(r.error);
  if (!r.available) return t.skip('node-pty not available');
  assert.ok(r.shellKeys.includes(r.pathShell.shell));
  assert.equal(r.pathShell.exited, true);
});

// ASSUMPTION: the brief says "unknown shell key rejected", but the source falls back
// to the first available shell instead of throwing. This pins the safe part (the
// result is always a listed shell) and the current fallback.
test('create: an unknown shell key does not throw and falls back to the default shell (current behavior)', async (t) => {
  const r = await runScenarios();
  if (r.error) assert.fail(r.error);
  if (!r.available) return t.skip('node-pty not available');
  assert.equal(r.unknownShell.shell, r.shellKeys[0]);
});

test('create: with no shells available throws a clear error', (t) => {
  const m = new ConsoleManager();
  if (!m.info().available) return t.skip('node-pty not available');
  m.shells = [];
  assert.throws(() => m.create(fakeOwner(), { shell: 'x', cwd: os.tmpdir() }), /No shell found/);
});

test('create: smoke - shell echoes text, exit is reported to the owner and the terminal is removed', async (t) => {
  const r = await runScenarios();
  if (r.error) assert.fail(r.error);
  if (!r.available) return t.skip('node-pty not available');
  assert.equal(typeof r.smoke.id, 'number');
  assert.equal(r.smoke.shell, r.key);
  assert.equal(r.smoke.echoed, true, 'echoed text came back through term:data');
  assert.equal(r.smoke.exited, true, 'term:exit was sent');
  assert.equal(r.smoke.termsLeft, 0);
  assert.equal(r.smoke.idsMatch, true);
  assert.equal(r.smoke.exitCode, 0);
});

test('create: output is not sent to a destroyed owner', async (t) => {
  const r = await runScenarios();
  if (r.error) assert.fail(r.error);
  if (!r.available) return t.skip('node-pty not available');
  assert.equal(r.destroyed.extra, 0);
  assert.equal(r.destroyed.termsLeft, 0);
});
