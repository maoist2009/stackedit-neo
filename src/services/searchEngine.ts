import { DocItem, FolderItem } from '../types';

export type SearchScope = 'doc' | 'global';

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export interface SearchMatch {
  index: number; // occurrence index within this doc (0-based)
  start: number; // UTF-16 start offset in doc content
  end: number;   // UTF-16 end offset in doc content (exclusive)
  line: number;  // 1-based line number
  col: number;   // 1-based column number
  matchText: string;
  lineText: string;
  /** Offset of match start within snippet */
  snippet: string;
  snippetMatchStart: number;
  snippetMatchEnd: number;
}

export interface DocSearchResult {
  matches: SearchMatch[];
  truncated: boolean;
  error?: string;
}

export interface GlobalDocMatchGroup {
  doc: DocItem;
  folderPath: string;
  titleMatched: boolean;
  matches: SearchMatch[];
  truncated: boolean;
  totalMatchEstimate: number;
}

export interface GlobalSearchResult {
  groups: GlobalDocMatchGroup[];
  totalDocs: number;
  totalMatches: number;
  truncated: boolean;
  error?: string;
  durationMs: number;
  usedIndex?: boolean;
}

export const MAX_DOC_MATCHES = 5000;
export const MAX_GLOBAL_DOCS = 200;
export const MAX_GLOBAL_HITS_PER_DOC = 100;
export const MAX_GLOBAL_TOTAL_HITS = 2000;
const SNIPPET_PAD_LEFT = 36;
const SNIPPET_PAD_RIGHT = 64;

// Bounded LRU lowercase cache — prevents pinning duplicate full-corpus lowercase strings
// in RAM on large knowledge bases while keeping the active & recently searched docs O(1).
const MAX_LOWER_CACHE_ENTRIES = 16;
const MAX_LOWER_CACHE_CHARS = 2 * 1024 * 1024; // ~4 MB UTF-16 ceiling
interface LowerCacheEntry {
  docRef: DocItem;
  titleRef: string;
  contentRef: string;
  lowerTitle: string;
  lowerContent: string;
  chars: number;
}
const lowerCache = new Map<string, LowerCacheEntry>();
let lowerCacheChars = 0;

export function getLowerDoc(doc: DocItem): { lowerTitle: string; lowerContent: string } {
  const existing = lowerCache.get(doc.id);
  if (
    existing &&
    existing.docRef === doc &&
    existing.titleRef === doc.title &&
    existing.contentRef === doc.content
  ) {
    // Refresh LRU order
    lowerCache.delete(doc.id);
    lowerCache.set(doc.id, existing);
    return existing;
  }
  if (existing) {
    lowerCacheChars -= existing.chars;
    lowerCache.delete(doc.id);
  }
  const lowerTitle = doc.title.toLowerCase();
  const lowerContent = doc.content.toLowerCase();
  const entryChars = lowerTitle.length + lowerContent.length;
  // Skip caching single gigantic docs exceeding the cache budget so hot docs stay warm
  if (entryChars <= MAX_LOWER_CACHE_CHARS) {
    while (
      lowerCache.size >= MAX_LOWER_CACHE_ENTRIES ||
      (lowerCacheChars + entryChars > MAX_LOWER_CACHE_CHARS && lowerCache.size > 0)
    ) {
      const oldestKey = lowerCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = lowerCache.get(oldestKey);
      if (oldest) lowerCacheChars -= oldest.chars;
      lowerCache.delete(oldestKey);
    }
    lowerCache.set(doc.id, {
      docRef: doc,
      titleRef: doc.title,
      contentRef: doc.content,
      lowerTitle,
      lowerContent,
      chars: entryChars,
    });
    lowerCacheChars += entryChars;
  }
  return { lowerTitle, lowerContent };
}

const ASCII_WORD_RE = /[0-9A-Za-z_]/;

