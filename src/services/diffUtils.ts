export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface MergeHunk {
  id: string;
  type: 'clean' | 'conflict';
  text?: string;
  baseText?: string;
  localText: string;
  remoteText: string;
}

export interface ThreeWayMergeResult {
  hasConflicts: boolean;
  conflictCount: number;
  hunks: MergeHunk[];
  mergedDraft: string;
}

/**
 * Deterministic Myers/LCS line diff for conflict inspection.
 * Caps DP matrix size for huge files to stay instantaneous in browser.
 */
export function normalizeDiffText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export interface InlineDiffSegment {
  type: 'equal' | 'add' | 'remove';
  text: string;
}

function splitDiffLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/**
 * Formats invisible whitespace differences (CR `\r`, NBSP `\u00a0`) into visible
 * glyphs for display only, keeping underlying diff strings byte-exact.
 */
export function formatVisibleDiffText(text: string): string {
  return text.replace(/\r/g, '␍').replace(/\u00a0/g, '␣');
}

export function computeLineDiff(localText: string, remoteText: string): DiffLine[] {
  const a = splitDiffLines(localText);
  const b = splitDiffLines(remoteText);

  if (localText === remoteText) {
    return a.map((text, idx) => ({
      type: 'equal',
      text,
      oldLine: idx + 1,
      newLine: idx + 1,
    }));
  }

  // Always trim common prefix & suffix FIRST so large files with localized edits use full LCS DP
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const result: DiffLine[] = [];
  for (let i = 0; i < start; i++) {
    result.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  const m = midA.length;
  const n = midB.length;

  if (m === 0) {
    for (let j = 0; j < n; j++) {
      result.push({ type: 'add', text: midB[j], newLine: start + j + 1 });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i++) {
      result.push({ type: 'remove', text: midA[i], oldLine: start + i + 1 });
    }
  } else if (m * n > 250_000) {
    // Only fall back when the *changed window itself* is huge (> ~500x500 lines)
    for (let i = 0; i < m; i++) {
      result.push({ type: 'remove', text: midA[i], oldLine: start + i + 1 });
    }
    for (let j = 0; j < n; j++) {
      result.push({ type: 'add', text: midB[j], newLine: start + j + 1 });
    }
  } else {
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        result.push({
          type: 'equal',
          text: midA[i],
          oldLine: start + i + 1,
          newLine: start + j + 1,
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: 'remove', text: midA[i], oldLine: start + i + 1 });
        i++;
      } else {
        result.push({ type: 'add', text: midB[j], newLine: start + j + 1 });
        j++;
      }
    }
    while (i < m) {
      result.push({ type: 'remove', text: midA[i], oldLine: start + i + 1 });
      i++;
    }
    while (j < n) {
      result.push({ type: 'add', text: midB[j], newLine: start + j + 1 });
      j++;
    }
  }

  for (let i = endA + 1; i < a.length; i++) {
    result.push({
      type: 'equal',
      text: a[i],
      oldLine: i + 1,
      newLine: endB + 1 + (i - endA),
    });
  }
  return result;
}

const INLINE_TOKEN_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;

function tokenizeInlineMarkdown(text: string): string[] {
  if (!text) return [];
  return text.match(INLINE_TOKEN_RE) || [];
}

function pushInlineSegment(
  segments: InlineDiffSegment[],
  type: InlineDiffSegment['type'],
  text: string
): void {
  if (!text) return;
  const prev = segments[segments.length - 1];
  if (prev && prev.type === type) {
    prev.text += text;
  } else {
    segments.push({ type, text });
  }
}

/**
 * Computes word/CJK-character inline diff segments for a modified line pair.
 */
