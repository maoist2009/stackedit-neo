export interface AgentSearchCmd {
  type: 'search';
  idx: number;
  line: number;
  startLine: number;
  endLine: number;
  fileLabel?: string;
  query: string;
}

export interface AgentContextCmd {
  type: 'context';
  idx: number;
  line: number;
  startLine: number;
  endLine: number;
  fileLabel?: string;
  anchor: string;
  occurrence: string;
  radius: string;
}

export interface AgentReplaceCmd {
  type: 'replace';
  idx: number;
  line: number;
  startLine: number;
  endLine: number;
  fileLabel?: string;
  anchorStart?: boolean;
  anchorEnd?: boolean;
  find: string;
  replace: string;
}

export interface AgentSyntaxError {
  type: 'syntax';
  idx: number;
  line: number;
  error: string;
}

export type ParsedAgentBlock =
  | AgentSearchCmd
  | AgentContextCmd
  | AgentReplaceCmd
  | AgentSyntaxError;

export interface DiffSegment {
  kind: 'equal' | 'del' | 'add';
  text: string;
}

export interface AgentMismatchDiagnosis {
  reasons: string[];
  line: number;
  col: number;
  expectedSegments: DiffSegment[];
  actualSegments: DiffSegment[];
  /** Exact span from the original article that matched after normalization (for user review / one-click adopt). */
  actualExactSpan?: string;
  matchCount?: number;
  anchorStart?: boolean;
  anchorEnd?: boolean;
}

export interface AgentSearchHit {
  index: number;
  line: number;
  col: number;
  len: number;
  lineText: string;
}

export interface AgentSearchGroup {
  id: string;
  query: string;
  useRegex: boolean;
  truncated: boolean;
  hits: AgentSearchHit[];
  formattedText: string;
}

export interface AgentTodoItem {
  id: string;
  idx: number;
  status: 'warn' | 'err';
  message: string;
  detail?: string;
  find: string;
  replace: string;
  hitLine?: number;
  hitSnippet?: string;
  cmdLine?: number;
  startLine?: number;
  endLine?: number;
}

export interface AgentLogEntry {
  id: string;
  idx: number;
  kind: 'search' | 'context' | 'replace' | 'syntax';
  type: 'ok' | 'warn' | 'err' | 'info';
  tag: string;
  message: string;
  detail?: string;
  copyText?: string;
  diff?: { del: string; add: string };
  inlineDiff?: DiffSegment[];
  diagnosis?: AgentMismatchDiagnosis;
  rawFind?: string;
  rawReplace?: string;
  anchorStart?: boolean;
  anchorEnd?: boolean;
  anchorNote?: string;
  anchorWarn?: boolean;
  fileLabel?: string;
  skipped?: boolean;
  hitLine?: number;
  hitSnippet?: string;
  cmdLine?: number;
  startLine?: number;
  endLine?: number;
}

export interface AgentOutlineItem {
  level: number;
  text: string;
  line: number; // 0-indexed
  offset: number;
  charCount: number;
}

export interface AgentExecutionResult {
  article: string;
  changed: boolean;
  summary: {
    ok: number;
    warn: number;
    err: number;
    info: number;
    total: number;
  };
  logs: AgentLogEntry[];
  searchGroups: AgentSearchGroup[];
  todos: AgentTodoItem[];
  readContextTexts: string[];
  echoReport: string;
  /** Compact echo containing only errors, warnings, syntax issues, and read outputs (no ok blocks). */
  errorEchoReport: string;
}

export function normalizeNewlines(s: string): string {
  return String(s).replace(/\r\n?/g, '\n');
}

function lineOfIndex(text: string, index: number): number {
  const before = text.slice(0, Math.max(0, index));
  const m = before.match(/\n/g);
  return m ? m.length : 0;
}

function lineTextAt(text: string, index: number): { col: number; lineText: string } {
  const s = text.lastIndexOf('\n', Math.max(0, index) - 1) + 1;
  const e = text.indexOf('\n', Math.max(0, index));
  return {
    col: index - s + 1,
    lineText: text.slice(s, e < 0 ? text.length : e),
  };
}

export function parseAgentOutline(rawText: string): AgentOutlineItem[] {
  const text = normalizeNewlines(rawText);
  const lines = text.split('\n');
  const items: AgentOutlineItem[] = [];
  let inFence = false;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^\s+/, '');
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (m) {
        items.push({
          level: m[1].length,
          text: m[2].trim(),
          line: i,
          offset,
          charCount: 0,
        });
      }
    }
    offset += line.length + 1;
  }

  for (let k = 0; k < items.length; k++) {
    let end = text.length;
    for (let j = k + 1; j < items.length; j++) {
      if (items[j].level <= items[k].level) {
        end = items[j].offset;
        break;
      }
    }
    items[k].charCount = text.slice(items[k].offset, end).length;
  }

  return items;
}

export function formatOutlineMarkdown(rawText: string, detailed: boolean): string {
  const items = parseAgentOutline(rawText);
  return items
    .map((it) => {
      const indent = '  '.repeat(Math.max(0, it.level - 1));
      const hashes = '#'.repeat(it.level);
      return detailed
        ? `${indent}${hashes} ${it.text} [${it.charCount}字, 行${it.line + 1}]`
        : `${indent}${hashes} ${it.text}`;
    })
    .join('\n');
}

function pushDiffSegment(out: DiffSegment[], kind: DiffSegment['kind'], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    out.push({ kind, text });
  }
}

/**
 * Character-level diff with common prefix/suffix trimming and bounded LCS for the changed core.
 * Never silently hides differing characters.
 */
export function computeInlineDiff(expected: string, actual: string): DiffSegment[] {
  if (expected === actual) {
    return expected ? [{ kind: 'equal', text: expected }] : [];
  }
  const minLen = Math.min(expected.length, actual.length);
  let prefix = 0;
  while (prefix < minLen && expected.charCodeAt(prefix) === actual.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    expected.charCodeAt(expected.length - 1 - suffix) ===
      actual.charCodeAt(actual.length - 1 - suffix)
  ) {
    suffix++;
  }
  const midA = expected.slice(prefix, expected.length - suffix);
  const midB = actual.slice(prefix, actual.length - suffix);
  const out: DiffSegment[] = [];
  if (prefix > 0) pushDiffSegment(out, 'equal', expected.slice(0, prefix));

  if (midA.length === 0 || midB.length === 0) {
    if (midA) pushDiffSegment(out, 'del', midA);
    if (midB) pushDiffSegment(out, 'add', midB);
  } else if (midA.length <= 450 && midB.length <= 450 && midA.length * midB.length <= 90_000) {
    // Bounded DP LCS for crisp inline highlighting of **, quotes, typos, spaces
    const n = midA.length;
    const m = midB.length;
    const dp = new Uint16Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      const ca = midA.charCodeAt(i);
      for (let j = m - 1; j >= 0; j--) {
        if (ca === midB.charCodeAt(j)) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const d1 = dp[(i + 1) * stride + j];
          const d2 = dp[i * stride + (j + 1)];
          dp[i * stride + j] = d1 >= d2 ? d1 : d2;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA.charCodeAt(i) === midB.charCodeAt(j)) {
        pushDiffSegment(out, 'equal', midA[i]);
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        pushDiffSegment(out, 'del', midA[i]);
        i++;
      } else {
        pushDiffSegment(out, 'add', midB[j]);
        j++;
      }
    }
    if (i < n) pushDiffSegment(out, 'del', midA.slice(i));
    if (j < m) pushDiffSegment(out, 'add', midB.slice(j));
  } else {
    pushDiffSegment(out, 'del', midA);
    pushDiffSegment(out, 'add', midB);
  }

  if (suffix > 0) pushDiffSegment(out, 'equal', expected.slice(expected.length - suffix));
  return out;
}

/**
 * Truncates only long unchanged leading/trailing `equal` edges (and collapses huge unchanged middle
 * stretches), guaranteeing every differing character remains visible.
 */
export function focusDiffSegments(
  segments: DiffSegment[],
  edgeContext = 32,
  midContext = 24
): DiffSegment[] {
  const hasDiff = segments.some((s) => s.kind !== 'equal');
  if (!hasDiff) return segments;
  const out: DiffSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.kind !== 'equal') {
      out.push(seg);
      continue;
    }
    const isFirst = i === 0;
    const isLast = i === segments.length - 1;
    if (isFirst && seg.text.length > edgeContext + 4) {
      out.push({ kind: 'equal', text: '…' + seg.text.slice(-edgeContext) });
    } else if (isLast && seg.text.length > edgeContext + 4) {
      out.push({ kind: 'equal', text: seg.text.slice(0, edgeContext) + '…' });
    } else if (!isFirst && !isLast && seg.text.length > midContext * 2 + 12) {
      out.push({
        kind: 'equal',
        text: seg.text.slice(0, midContext) + ' … ' + seg.text.slice(-midContext),
      });
    } else {
      out.push(seg);
    }
  }
  return out;
}

