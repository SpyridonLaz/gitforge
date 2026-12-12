'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseStatus } = require('../src/git-parse');
const { resolveInRepo, assertSafeRef } = require('../src/git');

const REPO = path.resolve('some', 'repo');
const j = (...t) => t.join('\0') + '\0';

// resolveInRepo
test('resolveInRepo: in-repo relative path resolves to absolute', () => {
  assert.equal(resolveInRepo(REPO, 'src/a.js'), path.resolve(REPO, 'src/a.js'));
});
test('resolveInRepo: path with .agentic/ inside stays allowed', () => {
  assert.equal(resolveInRepo(REPO, '.agentic/todo.md'), path.resolve(REPO, '.agentic/todo.md'));
});
test('resolveInRepo: inner ../ that stays inside is allowed', () => {
  assert.equal(resolveInRepo(REPO, 'a/../b.js'), path.resolve(REPO, 'b.js'));
});
test('resolveInRepo: ../.. escape throws', () => {
  assert.throws(() => resolveInRepo(REPO, '../..'));
  assert.throws(() => resolveInRepo(REPO, '../../etc/passwd'));
});
test('resolveInRepo: single .. escape throws', () => {
  assert.throws(() => resolveInRepo(REPO, '..'));
  assert.throws(() => resolveInRepo(REPO, '../sibling/x'));
});
test('resolveInRepo: absolute paths throw', () => {
  assert.throws(() => resolveInRepo(REPO, '/etc/passwd'));
  assert.throws(() => resolveInRepo(REPO, 'C:/Windows/x'));
});
test('resolveInRepo: empty string throws', () => {
  assert.throws(() => resolveInRepo(REPO, ''));
});
test('resolveInRepo: non-string throws', () => {
  for (const v of [undefined, null, 5, {}, ['a']]) assert.throws(() => resolveInRepo(REPO, v));
});

// assertSafeRef
test('assertSafeRef: normal ref returned unchanged', () => {
  assert.equal(assertSafeRef('main'), 'main');
  assert.equal(assertSafeRef('feature/x-y'), 'feature/x-y');
  assert.equal(assertSafeRef('abc1234'), 'abc1234');
});
test('assertSafeRef: leading dash throws', () => {
  assert.throws(() => assertSafeRef('--upload-pack=x'));
  assert.throws(() => assertSafeRef('-x'));
});
test('assertSafeRef: empty and non-string throw', () => {
  assert.throws(() => assertSafeRef(''));
  for (const v of [undefined, null, 5, {}]) assert.throws(() => assertSafeRef(v));
});

// parseStatus: conflicts (unmerged codes are listed ONLY under `conflicted`)
for (const code of ['UU', 'AA', 'DD', 'AU', 'DU', 'UD', 'UA']) {
  test(`parseStatus: ${code} conflict is listed only under conflicted`, () => {
    const r = parseStatus(j(`${code} conflict.js`));
    assert.equal(r.staged.length, 0);
    assert.equal(r.unstaged.length, 0);
    assert.equal(r.conflicted.length, 1);
    assert.equal(r.conflicted[0].path, 'conflict.js');
    assert.equal(r.conflicted[0].x, code[0]);
    assert.equal(r.conflicted[0].y, code[1]);
    assert.equal(r.conflicted[0].untracked, false);
  });
}

// typechange
test('parseStatus: worktree typechange " T" is unstaged only', () => {
  const r = parseStatus(j(' T f'));
  assert.equal(r.staged.length, 0);
  assert.equal(r.unstaged.length, 1);
  assert.equal(r.unstaged[0].path, 'f');
  assert.equal(r.unstaged[0].y, 'T');
});
test('parseStatus: index typechange "T " is staged only', () => {
  const r = parseStatus(j('T  f'));
  assert.equal(r.unstaged.length, 0);
  assert.equal(r.staged.length, 1);
  assert.equal(r.staged[0].path, 'f');
  assert.equal(r.staged[0].x, 'T');
});
test('parseStatus: typechange under .agentic goes to agentic section', () => {
  const r = parseStatus(j(' T .agentic/f'));
  assert.equal(r.unstaged[0].section, 'agentic');
});

// RM
test('parseStatus: RM yields staged rename with orig AND an unstaged entry', () => {
  const r = parseStatus(j('RM new.js', 'old.js'));
  assert.equal(r.staged.length, 1);
  assert.equal(r.staged[0].path, 'new.js');
  assert.equal(r.staged[0].orig, 'old.js');
  assert.equal(r.unstaged.length, 1);
  assert.equal(r.unstaged[0].path, 'new.js');
});
test('parseStatus: RM consumes the orig token (no stray old.js entry)', () => {
  const r = parseStatus(j('RM new.js', 'old.js'));
  const all = [...r.staged, ...r.unstaged];
  assert.ok(all.every((e) => e.path !== 'old.js'));
});
test('parseStatus: entry after RM is still parsed correctly', () => {
  const r = parseStatus(j('RM new.js', 'old.js', ' M other.js'));
  assert.deepEqual(r.unstaged.map((e) => e.path), ['new.js', 'other.js']);
  assert.equal(r.staged.length, 1);
});
