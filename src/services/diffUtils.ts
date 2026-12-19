export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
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

/**
 * Generates an explicit Git-style conflict marker template when user chooses manual merge.
 */
export function buildConflictMarkerDraft(localText: string, remoteText: string): string {
  if (localText === remoteText) return localText;
  return [
    '<<<<<<< 本地设备 (Local)',
    localText,
    '=======',
    remoteText,
    '>>>>>>> GitHub 远程仓库 (Remote)',
  ].join('\n');
}