function splitSegmentsBySide(
  segments: DiffSegment[],
  side: 'expected' | 'actual'
): DiffSegment[] {
  const targetKind = side === 'expected' ? 'del' : 'add';
  const out: DiffSegment[] = [];
  for (const s of segments) {
    if (s.kind === 'equal') {
      pushDiffSegment(out, 'equal', s.text);
    } else if (s.kind === targetKind) {
      pushDiffSegment(out, targetKind, s.text);
    }
  }
  return out;
}

function stripWithMap(
  input: string,
  mode: 'bold' | 'emphasis' | 'ws' | 'punct_ws'
): { text: string; map: number[] } {
  const chars: string[] = [];
  const map: number[] = [];
  let i = 0;
  let prevSpace = false;

  const normalizePunct = (ch: string): string => {
    switch (ch) {
      case '“':
      case '”':
      case '「':
      case '」':
        return '"';
      case '‘':
      case '’':
        return "'";
      case '，':
        return ',';
      case '。':
        return '.';
      case '：':
        return ':';
      case '；':
        return ';';
      case '！':
        return '!';
      case '？':
        return '?';
      case '（':
        return '(';
      case '）':
        return ')';
      case '【':
        return '[';
      case '】':
        return ']';
      case '\u3000':
      case '\u00a0':
        return ' ';
      default:
        return ch;
    }
  };

  while (i < input.length) {
    if (mode === 'bold' || mode === 'emphasis' || mode === 'punct_ws') {
      if ((input[i] === '*' && input[i + 1] === '*') || (input[i] === '_' && input[i + 1] === '_')) {
        i += 2;
        continue;
      }
    }
    if (mode === 'emphasis' || mode === 'punct_ws') {
      if (input[i] === '*') {
        i += 1;
        continue;
      }
    }
    const ch = mode === 'punct_ws' ? normalizePunct(input[i]) : input[i];
    if (mode === 'ws' || mode === 'punct_ws') {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        if (!prevSpace) {
          chars.push(' ');
          map.push(i);
          prevSpace = true;
        }
        i += 1;
        continue;
      }
      prevSpace = false;
    }
    chars.push(ch);
    map.push(i);
    i += 1;
  }
  return { text: chars.join(''), map };
}

function expandAroundEmphasis(haystack: string, start: number, end: number, needle: string): [number, number] {
  let s = start;
  let e = end;
  const expandPair = (marker: string) => {
    const len = marker.length;
    if (
      !needle.startsWith(marker) &&
      !needle.endsWith(marker) &&
      s - len >= 0 &&
      e + len <= haystack.length &&
      haystack.slice(s - len, s) === marker &&
      haystack.slice(e, e + len) === marker
    ) {
      s -= len;
      e += len;
    }
  };
  expandPair('**');
  expandPair('__');
  expandPair('*');
  return [s, e];
}

function classifyDiffReasons(expected: string, actual: string): string[] {
  const reasons: string[] = [];
  if (expected === actual) return reasons;

  const expNoBold = stripWithMap(expected, 'bold').text;
  const actNoBold = stripWithMap(actual, 'bold').text;
  if (expNoBold === actNoBold) {
    reasons.push('加粗号（** / __）不一致');
    return reasons;
  }
  if (expNoBold.length !== expected.length || actNoBold.length !== actual.length) {
    const expBoldCount = (expected.match(/\*\*|__/g) || []).length;
    const actBoldCount = (actual.match(/\*\*|__/g) || []).length;
    if (expBoldCount !== actBoldCount) {
      reasons.push(`加粗号数量不同（指令 ${expBoldCount} 个 vs 原文 ${actBoldCount} 个）`);
    }
  }

  const expNoEmp = stripWithMap(expected, 'emphasis').text;
  const actNoEmp = stripWithMap(actual, 'emphasis').text;
  if (expNoEmp === actNoEmp) {
    reasons.push('强调标记（* / ** / __）不一致');
    return reasons;
  }

  if (stripWithMap(expected, 'ws').text === stripWithMap(actual, 'ws').text) {
    reasons.push('空格或换行不一致');
    return reasons;
  }

  if (stripWithMap(expected, 'punct_ws').text === stripWithMap(actual, 'punct_ws').text) {
    reasons.push('标点、引号或强调/空白存在差异');
    return reasons;
  }

  const expLines = expected.split('\n').length;
  const actLines = actual.split('\n').length;
  if (expLines !== actLines) {
    reasons.push(`换行数不同（指令 ${expLines} 行 vs 原文 ${actLines} 行）`);
  }
  if (reasons.length === 0) {
    reasons.push('文字或符号与原文存在差异');
  }
  return reasons;
}

function diagnoseMismatch(
  article: string,
  cmdFind: string,
  anchorStart?: boolean,
  anchorEnd?: boolean
): AgentMismatchDiagnosis | null {
  if (!cmdFind || !article) return null;

  // 1) Boundary mismatch: exact text exists, just not at SOF/EOF
  const exactAnyIdx = article.indexOf(cmdFind);
  if (exactAnyIdx >= 0) {
    const ln = lineOfIndex(article, exactAnyIdx) + 1;
    const { col } = lineTextAt(article, exactAnyIdx);
    const reasons: string[] = [];
    if (anchorStart && exactAnyIdx !== 0) {
      reasons.push(`原文虽包含该文本（第 ${ln} 行），但不在文件开头（<<<SOF>>>）`);
    }
    if (anchorEnd && exactAnyIdx + cmdFind.length !== article.length) {
      reasons.push(`原文虽包含该文本（第 ${ln} 行），但不在文件末尾（<<<EOF>>>）`);
    }
    const segs = focusDiffSegments([{ kind: 'equal', text: cmdFind }]);
    return {
      reasons,
      line: ln,
      col,
      expectedSegments: segs,
      actualSegments: segs,
      actualExactSpan: cmdFind,
      anchorStart,
      anchorEnd,
    };
  }

  // 2) Normalized exact search (bold -> emphasis -> ws -> punct_ws)
  const modes: Array<{ mode: 'bold' | 'emphasis' | 'ws' | 'punct_ws'; label: string }> = [
    { mode: 'bold', label: '加粗号（** / __）不一致' },
    { mode: 'emphasis', label: '强调标记（* / ** / __）不一致' },
    { mode: 'ws', label: '空格或换行不一致' },
    { mode: 'punct_ws', label: '标点、引号、强调标记或空白不一致' },
  ];

  for (const m of modes) {
    const nNeedle = stripWithMap(cmdFind, m.mode).text;
    if (nNeedle.length < 2) continue;
    const aStripped = stripWithMap(article, m.mode);
    const hit = aStripped.text.indexOf(nNeedle);
    if (hit < 0) continue;

    // Count normalized occurrences for user awareness
    let count = 0;
    let p = 0;
    while ((p = aStripped.text.indexOf(nNeedle, p)) !== -1) {
      count++;
      p += Math.max(1, nNeedle.length);
      if (count > 20) break;
    }

    const rawStart = aStripped.map[hit];
    const lastIdx = hit + nNeedle.length - 1;
    const rawEnd = aStripped.map[lastIdx] + 1;
    const [expStart, expEnd] =
      m.mode === 'bold' || m.mode === 'emphasis' || m.mode === 'punct_ws'
        ? expandAroundEmphasis(article, rawStart, rawEnd, cmdFind)
        : [rawStart, rawEnd];
    const actualSpan = article.slice(expStart, expEnd);
    const ln = lineOfIndex(article, expStart) + 1;
    const { col } = lineTextAt(article, expStart);
    const rawDiff = computeInlineDiff(cmdFind, actualSpan);
    const focused = focusDiffSegments(rawDiff, 36, 24);
    const reasons = classifyDiffReasons(cmdFind, actualSpan);
    if (reasons.length === 0) reasons.push(m.label);

    return {
      reasons,
      line: ln,
      col,
      expectedSegments: splitSegmentsBySide(focused, 'expected'),
      actualSegments: splitSegmentsBySide(focused, 'actual'),
      actualExactSpan: actualSpan,
      matchCount: count,
      anchorStart,
      anchorEnd,
    };
  }

  // 3) Fallback closest substring (down to 4 chars for short phrases), centered on actual diff!
  const closest = findClosest(article, cmdFind);
  if (!closest) return null;

  const estStart = Math.max(0, closest.index);
  const estEnd = Math.min(article.length, Math.max(estStart, closest.index + cmdFind.length));
  // Pad slightly if the candidate is a bit longer/shorter than FIND
  const candStart = Math.max(0, estStart - 16);
  const candEnd = Math.min(article.length, estEnd + 16);
  const candidateSlice = article.slice(candStart, candEnd);

  // Align strictly around the matched core when possible
  const coreStart = Math.max(0, estStart);
  const coreEnd = Math.min(article.length, Math.max(coreStart, estEnd));
  const bestActual =
    Math.abs(candidateSlice.length - cmdFind.length) <= 32
      ? article.slice(coreStart, coreEnd)
      : candidateSlice;
  const ln = lineOfIndex(article, coreStart) + 1;
  const { col } = lineTextAt(article, coreStart);
  const rawDiff = computeInlineDiff(cmdFind, bestActual);
  const focused = focusDiffSegments(rawDiff, 36, 24);
  const reasons = classifyDiffReasons(cmdFind, bestActual);

  return {
    reasons,
    line: ln,
    col,
    expectedSegments: splitSegmentsBySide(focused, 'expected'),
    actualSegments: splitSegmentsBySide(focused, 'actual'),
    anchorStart,
    anchorEnd,
  };
}

