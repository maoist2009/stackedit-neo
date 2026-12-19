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
export function computeLineDiff(localText: string, remoteText: string): DiffLine[] {
  const a = localText.split('\n');
  const b = remoteText.split('\n');

  if (a.length * b.length > 250_000) {
    // Fast prefix/suffix fallback for very large documents
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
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
    for (let i = start; i <= endA; i++) {
      result.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    }
    for (let j = start; j <= endB; j++) {
      result.push({ type: 'add', text: b[j], newLine: j + 1 });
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

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'remove', text: a[i], oldLine: i + 1 });
      i++;
    } else {
      result.push({ type: 'add', text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    result.push({ type: 'add', text: b[j], newLine: j + 1 });
    j++;
  }
  return result;
}

function lcsMapBaseIndices(baseLines: string[], targetLines: string[]): Map<number, number> {
  const m = baseLines.length;
  const n = targetLines.length;
  const map = new Map<number, number>();

  if (m === 0 || n === 0) return map;

  if (m * n > 200_000) {
    // Prefix/suffix greedy match for huge files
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
    return map;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (baseLines[i] === targetLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (baseLines[i] === targetLines[j]) {
      map.set(i, j);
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
  if (localText === remoteText) {
    return {
      hasConflicts: false,
      conflictCount: 0,
      hunks: [
        {
          id: 'hunk-1',
          type: 'clean',
          text: localText,
          localText,
          remoteText,
        },
      ],
      mergedDraft: localText,
    };
  }

  const hunks: MergeHunk[] = [];
  const idCounter = { n: 0 };

  if (!baseText) {
    // 2-way chunk split using line diff so matching lines remain clean context
    const diff = computeLineDiff(localText, remoteText);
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
    const baseLines = baseText.split('\n');
    const localLines = localText.split('\n');
    const remoteLines = remoteText.split('\n');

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
