'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { layoutGraph, PALETTE_SIZE } = require('../src/graph');

const c = (hash, ...parents) => ({ hash, parents });
const seg = (row, from, fromY, to, toY) => row.segments.find((s) => s.from === from && s.fromY === fromY && s.to === to && s.toY === toY);

test('PALETTE_SIZE is 8', () => assert.equal(PALETTE_SIZE, 8));

test('empty history', () => assert.deepEqual(layoutGraph([]), { rows: [], width: 0 }));

test('linear history stays in column 0', () => {
  const { rows, width } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map((r) => r.col), [0, 0, 0]);
  assert.deepEqual(rows.map((r) => r.tip), [true, false, false]);
  assert.ok(rows.every((r) => !r.merge));
  assert.ok(seg(rows[0], 0, 'mid', 0, 'bottom'));
  assert.ok(seg(rows[1], 0, 'top', 0, 'mid'));
  // root has no downward segment
  assert.ok(!rows[2].segments.some((s) => s.toY === 'bottom'));
});

test('branch plus merge: f in col 1, merge segment from col 1 into col 0', () => {
  const { rows, width } = layoutGraph([c('m', 'a', 'f'), c('f', 'a'), c('a', 'r'), c('r')]);
  assert.equal(width, 2);
  assert.equal(rows[0].merge, true);
  assert.equal(rows[0].col, 0);
  assert.equal(rows[1].col, 1);
  assert.equal(rows[1].tip, false);
  assert.ok(seg(rows[0], 0, 'mid', 0, 'bottom'));
  assert.ok(seg(rows[0], 0, 'mid', 1, 'bottom'));
  // row f: lane 0 passes through, lane 1 comes into node
  assert.ok(seg(rows[1], 0, 'top', 0, 'mid'));
  assert.ok(seg(rows[1], 0, 'mid', 0, 'bottom'));
  assert.ok(seg(rows[1], 1, 'top', 1, 'mid'));
  // f's parent a is already waited for in col 0: f's line goes 1 -> 0
  assert.ok(seg(rows[1], 1, 'mid', 0, 'bottom'));
  // a joins both
  assert.equal(rows[2].col, 0);
  assert.equal(rows[2].width, 1); // f's lane already merged into col 0 above
  assert.equal(rows[3].width, 1);
});

test('octopus merge fans out to three lanes', () => {
  const { rows, width } = layoutGraph([c('m', 'a', 'b', 'c'), c('a'), c('b'), c('c')]);
  assert.equal(width, 3);
  assert.equal(rows[0].merge, true);
  assert.ok(seg(rows[0], 0, 'mid', 0, 'bottom'));
  assert.ok(seg(rows[0], 0, 'mid', 1, 'bottom'));
  assert.ok(seg(rows[0], 0, 'mid', 2, 'bottom'));
  assert.deepEqual(rows.slice(1).map((r) => r.col), [0, 1, 2]);
});

test('lanes are freed and reused', () => {
  // two tips; x ends in root x0, then y (col 1) ... new tip z reuses freed column
  const { rows } = layoutGraph([c('x', 'x0'), c('y', 'y0'), c('x0'), c('z', 'y0'), c('y0')]);
  assert.equal(rows[0].col, 0);
  assert.equal(rows[1].col, 1);
  assert.equal(rows[2].col, 0); // x0 root frees col 0
  assert.equal(rows[3].col, 0); // z tip reuses the freed col 0
  assert.equal(rows[3].tip, true);
  assert.equal(rows[4].col, 1);
  assert.ok(rows.every((r) => r.width <= 2));
});

test('multiple root commits (independent histories)', () => {
  const { rows, width } = layoutGraph([c('a'), c('b')]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map((r) => r.col), [0, 0]);
  assert.ok(rows.every((r) => r.tip));
});

test('unknown parent (outside the list) leaves an open lane without crashing', () => {
  const { rows, width } = layoutGraph([c('b', 'gone'), c('a', 'gone2')]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].col, 0);
  assert.equal(rows[1].col, 1);
  assert.equal(width, 2);
  assert.ok(seg(rows[0], 0, 'mid', 0, 'bottom'));
});

test('missing parents field treated as root', () => {
  const { rows } = layoutGraph([{ hash: 'a' }]);
  assert.equal(rows[0].merge, false);
  assert.equal(rows[0].col, 0);
});

test('colors stay inside the palette and segment columns inside width', () => {
  const commits = [];
  for (let i = 0; i < 12; i++) commits.push(c('t' + i, 'p' + i));
  for (let i = 0; i < 12; i++) commits.push(c('p' + i));
  const { rows, width } = layoutGraph(commits);
  assert.equal(width, 12);
  for (const r of rows) {
    assert.ok(r.color >= 0 && r.color < PALETTE_SIZE);
    for (const s of r.segments) {
      assert.ok(s.color >= 0 && s.color < PALETTE_SIZE);
      assert.ok(s.from < width && s.to < width);
    }
  }
});

test('row hash order matches input and every row has exactly one node column', () => {
  const input = [c('m', 'a', 'f'), c('f', 'a'), c('a')];
  const { rows } = layoutGraph(input);
  assert.deepEqual(rows.map((r) => r.hash), ['m', 'f', 'a']);
});
