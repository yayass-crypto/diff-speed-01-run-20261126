// A faster drop-in for makefun-diff 1.0.0: returns, for every input { old, new },
// exactly the patch makefun-diff 1.0.0 returns — same lines, same Myers edit
// script (deletion wins ties, no edge pruning, full snakes), same hunks —
// only faster.
//
// How it is faster than the reference (vendor/makefun-diff/index.js):
//  1. Lines are interned once per case to small integer ids (one shared Map for
//     both texts; a line's id also carries whether it ends with '\n', so line
//     equality is one integer compare instead of a string compare).
//  2. The Myers search keeps every level's V in one flat Int32Array (level d at
//     offset d*d) instead of allocating a linked-list path object per step, and
//     backtracks from the first (d, k) that reaches both ends — the same
//     first-reaching path the reference builds, so the script is identical,
//     including its deletion-wins-ties choice.
//  3. The V array is one scratch buffer reused across cases. It holds no answer
//     and no case data between cases: every slot the search reads at level d was
//     written at level d-1 of the same case (level d's slots are all written
//     before level d+1 reads them, and vs[0] is written before the loop), so a
//     case's answer depends only on that case's input. Reuse only avoids
//     re-allocating 64 MB and the GC that follows; it changes no result.
//
// The patch builder is the reference's own logic, transliterated.

// A text's lines, each with its "\n" (the last one without, when the text does
// not end in one). The empty text has no lines; "\n" has one, an empty line.
// Two lines are equal when they are the same code units, "\n" (or its absence)
// included — exactly the reference's tokenize, fused with interning.
function tokenizeBoth(oldText, newText) {
  const map = new Map(); // line content (without '\n') -> base id; with-'\n' id is base, bare id is base+1
  let nextId = 0;
  const tok = (text) => {
    const parts = text.split('\n');
    const n = parts.length;
    const lines = new Array(n);
    const ids = new Int32Array(n);
    let count = 0;
    for (let i = 0; i < n - 1; i++) {
      const p = parts[i];
      let base = map.get(p);
      if (base === undefined) { base = nextId; nextId += 2; map.set(p, base); }
      lines[count] = p + '\n';
      ids[count] = base;
      count++;
    }
    const last = parts[n - 1];
    if (last !== '') {
      let base = map.get(last);
      if (base === undefined) { base = nextId; nextId += 2; map.set(last, base); }
      lines[count] = last;
      ids[count] = base + 1;
      count++;
    }
    lines.length = count;
    return { lines, ids: ids.subarray(0, count) };
  };
  return { a: tok(oldText), b: tok(newText) };
}

const KEEP = 0, DEL = 1, INS = 2;

/** Scratch V storage, reused across cases (see header note 3). */
let scratchVs = null;

