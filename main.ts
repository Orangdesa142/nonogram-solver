// Nonogram solver — my own implementation, written from scratch for the
// make.fun "Build the best nonogram solver, 2 December 2026" bounty.
//
// Method: an exact dynamic-programming line solver (for every line, the DP
// tables of which block placements fit tell exactly which cells every
// placement agrees on), propagated to a fixed point over all rows and
// columns, then probing (each unknown cell tried both ways; a value that
// contradicts is ruled out, cells both trials agree on are kept), then
// depth-first search branching on the first unknown cell of the line with
// the fewest unknown cells. Any grid satisfying every clue counts, so the
// search stops at the first solution it finds.
//
// Determinism: the search is budgeted purely by counted work (line solves),
// never by the wall clock, so two runs on the same set write the same bytes.
// If the budget runs out, the puzzle is answered with its partial grid
// (unknown cells written empty) so the answer is still in the stated format.
//
// Usage: node main.ts  (reads /input/<id>/puzzle.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories, as in the kit's starter.)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solver
//
// solveLine(line, clue, out, tmp) answers whether any placement of the
// blocks fits `line` (respecting its known cells). When one fits it writes
// into `out` every cell all placements agree on (FILLED / EMPTY / UNKNOWN)
// and answers true; when none fits it answers false.
//
// The tables: fwd[j][i] says blocks 0..j-1 fit inside cells [0, i) with
// cell i-1 empty (or i == 0); bwd[j][i] says blocks j..k-1 fit inside
// cells [i, L) with cell i empty (or i == L). A cell can be empty when some
// j splits the blocks around it (fwd[j][c] and bwd[j][c+1]); a cell can be
// filled when some block covers it with fitting blocks on both sides.
// ---------------------------------------------------------------------------
function solveLine(line, clue, out, tmp) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const fwd = tmp.fwd;
  const bwd = tmp.bwd;
  const emptyPref = tmp.emptyPref;
  const filledPref = tmp.filledPref;

  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;

  // fwd: blocks 0..j-1 in [0, i), cell i-1 empty (or i == 0).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const base = j * W1;
    const prev = (j - 1) * W1;
    const len = clue[j - 1];
    fwd[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  // bwd: blocks j..k-1 in [i, L), cell i empty (or i == L).
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const base = j * W2;
    const next = (j + 1) * W2;
    const len = clue[j];
    bwd[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  // Which cells can be empty: a split of the blocks around the cell. A
  // cell already known filled can never be empty.
  const canEmpty = tmp.canEmpty;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) {
      canEmpty[c] = 0;
      continue;
    }
    let e = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        e = 1;
        break;
      }
    }
    canEmpty[c] = e;
  }

  // Which cells can be filled: covered by some block that fits.
  const fillMark = tmp.fillMark;
  fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left =
        j === 0
          ? fwd[s] === 1
          : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1
          ? bwd[k * W2 + e] === 1
          : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }

  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    if (line[c] !== UNKNOWN) {
      out[c] = line[c];
      continue;
    }
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation: line solving to a fixed point (dirty lines only).
// st counts the line solves as work and stops at st.budget ('over').
// `seed` says which lines to start dirty: null for every line, or
// { rows: [...], cols: [...] } for the lines a changed cell touches. A grid
// that is already at a fixed point plus one changed cell only needs that
// cell's row and column re-solved, which keeps probing trials cheap.
// ---------------------------------------------------------------------------
function propagate(puz, grid, st, seed) {
  const W = puz.width;
  const H = puz.height;
  const rowDirty = st.rowDirty;
  const colDirty = st.colDirty;
  rowDirty.fill(0);
  colDirty.fill(0);
  if (seed === null) {
    rowDirty.fill(1);
    colDirty.fill(1);
  } else {
    for (const y of seed.rows) rowDirty[y] = 1;
    for (const x of seed.cols) colDirty[x] = 1;
  }
  const rowBuf = st.rowBuf;
  const rowOut = st.rowOut;
  const colBuf = st.colBuf;
  const colOut = st.colOut;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++st.work > st.budget) return 'over';
      if (!solveLine(rowBuf, puz.rows[y], rowOut, st.tmp)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++st.work > st.budget) return 'over';
      if (!solveLine(colBuf, puz.cols[x], colOut, st.tmp)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puz, grid) ? 'solved' : 'contradiction';
}

