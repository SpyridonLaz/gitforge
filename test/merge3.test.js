'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { diffLines, splitLines, merge3, defaultResolution } = require('../src/merge3');

const L = (...l) => l.join('\n') + '\n';
const text = (l) => (l.length ? l.join('\n') + '\n' : '');

// small seeded PRNG so the property tests are deterministic
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// apply hunks to `a` and check we get `b`
function applyHunks(a, b, hunks) {
  const out = [];
  let ai = 0;
  for (const h of hunks) {
    while (ai < h.aStart) out.push(a[ai++]);
    out.push(...b.slice(h.bStart, h.bEnd));
    ai = h.aEnd;
  }
  while (ai < a.length) out.push(a[ai++]);
  return out;
}

function checkInvariants(base, ours, theirs) {
  const r = merge3(base, ours, theirs);
  const cat = (k) => r.chunks.flatMap((c) => c[k]);
  assert.deepEqual(cat('oursLines'), r.ours, 'ours reproduced');
  assert.deepEqual(cat('theirsLines'), r.theirs, 'theirs reproduced');
  assert.deepEqual(cat('baseLines'), r.base, 'base reproduced');
  let b = 0, o = 0, t = 0;
  for (const c of r.chunks) {
    assert.equal(c.base[0], b); assert.equal(c.ours[0], o); assert.equal(c.theirs[0], t);
    assert.equal(c.base[1] - c.base[0], c.baseLines.length);
    assert.equal(c.ours[1] - c.ours[0], c.oursLines.length);
    assert.equal(c.theirs[1] - c.theirs[0], c.theirsLines.length);
    b = c.base[1]; o = c.ours[1]; t = c.theirs[1];
  }
  assert.equal(b, r.base.length); assert.equal(o, r.ours.length); assert.equal(t, r.theirs.length);
  return r;
}

// splitLines
test('splitLines: empty and null give no lines', () => {
  assert.deepEqual(splitLines(''), []);
  assert.deepEqual(splitLines(null), []);
  assert.deepEqual(splitLines(undefined), []);
});
test('splitLines: trailing newline does not add an empty line', () => {
  assert.deepEqual(splitLines('a\nb\n'), ['a', 'b']);
  assert.deepEqual(splitLines('a\nb'), ['a', 'b']);
});
test('splitLines: CRLF normalised', () => {
  assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b']);
  assert.deepEqual(splitLines('a\r\n\r\nb'), ['a', '', 'b']);
});
test('splitLines: blank lines kept, lone newline is one empty line', () => {
  assert.deepEqual(splitLines('\n'), ['']);
  assert.deepEqual(splitLines('a\n\n'), ['a', '']);
});

// diffLines
test('diffLines: identical and empty inputs give no hunks', () => {
  assert.deepEqual(diffLines([], []), []);
  assert.deepEqual(diffLines(['a', 'b'], ['a', 'b']), []);
});
test('diffLines: insert into empty, delete everything', () => {
  assert.deepEqual(diffLines([], ['a', 'b']), [{ aStart: 0, aEnd: 0, bStart: 0, bEnd: 2 }]);
  assert.deepEqual(diffLines(['a', 'b'], []), [{ aStart: 0, aEnd: 2, bStart: 0, bEnd: 0 }]);
});
test('diffLines: single replacement in the middle', () => {
  assert.deepEqual(diffLines(['a', 'b', 'c'], ['a', 'X', 'c']), [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 }]);
});
test('diffLines: insertion at start and end', () => {
  assert.deepEqual(diffLines(['a'], ['z', 'a']), [{ aStart: 0, aEnd: 0, bStart: 0, bEnd: 1 }]);
  assert.deepEqual(diffLines(['a'], ['a', 'z']), [{ aStart: 1, aEnd: 1, bStart: 1, bEnd: 2 }]);
});
test('diffLines: random inputs: hunks apply back to b and are ordered', () => {
  const rand = rng(42);
  const alpha = ['a', 'b', 'c', 'd', 'e'];
  const gen = () => Array.from({ length: Math.floor(rand() * 14) }, () => alpha[Math.floor(rand() * alpha.length)]);
  for (let i = 0; i < 300; i++) {
    const a = gen(), b = gen();
    const hunks = diffLines(a, b);
    assert.deepEqual(applyHunks(a, b, hunks), b, `a=${a} b=${b}`);
    for (let k = 1; k < hunks.length; k++) {
      assert.ok(hunks[k].aStart > hunks[k - 1].aEnd || hunks[k].bStart > hunks[k - 1].bEnd);
    }
  }
});
test('diffLines: minimal edit script on the classic Myers example', () => {
  // ABCABBA -> CBABAC has shortest edit distance 5
  const h = diffLines('ABCABBA'.split(''), 'CBABAC'.split(''));
  const cost = h.reduce((n, x) => n + (x.aEnd - x.aStart) + (x.bEnd - x.bStart), 0);
  assert.equal(cost, 5);
});