/** The runs of the edit script of a[0..N) into b[0..M): [[kind, count], ...]. */
function editRuns(a, b, N, M) {
  // d = 0: the snake from (0, 0).
  let x0 = 0;
  while (x0 < N && x0 < M && a[x0] === b[x0]) x0++;
  if (x0 >= N && x0 >= M) return x0 > 0 ? [[KEEP, x0]] : [];

  if (scratchVs === null || scratchVs.length < (1 << 24)) scratchVs = new Int32Array(1 << 24);
  let vs = scratchVs;
  vs[0] = x0;
  let D = -1, kFinal = 0;
  for (let d = 1; ; d++) {
    const need = (d + 1) * (d + 1);
    if (need > vs.length) {
      const nv = new Int32Array(vs.length * 2);
      nv.set(vs);
      vs = nv;
      scratchVs = vs;
    }
    const base = d * d;
    const prevBase = (d - 1) * (d - 1);
    // k = -d: insertion only (a move past the new text's end is no candidate;
    // (pv >>> 0) makes the -1 "no path" sentinel fail the bound check).
    {
      const pv = vs[prevBase];
      if ((pv >>> 0) + d <= M) {
        let x = pv, y = x + d;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        vs[base] = x;
        if (x >= N && x + d >= M) { D = d; kFinal = -d; break; }
      } else vs[base] = -1;
    }
    // Middle diagonals, two at a time. For diagonal k the deletion candidate
    // comes from k-1 and the insertion from k+1 of the previous level; the
    // deletion wins when both reach the same point into the old text.
    let idx = base + 2, pd = prevBase, pi = prevBase + 2;
    const kend = d - 2;
    let k = -d + 2;
    for (; k + 2 <= kend; k += 4, idx += 4, pd += 4, pi += 4) {
      {
        const pvD = vs[pd];
        const pvI = vs[pi];
        let xDel = -1, xIns = -1;
        if ((pvD >>> 0) < N) xDel = pvD + 1;
        if ((pvI >>> 0) - k <= M) xIns = pvI;
        if (xDel < 0 && xIns < 0) { vs[idx] = -1; }
        else {
          let x = xDel >= xIns ? xDel : xIns;
          let y = x - k;
          while (x < N && y < M && a[x] === b[y]) { x++; y++; }
          vs[idx] = x;
          if (x >= N && y >= M) { D = d; kFinal = k; }
        }
      }
      if (D >= 0) break;
      {
        const k2 = k + 2;
        const pvD = vs[pd + 2];
        const pvI = vs[pi + 2];
        let xDel = -1, xIns = -1;
        if ((pvD >>> 0) < N) xDel = pvD + 1;
        if ((pvI >>> 0) - k2 <= M) xIns = pvI;
        if (xDel < 0 && xIns < 0) { vs[idx + 2] = -1; }
        else {
          let x = xDel >= xIns ? xDel : xIns;
          let y = x - k2;
          while (x < N && y < M && a[x] === b[y]) { x++; y++; }
          vs[idx + 2] = x;
          if (x >= N && y >= M) { D = d; kFinal = k2; }
        }
      }
      if (D >= 0) break;
    }
    if (D < 0 && k <= kend) {
      const pvD = vs[pd];
      const pvI = vs[pi];
      let xDel = -1, xIns = -1;
      if ((pvD >>> 0) < N) xDel = pvD + 1;
      if ((pvI >>> 0) - k <= M) xIns = pvI;
      if (xDel < 0 && xIns < 0) { vs[idx] = -1; }
      else {
        let x = xDel >= xIns ? xDel : xIns;
        let y = x - k;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        vs[idx] = x;
        if (x >= N && y >= M) { D = d; kFinal = k; }
      }
    }
    if (D >= 0) break;
    // k = d: deletion only.
    {
      const pv = vs[prevBase + 2 * d - 2];
      if ((pv >>> 0) < N) {
        let x = pv + 1, y = x - d;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        vs[base + 2 * d] = x;
        if (x >= N && y >= M) { D = d; kFinal = d; break; }
      } else vs[base + 2 * d] = -1;
    }
  }

  // Backtrack the first path to reach both ends, recomputing each level's
  // choice with the same rule, so the runs are the reference's runs.
  let x = vs[D * D + (kFinal + D)];
  let kk = kFinal;
  const rev = [];
  for (let d = D; d >= 1; d--) {
    const prevBase = (d - 1) * (d - 1);
    let xDel = -1, xIns = -1;
    if (kk > -d) {
      const pv = vs[prevBase + (kk - 1) + (d - 1)];
      if ((pv >>> 0) < N) xDel = pv + 1;
    }
    if (kk < d) {
      const pv = vs[prevBase + (kk + 1) + (d - 1)];
      if ((pv >>> 0) - kk <= M) xIns = pv;
    }
    let del, xs;
    if (xDel >= xIns) {
      del = true;
      xs = vs[prevBase + (kk - 1) + (d - 1)] + 1;
      kk = kk - 1;
    } else {
      del = false;
      xs = vs[prevBase + (kk + 1) + (d - 1)];
      kk = kk + 1;
    }
    const s = x - xs;
    if (s > 0) rev.push([KEEP, s]);
    rev.push([del ? DEL : INS, 1]);
    x = del ? xs - 1 : xs;
  }
  if (x > 0) rev.push([KEEP, x]);
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const kind = rev[i][0], count = rev[i][1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';
/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const { a, b } = tokenizeBoth(input.old, input.new);
  const A = a.lines, B = b.lines;
  const ia = a.ids, ib = b.ids;
  const n = A.length;
  const m = B.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ia[prefix] === ib[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ia[n - 1 - suffix] === ib[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of editRuns(ia.subarray(prefix, n - suffix), ib.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix)) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0], count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', A[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', A[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', B[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', A[at]));
  }
  return out.join('');
}
