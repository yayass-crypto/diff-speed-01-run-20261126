# Diff Speed

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/yayass-crypto/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/yayass-crypto/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 for the make.fun competition
[diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126):
it answers every case with exactly the patch makefun-diff 1.0.0 returns,
in less CPU time.

## How it works

`solve.js` (Node 22, built-ins only, deterministic) exports `run(input)`,
and `main.ts` (the house driver, unchanged) reads every case from
`/input/cases.json`, answers each with `run`, and writes
`/output/answers.json`:

1. **Intern** both texts' lines to small integer ids (one shared Map; a
   line's id also carries whether it ends with `\n`, so line equality is
   one integer compare instead of a string compare).
2. **Trim** the common prefix, then the common suffix of what is left.
3. **Myers search** on the middle, exactly as the reference does it —
   deletion wins ties, no edge-diagonal pruning, full snakes — but with
   every level's V kept in one flat `Int32Array` (level `d` at offset
   `d*d`) instead of a linked-list path object per step, and the script
   recovered by backtracking from the first `(d, k)` to reach both ends.
   The V array is one scratch buffer reused across cases; it holds no
   answer and no case data between cases (every slot read at level `d`
   was written at level `d-1` of the same case).
4. **Build the patch** with the reference's own logic: the
   `makefun-diff/1` header, hunks of at most 3 kept lines of context,
   deletions before insertions in each change run, `%` after a line
   with no trailing newline.

## Practice-set result (kit scorer, direct)

- **Passed 4/4** (answers byte-identical to the kit's `expected.json`).
- Full program (driver + 4 cases): ~0.69 s wall (trimmed mean of 9 runs)
  vs ~1.75 s for the house baseline — about **2.5x faster** on wall time,
  ~2.9x net of the do-nothing control.
- Also verified on 12 fresh generator-drawn cases (3 new seeds, 4/4 each)
  and 3,038 differential fuzz cases against the reference.
- Two runs produce byte-identical output.

## Run it

```sh
node main.ts
```

Reads `MAKEFUN_INPUT_DIR` (default `/input`), writes
`MAKEFUN_OUTPUT_DIR` (default `/output`).
