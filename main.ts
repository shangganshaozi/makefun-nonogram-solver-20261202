// A nonogram solver for make.fun's nonogram-solver-01-run-20261202 bounty.
// Written from scratch for this entry: exact line solving by forward/backward
// dynamic programming, propagation to a fixed point driven by dirty-line
// queues, and depth-first search that branches on the most constrained line
// (trying each of its few placements) or, when no line is tight, on the most
// balanced cell of that line. No network, no randomness: every choice is a
// deterministic function of the puzzle, so two runs write the same bytes.
// Node 22 runs `node /bot/main.ts`; /input/<id>/puzzle.txt in,
// /output/<id>/solution.txt out (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// stand in for /input and /output outside a container, as the kit's starter
// does). One run answers all 10 instances within the 60 second budget.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solving: exact forward/backward dynamic programming over one line.
//
// A line is an array of UNKNOWN / FILLED / EMPTY cells of length L and a clue
// of k block lengths. A placement puts the blocks in order with at least one
// empty cell between neighbours. fwd[j][i] says whether the first j blocks fit
// in the first i cells; bwd[j][i] says whether blocks j..k-1 fit in cells
// i..L-1. Both respect the cells already decided. A cell can be empty when
// some split leaves it as a gap, and can be filled when some block covers it.
// A cell every placement agrees on is forced; a cell no placement allows
// either way is a contradiction. This is the standard exact line solver.
// ---------------------------------------------------------------------------

// Scratch buffers, reused so a line solve allocates nothing. Sized for the
// largest lines this contest draws (70 cells, at most 35 blocks).
const MAX_L = 128;
const MAX_K = 64;
const STRIDE = MAX_L + 2;
const fwdBuf = new Uint8Array((MAX_K + 1) * STRIDE);
const bwdBuf = new Uint8Array((MAX_K + 1) * STRIDE);
const filledPref = new Int32Array(MAX_L + 1);
const emptyPref = new Int32Array(MAX_L + 1);
const coverDiff = new Int32Array(MAX_L + 2);
const canEmptyBuf = new Uint8Array(MAX_L);
const cntBuf = new Float64Array((MAX_K + 1) * STRIDE);

/** Exact solve of one line. Writes the forced cells into `out` (UNKNOWN where
 *  undecided) and returns false when no placement fits the decided cells. */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  // The DP tables are shared scratch buffers: zero the region this call
  // uses first (rows j >= 1, column 0 of fwd, and column L of bwd are never
  // written by the recurrences but are read, so stale values would corrupt
  // the solve).
  fwdBuf.fill(0, 0, (k + 1) * W);
  bwdBuf.fill(0, 0, (k + 1) * (L + 2));
  for (let i = 0; i < L; i++) {
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;

  // fwd[j][i]: first j blocks fit in cells [0, i).
  for (let i = 0; i <= L; i++) fwdBuf[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const row = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwdBuf[row + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwdBuf[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwdBuf[prev + s - 1] === 1;
      }
      fwdBuf[row + i] = ok ? 1 : 0;
    }
  }
  if (fwdBuf[k * W + L] !== 1) return false;

  // bwd[j][i]: blocks j..k-1 fit in cells [i, L).
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwdBuf[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const row = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwdBuf[row + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwdBuf[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwdBuf[next + e + 1] === 1;
      }
      bwdBuf[row + i] = ok ? 1 : 0;
    }
  }

  // Which cells can be empty: some split leaves this cell as a gap.
  for (let c = 0; c < L; c++) canEmptyBuf[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwdBuf[j * W + c] === 1 && bwdBuf[j * W2 + c + 1] === 1) {
        canEmptyBuf[c] = 1;
        break;
      }
    }
  }
  // Which cells can be filled: some block covers them. Difference array.
  for (let i = 0; i <= L + 1; i++) coverDiff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0
        ? fwdBuf[s] === 1
        : s >= 1 && line[s - 1] !== FILLED && fwdBuf[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1
        ? bwdBuf[k * W2 + e] === 1
        : e < L && line[e] !== FILLED && bwdBuf[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      coverDiff[s]++;
      coverDiff[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += coverDiff[c];
    const f = run > 0;
    const e = canEmptyBuf[c] === 1;
    if (line[c] === FILLED) {
      if (!f) return false;
      out[c] = FILLED;
    } else if (line[c] === EMPTY) {
      if (!e) return false;
      out[c] = EMPTY;
    } else {
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
  }
  return true;
}

/** Number of placements of `clue` on `line` consistent with the decided cells,
 *  capped at cap + 1 (a saturating count: anything above cap reads cap + 1). */
function countPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  // Shared scratch buffer: zero the region used (column 0 of rows j >= 1 is
  // read but never written by the recurrence).
  cntBuf.fill(0, 0, (k + 1) * W);
  for (let i = 0; i < L; i++) {
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const LIM = cap + 1;
  for (let i = 0; i <= L; i++) cntBuf[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const row = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let n = 0;
      if (line[i - 1] !== FILLED) n += cntBuf[row + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) n += cntBuf[s];
        else if (s >= 1 && line[s - 1] !== FILLED) n += cntBuf[prev + s - 1];
      }
      cntBuf[row + i] = n > LIM ? LIM : n;
    }
  }
  return cntBuf[k * W + L];
}