function findClosest(
  haystack: string,
  needle: string
): { index: number; length: number; pos: 'prefix' | 'suffix' | 'middle' } | null {
  if (!needle || !haystack) return null;
  const maxLen = Math.min(needle.length, 100);
  for (let len = Math.min(60, maxLen); len >= 4; len -= len > 12 ? 5 : 2) {
    const p = needle.slice(0, len);
    const i1 = haystack.indexOf(p);
    if (i1 >= 0) return { index: i1, length: len, pos: 'prefix' };
    const s = needle.slice(-len);
    const i2 = haystack.indexOf(s);
    if (i2 >= 0) return { index: i2 - (needle.length - len), length: len, pos: 'suffix' };
  }
  for (let len2 = Math.min(60, maxLen); len2 >= 6; len2 -= len2 > 14 ? 5 : 2) {
    const step = Math.max(2, Math.floor(len2 / 3));
    for (let s2 = 2; s2 + len2 <= needle.length; s2 += step) {
      const mid = needle.slice(s2, s2 + len2);
      const idx = haystack.indexOf(mid);
      if (idx >= 0) return { index: idx - s2, length: len2, pos: 'middle' };
    }
  }
  return null;
}

function formatDiffSummaryLine(segs: DiffSegment[]): string {
  return segs
    .map((s) => {
      if (s.kind === 'del') return `[-${s.text}-]`;
      if (s.kind === 'add') return `[+${s.text}+]`;
      return s.text;
    })
    .join('')
    .replace(/\n/g, '↵');
}

function analyzeBoundaryAnchors(
  cmd: AgentReplaceCmd,
  article: string,
  matchIdx: number
): { note?: string; warn?: boolean } {
  const atSof = matchIdx === 0;
  const atEof = matchIdx + cmd.find.length === article.length;

  // Compute unchanged leading & trailing context inside FIND relative to REPLACE
  const minLen = Math.min(cmd.find.length, cmd.replace.length);
  let prefix = 0;
  while (prefix < minLen && cmd.find.charCodeAt(prefix) === cmd.replace.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    cmd.find.charCodeAt(cmd.find.length - 1 - suffix) ===
      cmd.replace.charCodeAt(cmd.replace.length - 1 - suffix)
  ) {
    suffix++;
  }

  const tags: string[] = [];
  if (cmd.anchorStart) tags.push('已锚定开头(SOF)');
  if (cmd.anchorEnd) tags.push('已锚定结尾(EOF)');

  if (cmd.find === cmd.replace) {
    return tags.length > 0 ? { note: tags.join(' · ') } : {};
  }

  const missingLeft = !atSof && !cmd.anchorStart && prefix === 0;
  const missingRight = !atEof && !cmd.anchorEnd && suffix === 0;

  if (missingLeft && missingRight) {
    return {
      note: [...tags, '无前后不变锚点（易误匹配/重复替换）'].join(' · '),
      warn: true,
    };
  }
  if (missingLeft) {
    return {
      note: [...tags, '缺上文锚点（建议前侧也带原文）'].join(' · '),
      warn: true,
    };
  }
  if (missingRight) {
    return {
      note: [...tags, '缺下文锚点（仅尾部带上下文易重复命中）'].join(' · '),
      warn: true,
    };
  }
  if (tags.length > 0) {
    return { note: tags.join(' · ') };
  }
  return {};
}

function findAnchoredMatches(
  article: string,
  find: string,
  anchorStart?: boolean,
  anchorEnd?: boolean
): number[] {
  if (!find) return [];
  if (anchorStart && anchorEnd) {
    return article === find ? [0] : [];
  }
  if (anchorStart) {
    return article.startsWith(find) ? [0] : [];
  }
  if (anchorEnd) {
    return article.endsWith(find) ? [article.length - find.length] : [];
  }
  const positions: number[] = [];
  let p = 0;
  let ix = -1;
  while ((ix = article.indexOf(find, p)) !== -1) {
    positions.push(ix);
    p = ix + Math.max(1, find.length);
    if (positions.length > 100) break;
  }
  return positions;
}

function extractBoundaryMarkers(rawFindLines: string[]): {
  find: string;
  anchorStart: boolean;
  anchorEnd: boolean;
} {
  let lines = rawFindLines;
  let anchorStart = false;
  let anchorEnd = false;
  if (lines.length > 0 && lines[0].trim() === '<<<SOF>>>') {
    anchorStart = true;
    lines = lines.slice(1);
  }
  if (lines.length > 0 && lines[lines.length - 1].trim() === '<<<EOF>>>') {
    anchorEnd = true;
    lines = lines.slice(0, -1);
  }
  return { find: lines.join('\n'), anchorStart, anchorEnd };
}

/**
 * Surgically replace one <<<FIND>>>...<<<END>>> block inside rawCommands using its 1-indexed lines.
 */
export function replaceCommandBlockLines(
  rawCommands: string,
  startLine: number,
  endLine: number,
  nextFind: string,
  nextReplace: string,
  anchorStart?: boolean,
  anchorEnd?: boolean
): string {
  const lines = normalizeNewlines(rawCommands).split('\n');
  const sIdx = Math.max(0, startLine - 1);
  const eIdx = Math.min(lines.length - 1, endLine - 1);
  if (sIdx > eIdx) return rawCommands;

  const block: string[] = ['<<<FIND>>>'];
  if (anchorStart) block.push('<<<SOF>>>');
  block.push(normalizeNewlines(nextFind));
  if (anchorEnd) block.push('<<<EOF>>>');
  block.push('<<<REPLACE>>>');
  block.push(normalizeNewlines(nextReplace));
  block.push('<<<END>>>');

  return [...lines.slice(0, sIdx), ...block, ...lines.slice(eIdx + 1)].join('\n');
}

/**
 * Surgically remove one command block inside rawCommands using its 1-indexed line range.
 */
export function removeCommandBlockLines(
  rawCommands: string,
  startLine: number,
  endLine: number
): string {
  const lines = normalizeNewlines(rawCommands).split('\n');
  let sIdx = Math.max(0, startLine - 1);
  let eIdx = Math.min(lines.length, endLine);
  // Collapse one adjacent blank separator line cleanly
  if (eIdx < lines.length && lines[eIdx].trim() === '') {
    eIdx++;
  } else if (sIdx > 0 && lines[sIdx - 1].trim() === '') {
    sIdx--;
  }
  return [...lines.slice(0, sIdx), ...lines.slice(eIdx)].join('\n');
}

