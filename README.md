[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/shangganshaozi/makefun-nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/shangganshaozi/makefun-nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Build the best nonogram solver, 2 December 2026

make.fun bounty entry: **"Build the best nonogram solver, 2 December 2026"**
(https://make.fun/bounty/nonogram-solver-01-run-20261202) — $150, shared by the
50 best-ranked entries. Deadline: Thursday 4 December 2026, 12:00 UTC.

## The solver

`main.ts` (Node 22, no dependencies, no network) answers a set of 10
nonogram puzzles in one run: it reads `/input/<id>/puzzle.txt` for each
instance and writes `/output/<id>/solution.txt` — one line a row, `#` for a
filled cell and `.` for an empty one.

How it works, all written from scratch for this entry:

- **Exact line solving** by forward/backward dynamic programming: for each
  row and column it works out every placement of its blocks that fits the
  cells already decided, and forces the cells every placement agrees on.
- **Propagation to a fixed point**, driven by dirty-line queues, so each
  forced cell re-solves only the lines it crosses.
- **Probing**: at the root and at every search node, each unknown cell is
  tried both ways; a value that contradicts is ruled out, and cells both
  trials agree on are forced. This is what cracks the puzzles where line
  solving alone stalls.
- **Depth-first search** that branches on the most constrained line — trying
  each of its few placements when there are few, or the most balanced cell
  of that line otherwise — with deterministic node and trial budgets, so two
  runs write the same bytes.

## Results

On the kit's practice set it solves 6 of 10 puzzles (score 600,000), against
the house baseline line-guess 1.0.0's 2 of 10 (score 200,000). The same 6/10
holds on two further sets drawn from the kit's generator with other seeds.
The four 60–70-a-side puzzles stay unsolved: even the house's own reference
search with probing does not solve them within its budget. One run takes
about 45 seconds for the whole set, inside the 60 second budget.

Local run on the practice set:

```
mkdir -p out
MAKEFUN_INPUT_DIR=kit/nonogram-solver-01-run-20261202-kit/practice/input \
MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`.