/** Placements of `clue` on `line`, at most `limit` of them. Each placement is
 *  an array of [start, length] blocks, in order. */
function enumPlacements(line, clue, limit) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const cur = [];
  const rec = (j, from) => {
    if (out.length >= limit) return;
    if (j === k) {
      for (let i = from; i < L; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const len = clue[j];
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = from; s + len + rest <= L; s++) {
      if (out.length >= limit) return;
      // The gap before this block, [from, s), must hold no filled cell.
      let clean = true;
      for (let i = from; i < s; i++) if (line[i] === FILLED) { clean = false; break; }
      if (!clean) break; // any later start keeps that filled cell in its gap
      let ok = true;
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      cur.push([s, len]);
      rec(j + 1, s + len + 1);
      cur.pop();
    }
  };
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Puzzle and grid helpers.
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function lineClueOf(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

const sameClue = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function verifyGrid(p, grid) {
  for (let y = 0; y < p.height; y++) {
    if (!sameClue(lineClueOf(grid.subarray(y * p.width, (y + 1) * p.width)), p.rows[y])) return false;
  }
  for (let x = 0; x < p.width; x++) {
    const col = [];
    for (let y = 0; y < p.height; y++) col.push(grid[y * p.width + x]);
    if (!sameClue(lineClueOf(col), p.cols[x])) return false;
  }
  return true;
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Propagation: line solving to a fixed point, driven by dirty-line queues.
// `grid` is changed in place; the dirty arrays are consumed. Returns
// 'solved' | 'stuck' | 'contradiction'. Scratch line buffers are module
// level: propagate is never re-entered while it runs.
// ---------------------------------------------------------------------------

const propRowBuf = new Int8Array(MAX_L);
const propRowOut = new Int8Array(MAX_L);
const propColBuf = new Int8Array(MAX_L);
const propColOut = new Int8Array(MAX_L);

function propagate(p, grid, rowDirty, colDirty, counter) {
  const W = p.width;
  const H = p.height;
  for (;;) {
    let changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        propRowBuf[x] = grid[y * W + x];
        if (propRowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) {
        if (!sameClue(lineClueOf(propRowBuf.subarray(0, W)), p.rows[y])) return 'contradiction';
        continue;
      }
      counter.n++;
      if (!solveLine(propRowBuf.subarray(0, W), p.rows[y], propRowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (propRowOut[x] !== propRowBuf[x]) {
          grid[y * W + x] = propRowOut[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        propColBuf[y] = grid[y * W + x];
        if (propColBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) {
        if (!sameClue(lineClueOf(propColBuf.subarray(0, H)), p.cols[x])) return 'contradiction';
        continue;
      }
      counter.n++;
      if (!solveLine(propColBuf.subarray(0, H), p.cols[x], propColOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (propColOut[y] !== propColBuf[y]) {
          grid[y * W + x] = propColOut[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verifyGrid(p, grid) ? 'solved' : 'contradiction';
}

// ---------------------------------------------------------------------------
// Branching: the most constrained line (fewest placements), then either each
// of its placements when there are few, or its most balanced cell.
// ---------------------------------------------------------------------------

function pickBranch(p, grid) {
  const W = p.width;
  const H = p.height;
  const lineBuf = new Int8Array(Math.max(W, H));
  let best = null; // {kind, index, count, line, clue}
  const consider = (kind, index, len, clue) => {
    let unknown = 0;
    for (let i = 0; i < len; i++) if (lineBuf[i] === UNKNOWN) unknown++;
    if (unknown === 0 || unknown > 24) return;
    const c = countPlacements(lineBuf.subarray(0, len), clue, 32);
    if (c <= 1) return;
    if (!best || c < best.count) best = { kind, index, count: c, line: lineBuf.slice(0, len), clue };
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
    consider('row', y, W, p.rows[y]);
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) lineBuf[y] = grid[y * W + x];
    consider('col', x, H, p.cols[x]);
  }
  if (!best) {
    // Every open line has many unknowns: fall back to the first open line.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
      let unknown = 0;
      for (let i = 0; i < W; i++) if (lineBuf[i] === UNKNOWN) unknown++;
      if (unknown > 0) {
        const c = countPlacements(lineBuf.subarray(0, W), p.rows[y], 32);
        if (c > 1) {
          for (let i = 0; i < W; i++) {
            if (lineBuf[i] === UNKNOWN) return { type: 'cell', kind: 'row', index: y, cell: y * W + i, first: FILLED };
          }
        }
      }
    }
    return null;
  }
  const { kind, index, count, line, clue } = best;
  const cellAt = (i) => (kind === 'row' ? index * W + i : i * W + index);
  if (count <= 16) {
    const placements = enumPlacements(line, clue, 16);
    if (placements.length > 1) {
      return { type: 'line', kind, index, placements };
    }
  }
  // Cell branch: the unknown cell whose filled/empty split is most balanced.
  const placements = enumPlacements(line, clue, 64);
  const total = placements.length;
  if (total > 0) {
    const filledCount = new Int32Array(line.length);
    for (const pl of placements) {
      for (const [s, len] of pl) for (let i = s; i < s + len; i++) filledCount[i]++;
    }
    let pick = -1;
    let pickScore = -1;
    let pickFreq = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== UNKNOWN) continue;
      const freq = filledCount[i] / total;
      const score = Math.min(freq, 1 - freq);
      if (score > pickScore) { pickScore = score; pick = i; pickFreq = freq; }
    }
    if (pick >= 0) return { type: 'cell', kind, index, cell: cellAt(pick), first: pickFreq >= 0.5 ? FILLED : EMPTY };
  }
  for (let i = 0; i < line.length; i++) {
    if (line[i] === UNKNOWN) return { type: 'cell', kind, index, cell: cellAt(i), first: FILLED };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Probing: for a candidate unknown cell, try both values with propagation. A
// value that contradicts is ruled out (the other trial's forced cells then
// hold in every solution), and cells both trials agree on are forced too.
// Candidate cells are the unknowns of the most constrained lines. This is
// the step that cracks puzzles where line solving alone stalls but the
// search would otherwise wander: one probing pass often decides whole
// regions outright.
// ---------------------------------------------------------------------------

function applyDecided(grid, trial) {
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN && trial[i] !== UNKNOWN) grid[i] = trial[i];
  }
}

function pickProbeCells(p, grid, maxLines) {
  const W = p.width;
  const H = p.height;
  if (maxLines >= 999) {
    // Full coverage, row-major: every unknown cell. This is the pass that
    // finds forced cells the tightest lines alone never reveal.
    const cells = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) cells.push(i);
    return cells;
  }
  const lineBuf = new Int8Array(Math.max(W, H));
  const scored = [];
  const consider = (kind, index, len, clue) => {
    let unknown = 0;
    for (let i = 0; i < len; i++) if (lineBuf[i] === UNKNOWN) unknown++;
    if (unknown === 0) return;
    const c = countPlacements(lineBuf.subarray(0, len), clue, 32);
    if (c > 1) scored.push({ kind, index, count: c });
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
    consider('row', y, W, p.rows[y]);
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) lineBuf[y] = grid[y * W + x];
    consider('col', x, H, p.cols[x]);
  }
  scored.sort((a, b) => a.count - b.count);
  const seen = new Uint8Array(W * H);
  const cells = [];
  for (let t = 0; t < Math.min(maxLines, scored.length); t++) {
    const { kind, index } = scored[t];
    if (kind === 'row') {
      for (let x = 0; x < W; x++) {
        const cell = index * W + x;
        if (grid[cell] === UNKNOWN && !seen[cell]) { seen[cell] = 1; cells.push(cell); }
      }
    } else {
      for (let y = 0; y < H; y++) {
        const cell = y * W + index;
        if (grid[cell] === UNKNOWN && !seen[cell]) { seen[cell] = 1; cells.push(cell); }
      }
    }
  }
  return cells;
}

function probe(p, grid, state, maxLines, maxPasses) {
  const W = p.width;
  const H = p.height;
  for (let pass = 0; pass < maxPasses; pass++) {
    const cells = pickProbeCells(p, grid, maxLines);
    if (cells.length === 0) return 'stuck';
    let changed = false;
    for (const cell of cells) {
      if (grid[cell] !== UNKNOWN) continue;
      if (Date.now() > state.deadlineMs) return 'stuck';
      const y = (cell / W) | 0;
      const x = cell % W;
      const g1 = grid.slice();
      g1[cell] = FILLED;
      const rd1 = new Uint8Array(H);
      const cd1 = new Uint8Array(W);
      rd1[y] = 1;
      cd1[x] = 1;
      const s1 = propagate(p, g1, rd1, cd1, state.counter);
      state.trials++;
      const g2 = grid.slice();
      g2[cell] = EMPTY;
      const rd2 = new Uint8Array(H);
      const cd2 = new Uint8Array(W);
      rd2[y] = 1;
      cd2[x] = 1;
      const s2 = propagate(p, g2, rd2, cd2, state.counter);
      state.trials++;
      if (s1 === 'contradiction' && s2 === 'contradiction') return 'contradiction';
      if (s1 === 'solved') { grid.set(g1); return 'solved'; }
      if (s2 === 'solved') { grid.set(g2); return 'solved'; }
      if (s1 === 'contradiction') { applyDecided(grid, g2); changed = true; }
      else if (s2 === 'contradiction') { applyDecided(grid, g1); changed = true; }
      else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && g1[i] !== UNKNOWN && g1[i] === g2[i]) {
            grid[i] = g1[i];
            changed = true;
          }
        }
      }
      if (state.trials >= state.trialBudget) return 'stuck';
    }
    const st = propagate(p, grid, new Uint8Array(H).fill(1), new Uint8Array(W).fill(1), state.counter);
    if (st !== 'stuck') return st;
    if (!changed) return 'stuck';
  }
  return 'stuck';
}

// ---------------------------------------------------------------------------
// Depth-first search with a deterministic node budget. The child of a node
// only dirties the lines the branch actually changed, so each node's
// propagation re-solves a cascade instead of the whole grid.
// ---------------------------------------------------------------------------

function dfs(p, grid, rowDirty, colDirty, budget, state, depth) {
  const W = p.width;
  const H = p.height;
  let status = propagate(p, grid, rowDirty, colDirty, state.counter);
  if (status === 'contradiction') return null;
  if (status === 'solved') return grid;
  if (state.nodes >= budget) return null;
  if ((state.nodes & 63) === 0 && Date.now() > state.deadlineMs) return null;
  // Probing at every node: trying each unknown cell both ways often decides
  // whole regions and keeps the search from wandering. One pass per node
  // (the parent already probed); the trial budget bounds the total cost.
  if (state.trials < state.trialBudget) {
    status = probe(p, grid, state, 999, 1);
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
    // Probing changed the grid: settle it before branching.
    status = propagate(p, grid, new Uint8Array(H).fill(1), new Uint8Array(W).fill(1), state.counter);
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
  }
  state.nodes++;
  const branch = pickBranch(p, grid);
  if (!branch) return null;
  if (branch.type === 'line') {
    const { kind, index, placements } = branch;
    for (const pl of placements) {
      const g = grid.slice();
      const rd = new Uint8Array(H);
      const cd = new Uint8Array(W);
      if (kind === 'row') {
        for (let x = 0; x < W; x++) g[index * W + x] = EMPTY;
        for (const [s, len] of pl) for (let i = s; i < s + len; i++) g[index * W + i] = FILLED;
        rd[index] = 1;
        cd.fill(1);
      } else {
        for (let y = 0; y < H; y++) g[y * W + index] = EMPTY;
        for (const [s, len] of pl) for (let i = s; i < s + len; i++) g[i * W + index] = FILLED;
        cd[index] = 1;
        rd.fill(1);
      }
      const r = dfs(p, g, rd, cd, budget, state, depth + 1);
      if (r) return r;
      if (state.nodes >= budget) return null;
    }
    return null;
  }
  const order = branch.first === FILLED ? [FILLED, EMPTY] : [EMPTY, FILLED];
  for (const v of order) {
    const g = grid.slice();
    g[branch.cell] = v;
    const rd = new Uint8Array(H);
    const cd = new Uint8Array(W);
    rd[(branch.cell / W) | 0] = 1;
    cd[branch.cell % W] = 1;
    const r = dfs(p, g, rd, cd, budget, state, depth + 1);
    if (r) return r;
    if (state.nodes >= budget) return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// One puzzle: propagate, then search; always answer with a well-formed grid.
// ---------------------------------------------------------------------------

function solvePuzzle(p, nodeBudget, state) {
  const grid = new Int8Array(p.width * p.height);
  const rowDirty = new Uint8Array(p.height).fill(1);
  const colDirty = new Uint8Array(p.width).fill(1);
  let status = propagate(p, grid, rowDirty, colDirty, state.counter);
  if (status === 'solved') return { grid, solved: true };
  if (status === 'contradiction') return { grid, solved: false };
  status = probe(p, grid, state, 999, 3);
  if (status === 'solved') return { grid, solved: true };
  if (status === 'contradiction') return { grid, solved: false };
  const found = dfs(p, grid, new Uint8Array(p.height), new Uint8Array(p.width), nodeBudget, state, 0);
  if (found) return { grid: found, solved: true };
  // Unfinished: the partial grid, unknowns as empty, still well-formed.
  return { grid, solved: false };
}

// ---------------------------------------------------------------------------
// Driver: every instance in the input directory, in id order.
// ---------------------------------------------------------------------------

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const START = Date.now();
const TOTAL_BUDGET_MS = 55000; // the run allows 60 seconds; keep a margin

const ids = readdirSync(INPUT).sort();
for (let n = 0; n < ids.length; n++) {
  const id = ids[n];
  const p = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const cells = p.width * p.height;
  const nodeBudget = cells <= 900 ? 1500 : cells <= 2500 ? 3000 : 6000;
  // Per-puzzle wall-clock deadline: a fair share of the time left, capped
  // so one puzzle can never eat the whole run. The large tier (60-70 a side)
  // is far out of reach of this solver class even with minutes of search,
  // so it gets a shorter cap; the solvable tiers finish in seconds anyway.
  // It is a safety valve only: the node budget is the deterministic cutoff,
  // and the deadline is not expected to fire on a solvable puzzle.
  const capMs = cells > 3600 ? 8000 : 12000;
  const deadlineMs = Math.min(
    START + TOTAL_BUDGET_MS - 1500 * (ids.length - n - 1),
    Date.now() + capMs,
  );
  const state = { nodes: 0, counter: { n: 0 }, trials: 0, trialBudget: 20000, deadlineMs };
  const { grid } = solvePuzzle(p, nodeBudget, state);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(p, grid));
  if (Date.now() - START > TOTAL_BUDGET_MS && n + 1 < ids.length) {
    // Safety valve (not expected to fire): answer the rest with empty grids
    // rather than overrunning the run's time budget.
    for (let m = n + 1; m < ids.length; m++) {
      const rest = parsePuzzle(readFileSync(join(INPUT, ids[m], 'puzzle.txt'), 'utf8'));
      mkdirSync(join(OUTPUT, ids[m]), { recursive: true });
      writeFileSync(join(OUTPUT, ids[m], 'solution.txt'), gridText(rest, new Int8Array(rest.width * rest.height)));
    }
    break;
  }
}