function verify(puz, grid) {
  const W = puz.width;
  const H = puz.height;
  const sameClue = (cells, clue) => {
    const got = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) {
        got.push(run);
        run = 0;
      }
    }
    if (run > 0) got.push(run);
    return got.length === clue.length && got.every((v, i) => v === clue[i]);
  };
  for (let y = 0; y < H; y++) {
    if (!sameClue(grid.subarray(y * W, (y + 1) * W), puz.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!sameClue(col, puz.cols[x])) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Probing: one pass over the unknown cells. Each cell is tried filled and
// empty (each trial propagated on a copy); a value that contradicts is ruled
// out, and the cells both trials agree on are kept.
// ---------------------------------------------------------------------------
function probeOnce(puz, grid, st) {
  const W = puz.width;
  let moved = false;
  for (let cell = 0; cell < grid.length; cell++) {
    if (grid[cell] !== UNKNOWN) continue;
    const y = (cell / W) | 0;
    const x = cell % W;
    const seed = { rows: [y], cols: [x] };
    const gA = grid.slice();
    gA[cell] = FILLED;
    const a = propagate(puz, gA, st, seed);
    if (a === 'over') return { status: 'over', moved };
    if (a === 'solved') {
      grid.set(gA);
      return { status: 'solved', moved: true };
    }
    const gB = grid.slice();
    gB[cell] = EMPTY;
    const b = propagate(puz, gB, st, seed);
    if (b === 'over') return { status: 'over', moved };
    if (b === 'solved') {
      grid.set(gB);
      return { status: 'solved', moved: true };
    }
    if (a === 'contradiction' && b === 'contradiction') return { status: 'contradiction', moved };
    if (a === 'contradiction') {
      grid.set(gB);
      moved = true;
    } else if (b === 'contradiction') {
      grid.set(gA);
      moved = true;
    } else {
      const rows = new Set();
      const cols = new Set();
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
          grid[i] = gA[i];
          rows.add((i / W) | 0);
          cols.add(i % W);
          changed = true;
        }
      }
      if (changed) {
        moved = true;
        const r = propagate(puz, grid, st, { rows: [...rows], cols: [...cols] });
        if (r === 'over') return { status: 'over', moved };
        if (r === 'solved') return { status: 'solved', moved };
        if (r === 'contradiction') return { status: 'contradiction', moved };
      }
    }
  }
  return { status: 'stuck', moved };
}

// The unknown cell to branch on: the first unknown cell of the line with
// the fewest unknown cells (rows first, then columns).
function branchCell(puz, grid) {
  const W = puz.width;
  const H = puz.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Search: propagate, probe at the root until a pass moves nothing, then
// depth-first search (plain branching, no probing inside: the remaining
// unknown cells are few once probing has done its work).
// ---------------------------------------------------------------------------
function search(puz, st) {
  const W = puz.width;
  const cells = puz.width * puz.height;
  const start = new Int8Array(cells);
  let status = propagate(puz, start, st, null);
  if (status === 'solved') return start;
  if (status !== 'stuck') return null;
  for (;;) {
    const p = probeOnce(puz, start, st);
    if (p.status === 'solved') return start;
    if (p.status === 'over' || p.status === 'contradiction') return null;
    if (!p.moved) break;
    status = propagate(puz, start, st, null);
    if (status === 'solved') return start;
    if (status !== 'stuck') return null;
  }
  // Depth-first search over copies. Each pushed grid differs from a grid at
  // a fixed point by one cell, so only that cell's row and column are seeded.
  const stack = [{ grid: start, y: -1, x: -1 }];
  while (stack.length > 0) {
    const entry = stack.pop();
    const grid = entry.grid;
    let s;
    if (entry.y < 0) s = 'stuck'; // already propagated to a fixed point
    else s = propagate(puz, grid, st, { rows: [entry.y], cols: [entry.x] });
    if (s === 'over') return null;
    if (s === 'contradiction') continue;
    if (s === 'solved') return grid;
    const cell = branchCell(puz, grid);
    if (cell < 0) continue;
    const cy = (cell / W) | 0;
    const cx = cell % W;
    const gEmpty = grid.slice();
    gEmpty[cell] = EMPTY;
    stack.push({ grid: gEmpty, y: cy, x: cx });
    const gFilled = grid.slice();
    gFilled[cell] = FILLED;
    stack.push({ grid: gFilled, y: cy, x: cx });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Puzzle I/O and driver.
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(puz, grid) {
  const W = puz.width;
  const lines = [];
  for (let y = 0; y < puz.height; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

function makeState(puz, budget) {
  const maxLen = Math.max(puz.width, puz.height);
  const maxK = 72;
  return {
    work: 0,
    budget,
    rowDirty: new Uint8Array(puz.height),
    colDirty: new Uint8Array(puz.width),
    rowBuf: new Int8Array(puz.width),
    rowOut: new Int8Array(puz.width),
    colBuf: new Int8Array(puz.height),
    colOut: new Int8Array(puz.height),
    tmp: {
      fwd: new Uint8Array((maxK + 1) * (maxLen + 1)),
      bwd: new Uint8Array((maxK + 1) * (maxLen + 2)),
      emptyPref: new Int32Array(maxLen + 1),
      filledPref: new Int32Array(maxLen + 1),
      canEmpty: new Uint8Array(maxLen),
      fillMark: new Int32Array(maxLen + 1),
    },
  };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budgets in counted line solves. Small puzzles (up to 50 a side) get
// a generous budget for probing + search; big ones get only a short
// propagation, since probing settles almost nothing there and the search
// below cannot finish them — they are answered with their partial grid.
for (const id of readdirSync(I).sort()) {
  const puz = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const cells = puz.width * puz.height;
  const budget = cells <= 2500 ? 400000 : 3000;
  const st = makeState(puz, budget);
  let grid = null;
  if (cells <= 2500) grid = search(puz, st);
  if (!grid) {
    grid = new Int8Array(cells);
    const st2 = makeState(puz, 100000);
    propagate(puz, grid, st2, null);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puz, grid));
}