// merge3
test('merge3: all identical gives a single same chunk', () => {
  const r = merge3(L('a', 'b'), L('a', 'b'), L('a', 'b'));
  assert.equal(r.chunks.length, 1);
  assert.equal(r.chunks[0].type, 'same');
});
test('merge3: all empty gives no chunks', () => {
  assert.deepEqual(merge3('', '', '').chunks, []);
});
test('merge3: only ours changed', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'X', 'c'), L('a', 'b', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'ours', 'same']);
  assert.deepEqual(r.chunks[1].oursLines, ['X']);
  assert.deepEqual(r.chunks[1].baseLines, ['b']);
  assert.deepEqual(r.chunks[1].base, [1, 2]);
});
test('merge3: only theirs changed', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'b', 'c'), L('a', 'b', 'c', 'd'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'theirs']);
  assert.deepEqual(r.chunks[1].theirsLines, ['d']);
  assert.deepEqual(r.chunks[1].baseLines, []);
});
test('merge3: identical change on both sides is type both', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'X', 'c'), L('a', 'X', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'both', 'same']);
});
test('merge3: different changes to the same line conflict', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'X', 'c'), L('a', 'Y', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'conflict', 'same']);
});
test('merge3: non-overlapping changes on both sides stay separate', () => {
  const r = checkInvariants(L('a', 'b', 'c', 'd', 'e'), L('A', 'b', 'c', 'd', 'e'), L('a', 'b', 'c', 'd', 'E'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['ours', 'same', 'theirs']);
});
test('merge3: adjacent changes are grouped into one conflict, like git', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('A', 'b', 'c'), L('a', 'B', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['conflict', 'same']);
  assert.deepEqual(r.chunks[0].oursLines, ['A', 'b']);
  assert.deepEqual(r.chunks[0].theirsLines, ['a', 'B']);
  assert.deepEqual(r.chunks[0].baseLines, ['a', 'b']);
});
test('merge3: different insertions at the very start conflict', () => {
  const r = checkInvariants(L('a'), L('o', 'a'), L('t', 'a'));
  assert.equal(r.chunks[0].type, 'conflict');
  assert.deepEqual(r.chunks[0].baseLines, []);
});
test('merge3: same insertion at start on both sides is both', () => {
  const r = checkInvariants(L('a'), L('n', 'a'), L('n', 'a'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['both', 'same']);
});
test('merge3: insertions at end', () => {
  const r = checkInvariants(L('a'), L('a', 'o'), L('a'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'ours']);
  const r2 = checkInvariants(L('a'), L('a', 'o'), L('a', 't'));
  assert.deepEqual(r2.chunks.map((c) => c.type), ['same', 'conflict']);
});
test('merge3: deletion on one side', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'c'), L('a', 'b', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'ours', 'same']);
  assert.deepEqual(r.chunks[1].oursLines, []);
  assert.deepEqual(r.chunks[1].baseLines, ['b']);
});
test('merge3: delete vs modify conflicts', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'c'), L('a', 'B', 'c'));
  assert.ok(r.chunks.some((c) => c.type === 'conflict'));
});
test('merge3: both delete the same line is both', () => {
  const r = checkInvariants(L('a', 'b', 'c'), L('a', 'c'), L('a', 'c'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['same', 'both', 'same']);
});
test('merge3: empty base, both add different content', () => {
  assert.deepEqual(checkInvariants('', L('x'), L('y')).chunks.map((c) => c.type), ['conflict']);
});
test('merge3: empty base, both add the same content', () => {
  assert.deepEqual(checkInvariants('', L('x'), L('x')).chunks.map((c) => c.type), ['both']);
});
test('merge3: one side deletes the whole file', () => {
  const r = checkInvariants(L('a', 'b'), '', L('a', 'b'));
  assert.deepEqual(r.chunks.map((c) => c.type), ['ours']);
  assert.deepEqual(r.ours, []);
});
test('merge3: CRLF vs LF of the same text is not a change', () => {
  assert.deepEqual(merge3('a\r\nb\r\n', 'a\nb\n', 'a\r\nb\r\n').chunks.map((c) => c.type), ['same']);
});
test('merge3: missing trailing newline is not a change', () => {
  assert.deepEqual(merge3('a\nb\n', 'a\nb', 'a\nb\n').chunks.map((c) => c.type), ['same']);
});
test('merge3: overlapping multi-line hunks widen the group', () => {
  const base = L('1', '2', '3', '4', '5', '6');
  const r = checkInvariants(base, L('1', 'X', 'Y', '4', '5', '6'), L('1', '2', '3', 'Z', '5', '6'));
  const changed = r.chunks.filter((c) => c.type !== 'same');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].type, 'conflict');
});