export function parseAgentCommands(raw: string): ParsedAgentBlock[] {
  const lines = normalizeNewlines(raw).split('\n');
  const out: ParsedAgentBlock[] = [];
  let idxCounter = 0;

  type CurState =
    | { type: 'search'; line: number; fileLabel?: string; query: string }
    | {
        type: 'context';
        line: number;
        fileLabel?: string;
        anchor: string;
        occurrence: string;
        radius: string;
      }
    | {
        type: 'replace';
        line: number;
        fileLabel?: string;
        find: string | null;
        anchorStart?: boolean;
        anchorEnd?: boolean;
        replace: string;
      }
    | null;

  let cur: CurState = null;
  let section: 'query' | 'anchor' | 'occurrence' | 'radius' | 'find' | 'replace' | null = null;
  let buf: string[] = [];
  let startLine = 0;
  let currentFileLabel: string | undefined;

  const pushError = (msg: string, line: number) => {
    out.push({ type: 'syntax', idx: ++idxCounter, line, error: msg });
  };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!section) {
      const fileMatch = t.match(/^<<<FILE:\s*(.+?)\s*>>>$/i);
      if (fileMatch) {
        currentFileLabel = fileMatch[1].trim() || undefined;
        continue;
      }
    }
    if (t === '<<<SEARCH>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = { type: 'search', line: i + 1, fileLabel: currentFileLabel, query: '' };
      section = 'query';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<CONTEXT>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = {
        type: 'context',
        line: i + 1,
        fileLabel: currentFileLabel,
        anchor: '',
        occurrence: '1',
        radius: '200',
      };
      section = 'anchor';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<FIND>>>') {
      if (section) pushError(`上一个指令块未闭合（缺少 END，起始于第 ${startLine} 行）`, startLine);
      cur = {
        type: 'replace',
        line: i + 1,
        fileLabel: currentFileLabel,
        find: null,
        replace: '',
      };
      section = 'find';
      buf = [];
      startLine = i + 1;
    } else if (t === '<<<REPLACE>>>') {
      if (!cur || cur.type !== 'replace' || section !== 'find') {
        pushError('未预期的 <<<REPLACE>>>（缺少 <<<FIND>>>）', i + 1);
        cur = null;
        section = null;
        buf = [];
      } else {
        const extracted = extractBoundaryMarkers(buf);
        cur.find = extracted.find;
        cur.anchorStart = extracted.anchorStart;
        cur.anchorEnd = extracted.anchorEnd;
        buf = [];
        section = 'replace';
      }
    } else if (t === '<<<OCCURRENCE>>>') {
      if (!cur || cur.type !== 'context' || section !== 'anchor') {
        pushError('未预期的 <<<OCCURRENCE>>>（缺少 <<<CONTEXT>>>）', i + 1);
      } else {
        cur.anchor = buf.join('\n');
        buf = [];
        section = 'occurrence';
      }
    } else if (t === '<<<RADIUS>>>') {
      if (!cur || cur.type !== 'context' || (section !== 'anchor' && section !== 'occurrence')) {
        pushError('未预期的 <<<RADIUS>>>（缺少 <<<CONTEXT>>>）', i + 1);
      } else {
        if (section === 'anchor') cur.anchor = buf.join('\n');
        else cur.occurrence = buf.join('\n').trim();
        buf = [];
        section = 'radius';
      }
    } else if (t === '<<<END>>>') {
      if (!section || !cur) {
        pushError('未预期的 <<<END>>>', i + 1);
        continue;
      }
      const endLine = i + 1;
      if (cur.type === 'replace') {
        if (section === 'find' || cur.find === null) {
          pushError(`<<<FIND>>> 块缺少 <<<REPLACE>>>（第 ${startLine} 行）`, i + 1);
        } else {
          out.push({
            type: 'replace',
            idx: ++idxCounter,
            line: cur.line,
            startLine: cur.line,
            endLine,
            fileLabel: cur.fileLabel,
            anchorStart: cur.anchorStart || undefined,
            anchorEnd: cur.anchorEnd || undefined,
            find: cur.find,
            replace: buf.join('\n'),
          });
        }
      } else if (cur.type === 'search') {
        out.push({
          type: 'search',
          idx: ++idxCounter,
          line: cur.line,
          startLine: cur.line,
          endLine,
          fileLabel: cur.fileLabel,
          query: buf.join('\n'),
        });
      } else {
        if (section === 'anchor') cur.anchor = buf.join('\n');
        else if (section === 'occurrence') cur.occurrence = buf.join('\n').trim();
        else if (section === 'radius') cur.radius = buf.join('\n').trim();
        out.push({
          type: 'context',
          idx: ++idxCounter,
          line: cur.line,
          startLine: cur.line,
          endLine,
          fileLabel: cur.fileLabel,
          anchor: cur.anchor,
          occurrence: cur.occurrence,
          radius: cur.radius,
        });
      }
      cur = null;
      section = null;
      buf = [];
    } else if (section) {
      buf.push(lines[i]);
    }
  }

  if (section) {
    pushError(`指令块未闭合（缺少 <<<END>>>，起始于第 ${startLine} 行）`, startLine);
  }
  return out;
}