export function computeInlineDiff(
  oldText: string,
  newText: string
): { oldSegments: InlineDiffSegment[]; newSegments: InlineDiffSegment[] } {
  const a = tokenizeInlineMarkdown(oldText);
  const b = tokenizeInlineMarkdown(newText);

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const oldSegments: InlineDiffSegment[] = [];
  const newSegments: InlineDiffSegment[] = [];

  if (start > 0) {
    const prefix = a.slice(0, start).join('');
    pushInlineSegment(oldSegments, 'equal', prefix);
    pushInlineSegment(newSegments, 'equal', prefix);
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  const m = midA.length;
  const n = midB.length;

  if (m === 0 && n > 0) {
    pushInlineSegment(newSegments, 'add', midB.join(''));
  } else if (n === 0 && m > 0) {
    pushInlineSegment(oldSegments, 'remove', midA.join(''));
  } else if (m * n > 120_000) {
    pushInlineSegment(oldSegments, 'remove', midA.join(''));
    pushInlineSegment(newSegments, 'add', midB.join(''));
  } else {
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        pushInlineSegment(oldSegments, 'equal', midA[i]);
        pushInlineSegment(newSegments, 'equal', midB[j]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        pushInlineSegment(oldSegments, 'remove', midA[i]);
        i++;
      } else {
        pushInlineSegment(newSegments, 'add', midB[j]);
        j++;
      }
    }
    while (i < m) {
      pushInlineSegment(oldSegments, 'remove', midA[i]);
      i++;
    }
    while (j < n) {
      pushInlineSegment(newSegments, 'add', midB[j]);
      j++;
    }
  }

  if (endA + 1 < a.length) {
    const suffix = a.slice(endA + 1).join('');
    pushInlineSegment(oldSegments, 'equal', suffix);
    pushInlineSegment(newSegments, 'equal', suffix);
  }

  return { oldSegments, newSegments };
}

/**
 * Pairs adjacent remove/add hunks and builds inline diff segments keyed by DiffLine index.
 */
export function buildInlineDiffMap(diffLines: DiffLine[]): Map<number, InlineDiffSegment[]> {
  const map = new Map<number, InlineDiffSegment[]>();
  const n = diffLines.length;
  let i = 0;
  while (i < n) {
    if (diffLines[i].type !== 'remove') {
      i++;
      continue;
    }
    const remStart = i;
    while (i < n && diffLines[i].type === 'remove') i++;
    const remEnd = i;
    const addStart = i;
    while (i < n && diffLines[i].type === 'add') i++;
    const addEnd = i;

    const pairCount = Math.min(remEnd - remStart, addEnd - addStart);
    for (let k = 0; k < pairCount; k++) {
      const remIdx = remStart + k;
      const addIdx = addStart + k;
      const oldText = diffLines[remIdx].text;
      const newText = diffLines[addIdx].text;
      // Skip inline diff for extremely long single lines or completely unrelated lines
      if (oldText.length > 4000 || newText.length > 4000) continue;
      const { oldSegments, newSegments } = computeInlineDiff(oldText, newText);
      const equalChars = oldSegments
        .filter((s) => s.type === 'equal')
        .reduce((sum, s) => sum + s.text.length, 0);
      const maxLen = Math.max(oldText.length, newText.length, 1);
      // Only attach inline highlights when there is meaningful similarity (avoids noisy confetti)
      if (equalChars / maxLen >= 0.12) {
        map.set(remIdx, oldSegments);
        map.set(addIdx, newSegments);
      }
    }
  }
  return map;
}

