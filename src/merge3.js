'use strict';
// Three-way merge chunking for the conflict resolver. Pure.
//
// Given the base, ours and theirs versions of a file (as line arrays), split
// them into chunks that line up across the three panes:
//   same      – unchanged on both sides
//   ours      – changed only in ours      (safe to apply)
//   theirs    – changed only in theirs    (safe to apply)
//   both      – changed identically on both sides (safe to apply)
//   conflict  – changed differently on both sides
// Each chunk carries its line range in base, ours and theirs, so the UI can
// draw connectors from the side panes to the result pane.

// Myers O(ND) diff. Returns the list of hunks that turn `a` into `b`:
//   { aStart, aEnd, bStart, bEnd } (end exclusive). Equal runs are omitted.
function diffLines(a, b) {
  const n = a.length, m = b.length;
  const max = n + m;
  const v = new Map([[1, 0]]);
  const trace = [];
  outer:
  for (let d = 0; d <= max; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1))) x = v.get(k + 1) ?? 0;
      else x = (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v.set(k, x);
      if (x >= n && y >= m) break outer;
    }
  }
  // Backtrack into a list of edit operations.
  const ops = []; // 'eq' | 'del' | 'ins', in reverse order
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vd = trace[d];
    const k = x - y;
    let prevK;
    if (k === -d || (k !== d && (vd.get(k - 1) ?? -1) < (vd.get(k + 1) ?? -1))) prevK = k + 1;
    else prevK = k - 1;
    const prevX = vd.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push('eq'); x--; y--; }
    if (d > 0) {
      if (x === prevX) { ops.push('ins'); y--; } else { ops.push('del'); x--; }
    }
  }
  while (x > 0 && y > 0) { ops.push('eq'); x--; y--; }
  while (x > 0) { ops.push('del'); x--; }
  while (y > 0) { ops.push('ins'); y--; }
  ops.reverse();

  const hunks = [];
  let ai = 0, bi = 0, cur = null;
  for (const op of ops) {
    if (op === 'eq') {
      if (cur) { hunks.push(cur); cur = null; }
      ai++; bi++;
    } else {
      if (!cur) cur = { aStart: ai, aEnd: ai, bStart: bi, bEnd: bi };
      if (op === 'del') { ai++; cur.aEnd = ai; } else { bi++; cur.bEnd = bi; }
    }
  }
  if (cur) hunks.push(cur);
  return hunks;
}

function splitLines(text) {
  if (text == null || text === '') return [];
  const t = text.replace(/\r\n/g, '\n');
  const lines = t.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function sameLines(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function merge3(baseText, oursText, theirsText) {
  const base = splitLines(baseText);
  const ours = splitLines(oursText);
  const theirs = splitLines(theirsText);
  const ho = diffLines(base, ours).map((h) => ({ ...h, side: 'ours' }));
  const ht = diffLines(base, theirs).map((h) => ({ ...h, side: 'theirs' }));

  // Group hunks from both sides that overlap or touch in base coordinates.
  // Like git, changes on adjacent lines are treated as one conflict.
  const all = [...ho, ...ht].sort((p, q) => p.aStart - q.aStart || p.aEnd - q.aEnd);
  const groups = [];
  for (const h of all) {
    const g = groups[groups.length - 1];
    if (g && h.aStart <= g.aEnd) {
      g.aEnd = Math.max(g.aEnd, h.aEnd);
      g.hunks.push(h);
    } else {
      groups.push({ aStart: h.aStart, aEnd: h.aEnd, hunks: [h] });
    }
  }

  const chunks = [];
  let baseOff = 0, oOff = 0, tOff = 0;
  const pushSame = (upto) => {
    if (upto <= baseOff) return;
    const len = upto - baseOff;
    chunks.push({
      type: 'same',
      base: [baseOff, upto], ours: [oOff, oOff + len], theirs: [tOff, tOff + len],
      baseLines: base.slice(baseOff, upto), oursLines: ours.slice(oOff, oOff + len), theirsLines: theirs.slice(tOff, tOff + len),
    });
    baseOff = upto; oOff += len; tOff += len;
  };

  for (const g of groups) {
    pushSame(g.aStart);
    const oH = g.hunks.filter((h) => h.side === 'ours');
    const tH = g.hunks.filter((h) => h.side === 'theirs');
    const span = g.aEnd - g.aStart;
    const sideLen = (hs) => hs.reduce((n, h) => n + (h.bEnd - h.bStart) - (h.aEnd - h.aStart), span);
    const oR = [oOff, oOff + sideLen(oH)];
    const tR = [tOff, tOff + sideLen(tH)];
    const baseLines = base.slice(g.aStart, g.aEnd);
    const oursLines = ours.slice(oR[0], oR[1]);
    const theirsLines = theirs.slice(tR[0], tR[1]);
    let type;
    if (oH.length && !tH.length) type = 'ours';
    else if (tH.length && !oH.length) type = 'theirs';
    else if (sameLines(oursLines, theirsLines)) type = 'both';
    else type = 'conflict';
    chunks.push({ type, base: [g.aStart, g.aEnd], ours: oR, theirs: tR, baseLines, oursLines, theirsLines });
    baseOff = g.aEnd; oOff = oR[1]; tOff = tR[1];
  }
  pushSame(base.length);
  return { chunks, base, ours, theirs };
}

// The text a chunk contributes to the result by default: unchanged lines,
// the changed side for one-sided or identical changes, and base for
// conflicts (left for the user to decide).
function defaultResolution(chunk) {
  switch (chunk.type) {
    case 'same': return chunk.oursLines;
    case 'ours': return chunk.oursLines;
    case 'theirs': return chunk.theirsLines;
    case 'both': return chunk.oursLines;
    default: return chunk.baseLines;
  }
}

module.exports = { diffLines, splitLines, merge3, defaultResolution };