test('defaultResolution: per chunk type', () => {
  const ck = (type) => ({ type, baseLines: ['b'], oursLines: ['o'], theirsLines: ['t'] });
  assert.deepEqual(defaultResolution(ck('same')), ['o']);
  assert.deepEqual(defaultResolution(ck('ours')), ['o']);
  assert.deepEqual(defaultResolution(ck('theirs')), ['t']);
  assert.deepEqual(defaultResolution(ck('both')), ['o']);
  assert.deepEqual(defaultResolution(ck('conflict')), ['b']);
});
test('defaultResolution: non-conflicting edits on both sides are both applied', () => {
  const r = merge3(L('a', 'b', 'c', 'd', 'e'), L('A', 'b', 'c', 'd', 'e'), L('a', 'b', 'c', 'd', 'E'));
  assert.deepEqual(r.chunks.flatMap(defaultResolution), ['A', 'b', 'c', 'd', 'E']);
});

test('merge3: property - invariants hold on random triples', () => {
  const rand = rng(1234);
  const alpha = ['a', 'b', 'c', 'd', ''];
  const gen = (n) => Array.from({ length: Math.floor(rand() * n) }, () => alpha[Math.floor(rand() * alpha.length)]);
  const mutate = (lines) => {
    const out = lines.slice();
    const edits = Math.floor(rand() * 4);
    for (let i = 0; i < edits; i++) {
      const pos = Math.floor(rand() * (out.length + 1));
      const k = rand();
      if (k < 0.35) out.splice(pos, 0, 'n' + Math.floor(rand() * 3));
      else if (k < 0.7) out.splice(pos, 1);
      else if (pos < out.length) out[pos] = 'm' + Math.floor(rand() * 3);
    }
    return out;
  };
  for (let i = 0; i < 500; i++) {
    const base = gen(15);
    checkInvariants(text(base), text(mutate(base)), text(mutate(base)));
  }
});
test('merge3: property - when one side equals base the result is the other side', () => {
  const rand = rng(99);
  const alpha = ['a', 'b', 'c', 'd'];
  const gen = () => Array.from({ length: Math.floor(rand() * 12) }, () => alpha[Math.floor(rand() * 4)]);
  for (let i = 0; i < 200; i++) {
    const base = gen(), other = gen();
    const r1 = merge3(text(base), text(other), text(base));
    assert.ok(r1.chunks.every((c) => c.type === 'same' || c.type === 'ours'));
    assert.deepEqual(r1.chunks.flatMap(defaultResolution), other);
    const r2 = merge3(text(base), text(base), text(other));
    assert.ok(r2.chunks.every((c) => c.type === 'same' || c.type === 'theirs'));
    assert.deepEqual(r2.chunks.flatMap(defaultResolution), other);
  }
});
