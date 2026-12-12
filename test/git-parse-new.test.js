'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/git-parse');
const { FS, US } = P;

test('parseStatus: conflicted always present, empty by default', () => {
  assert.deepEqual(P.parseStatus('').conflicted, []);
  assert.deepEqual(P.parseStatus(null).conflicted, []);
});
test('parseStatus: conflict mixed with normal entries', () => {
  const r = P.parseStatus('## main\0UU a.js\0M  b.js\0 M c.js\0?? d.js\0');
  assert.deepEqual(r.conflicted.map((c) => c.path), ['a.js']);
  assert.deepEqual(r.staged.map((c) => c.path), ['b.js']);
  assert.deepEqual(r.unstaged.map((c) => c.path), ['c.js', 'd.js']);
});
test('parseStatus: conflict section classified', () => {
  assert.equal(P.parseStatus('UU .agentic/x.md\0').conflicted[0].section, 'agentic');
});
test('isConflictCode: only the seven unmerged codes', () => {
  for (const c of ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']) assert.ok(P.isConflictCode(c[0], c[1]), c);
  for (const c of ['MM', 'AM', ' M', 'A ', '??', 'UM']) assert.ok(!P.isConflictCode(c[0], c[1]), c);
});

// parseGraphLog
const rec = (...f) => f.join(FS) + US;
test('parseGraphLog: parents array, refs typed', () => {
  const raw = rec('h1', 's1', 'p1 p2', 'Ann', '2024-01-01 10:00', 'HEAD -> main, tag: v1', 'Merge') +
    '\n' + rec('h2', 's2', '', 'Bob', '2024-01-01 09:00', '', 'Root');
  const r = P.parseGraphLog(raw);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].parents, ['p1', 'p2']);
  assert.deepEqual(r[1].parents, []);
  assert.equal(r[0].subject, 'Merge');
  assert.equal(r[0].author, 'Ann');
  assert.deepEqual(r[0].refs.map((x) => x.type), ['head', 'local', 'tag']);
  assert.deepEqual(r[1].refs, []);
});
test('parseGraphLog: empty/null', () => {
  assert.deepEqual(P.parseGraphLog(''), []);
  assert.deepEqual(P.parseGraphLog(null), []);
});

test('parseRefDecorations: types and skipping origin/HEAD', () => {
  const r = P.parseRefDecorations('HEAD -> main, origin/main, origin/HEAD, tag: v1.0, feature, refs/stash');
  assert.deepEqual(r, [
    { type: 'head', name: 'HEAD' },
    { type: 'local', name: 'main', current: true },
    { type: 'ref', name: 'origin/main' },
    { type: 'tag', name: 'v1.0' },
    { type: 'local', name: 'feature' },
    { type: 'local', name: 'refs/stash' },
  ]);
});
test('parseRefDecorations: detached HEAD and empty', () => {
  assert.deepEqual(P.parseRefDecorations('HEAD'), [{ type: 'head', name: 'HEAD' }]);
  assert.deepEqual(P.parseRefDecorations(''), []);
  assert.deepEqual(P.parseRefDecorations(undefined), []);
});

test('parseRefs: locals, remotes, tags, ahead/behind/gone', () => {
  const l = (...f) => f.join(FS);
  const raw = [
    l('refs/heads/main', 'abc', 'origin/main', '[ahead 2, behind 1]', '*', '2024-01-01', 'subj'),
    l('refs/heads/old', 'def', 'origin/old', '[gone]', ' ', '2024-01-01', 'x'),
    l('refs/remotes/origin/main', 'abc', '', '', ' ', '', ''),
    l('refs/remotes/origin/HEAD', 'abc', '', '', ' ', '', ''),
    l('refs/remotes/origin/feature/x', 'abc', '', '', ' ', '', ''),
    l('refs/tags/v1', 'abc', '', '', ' ', '', 't'),
  ].join('\n') + '\n';
  const r = P.parseRefs(raw);
  assert.equal(r.current, 'main');
  assert.equal(r.locals.length, 2);
  assert.equal(r.locals[0].ahead, 2);
  assert.equal(r.locals[0].behind, 1);
  assert.equal(r.locals[0].current, true);
  assert.equal(r.locals[1].gone, true);
  assert.equal(r.locals[1].current, false);
  assert.deepEqual(r.remotes.map((x) => x.name), ['origin/main', 'origin/feature/x']);
  assert.equal(r.remotes[1].remote, 'origin');
  assert.equal(r.remotes[1].branch, 'feature/x');
  assert.deepEqual(r.tags.map((x) => x.name), ['v1']);
});
test('parseRefs: empty input', () => {
  assert.deepEqual(P.parseRefs(''), { current: null, locals: [], remotes: [], tags: [] });
});

