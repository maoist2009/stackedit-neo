export interface TextSpliceOp {
  /** Start UTF-16 code unit offset in base string */
  s: number;
  /** Number of UTF-16 code units deleted from base string */
  d: number;
  /** Inserted UTF-16 string */
  i: string;
}

export interface TextDelta {
  v: 1;
  /** Sorted, non-overlapping splice operations relative to base string */
  ops: TextSpliceOp[];
}

/**
 * Applies a forward splice delta to `base`.
 * Guaranteed byte/code-unit exact for arbitrary plain text (CRLF, LF, NBSP, emoji).
 */
export function applyTextDelta(base: string, delta: TextDelta): string {
  if (!delta || !Array.isArray(delta.ops) || delta.ops.length === 0) {
    return base;
  }
  let out = '';
  let cursor = 0;
  for (let idx = 0; idx < delta.ops.length; idx++) {
    const op = delta.ops[idx];
    if (op.s < cursor || op.d < 0 || op.s + op.d > base.length) {
      throw new Error('Invalid text delta offset');
    }
    out += base.slice(cursor, op.s) + op.i;
    cursor = op.s + op.d;
  }
  out += base.slice(cursor);
  return out;
}

/**
 * Computes approximate UTF-16 serialized size of a TextDelta in bytes.
 */
export function estimateDeltaBytes(delta: TextDelta): number {
  let bytes = 32;
  for (let i = 0; i < delta.ops.length; i++) {
    bytes += 28 + delta.ops[i].i.length * 2;
  }
  return bytes;
}

function splitLinesWithOffsets(text: string): Array<{ text: string; start: number; end: number }> {
  const result: Array<{ text: string; start: number; end: number }> = [];
  let start = 0;
  while (start < text.length) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      result.push({ text: text.slice(start), start, end: text.length });
      break;
    }
    result.push({ text: text.slice(start, nl + 1), start, end: nl + 1 });
    start = nl + 1;
  }
  return result;
}

function pushMergedOp(ops: TextSpliceOp[], s: number, d: number, i: string): void {
  if (d === 0 && i === '') return;
  const prev = ops[ops.length - 1];
  if (prev && prev.s + prev.d === s) {
    prev.d += d;
    prev.i += i;
    return;
  }
  ops.push({ s, d, i });
}

/**
 * Computes a compact, strictly lossless forward delta from `base` to `target`.
 * - Single-region edits use O(n) UTF-16 prefix/suffix splice.
 * - Multi-region large edits fall back to bounded line-window LCS splices so
 *   scattered replacements stay compact instead of copying the entire span.
 */
export function computeTextDelta(base: string, target: string): TextDelta {
  if (base === target) {
    return { v: 1, ops: [] };
  }

  const baseLen = base.length;
  const targetLen = target.length;

  let prefix = 0;
  const minLen = Math.min(baseLen, targetLen);
  while (prefix < minLen && base.charCodeAt(prefix) === target.charCodeAt(prefix)) {
    prefix++;
  }

  let baseEnd = baseLen;
  let targetEnd = targetLen;
  while (
    baseEnd > prefix &&
    targetEnd > prefix &&
    base.charCodeAt(baseEnd - 1) === target.charCodeAt(targetEnd - 1)
  ) {
    baseEnd--;
    targetEnd--;
  }

  const midBase = base.slice(prefix, baseEnd);
  const midTarget = target.slice(prefix, targetEnd);

  // Fast path: localized change (typical typing / paragraph edit)
  if (midBase.length <= 1024 && midTarget.length <= 1024) {
    return {
      v: 1,
      ops: [{ s: prefix, d: midBase.length, i: midTarget }],
    };
  }

  // Multi-hunk path for large spans (e.g. find & replace across a big file)
  const baseLines = splitLinesWithOffsets(midBase);
  const targetLines = splitLinesWithOffsets(midTarget);
  const m = baseLines.length;
  const n = targetLines.length;

  if (m * n > 120_000 || m < 2 || n < 2) {
    return {
      v: 1,
      ops: [{ s: prefix, d: midBase.length, i: midTarget }],
    };
  }

  // Trim any identical leading/trailing lines inside the window
  let lStart = 0;
  while (lStart < m && lStart < n && baseLines[lStart].text === targetLines[lStart].text) {
    lStart++;
  }
  let bEnd = m;
  let tEnd = n;
  while (bEnd > lStart && tEnd > lStart && baseLines[bEnd - 1].text === targetLines[tEnd - 1].text) {
    bEnd--;
    tEnd--;
  }

  const bm = bEnd - lStart;
  const tn = tEnd - lStart;
  if (bm === 0 || tn === 0 || bm * tn > 120_000) {
    return {
      v: 1,
      ops: [{ s: prefix, d: midBase.length, i: midTarget }],
    };
  }

  const dp: Uint32Array[] = Array.from({ length: bm + 1 }, () => new Uint32Array(tn + 1));
  for (let i = bm - 1; i >= 0; i--) {
    const bText = baseLines[lStart + i].text;
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = tn - 1; j >= 0; j--) {
      if (bText === targetLines[lStart + j].text) {
        row[j] = nextRow[j + 1] + 1;
      } else {
        const down = nextRow[j];
        const right = row[j + 1];
        row[j] = down >= right ? down : right;
      }
    }
  }

  const ops: TextSpliceOp[] = [];
  let i = 0;
  let j = 0;
  while (i < bm && j < tn) {
    const bLine = baseLines[lStart + i];
    const tLine = targetLines[lStart + j];
    if (bLine.text === tLine.text) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushMergedOp(ops, prefix + bLine.start, bLine.end - bLine.start, '');
      i++;
    } else {
      pushMergedOp(ops, prefix + bLine.start, 0, tLine.text);
      j++;
    }
  }
  while (i < bm) {
    const bLine = baseLines[lStart + i];
    pushMergedOp(ops, prefix + bLine.start, bLine.end - bLine.start, '');
    i++;
  }
  if (j < tn) {
    const insertOffset =
      bEnd < baseLines.length
        ? prefix + baseLines[bEnd].start
        : prefix + midBase.length;
    let tail = '';
    while (j < tn) {
      tail += targetLines[lStart + j].text;
      j++;
    }
    pushMergedOp(ops, insertOffset, 0, tail);
  }

  if (ops.length === 0) {
    return { v: 1, ops: [] };
  }

  const multiDelta: TextDelta = { v: 1, ops };
  const singleDelta: TextDelta = {
    v: 1,
    ops: [{ s: prefix, d: midBase.length, i: midTarget }],
  };
  return estimateDeltaBytes(multiDelta) < estimateDeltaBytes(singleDelta)
    ? multiDelta
    : singleDelta;
}