function lcsMapBaseIndices(baseLines: string[], targetLines: string[]): Map<number, number> {
  const m = baseLines.length;
  const n = targetLines.length;
  const map = new Map<number, number>();

  if (m === 0 || n === 0) return map;

  // Always trim common prefix & suffix FIRST so large files with localized edits still get full LCS DP
  let start = 0;
  while (start < m && start < n && baseLines[start] === targetLines[start]) {
    map.set(start, start);
    start++;
  }
  let endB = m - 1;
  let endT = n - 1;
  while (endB >= start && endT >= start && baseLines[endB] === targetLines[endT]) {
    map.set(endB, endT);
    endB--;
    endT--;
  }

  const midB = baseLines.slice(start, endB + 1);
  const midT = targetLines.slice(start, endT + 1);
  const bm = midB.length;
  const tn = midT.length;

  if (bm === 0 || tn === 0 || bm * tn > 200_000) {
    return map;
  }

  const dp: number[][] = Array.from({ length: bm + 1 }, () => new Array(tn + 1).fill(0));
  for (let i = bm - 1; i >= 0; i--) {
    for (let j = tn - 1; j >= 0; j--) {
      if (midB[i] === midT[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < bm && j < tn) {
    if (midB[i] === midT[j]) {
      map.set(start + i, start + j);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return map;
}

function pushCleanLines(hunks: MergeHunk[], lines: string[], idCounter: { n: number }) {
  if (lines.length === 0) return;
  const text = lines.join('\n');
  const prev = hunks[hunks.length - 1];
  if (prev && prev.type === 'clean') {
    prev.text = prev.text !== undefined && prev.text !== '' ? `${prev.text}\n${text}` : text;
    prev.localText = prev.text;
    prev.remoteText = prev.text;
    return;
  }
  hunks.push({
    id: `hunk-${++idCounter.n}`,
    type: 'clean',
    text,
    localText: text,
    remoteText: text,
  });
}

/**
 * Line-level 3-way merge that auto-merges non-overlapping edits and isolates
 * unresolvable overlapping regions into interactive per-hunk conflict blocks.
 */
export function threeWayMergeMarkdown(
  baseText: string,
  localText: string,
  remoteText: string
): ThreeWayMergeResult {
  const normBase = baseText;
  const normLocal = localText;
  const normRemote = remoteText;

  if (normLocal === normRemote) {
    return {
      hasConflicts: false,
      conflictCount: 0,
      hunks: [
        {
          id: 'hunk-1',
          type: 'clean',
          text: normLocal,
          localText: normLocal,
          remoteText: normRemote,
        },
      ],
      mergedDraft: normLocal,
    };
  }

  const hunks: MergeHunk[] = [];
  const idCounter = { n: 0 };

  if (!normBase) {
    // 2-way chunk split using line diff so matching lines remain clean context
    const diff = computeLineDiff(normLocal, normRemote);
    let localBuf: string[] = [];
    let remoteBuf: string[] = [];
    let equalBuf: string[] = [];

    const flushEqual = () => {
      if (equalBuf.length > 0) {
        pushCleanLines(hunks, equalBuf, idCounter);
        equalBuf = [];
      }
    };
    const flushConflict = () => {
      if (localBuf.length > 0 || remoteBuf.length > 0) {
        hunks.push({
          id: `hunk-${++idCounter.n}`,
          type: 'conflict',
          baseText: '',
          localText: localBuf.join('\n'),
          remoteText: remoteBuf.join('\n'),
        });
        localBuf = [];
        remoteBuf = [];
      }
    };

    for (const line of diff) {
      if (line.type === 'equal') {
        flushConflict();
        equalBuf.push(line.text);
      } else {
        flushEqual();
        if (line.type === 'remove') localBuf.push(line.text);
        else remoteBuf.push(line.text);
      }
    }
    flushConflict();
    flushEqual();
  } else {
    const baseLines = normBase.split('\n');
    const localLines = normLocal.split('\n');
    const remoteLines = normRemote.split('\n');

    const baseToLocal = lcsMapBaseIndices(baseLines, localLines);
    const baseToRemote = lcsMapBaseIndices(baseLines, remoteLines);

    // Anchors sorted by base index where base line survives unchanged on BOTH sides
    const anchors: Array<{ b: number; l: number; r: number }> = [];
    for (let b = 0; b < baseLines.length; b++) {
      const l = baseToLocal.get(b);
      const r = baseToRemote.get(b);
      if (l !== undefined && r !== undefined) {
        anchors.push({ b, l, r });
      }
    }
    anchors.push({ b: baseLines.length, l: localLines.length, r: remoteLines.length });

    let bCursor = 0;
    let lCursor = 0;
    let rCursor = 0;

    for (const anchor of anchors) {
      if (anchor.b > bCursor || anchor.l > lCursor || anchor.r > rCursor) {
        const bSeg = baseLines.slice(bCursor, anchor.b).join('\n');
        const lSeg = localLines.slice(lCursor, anchor.l).join('\n');
        const rSeg = remoteLines.slice(rCursor, anchor.r).join('\n');

        if (lSeg === rSeg) {
          pushCleanLines(hunks, localLines.slice(lCursor, anchor.l), idCounter);
        } else if (lSeg === bSeg) {
          pushCleanLines(hunks, remoteLines.slice(rCursor, anchor.r), idCounter);
        } else if (rSeg === bSeg) {
          pushCleanLines(hunks, localLines.slice(lCursor, anchor.l), idCounter);
        } else {
          hunks.push({
            id: `hunk-${++idCounter.n}`,
            type: 'conflict',
            baseText: bSeg,
            localText: lSeg,
            remoteText: rSeg,
          });
        }
      }

      if (anchor.b < baseLines.length) {
        pushCleanLines(hunks, [baseLines[anchor.b]], idCounter);
      }

      bCursor = anchor.b + 1;
      lCursor = anchor.l + 1;
      rCursor = anchor.r + 1;
    }
  }

  const conflictCount = hunks.filter((h) => h.type === 'conflict').length;
  const mergedDraft = hunks
    .map((h) => {
      if (h.type === 'clean') return h.text ?? '';
      const parts = [
        '<<<<<<< 本地设备 (Local)',
        h.localText,
        ...(h.baseText ? ['||||||| 共同祖先 (Base)', h.baseText] : []),
        '=======',
        h.remoteText,
        '>>>>>>> 远程仓库 (Remote)',
      ];
      return parts.join('\n');
    })
    .join('\n');

  return {
    hasConflicts: conflictCount > 0,
    conflictCount,
    hunks,
    mergedDraft,
  };
}

/**
 * Generates an explicit Git-style conflict marker template when user chooses manual merge.
 */
export function buildConflictMarkerDraft(
  localText: string,
  remoteText: string,
  baseText = ''
): string {
  return threeWayMergeMarkdown(baseText, localText, remoteText).mergedDraft;
}

export type CollapsedDiffEntry =
  | { kind: 'line'; line: DiffLine; index: number }
  | { kind: 'fold'; skippedCount: number; startIndex: number };

/**
 * Collapses long unchanged stretches while keeping `contextLines` around every change.
 */
export function collapseDiffLines(
  diffLines: DiffLine[],
  contextLines = 3
): CollapsedDiffEntry[] {
  const n = diffLines.length;
  if (n === 0) return [];
  const keep = new Array<boolean>(n).fill(false);
  let hasAnyChange = false;
  for (let i = 0; i < n; i++) {
    if (diffLines[i].type !== 'equal') {
      hasAnyChange = true;
      const from = Math.max(0, i - contextLines);
      const to = Math.min(n - 1, i + contextLines);
      for (let k = from; k <= to; k++) keep[k] = true;
    }
  }
  if (!hasAnyChange) return [];

  const entries: CollapsedDiffEntry[] = [];
  let i = 0;
  while (i < n) {
    if (keep[i]) {
      entries.push({ kind: 'line', line: diffLines[i], index: i });
      i++;
    } else {
      const start = i;
      while (i < n && !keep[i]) i++;
      const skipped = i - start;
      if (skipped === 1) {
        entries.push({ kind: 'line', line: diffLines[start], index: start });
      } else {
        entries.push({ kind: 'fold', skippedCount: skipped, startIndex: start });
      }
    }
  }
  return entries;
}

/**
 * Counts remaining Git conflict markers (`<<<<<<<`, `>>>>>>>`, `|||||||`, and `=======` when markers exist).
 */
export function countConflictMarkers(text: string): {
  total: number;
  startCount: number;
  endCount: number;
  baseCount: number;
  sepCount: number;
} {
  const lines = normalizeDiffText(text).split('\n');
  let startCount = 0;
  let endCount = 0;
  let baseCount = 0;
  let sepCount = 0;
  for (const line of lines) {
    if (/^<{7}(\s|$)/.test(line)) startCount++;
    else if (/^>{7}(\s|$)/.test(line)) endCount++;
    else if (/^\|{7}(\s|$)/.test(line)) baseCount++;
    else if (/^={7}$/.test(line)) sepCount++;
  }
  const hasBoundary = startCount > 0 || endCount > 0 || baseCount > 0;
  return {
    total: startCount + endCount + baseCount + (hasBoundary ? sepCount : 0),
    startCount,
    endCount,
    baseCount,
    sepCount: hasBoundary ? sepCount : 0,
  };
}