export function isWordBoundary(text: string, start: number, end: number): boolean {
  const before = start > 0 ? text[start - 1] : '';
  const after = end < text.length ? text[end] : '';
  if (start === end) {
    // Zero-width match (e.g., ^, $, (?=...), (?<=...)) is a word boundary iff not strictly inside an ASCII word
    return !(before && after && ASCII_WORD_RE.test(before) && ASCII_WORD_RE.test(after));
  }
  // If match edge is ASCII word char, adjacent char must NOT be ASCII word char
  if (ASCII_WORD_RE.test(text[start]) && before && ASCII_WORD_RE.test(before)) {
    return false;
  }
  if (ASCII_WORD_RE.test(text[end - 1]) && after && ASCII_WORD_RE.test(after)) {
    return false;
  }
  return true;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compileSearchRegex(
  query: string,
  options: SearchOptions
): { regex?: RegExp; error?: string } {
  if (!query) return {};
  const flags = options.caseSensitive ? 'gm' : 'gim';
  try {
    const pattern = options.useRegex ? query : escapeRegExp(query);
    return { regex: new RegExp(pattern, flags) };
  } catch (e) {
    return {
      error: `正则表达式无效：${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/**
 * Unescape standard `\n`, `\r`, `\t`, `\\` sequences for regex replace strings.
 */
function unescapeReplacementTemplate(template: string): string {
  return template.replace(/\\([nrt\\])/g, (_, ch: string) => {
    switch (ch) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case '\\':
      default:
        return '\\';
    }
  });
}

function regexMatchesText(regex: RegExp, text: string, wholeWord: boolean): boolean {
  regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (!wholeWord || isWordBoundary(text, start, end)) {
      return true;
    }
    if (m[0].length === 0) {
      regex.lastIndex++;
      if (regex.lastIndex > text.length) break;
    }
  }
  return false;
}

function expandRegexReplacement(
  template: string,
  matched: string,
  captures: Array<string | undefined>,
  offset: number,
  fullStr: string,
  groups?: Record<string, string | undefined>
): string {
  // Standard JS replacement semantics: $$, $&, $`, $', $<name>, $1..$99 (with $10 -> $1 + "0" fallback)
  return template.replace(/\$([&`'$]|<[^>]+>|\d{1,2})/g, (tok, group: string) => {
    if (group === '$') return '$';
    if (group === '&') return matched;
    if (group === '`') return fullStr.slice(0, offset);
    if (group === "'") return fullStr.slice(offset + matched.length);
    if (group.startsWith('<') && group.endsWith('>')) {
      if (!groups) return tok;
      const name = group.slice(1, -1);
      if (Object.prototype.hasOwnProperty.call(groups, name)) {
        return groups[name] === undefined ? '' : String(groups[name]);
      }
      return '';
    }
    const idx = Number(group);
    if (idx >= 1 && idx <= captures.length) {
      return captures[idx - 1] === undefined ? '' : String(captures[idx - 1]);
    }
    if (group.length === 2) {
      const firstDigit = Number(group[0]);
      if (firstDigit >= 1 && firstDigit <= captures.length) {
        const val = captures[firstDigit - 1] === undefined ? '' : String(captures[firstDigit - 1]);
        return val + group[1];
      }
    }
    return tok;
  });
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function findLineIndex(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function makeMatch(
  text: string,
  lineStarts: number[],
  occIndex: number,
  start: number,
  end: number
): SearchMatch {
  const lineIdx = findLineIndex(lineStarts, start);
  const lineStart = lineStarts[lineIdx];
  const rawLineEnd = lineIdx + 1 < lineStarts.length ? lineStarts[lineIdx + 1] - 1 : text.length;
  const lineEnd =
    rawLineEnd > lineStart && text.charCodeAt(rawLineEnd - 1) === 13 ? rawLineEnd - 1 : rawLineEnd;
  const lineText = text.slice(lineStart, lineEnd);

  const matchInLineStart = start - lineStart;
  const matchInLineEnd = Math.min(lineText.length, end - lineStart);
  const isMultiLine = end > lineEnd;

  let snippet = lineText;
  let snippetMatchStart = Math.max(0, matchInLineStart);
  let snippetMatchEnd = Math.max(snippetMatchStart, matchInLineEnd);

  if (lineText.length > SNIPPET_PAD_LEFT + SNIPPET_PAD_RIGHT + (matchInLineEnd - matchInLineStart)) {
    const winStart = Math.max(0, matchInLineStart - SNIPPET_PAD_LEFT);
    const winEnd = Math.min(lineText.length, matchInLineEnd + SNIPPET_PAD_RIGHT);
    const prefix = winStart > 0 ? '…' : '';
    const suffix = winEnd < lineText.length ? '…' : '';
    snippet = prefix + lineText.slice(winStart, winEnd) + suffix;
    snippetMatchStart = prefix.length + (matchInLineStart - winStart);
    snippetMatchEnd = prefix.length + (matchInLineEnd - winStart);
  } else if (isMultiLine) {
    snippet = lineText + ' ↵';
  }

  return {
    index: occIndex,
    start,
    end,
    line: lineIdx + 1,
    col: start - lineStart + 1,
    matchText: text.slice(start, end),
    lineText,
    snippet,
    snippetMatchStart,
    snippetMatchEnd,
  };
}

/**
 * Search inside a single document string using strict offsets (never alters CRLF/NBSP).
 * Fast indexOf path is used for plain-text queries (both case-sensitive & insensitive).
 */
export function searchInText(
  text: string,
  query: string,
  options: SearchOptions,
  maxMatches: number = MAX_DOC_MATCHES,
  precomputedLower?: string
): DocSearchResult {
  if (!query) {
    return { matches: [], truncated: false };
  }

  const matches: SearchMatch[] = [];
  let truncated = false;
  let lineStarts: number[] | null = null;

  const ensureLineStarts = () => {
    if (!lineStarts) lineStarts = buildLineStarts(text);
    return lineStarts;
  };

  if (options.useRegex) {
    const { regex, error } = compileSearchRegex(query, options);
    if (error || !regex) {
      return { matches: [], truncated: false, error };
    }
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (!options.wholeWord || isWordBoundary(text, start, end)) {
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        matches.push(makeMatch(text, ensureLineStarts(), matches.length, start, end));
      }
      if (m[0].length === 0) {
        regex.lastIndex++;
        if (regex.lastIndex > text.length) break;
      }
    }
    return { matches, truncated };
  }

  // Plain-text fast path (indexOf avoids regex engine overhead)
  const haystack = options.caseSensitive ? text : (precomputedLower ?? text.toLowerCase());
  const needle = options.caseSensitive ? query : query.toLowerCase();
  if (!needle) return { matches: [], truncated: false };

  let pos = 0;
  let idx: number;
  while ((idx = haystack.indexOf(needle, pos)) !== -1) {
    const end = idx + needle.length;
    if (!options.wholeWord || isWordBoundary(text, idx, end)) {
      if (matches.length >= maxMatches) {
        truncated = true;
        break;
      }
      matches.push(makeMatch(text, ensureLineStarts(), matches.length, idx, end));
    }
    pos = Math.max(pos + 1, idx + needle.length);
  }

  return { matches, truncated };
}

export function buildFolderPathMap(folders: FolderItem[]): Map<string, string> {
  const byId = new Map<string, FolderItem>();
  for (const f of folders) byId.set(f.id, f);

  const memo = new Map<string, string>();
  const resolve = (id: string, visiting: Set<string>): string => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    if (visiting.has(id)) return '';
    const f = byId.get(id);
    if (!f) return '';
    visiting.add(id);
    const parentPath = f.parentId ? resolve(f.parentId, visiting) : '';
    const full = parentPath ? `${parentPath} / ${f.name}` : f.name;
    memo.set(id, full);
    return full;
  };

  for (const f of folders) {
    resolve(f.id, new Set());
  }
  return memo;
}

export function collectFolderSubtreeIds(rootId: string, folders: FolderItem[]): Set<string> {
  const childrenMap = new Map<string, string[]>();
  for (const f of folders) {
    if (f.parentId) {
      let arr = childrenMap.get(f.parentId);
      if (!arr) {
        arr = [];
        childrenMap.set(f.parentId, arr);
      }
      arr.push(f.id);
    }
  }
  const result = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const child of childrenMap.get(cur) || []) {
      if (!result.has(child)) {
        result.add(child);
        stack.push(child);
      }
    }
  }
  return result;
}

/**
 * Search across all active documents (with optional folder scope & title matching).
 * Reuses cached lowercase strings via WeakMap for plain-text queries.
 */
export function searchAcrossDocs(
  docs: DocItem[],
  folders: FolderItem[],
  query: string,
  options: SearchOptions,
  extra?: {
    folderScopeId?: string; // 'all' | 'unfiled' | folder.id
    includeTitles?: boolean;
    candidateIds?: Set<string> | null;
    usedIndex?: boolean;
  }
): GlobalSearchResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const folderScopeId = extra?.folderScopeId || 'all';
  const includeTitles = extra?.includeTitles !== false;

  if (!query) {
    return {
      groups: [],
      totalDocs: 0,
      totalMatches: 0,
      truncated: false,
      durationMs: 0,
    };
  }

  // Validate & compile regex once upfront
  const titleRegexRes = options.useRegex ? compileSearchRegex(query, options) : null;
  if (titleRegexRes?.error) {
    return {
      groups: [],
      totalDocs: 0,
      totalMatches: 0,
      truncated: false,
      error: titleRegexRes.error,
      durationMs: 0,
    };
  }
  const titleRegex = titleRegexRes?.regex || null;

  const folderPaths = buildFolderPathMap(folders);
  const scopeSet =
    folderScopeId !== 'all' && folderScopeId !== 'unfiled'
      ? collectFolderSubtreeIds(folderScopeId, folders)
      : null;

  const groups: GlobalDocMatchGroup[] = [];
  let totalMatches = 0;
  let truncated = false;
  const lowerNeedle = options.caseSensitive || options.useRegex ? '' : query.toLowerCase();

  const candidateIds = extra?.candidateIds ?? null;
  const usedIndex = Boolean(extra?.usedIndex && candidateIds);

  for (const doc of docs) {
    if (doc.trashed) continue;
    if (folderScopeId === 'unfiled' && doc.folderId && folderPaths.has(doc.folderId)) continue;
    if (scopeSet && (!doc.folderId || !scopeSet.has(doc.folderId))) continue;

    // Fast inverted-index skip for non-candidate docs.
    // For regex + includeTitles, still check the tiny title string so title-only regex hits are never missed.
    if (candidateIds && !candidateIds.has(doc.id)) {
      if (options.useRegex && includeTitles && titleRegex) {
        if (regexMatchesText(titleRegex, doc.title, options.wholeWord)) {
          if (groups.length >= MAX_GLOBAL_DOCS) {
            truncated = true;
            break;
          }
          groups.push({
            doc,
            folderPath: doc.folderId ? folderPaths.get(doc.folderId) || '' : '',
            titleMatched: true,
            matches: [],
            truncated: false,
            totalMatchEstimate: 0,
          });
        }
      }
      continue;
    }

    let titleMatched = false;
    let cachedLower: { lowerTitle: string; lowerContent: string } | undefined;

    if (!options.useRegex) {
      cachedLower = options.caseSensitive ? undefined : getLowerDoc(doc);
      if (includeTitles) {
        const titleHay = options.caseSensitive ? doc.title : cachedLower!.lowerTitle;
        const tNeedle = options.caseSensitive ? query : lowerNeedle;
        const tIdx = titleHay.indexOf(tNeedle);
        if (tIdx !== -1 && (!options.wholeWord || isWordBoundary(doc.title, tIdx, tIdx + tNeedle.length))) {
          titleMatched = true;
        }
      }
      // Ultra-fast skip: if neither title nor content contains needle, avoid line-start work completely
      const contentHay = options.caseSensitive ? doc.content : cachedLower!.lowerContent;
      const cNeedle = options.caseSensitive ? query : lowerNeedle;
      if (contentHay.indexOf(cNeedle) === -1) {
        if (titleMatched) {
          if (groups.length >= MAX_GLOBAL_DOCS) {
            truncated = true;
            break;
          }
          groups.push({
            doc,
            folderPath: doc.folderId ? folderPaths.get(doc.folderId) || '' : '',
            titleMatched: true,
            matches: [],
            truncated: false,
            totalMatchEstimate: 0,
          });
        }
        continue;
      }
    } else if (includeTitles && titleRegex) {
      if (regexMatchesText(titleRegex, doc.title, options.wholeWord)) {
        titleMatched = true;
      }
    }

    const remainingGlobal = MAX_GLOBAL_TOTAL_HITS - totalMatches;
    if (remainingGlobal <= 0) {
      truncated = true;
      break;
    }
    const perDocLimit = Math.min(MAX_GLOBAL_HITS_PER_DOC, remainingGlobal);
    const res = searchInText(
      doc.content,
      query,
      options,
      perDocLimit,
      cachedLower?.lowerContent
    );

    if (res.matches.length === 0 && !titleMatched) continue;
    if (groups.length >= MAX_GLOBAL_DOCS) {
      truncated = true;
      break;
    }

    totalMatches += res.matches.length;
    if (res.truncated) truncated = true;

    groups.push({
      doc,
      folderPath: doc.folderId ? folderPaths.get(doc.folderId) || '' : '',
      titleMatched,
      matches: res.matches,
      truncated: res.truncated,
      totalMatchEstimate: res.matches.length,
    });
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    groups,
    totalDocs: groups.length,
    totalMatches,
    truncated,
    durationMs: Math.round((t1 - t0) * 10) / 10,
    usedIndex,
  };
}

/**
 * Replace ONE exact match occurrence in `text` (strict byte-exact outside [start, end]).
 */
export function replaceSingleMatch(
  text: string,
  query: string,
  match: SearchMatch,
  replaceText: string,
  options: SearchOptions
): { nextText: string; replaced: boolean; error?: string } {
  if (match.start < 0 || match.end > text.length || match.end < match.start) {
    return { nextText: text, replaced: false };
  }
  let insertion = replaceText;
  if (options.useRegex) {
    const flags = options.caseSensitive ? 'my' : 'imy';
    try {
      const stickyRe = new RegExp(query, flags);
      stickyRe.lastIndex = match.start;
      const m = stickyRe.exec(text);
      const template = unescapeReplacementTemplate(replaceText);
      if (
        m &&
        m.index === match.start &&
        m.index + m[0].length === match.end &&
        (!options.wholeWord || isWordBoundary(text, match.start, match.end))
      ) {
        insertion = expandRegexReplacement(template, m[0], m.slice(1), m.index, text, m.groups);
      } else {
        return { nextText: text, replaced: false };
      }
    } catch (e) {
      return {
        nextText: text,
        replaced: false,
        error: `正则表达式无效：${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }
  const nextText = text.slice(0, match.start) + insertion + text.slice(match.end);
  return { nextText, replaced: nextText !== text };
}

/**
 * Replace ALL matching occurrences in `text` (strict byte-exact outside matched spans).
 */
export function replaceAllMatches(
  text: string,
  query: string,
  replaceText: string,
  options: SearchOptions
): { nextText: string; count: number; error?: string } {
  if (!query) return { nextText: text, count: 0 };

  if (options.useRegex) {
    const { regex, error } = compileSearchRegex(query, options);
    if (error || !regex) {
      return { nextText: text, count: 0, error };
    }
    const template = unescapeReplacementTemplate(replaceText);
    let count = 0;
    const nextText = text.replace(regex, (...args) => {
      const matched = args[0] as string;
      const lastArg = args[args.length - 1];
      const hasGroups = args.length >= 4 && typeof lastArg === 'object' && lastArg !== null;
      const groups = hasGroups ? (lastArg as Record<string, string | undefined>) : undefined;
      const metaStart = hasGroups ? args.length - 3 : args.length - 2;
      const offset = args[metaStart] as number;
      const fullStr = args[metaStart + 1] as string;
      if (options.wholeWord && !isWordBoundary(fullStr, offset, offset + matched.length)) {
        return matched;
      }
      count++;
      const captures = args.slice(1, metaStart) as Array<string | undefined>;
      return expandRegexReplacement(template, matched, captures, offset, fullStr, groups);
    });
    return { nextText, count };
  }

  // Plain-text fast path (strict byte-exact splice)
  const haystack = options.caseSensitive ? text : text.toLowerCase();
  const needle = options.caseSensitive ? query : query.toLowerCase();
  if (!needle) return { nextText: text, count: 0 };

  const parts: string[] = [];
  let cursor = 0;
  let pos = 0;
  let count = 0;
  let idx: number;
  while ((idx = haystack.indexOf(needle, pos)) !== -1) {
    const end = idx + needle.length;
    if (!options.wholeWord || isWordBoundary(text, idx, end)) {
      parts.push(text.slice(cursor, idx));
      parts.push(replaceText);
      cursor = end;
      count++;
    }
    pos = Math.max(pos + 1, end);
  }
  if (count === 0) return { nextText: text, count: 0 };
  parts.push(text.slice(cursor));
  return { nextText: parts.join(''), count };
}