test('parseStashList: parses entries and drops malformed', () => {
  const raw = ['stash@{0}', 'abc', '2024-01-01 10:00:00 +0000', 'WIP on main'].join(FS) + '\n' +
    ['garbage', 'x', 'y', 'z'].join(FS) + '\n' +
    ['stash@{1}', 'def', 'd', 'On main: msg'].join(FS) + '\n';
  const r = P.parseStashList(raw);
  assert.equal(r.length, 2);
  assert.equal(r[0].index, 0);
  assert.equal(r[1].index, 1);
  assert.equal(r[1].message, 'On main: msg');
  assert.deepEqual(P.parseStashList(''), []);
});

test('parseRemotes: merges fetch and push, keeps differing push url', () => {
  const raw = 'origin\thttps://h/a.git (fetch)\norigin\thttps://h/b.git (push)\nup\tgit@h:x/y.git (fetch)\nup\tgit@h:x/y.git (push)\n';
  assert.deepEqual(P.parseRemotes(raw), [
    { name: 'origin', fetch: 'https://h/a.git', push: 'https://h/b.git' },
    { name: 'up', fetch: 'git@h:x/y.git', push: 'git@h:x/y.git' },
  ]);
  assert.deepEqual(P.parseRemotes(''), []);
});

const DIFF = [
  'diff --git a/f.txt b/f.txt', 'index 111..222 100644', '--- a/f.txt', '+++ b/f.txt',
  '@@ -1,3 +1,3 @@ function x', ' a', '-b', '+B', ' c',
  '@@ -10 +10,2 @@', ' z', '+extra',
].join('\n') + '\n';

test('parseDiff: header, hunks, counts, context', () => {
  const d = P.parseDiff(DIFF);
  assert.equal(d.header.length, 4);
  assert.equal(d.binary, false);
  assert.equal(d.hunks.length, 2);
  assert.deepEqual([d.hunks[0].oldStart, d.hunks[0].oldLines, d.hunks[0].newStart, d.hunks[0].newLines], [1, 3, 1, 3]);
  assert.equal(d.hunks[0].context, 'function x');
  assert.deepEqual(d.hunks[0].lines, [' a', '-b', '+B', ' c']);
  // omitted count defaults to 1
  assert.deepEqual([d.hunks[1].oldStart, d.hunks[1].oldLines, d.hunks[1].newLines], [10, 1, 2]);
});
test('parseDiff: binary and empty', () => {
  assert.equal(P.parseDiff('diff --git a/x b/x\nBinary files a/x and b/x differ\n').binary, true);
  const e = P.parseDiff('');
  assert.deepEqual(e.hunks, []);
  assert.equal(P.parseDiff(null).binary, false);
});
test('buildHunkPatch: single hunk with recomputed counts', () => {
  const d = P.parseDiff(DIFF);
  // lie about the counts to prove they are recomputed
  d.hunks[1].oldLines = 99; d.hunks[1].newLines = 99;
  const p = P.buildHunkPatch(d, 1);
  assert.ok(p.endsWith('\n'));
  assert.ok(p.includes('@@ -10,1 +10,2 @@'));
  assert.ok(!p.includes('function x'));
  assert.ok(p.startsWith('diff --git a/f.txt b/f.txt\n'));
  assert.ok(p.includes('--- a/f.txt\n+++ b/f.txt\n'));
});
test('buildHunkPatch: keeps context text and ignores "\\ No newline" in counts', () => {
  const raw = 'diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@ ctx\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n';
  const p = P.buildHunkPatch(P.parseDiff(raw), 0);
  assert.ok(p.includes('@@ -1,1 +1,1 @@ ctx'));
});
test('buildHunkPatch: bad index throws', () => {
  const d = P.parseDiff(DIFF);
  assert.throws(() => P.buildHunkPatch(d, 5));
  assert.throws(() => P.buildHunkPatch(d, -1));
  assert.throws(() => P.buildHunkPatch(null, 0));
});
test('buildHunkPatch: missing file header throws', () => {
  const d = P.parseDiff('@@ -1 +1 @@\n-a\n+b\n');
  assert.throws(() => P.buildHunkPatch(d, 0), /header/i);
});

test('parseBlame: porcelain with repeated commit and tabs in text', () => {
  const h1 = 'a'.repeat(40), h2 = 'b'.repeat(40);
  const raw = [
    `${h1} 1 1 2`, 'author Ann', 'author-time 1700000000', 'summary first', 'filename f', '\tline one',
    `${h2} 1 2 1`, 'author Bob', 'author-time 1700000100', 'summary second', 'filename f', '\t\tindented',
    `${h1} 3 3`, 'filename f', '\tline three', '',
  ].join('\n');
  const r = P.parseBlame(raw);
  assert.equal(r.length, 3);
  assert.deepEqual(r.map((x) => x.line), [1, 2, 3]);
  assert.equal(r[0].author, 'Ann');
  assert.equal(r[2].author, 'Ann');
  assert.equal(r[2].summary, 'first');
  assert.equal(r[1].text, '\tindented');
  assert.equal(r[0].shortHash, 'aaaaaaa');
  assert.equal(r[1].time, 1700000100);
  assert.deepEqual(P.parseBlame(''), []);
});