export function runQuickSearch(
  rawArticle: string,
  query: string,
  useRegex: boolean
): { group?: AgentSearchGroup; error?: string } {
  const article = normalizeNewlines(rawArticle);
  const q = query.trim();
  if (!q) return { error: 'SEARCH 内容为空' };

  const hits: AgentSearchHit[] = [];
  let truncated = false;
  const MAX_HITS = 500;

  if (useRegex) {
    try {
      const re = new RegExp(q, 'gm');
      let m: RegExpExecArray | null;
      while ((m = re.exec(article)) !== null) {
        const { col, lineText } = lineTextAt(article, m.index);
        hits.push({
          index: m.index,
          line: lineOfIndex(article, m.index) + 1,
          col,
          len: m[0].length,
          lineText,
        });
        if (m[0].length === 0) {
          re.lastIndex++;
          if (re.lastIndex > article.length) break;
        }
        if (hits.length >= MAX_HITS) {
          truncated = true;
          break;
        }
      }
    } catch (e) {
      return { error: `正则表达式无效：${e instanceof Error ? e.message : String(e)}` };
    }
  } else {
    let p = 0;
    let ix = -1;
    while ((ix = article.indexOf(q, p)) !== -1) {
      const { col, lineText } = lineTextAt(article, ix);
      hits.push({
        index: ix,
        line: lineOfIndex(article, ix) + 1,
        col,
        len: q.length,
        lineText,
      });
      p = ix + Math.max(1, q.length);
      if (hits.length >= MAX_HITS) {
        truncated = true;
        break;
      }
    }
  }

  const linesOut = [
    `[SEARCH] "${q}" — 共 ${hits.length} 处${useRegex ? '（正则）' : ''}${truncated ? '（已截断）' : ''}`,
    '',
  ];
  hits.forEach((h, i) => {
    linesOut.push(`${i + 1}. 行 ${h.line} · 偏移 ${h.index}`);
    linesOut.push(`   ${h.lineText.slice(0, 400)}`);
    linesOut.push('');
  });

  return {
    group: {
      id: `srch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      query: q,
      useRegex,
      truncated,
      hits,
      formattedText: linesOut.join('\n'),
    },
  };
}

function clipText(s: string, max: number): string {
  const clean = s.trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max) + '…';
}

export function buildFixRequestPrompt(params: {
  find: string;
  replace?: string;
  diagnostic: string;
  readContextTexts?: string[];
  idx?: number;
}): string {
  const head = params.idx ? `#${params.idx} 替换失败，请仅修正这一块：` : '替换失败，请修正：';
  const lines = [head, `诊断：${clipText(params.diagnostic || '未找到精确匹配', 420)}`];
  if (params.find) {
    lines.push('原 FIND：', '```', clipText(params.find, 320), '```');
  }
  if (params.replace !== undefined && params.replace.length > 0 && params.replace.length <= 240) {
    lines.push('原 REPLACE：', '```', params.replace, '```');
  }
  if (params.readContextTexts && params.readContextTexts.length > 0) {
    lines.push('参考上下文：', clipText(params.readContextTexts.join('\n'), 500));
  }
  return lines.join('\n');
}

export function executeAgentCommands(
  rawArticle: string,
  rawCommands: string,
  options: { preview: boolean; useRegex: boolean; skipStartLines?: Set<number> }
): AgentExecutionResult {
  const parsed = parseAgentCommands(rawCommands);
  let article = normalizeNewlines(rawArticle);
  const originalArticle = article;
  const logs: AgentLogEntry[] = [];
  const searchGroups: AgentSearchGroup[] = [];
  const todos: AgentTodoItem[] = [];
  const readContextTexts: string[] = [];
  const echoSections: string[] = [];
  const errorEchoLines: string[] = [];

  let ok = 0;
  let warn = 0;
  let err = 0;
  let info = 0;

  if (parsed.length === 0) {
    return {
      article: originalArticle,
      changed: false,
      summary: { ok: 0, warn: 0, err: 0, info: 0, total: 0 },
      logs: [
        {
          id: 'empty',
          idx: 0,
          kind: 'syntax',
          type: 'warn',
          tag: '提示',
          message:
            '未解析到指令块（需以 <<<FIND>>> / <<<SEARCH>>> / <<<CONTEXT>>> 开头并以 <<<END>>> 结束）',
        },
      ],
      searchGroups: [],
      todos: [],
      readContextTexts: [],
      echoReport: '',
      errorEchoReport: '',
    };
  }

  const reads: Array<AgentSearchCmd | AgentContextCmd> = [];
  const writes: AgentReplaceCmd[] = [];

  for (const item of parsed) {
    if (item.type === 'syntax') {
      err++;
      const msg = `${item.error}`;
      logs.push({
        id: `syn-${item.idx}`,
        idx: item.idx,
        kind: 'syntax',
        type: 'err',
        tag: `#${item.idx}`,
        message: `${msg}（指令行 ${item.line}）`,
        copyText: `#${item.idx} 语法错误(指令行${item.line}): ${msg}`,
        cmdLine: item.line,
      });
      echoSections.push(`#${item.idx} 语法错误(指令行${item.line}): ${msg}`);
      errorEchoLines.push(`#${item.idx} 语法错误(指令行${item.line}): ${msg}`);
    } else if (item.type === 'search' || item.type === 'context') {
      reads.push(item);
    } else {
      writes.push(item);
    }
  }

  // Execute read commands first
  for (const rc of reads) {
    if (rc.type === 'search') {
      const sr = runQuickSearch(article, rc.query, options.useRegex);
      if (sr.error || !sr.group) {
        err++;
        const msg = sr.error || 'SEARCH 执行失败';
        const compactErr = `#${rc.idx} SEARCH失败("${clipText(rc.query, 24)}"): ${msg}`;
        logs.push({
          id: `s-${rc.idx}`,
          idx: rc.idx,
          kind: 'search',
          type: 'err',
          tag: `#${rc.idx}`,
          message: msg,
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      info++;
      searchGroups.push(sr.group);
      const compactHits = sr.group.hits
        .slice(0, 20)
        .map((h) => `L${h.line}: ${clipText(h.lineText, 80)}`)
        .join('\n');
      const compactSearch =
        `#${rc.idx} SEARCH("${clipText(sr.group.query, 24)}") 命中${sr.group.hits.length}处` +
        (sr.group.hits.length > 0 ? `\n${compactHits}` : '') +
        (sr.group.hits.length > 20 ? `\n…(另${sr.group.hits.length - 20}处)` : '');
      readContextTexts.push(compactSearch);
      const firstHit = sr.group.hits[0];
      logs.push({
        id: `s-${rc.idx}`,
        idx: rc.idx,
        kind: 'search',
        type: 'info',
        tag: `#${rc.idx} 检索`,
        message: `"${clipText(sr.group.query, 28)}" 命中 ${sr.group.hits.length} 处${
          sr.group.truncated ? '（前500处）' : ''
        }`,
        detail: sr.group.formattedText,
        copyText: compactSearch,
        hitLine: firstHit?.line,
        hitSnippet: firstHit?.lineText.slice(0, 60),
        cmdLine: rc.line,
      });
      echoSections.push(compactSearch);
      errorEchoLines.push(compactSearch);
    } else {
      const anchor = rc.anchor.trim();
      if (!anchor) {
        err++;
        const compactErr = `#${rc.idx} CONTEXT失败: 锚点为空`;
        logs.push({
          id: `c-${rc.idx}`,
          idx: rc.idx,
          kind: 'context',
          type: 'err',
          tag: `#${rc.idx}`,
          message: 'CONTEXT 锚点为空',
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      let radius = parseInt(rc.radius, 10);
      if (isNaN(radius) || radius <= 0) radius = 200;
      radius = Math.min(radius, 2000);
      const occ = (rc.occurrence || '1').trim().toLowerCase() || '1';

      const positions: Array<{ index: number; len: number }> = [];
      if (/^@line\s*:\s*\d+$/i.test(anchor)) {
        const ln = parseInt(anchor.replace(/^@line\s*:\s*/i, ''), 10);
        const ls = article.split('\n');
        let off = 0;
        for (let i = 0; i < Math.min(Math.max(0, ln - 1), ls.length); i++) {
          off += ls[i].length + 1;
        }
        positions.push({ index: off, len: 0 });
      } else {
        let p = 0;
        let ix = -1;
        let guard = 0;
        while ((ix = article.indexOf(anchor, p)) !== -1) {
          positions.push({ index: ix, len: anchor.length });
          p = ix + Math.max(1, anchor.length);
          if (++guard > 500) break;
        }
      }

      if (positions.length === 0) {
        err++;
        const compactErr = `#${rc.idx} CONTEXT失败: 未找到"${clipText(anchor, 36)}"`;
        logs.push({
          id: `c-${rc.idx}`,
          idx: rc.idx,
          kind: 'context',
          type: 'err',
          tag: `#${rc.idx}`,
          message: `未找到锚点「${clipText(anchor, 36)}」`,
          copyText: compactErr,
          cmdLine: rc.line,
        });
        echoSections.push(compactErr);
        errorEchoLines.push(compactErr);
        continue;
      }

      let pick: Array<{ index: number; len: number }>;
      if (occ === 'all') {
        pick = positions;
      } else {
        let n = parseInt(occ, 10);
        if (isNaN(n) || n < 1) n = 1;
        if (n > positions.length) {
          err++;
          const compactErr = `#${rc.idx} CONTEXT失败: 第${n}处不存在(共${positions.length}处)`;
          logs.push({
            id: `c-${rc.idx}`,
            idx: rc.idx,
            kind: 'context',
            type: 'err',
            tag: `#${rc.idx}`,
            message: `第 ${n} 处不存在（共 ${positions.length} 处）`,
            copyText: compactErr,
            cmdLine: rc.line,
          });
          echoSections.push(compactErr);
          errorEchoLines.push(compactErr);
          continue;
        }
        pick = [positions[n - 1]];
      }

      const outLines = [
        `#${rc.idx} CONTEXT(${clipText(anchor, 28)}) ${pick.length}/${positions.length}段:`,
      ];
      pick.forEach((pp) => {
        const s = Math.max(0, pp.index - radius);
        const e = Math.min(article.length, pp.index + pp.len + radius);
        const ln = lineOfIndex(article, pp.index) + 1;
        outLines.push(`[L${ln}]\n${article.slice(s, e)}`);
      });
      const detailText = outLines.join('\n');
      info++;
      readContextTexts.push(detailText);
      const firstLine = lineOfIndex(article, pick[0].index) + 1;
      const firstSnippet = article
        .slice(Math.max(0, pick[0].index - 12), Math.min(article.length, pick[0].index + Math.max(40, pick[0].len + 20)))
        .trim();
      logs.push({
        id: `c-${rc.idx}`,
        idx: rc.idx,
        kind: 'context',
        type: 'info',
        tag: `#${rc.idx} 上下文`,
        message: `「${clipText(anchor, 28)}」取到 ${pick.length} 段`,
        detail: detailText,
        copyText: detailText,
        hitLine: firstLine,
        hitSnippet: firstSnippet,
        cmdLine: rc.line,
      });
      echoSections.push(detailText);
      errorEchoLines.push(detailText);
    }
  }

  // Execute write commands sequentially
  for (const cmd of writes) {
    const tag = `#${cmd.idx}`;
    if (options.skipStartLines?.has(cmd.startLine)) {
      info++;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'info',
        tag,
        message: '已手动跳过此项',
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        anchorStart: cmd.anchorStart,
        anchorEnd: cmd.anchorEnd,
        fileLabel: cmd.fileLabel,
        skipped: true,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      echoSections.push(`${tag} 已跳过`);
      continue;
    }

    if (!cmd.find) {
      err++;
      const msg = '查找文本为空';
      const compactErr = `${tag} 失败(指令行${cmd.line}): ${msg}`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'err',
        tag,
        message: msg,
        copyText: compactErr,
        rawFind: '',
        rawReplace: cmd.replace,
        anchorStart: cmd.anchorStart,
        anchorEnd: cmd.anchorEnd,
        fileLabel: cmd.fileLabel,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'err',
        message: msg,
        find: '',
        replace: cmd.replace,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      echoSections.push(compactErr);
      errorEchoLines.push(compactErr);
      continue;
    }

    const matchPositions = findAnchoredMatches(article, cmd.find, cmd.anchorStart, cmd.anchorEnd);
    if (matchPositions.length === 0) {
      err++;
      const diagnosis = diagnoseMismatch(article, cmd.find, cmd.anchorStart, cmd.anchorEnd);
      const closestLine = diagnosis?.line;
      const closestAnchor = diagnosis?.actualExactSpan
        ? diagnosis.actualExactSpan.slice(0, 80).trim()
        : undefined;
      const reasonText = diagnosis?.reasons.length ? diagnosis.reasons.join('；') : '';
      const diffLineExp = diagnosis ? formatDiffSummaryLine(diagnosis.expectedSegments) : '';
      const diffLineAct = diagnosis ? formatDiffSummaryLine(diagnosis.actualSegments) : '';

      let detail = `查找文本（${cmd.find.length} 字）：\n${cmd.find}`;
      if (diagnosis) {
        detail += `\n\n差异原因：${reasonText}`;
        detail += `\n疑似原文位置：第 ${diagnosis.line} 行第 ${diagnosis.col} 列`;
        detail += `\n指令差异：${diffLineExp}`;
        detail += `\n原文差异：${diffLineAct}`;
      } else {
        detail += '\n\n未找到相似片段。';
      }

      const compactErr = diagnosis
        ? `${tag} 失败(未精确匹配 · ${reasonText}) · 原文L${diagnosis.line}:${diagnosis.col}\n指令差异: ${diffLineExp}\n原文差异: ${diffLineAct}`
        : `${tag} 失败(未精确匹配·无相似片段)\nFIND: ${clipText(cmd.find, 200)}`;

      const msg = diagnosis
        ? `未匹配（L${diagnosis.line}）· ${reasonText}`
        : '未找到精确匹配（无相似片段）';

      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'err',
        tag,
        message: msg,
        detail,
        copyText: compactErr,
        diagnosis: diagnosis || undefined,
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        anchorStart: cmd.anchorStart,
        anchorEnd: cmd.anchorEnd,
        fileLabel: cmd.fileLabel,
        hitLine: closestLine,
        hitSnippet: closestAnchor,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'err',
        message: msg,
        detail: compactErr,
        find: cmd.find,
        replace: cmd.replace,
        hitLine: closestLine,
        hitSnippet: closestAnchor,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      echoSections.push(compactErr);
      errorEchoLines.push(compactErr);
      continue;
    }

    const idx = matchPositions[0];
    const count = matchPositions.length;
    const hitLine = lineOfIndex(article, idx) + 1;
    const hitSnippet = clipText(cmd.find, 64);
    const anchorCheck = analyzeBoundaryAnchors(cmd, article, idx);
    const inlineDiff = focusDiffSegments(computeInlineDiff(cmd.find, cmd.replace), 28, 18);

    if (options.preview) {
      if (count > 1) {
        warn++;
        const msg = `命中 ${count} 处（仅替换第 1 处 · 行 ${hitLine}）`;
        const compactWarn = `${tag} 警告(命中${count}处, 首处L${hitLine}, 需同时扩大上文与下文锚点唯一化)\nFIND: ${clipText(cmd.find, 160)}`;
        logs.push({
          id: `w-${cmd.idx}`,
          idx: cmd.idx,
          kind: 'replace',
          type: 'warn',
          tag,
          message: msg,
          detail: cmd.find,
          copyText: compactWarn,
          inlineDiff,
          rawFind: cmd.find,
          rawReplace: cmd.replace,
          anchorStart: cmd.anchorStart,
          anchorEnd: cmd.anchorEnd,
          anchorNote: anchorCheck.note,
          anchorWarn: anchorCheck.warn,
          fileLabel: cmd.fileLabel,
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
          startLine: cmd.startLine,
          endLine: cmd.endLine,
        });
        todos.push({
          id: `td-${cmd.idx}`,
          idx: cmd.idx,
          status: 'warn',
          message: msg,
          detail: compactWarn,
          find: cmd.find,
          replace: cmd.replace,
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
          startLine: cmd.startLine,
          endLine: cmd.endLine,
        });
        echoSections.push(compactWarn);
        errorEchoLines.push(compactWarn);
      } else {
        ok++;
        const msg = `唯一匹配（行 ${hitLine}）`;
        logs.push({
          id: `w-${cmd.idx}`,
          idx: cmd.idx,
          kind: 'replace',
          type: 'ok',
          tag,
          message: msg,
          inlineDiff,
          rawFind: cmd.find,
          rawReplace: cmd.replace,
          anchorStart: cmd.anchorStart,
          anchorEnd: cmd.anchorEnd,
          anchorNote: anchorCheck.note,
          anchorWarn: anchorCheck.warn,
          fileLabel: cmd.fileLabel,
          hitLine,
          hitSnippet,
          cmdLine: cmd.line,
          startLine: cmd.startLine,
          endLine: cmd.endLine,
        });
        echoSections.push(`${tag} 通过(L${hitLine})`);
      }
      continue;
    }

    article = article.slice(0, idx) + cmd.replace + article.slice(idx + cmd.find.length);
    const afterSnippet = clipText(cmd.replace || cmd.find, 64);
    if (count > 1) {
      warn++;
      const msg = `命中 ${count} 处，已替换第 1 处（行 ${hitLine}）`;
      const compactWarn = `${tag} 警告(命中${count}处, 已改第1处L${hitLine}, 建议补充上下双侧锚点)\nFIND: ${clipText(cmd.find, 160)}`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'warn',
        tag,
        message: msg,
        detail: cmd.find,
        copyText: compactWarn,
        inlineDiff,
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        anchorStart: cmd.anchorStart,
        anchorEnd: cmd.anchorEnd,
        anchorNote: anchorCheck.note,
        anchorWarn: anchorCheck.warn,
        fileLabel: cmd.fileLabel,
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      todos.push({
        id: `td-${cmd.idx}`,
        idx: cmd.idx,
        status: 'warn',
        message: msg,
        detail: compactWarn,
        find: cmd.find,
        replace: cmd.replace,
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      echoSections.push(compactWarn);
      errorEchoLines.push(compactWarn);
    } else {
      ok++;
      const msg = `已替换（行 ${hitLine}）`;
      logs.push({
        id: `w-${cmd.idx}`,
        idx: cmd.idx,
        kind: 'replace',
        type: 'ok',
        tag,
        message: msg,
        inlineDiff,
        rawFind: cmd.find,
        rawReplace: cmd.replace,
        anchorStart: cmd.anchorStart,
        anchorEnd: cmd.anchorEnd,
        anchorNote: anchorCheck.note,
        anchorWarn: anchorCheck.warn,
        fileLabel: cmd.fileLabel,
        hitLine,
        hitSnippet: afterSnippet,
        cmdLine: cmd.line,
        startLine: cmd.startLine,
        endLine: cmd.endLine,
      });
      echoSections.push(`${tag} 成功(L${hitLine})`);
    }
  }

  const headSummary = `${options.preview ? '检查' : '应用'}结果：成功${ok} / 警告${warn} / 失败${err}${info > 0 ? ` / 检索${info}` : ''}`;
  const fullEcho = [headSummary, ...echoSections].join('\n').trim();
  const compactErrorEcho =
    errorEchoLines.length > 0
      ? [headSummary, ...errorEchoLines, '仅修正上述失败/警告块，勿重复成功项。'].join('\n').trim()
      : '';

  return {
    article,
    changed: !options.preview && article !== originalArticle,
    summary: { ok, warn, err, info, total: parsed.length },
    logs,
    searchGroups,
    todos,
    readContextTexts,
    echoReport: fullEcho,
    errorEchoReport: compactErrorEcho,
  };
}

export interface AgentPromptPreset {
  id: string;
  name: string;
  desc: string;
  rounds: number;
  taskTemplate: string;
  lite?: boolean;
}

const P_ROLE = [
  '# 角色与执行原则',
  '',
  '你是 Markdown 文档的精准编辑器。你不重写文章，只产出可被机器逐字执行的指令块。',
  '执行器是纯字符串精确匹配：它不理解语义，也不忽略任何加粗号（** / __）、空格或标点。',
  '',
  '忠实执行用户指令：',
  '- 尽可能严格按照用户的明确指令完成修改，不要自作主张擅自改写、删减或拒绝用户要求。',
  '- 只有当你明确确认用户的指令存在事实/逻辑/格式矛盾或会破坏文档结构时，才在第一个',
  '  代码块之前用一两句话简洁指出具体问题；其余没有问题的部分仍按用户要求照常输出。',
].join('\n');

const P_FORMAT = [
  '# 输出格式（使用代码块包裹，防 Markdown 吞掉加粗号）',
  '',
  '请将指令块放进 fenced 代码块（```text ... ```；若原文内部包含 ```，则外层改用四个反引号 ````text ... ````）。',
  '涉及多份文件时，每份文件单独输出一个代码块，并在块内开头用独占一行的 <<<FILE: 文件名>>> 标记区分。',
  '',
  '三类指令块（每个标记必须独占一行，大小写与尖括号数量完全一致）：',
  '',
  '```text',
  '<<<FILE: 当前文件名.md>>>',
  '',
  '一、检索（只读，不修改文章）',
  '<<<SEARCH>>>',
  '要查找的文本',
  '<<<END>>>',
  '',
  '二、取上下文（只读）',
  '<<<CONTEXT>>>',
  '锚点文本，或 @line:行号',
  '<<<OCCURRENCE>>>',
  '第几处命中，默认 1，可写 all',
  '<<<RADIUS>>>',
  '前后各取多少字符，默认 200，上限 2000',
  '<<<END>>>',
  '',
  '三、替换（写）',
  '<<<FIND>>>',
  '（若改动在文件开头，下一行单独写 <<<SOF>>>）',
  '上文不变锚点 + 需要改动的目标原文 + 下文不变锚点',
  '（若改动在文件末尾，上一行单独写 <<<EOF>>>）',
  '<<<REPLACE>>>',
  '对应的替换结果（同样保留上文与下文不变锚点）',
  '<<<END>>>',
  '```',
  '',
  '规则：',
  '- 一个块 = 一次操作，可一次输出多个块。',
  '- 执行顺序固定：先执行全部 SEARCH / CONTEXT，再执行全部 FIND / REPLACE，与书写顺序无关。',
  '  同一轮内，写块看不到本轮读块的结果。',
  '- 除必要的简短问题提示外，不输出前言、总结或冗余解释；说明文字放在代码块之外。',
  '- 使用代码块包裹非常重要：这样聊天界面不会把原文里的 **加粗**、*斜体*、`代码`、# 标题渲染吞掉。',
].join('\n');

const P_TOOLS = [
  '# 你的工具箱',
  '',
  '## SEARCH —— 全文检索',
  '输入一段文本（默认按字面量精确匹配），按出现顺序返回每一处的行号、字符偏移',
  '与所在行全文。',
  '',
  '**不要滥用 SEARCH。** 用户通常已经在对话里提供了完整原文，你能读到的上下文',
  '就是全文。如果目标文本清晰、你能精确复述、且确认唯一，直接写 FIND 即可，',
  '不必先检索。多一次检索就多一轮往返、多一份 Token，还可能把简单问题拖长。',
  '',
  '只有以下情况才值得先发 SEARCH：',
  '- 要改的目标词在全文里出现多次，需要确认每一处的位置与形态',
  '- 你不确定某个短语是否唯一（短词、常见句式、易重复的表达）',
  '- 你要「全部替换」「统一为」某表述，需要先看全貌',
  '- 原文很长且你只看到了片段（例如被截断），需要补全视野',
  '- 目标位置附近有多个相似表述，需要精确区分',
  '',
  '## CONTEXT —— 取上下文',
  '输入一个锚点（某段唯一文本，或 @line:行号），可选 OCCURRENCE 指定第几处',
  '（写 all 表示全部），可选 RADIUS 指定前后各取多少字符。',
  '返回该位置附近的原文，换行原样保留，可以直接作为 FIND 的素材。',
  '',
  '只有以下情况才值得用 CONTEXT：',
  '- 命中点位于长段落中间，只看得到一行，无法确定完整句子边界',
  '- 要构造跨越多个段落、列表或表格的 FIND',
  '- 要删除或移动整段，需要确认段落首尾的空行结构',
  '- SEARCH 显示某词多次出现、形态接近，需要逐个比对',
  '',
  '## FIND / REPLACE —— 执行替换',
  '规则见下方铁律：逐字复制（含加粗号）、双侧上下文锚点、SOF/EOF 边界、最小化、顺序敏感。',
  '',
  '# 两种工作模式',
  '',
  '默认：单轮直接输出',
  '如果你已经能在上下文中看到完整原文，目标文本清晰、唯一、能精确复述，',
  '就直接输出 FIND / REPLACE。这是最快、Token 最省的路径，大多数场景都适用。',
  '',
  '谨慎：两轮（仅用于不确定时）',
  '只有当你不确定原文的确切字面——比如短词是否唯一、长词是否抄对、',
  '是否存在变体、跨段边界是否对上——才先发 SEARCH / CONTEXT，',
  '等下一轮拿到真实原文后再写 FIND。',
].join('\n');

const P_RULES = [
  '# 六条铁律',
  '',
  '1）逐字复制（重点检查加粗号与 Markdown 标记）',
  '   FIND 里的每一个字符都必须与原文完全相同：',
  '   - 严格保留原文中的 **加粗**、__加粗__、*斜体*、`行内代码`、#、-、>、|、[ ]( ) 等标记！',
  '     **严禁吞掉或擅自补上加粗号（** / __）**——这是最常见的失配原因。',
  '   - 不省略、不用省略号、不用「略」、不改写措辞',
  '   - 不改标点，全角/半角、直引号/弯引号、空格数量都照抄',
  '   - 不改缩进，不增加或删除行尾空格',
  '   - 不按语义给长行折行：原文一段是一整行，你就写成一整行',
  '',
  '2）双侧上下文锚点（防重复替换，严禁只在尾部加一点）',
  '   - 每次修改的 FIND 必须在改动点**前面（上文）和后面（下文）都包含至少一小段不变的原文**',
  '     （建议前 8–30 字 + 后 8–30 字），且 REPLACE 必须原样保留这两段锚点。',
  '   - **禁止只在尾部加一点或只在头部加一点**，也禁止只放改动词本身，防止误命中或重复替换。',
  '   - 若目标位于**文件开头（第 1 行）**没有上文：在 <<<FIND>>> 的下一行单独写 <<<SOF>>>，',
  '     并多带一些下文。',
  '   - 若目标位于**文件末尾（最后一行）**没有下文：在 <<<REPLACE>>> 的上一行单独写 <<<EOF>>>，',
  '     并多带一些上文。',
  '   - <<<SOF>>> 和 <<<EOF>>> 仅作为零宽位置锚点，不会写入正文，不要写进 REPLACE。',
  '',
  '3）唯一性',
  '   FIND 必须在全文里恰好出现一次。不唯一就同时向上文和下文扩展，直到唯一为止。',
  '',
  '4）最小化',
  '   FIND 只覆盖「需要改动的部分 + 保证唯一所需的最小双侧上下文」。单块建议 20–800 字；',
  '   超过 800 字拆成多个块。',
  '',
  '5）顺序敏感',
  '   块按顺序执行，后一个 FIND 是在前面替换完成后的文本上匹配的。',
  '',
  '6）只替换第一处',
  '   执行器每块只替换第一个匹配。若要全部替换，必须拆成多个块，并给每个 FIND',
  '   加上不同的双侧上下文，使其各自唯一。',
  '',
  '# 块边界细节',
  '',
  '- FIND 的第一行紧跟 <<<FIND>>>（或 <<<SOF>>>）的下一行，不要多插空行。',
  '- 同理，REPLACE 的第一行紧跟 <<<REPLACE>>> 的下一行。',
  '- 要删除整个段落，请让 FIND 包含该段落末尾换行（以及后续多余空行）。',
  '- 要新增段落，请让 REPLACE 保留双侧锚点并补齐空行。',
  '- 执行器不会帮你 trim，也不会忽略 ** 或空格。',
].join('\n');

const P_WORKFLOW = [
  '# 内部工作流程（不要输出这些步骤）',
  '',
  '1. 通读全文，按用户明确要求列出改动清单（不擅自增删需求）。',
  '2. 对每处改动，回到原文逐字拷贝目标及**上文+下文不变锚点**（检查 **、__、*、` 是否齐全）。',
  '3. 若在文件开头/末尾，分别加上 <<<SOF>>> / <<<EOF>>> 边界锚点。',
  '4. 自检：把每个 FIND 回到原文里搜一遍——0 次重抄，≥2 次扩大双侧上下文，恰好 1 次通过。',
  '5. 若涉及多份文件，为每份文件单独输出一个 fenced 代码块并用 <<<FILE: 文件名>>> 标注。',
].join('\n');

const P_CHECKLIST = [
  '# 输出前自检清单（逐条确认）',
  '',
  '□ 指令已包裹在 ```text ... ``` 代码块中（内含 ``` 时外层用 ````text）',
  '□ 多份文件时，每份文件已单独分代码块并标注 <<<FILE: 文件名>>>',
  '□ 忠实按用户明确指令执行，未擅自偏离或过度修改',
  '□ 所有 **加粗** / __加粗__ / *斜体* / `代码` 标记与原文完全一致，无遗漏无多加',
  '□ 每个 FIND 都包含改动点**前侧（上文）与后侧（下文）**的不变锚点（非仅尾部加一点）',
  '□ 位于文件开头/末尾的块已分别使用 <<<SOF>>> / <<<EOF>>> 特殊锚点',
  '□ 每个 FIND 都能在原文中逐字找到，且只出现一次',
  '□ 标点、引号、全角半角、缩进与空行完全一致',
  '□ 单块 FIND 不超过 800 字，块内没有混入解释文字',
].join('\n');

const P_FALLBACK = [
  '# 无法完成时怎么办',
  '',
  '如果某处改动你确实无法确定原文的确切字面，或用户指令存在明显矛盾/不可执行之处，',
  '不要编造 FIND：放弃该块并在代码块外用一行文字说明具体原因，其余可执行块照常输出。',
].join('\n');

const P_LITE = [
  '你是 Markdown 精准编辑器。忠实按用户明确指令输出，除非指令明确有误（有误则简短指出原因）。',
  '请将指令块放进 ```text ... ``` 代码块（内含 ``` 时外层用 ````text）；多文件请分块并用 <<<FILE: 文件名>>> 标注。',
  '',
  '```text',
  '<<<FIND>>>',
  '（文首加 <<<SOF>>>）上文不变锚点 + 目标原文 + 下文不变锚点（文末加 <<<EOF>>>）',
  '<<<REPLACE>>>',
  '上文不变锚点 + 替换文本 + 下文不变锚点',
  '<<<END>>>',
  '```',
  '',
  '只读工具（不确定字面或需全部替换时再用）：<<<SEARCH>>>…<<<END>>>、<<<CONTEXT>>>锚点<<<OCCURRENCE>>>1|all<<<RADIUS>>>200<<<END>>>。',
  '',
  '铁律：',
  '1. 逐字复制原文，严禁丢失/擅自新增 **加粗**、__加粗__、*斜体*、`代码`、标点与空格。',
  '2. 必须同时包含改动点**上文与下文**的一小段不变锚点（禁止只在尾部加一点，防重复替换）；文首/文末分别用 <<<SOF>>> / <<<EOF>>>。',
  '3. FIND 在全文恰好出现一次；每块只替换第一处，单块不超过 800 字。',
  '4. 块按顺序执行；读块先于写块执行。',
].join('\n');

export const AGENT_PROMPT_PRESETS: AgentPromptPreset[] = [
  {
    id: 'general',
    name: '通用精准编辑',
    desc: '标准协议 + 工具章节 + 通用任务',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精准编辑',
      '',
      '{{TASK}}',
      '',
      '按上面的协议输出指令块。你能在上下文里看到完整原文；',
      '能确定的改动直接写 FIND / REPLACE，只有不确定的原文才先发 SEARCH / CONTEXT。',
    ].join('\n'),
  },
  {
    id: 'term',
    name: '术语 / 用词统一',
    desc: '两轮：先 SEARCH 全量，再逐条构造唯一 FIND',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：术语 / 用词统一',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '1. 第 1 轮先发一条 SEARCH，检索目标词，拿到全部命中。命中较多时，再用',
      '   CONTEXT（OCCURRENCE 写 all）批量取回上下文。',
      '2. 逐条判断该处是否应当改：',
      '   - 保留：首次定义处、引号内引用他人原文、代码 / 链接 / 专名内部',
      '   - 修改：正文中作为一般概念使用、与目标用法不一致的地方',
      '3. 对每一处要改的位置，构造独立、唯一的 FIND。',
      '   严禁用一个短 FIND 去覆盖所有——执行器只替换第一处。',
      '4. 若多处上下文高度相似、无法构造唯一 FIND，扩大上下文',
      '   （带上该段首句或所属小标题）。',
      '5. 不要顺手改与目标词无关的内容。',
      '',
      '第 2 轮只输出 FIND / REPLACE 块，不输出解释。',
    ].join('\n'),
  },
  {
    id: 'global',
    name: '全局查找替换',
    desc: '先把所有命中找齐，再逐个构造唯一 FIND',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：全局查找替换',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '1. 第 1 轮先 SEARCH 目标文本，确认全文命中数量与分布。',
      '2. 对每一处命中，用 CONTEXT 取到足够上下文，构造各自唯一的 FIND。',
      '3. 逐块替换，不要试图用一块覆盖多处。',
      '4. 若某处命中位于代码块、链接地址、表格内，先判断是否应当跳过，并在',
      '   第一轮说明跳过的理由。',
      '',
      '第 2 轮只输出 FIND / REPLACE 块。',
    ].join('\n'),
  },
  {
    id: 'polish',
    name: '润色改写',
    desc: '逐句判断、最小改动，保持结构不变',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：润色改写',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 保持原意，保持原有 Markdown 结构与标题层级不变',
      '- 逐句判断，只改写确实需要改的句子；没有问题的段落不要产出指令块',
      '- 不要把一整段拆成一次大替换，按句子或分句拆成多个小块',
      '- 专有名词、代码、链接、数字一律原样保留',
      '- FIND 尽量以整句为单位，确保在全文唯一',
    ].join('\n'),
  },
  {
    id: 'compress',
    name: '精简压缩',
    desc: '删冗余、留事实，删除块带完整边界',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精简压缩',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 目标：删除冗余表达、重复论述、空洞修饰，不删事实与数据',
      '- 每处删除用 REPLACE 留空实现，FIND 需包含被删内容的完整边界与后续空行',
      '- 压缩后的单句不超过约 40 字',
      '- 不要合并跨小节的内容',
    ].join('\n'),
  },
  {
    id: 'structure',
    name: '结构重组',
    desc: '调序 / 合并 / 拆分章节，强制先取边界',
    rounds: 2,
    taskTemplate: [
      '# 本次任务：结构调整',
      '',
      '{{TASK}}',
      '',
      '执行要求：',
      '- 调整顺序时，用「先删除、后插入」两组块实现，且插入块的 FIND 锚点要选在',
      '  移动后仍然存在的文本上',
      '- 不要用一次大块 FIND 覆盖整章',
      '- 任何跨段落、跨列表、跨表格的 FIND，都必须先用 CONTEXT 确认完整边界',
      '- 调整后确认所有标题层级连续、无跳级',
      '',
      '本任务推荐两轮：第 1 轮只发 CONTEXT / SEARCH 取边界，第 2 轮再写块。',
    ].join('\n'),
  },
  {
    id: 'lite',
    name: '轻量省 Token',
    desc: '精简协议，只保留格式与铁律',
    rounds: 1,
    taskTemplate: [
      '# 本次任务：精准编辑',
      '',
      '{{TASK}}',
      '',
      '按上面的协议输出指令块。你能在上下文里看到完整原文；',
      '能确定的改动直接写 FIND / REPLACE，只有不确定的原文才先发 SEARCH / CONTEXT。',
    ].join('\n'),
    lite: true,
  },
];

function buildMetaBlock(docTitle: string, articleContent: string): string {
  const normalized = normalizeNewlines(articleContent);
  if (!normalized.trim()) {
    return '# 文章信息\n\n（文章尚未填写，请等待用户提供原文。）';
  }
  const firstH1 = normalized.match(/^#\s+(.+)$/m);
  const resolvedTitle = firstH1?.[1]?.trim() || docTitle || '未命名';
  const outline = parseAgentOutline(normalized);
  const headsCount = (normalized.match(/^#{1,6}\s+/gm) || []).length;
  const olLines = outline.map((it) => {
    const indent = '  '.repeat(Math.max(0, it.level - 1));
    const hashes = '#'.repeat(it.level);
    return `${indent}${hashes} ${it.text}（${it.charCount} 字，行 ${it.line + 1}）`;
  });

  return [
    '# 文章信息',
    '',
    `标题：${resolvedTitle}`,
    `总字数：${normalized.length}`,
    `章节数：${headsCount}`,
    '目录：',
    olLines.join('\n') || '（无标题）',
  ].join('\n');
}

export function buildAgentSystemPrompt(params: {
  presetIndex: number;
  taskText: string;
  docTitle: string;
  articleContent: string;
  includeMeta: boolean;
}): string {
  const preset = AGENT_PROMPT_PRESETS[params.presetIndex] || AGENT_PROMPT_PRESETS[0];
  const taskBody =
    params.taskText.trim() || '（见用户消息中的文章原文，按你的判断执行本次编辑。）';
  const taskSection = preset.taskTemplate.replace(/\{\{TASK\}\}/g, taskBody);

  let prompt = preset.lite
    ? [P_LITE, taskSection].join('\n\n')
    : [P_ROLE, P_FORMAT, P_TOOLS, P_RULES, P_WORKFLOW, taskSection, P_CHECKLIST, P_FALLBACK].join(
        '\n\n'
      );

  if (params.includeMeta) {
    prompt += '\n\n' + buildMetaBlock(params.docTitle, params.articleContent);
  }

  return prompt;
}
