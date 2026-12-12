'use strict';
// Lane layout for the commit graph. Pure: takes commits in topological order
// (children before parents, as `git log --topo-order` gives them) and returns
// one row per commit with the column of its node and the line segments to
// draw inside that row.
//
// A row is drawn in two halves. Segment ends are named by column and by
// vertical position: 'top' (row's upper edge), 'mid' (node centre) and
// 'bottom' (row's lower edge). Lines that only pass through a row go from
// top to bottom in their own column.

const PALETTE_SIZE = 8;

function freeSlot(lanes) {
  const i = lanes.indexOf(null);
  return i === -1 ? lanes.length : i;
}

function trimTail(lanes) {
  while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
}

function layoutGraph(commits) {
  const lanes = []; // lanes[col] = hash this column is waiting for, or null
  const rows = [];
  let width = 0;

  for (const c of commits) {
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    const isTip = col === -1;
    if (isTip) {
      col = freeSlot(lanes);
      lanes[col] = c.hash;
    }

    const segments = [];
    // Top half: every lane that comes in from above.
    before.forEach((h, j) => {
      if (h === null || h === undefined) return;
      if (h === c.hash) {
        segments.push({ from: j, fromY: 'top', to: col, toY: 'mid', color: j % PALETTE_SIZE });
      } else {
        segments.push({ from: j, fromY: 'top', to: j, toY: 'mid', color: j % PALETTE_SIZE });
      }
    });
    // Every other lane that also waited for this commit ends here.
    before.forEach((h, j) => { if (h === c.hash && j !== col) lanes[j] = null; });

    // Bottom half: node to each parent.
    const parents = c.parents || [];
    lanes[col] = null;
    parents.forEach((p, n) => {
      let k = lanes.indexOf(p);
      if (k === -1) {
        k = n === 0 && lanes[col] === null ? col : freeSlot(lanes);
        lanes[k] = p;
      }
      segments.push({ from: col, fromY: 'mid', to: k, toY: 'bottom', color: (n === 0 ? col : k) % PALETTE_SIZE });
    });

    // Pass-through lanes continue from mid to bottom in their own column.
    before.forEach((h, j) => {
      if (h === null || h === undefined || h === c.hash) return;
      if (lanes[j] === h) segments.push({ from: j, fromY: 'mid', to: j, toY: 'bottom', color: j % PALETTE_SIZE });
    });

    trimTail(lanes);
    const rowWidth = Math.max(before.length, lanes.length, col + 1);
    width = Math.max(width, rowWidth);
    rows.push({
      hash: c.hash,
      col,
      color: col % PALETTE_SIZE,
      tip: isTip,
      merge: parents.length > 1,
      segments,
      width: rowWidth,
    });
  }
  return { rows, width };
}

module.exports = { layoutGraph, PALETTE_SIZE };
