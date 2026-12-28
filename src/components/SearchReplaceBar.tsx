import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  FolderOpen,
  Replace,
  ReplaceAll,
  Search,
  X,
} from 'lucide-react';
import { DocItem, FolderItem } from '../types';
import {
  buildFolderPathMap,
  DocSearchResult,
  GlobalDocMatchGroup,
  GlobalSearchResult,
  replaceAllMatches,
  replaceSingleMatch,
  searchAcrossDocs,
  searchInText,
  SearchMatch,
  SearchOptions,
  SearchScope,
} from '../services/searchEngine';
import { searchIndex, SearchIndexState } from '../services/searchIndex';

export interface SearchReplaceBarProps {
  isOpen: boolean;
  onClose: () => void;
  scope: SearchScope;
  onChangeScope: (scope: SearchScope) => void;
  showReplace: boolean;
  onToggleReplace: (show: boolean) => void;
  initialQuery?: string;
  querySeed: number;
  docs: DocItem[];
  folders: FolderItem[];
  activeDoc: DocItem | null;
  getLiveActiveContent: () => string;
  onJumpToMatch: (params: {
    docId: string;
    query: string;
    options: SearchOptions;
    occurrenceIndex: number;
    line: number;
    snippet: string;
  }) => void;
  onHighlightActiveDoc: (params: {
    query: string;
    options: SearchOptions;
    activeIndex: number;
    scroll: boolean;
    fallbackLine?: number;
    fallbackSnippet?: string;
  }) => void;
  onClearHighlights: () => void;
  onApplyDocContent: (docId: string, nextContent: string, backupNote?: string) => void;
  onApplyGlobalReplacements: (
    updates: Array<{ docId: string; nextContent: string; count: number }>,
    summaryLabel: string
  ) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const DEFAULT_OPTIONS: SearchOptions = {
  caseSensitive: false,
  wholeWord: false,
  useRegex: false,
};

function renderHighlightedSnippet(
  snippet: string,
  matchStart: number,
  matchEnd: number
): React.ReactNode {
  const safeStart = Math.max(0, Math.min(snippet.length, matchStart));
  const safeEnd = Math.max(safeStart, Math.min(snippet.length, matchEnd));
  if (safeEnd === safeStart) {
    return <span>{snippet}</span>;
  }
  return (
    <>
      <span>{snippet.slice(0, safeStart)}</span>
      <mark className="bg-amber-400/35 text-amber-100 theme-light:bg-amber-300/70 theme-light:text-slate-900 rounded-[2px] px-[1px]">
        {snippet.slice(safeStart, safeEnd)}
      </mark>
      <span>{snippet.slice(safeEnd)}</span>
    </>
  );
}

export const SearchReplaceBar: React.FC<SearchReplaceBarProps> = ({
  isOpen,
  onClose,
  scope,
  onChangeScope,
  showReplace,
  onToggleReplace,
  initialQuery = '',
  querySeed,
  docs,
  folders,
  activeDoc,
  getLiveActiveContent,
  onJumpToMatch,
  onHighlightActiveDoc,
  onClearHighlights,
  onApplyDocContent,
  onApplyGlobalReplacements,
  onNotify,
}) => {
  const [query, setQuery] = useState('');
  const [debouncedDocQuery, setDebouncedDocQuery] = useState('');
  const [debouncedGlobalQuery, setDebouncedGlobalQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [options, setOptions] = useState<SearchOptions>(DEFAULT_OPTIONS);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [folderScopeId, setFolderScopeId] = useState<string>('all');
  const [includeTitles, setIncludeTitles] = useState(true);
  const [collapsedDocIds, setCollapsedDocIds] = useState<Record<string, boolean>>({});
  const [confirmGlobalReplace, setConfirmGlobalReplace] = useState(false);
  const [contentTick, setContentTick] = useState(0);
  const [indexState, setIndexState] = useState<SearchIndexState>(() => searchIndex.getState());

  const searchInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const getLiveActiveContentRef = useRef(getLiveActiveContent);
  const onHighlightActiveDocRef = useRef(onHighlightActiveDoc);
  const onClearHighlightsRef = useRef(onClearHighlights);

  getLiveActiveContentRef.current = getLiveActiveContent;
  onHighlightActiveDocRef.current = onHighlightActiveDoc;
  onClearHighlightsRef.current = onClearHighlights;

  // Sync seed query when opened with selected text via Ctrl+F / Ctrl+H / Ctrl+Shift+F
  useEffect(() => {
    if (!isOpen) {
      onClearHighlightsRef.current();
      setConfirmGlobalReplace(false);
      return;
    }
    if (initialQuery) {
      setQuery(initialQuery);
      setDebouncedDocQuery(initialQuery);
      setDebouncedGlobalQuery(initialQuery);
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [isOpen, querySeed, initialQuery]);

  // Clear highlights only when the bar actually unmounts
  useEffect(() => {
    return () => onClearHighlightsRef.current();
  }, []);

  // Debounce single-doc query (fast 60ms) & global query (140ms) for smooth typing
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedDocQuery(query), 60);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedGlobalQuery(query), 140);
    return () => window.clearTimeout(t);
  }, [query]);

  // Cancel global replace confirmation whenever query/options/scope/replace changes
  useEffect(() => {
    setConfirmGlobalReplace(false);
  }, [query, replaceText, options, scope, folderScopeId]);

  // Subscribe to background index build progress only while open in global mode
  useEffect(() => {
    if (!isOpen || scope !== 'global') return;
    setIndexState(searchIndex.getState());
    return searchIndex.subscribe(setIndexState);
  }, [isOpen, scope]);

  // Compute folder options for global scope dropdown
  const folderOptions = useMemo(() => {
    if (!isOpen || scope !== 'global') return [];
    const pathMap = buildFolderPathMap(folders);
    return folders
      .map((f) => ({ id: f.id, label: pathMap.get(f.id) || f.name }))
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [isOpen, scope, folders]);

  // In-document search result (skipped completely when closed or in global mode!)
  const docResult: DocSearchResult = useMemo(() => {
    if (!isOpen || scope !== 'doc' || !activeDoc || !debouncedDocQuery) {
      return { matches: [], truncated: false };
    }
    const liveContent = getLiveActiveContentRef.current();
    return searchInText(liveContent, debouncedDocQuery, options);
  }, [isOpen, scope, activeDoc, activeDoc?.content, debouncedDocQuery, options, contentTick]);

  // Global cross-document search result (uses trigram + CJK bigram inverted index!)
  const globalResult: GlobalSearchResult = useMemo(() => {
    if (!isOpen || scope !== 'global' || !debouncedGlobalQuery) {
      return { groups: [], totalDocs: 0, totalMatches: 0, truncated: false, durationMs: 0 };
    }
    const { candidateIds, usedIndex } = searchIndex.getCandidates(
      docs,
      debouncedGlobalQuery,
      options,
      { includeTitles }
    );
    return searchAcrossDocs(docs, folders, debouncedGlobalQuery, options, {
      folderScopeId,
      includeTitles,
      candidateIds,
      usedIndex,
    });
  }, [
    isOpen,
    scope,
    docs,
    folders,
    debouncedGlobalQuery,
    options,
    folderScopeId,
    includeTitles,
    contentTick,
    indexState.status,
  ]);

  // Keep activeMatchIdx within bounds when matches change
  useEffect(() => {
    if (scope !== 'doc') return;
    if (docResult.matches.length === 0) {
      setActiveMatchIdx(0);
    } else if (activeMatchIdx >= docResult.matches.length) {
      setActiveMatchIdx(0);
    }
  }, [scope, docResult.matches.length, activeMatchIdx]);

  // Reset active match when query or doc changes
  useEffect(() => {
    setActiveMatchIdx(0);
  }, [debouncedDocQuery, options, activeDoc?.id]);

  // Sync non-invasive CSS highlights inside active editor
  useEffect(() => {
    if (!isOpen) return;
    const activeQ = scope === 'doc' ? debouncedDocQuery : debouncedGlobalQuery;
    if (!activeQ) {
      onClearHighlightsRef.current();
      return;
    }
    if (scope === 'doc') {
      const targetMatch = docResult.matches[activeMatchIdx];
      onHighlightActiveDocRef.current({
        query: activeQ,
        options,
        activeIndex: activeMatchIdx,
        scroll: Boolean(targetMatch),
        fallbackLine: targetMatch?.line,
        fallbackSnippet: targetMatch?.snippet,
      });
    } else {
      // In global mode, still highlight occurrences in the currently open doc without forcing scroll
      onHighlightActiveDocRef.current({
        query: activeQ,
        options,
        activeIndex: 0,
        scroll: false,
      });
    }
  }, [
    isOpen,
    scope,
    debouncedDocQuery,
    debouncedGlobalQuery,
    options,
    activeMatchIdx,
    activeDoc?.id,
    docResult.matches,
  ]);

  const activeError = scope === 'doc' ? docResult.error : globalResult.error;

  const stepMatch = (delta: 1 | -1) => {
    if (scope === 'doc') {
      if (docResult.matches.length === 0) return;
      const len = docResult.matches.length;
      const nextIdx = (activeMatchIdx + delta + len) % len;
      setActiveMatchIdx(nextIdx);
      const target = docResult.matches[nextIdx];
      onHighlightActiveDoc({
        query: debouncedDocQuery,
        options,
        activeIndex: nextIdx,
        scroll: true,
        fallbackLine: target?.line,
        fallbackSnippet: target?.snippet,
      });
    } else if (globalResult.groups.length > 0) {
      // Jump to first match of first matching doc on Enter in global mode
      const firstGroup = globalResult.groups[0];
      const firstHit = firstGroup.matches[0];
      if (firstHit) {
        onJumpToMatch({
          docId: firstGroup.doc.id,
          query: debouncedGlobalQuery,
          options,
          occurrenceIndex: firstHit.index,
          line: firstHit.line,
          snippet: firstHit.snippet,
        });
      } else {
        onJumpToMatch({
          docId: firstGroup.doc.id,
          query: '',
          options,
          occurrenceIndex: 0,
          line: 1,
          snippet: '',
        });
      }
    }
  };

  const handleReplaceCurrent = () => {
    if (!activeDoc || !query || scope !== 'doc') return;
    const liveContent = getLiveActiveContent();
    // Re-match synchronously against latest live content if debounced query or editor content lagged
    const needsFresh =
      query !== debouncedDocQuery || liveContent !== activeDoc.content;
    const freshRes = needsFresh
      ? searchInText(liveContent, query, options)
      : docResult;
    if (freshRes.error) {
      onNotify('error', freshRes.error);
      return;
    }
    if (freshRes.matches.length === 0) return;
    const freshTarget = freshRes.matches[Math.min(activeMatchIdx, freshRes.matches.length - 1)];
    if (!freshTarget) return;
    const res = replaceSingleMatch(liveContent, query, freshTarget, replaceText, options);
    if (res.error) {
      onNotify('error', res.error);
      return;
    }
    if (res.replaced) {
      onApplyDocContent(activeDoc.id, res.nextText);
      setContentTick((t) => t + 1);
    }
  };

  const handleReplaceAllInActiveDoc = () => {
    if (!activeDoc || !query) return;
    const liveContent = getLiveActiveContent();
    const res = replaceAllMatches(liveContent, query, replaceText, options);
    if (res.error) {
      onNotify('error', res.error);
      return;
    }
    if (res.count === 0) {
      onNotify('error', '当前文档没有可替换的匹配项');
      return;
    }
    onApplyDocContent(
      activeDoc.id,
      res.nextText,
      `批量替换前自动备份（${res.count} 处）`
    );
    setContentTick((t) => t + 1);
    onNotify('success', `已在当前文档替换 ${res.count} 处`);
  };

  const handleReplaceAllInSpecificDoc = (group: GlobalDocMatchGroup) => {
    if (!query) return;
    const sourceText =
      activeDoc && activeDoc.id === group.doc.id ? getLiveActiveContent() : group.doc.content;
    const res = replaceAllMatches(sourceText, query, replaceText, options);
    if (res.error) {
      onNotify('error', res.error);
      return;
    }
    if (res.count === 0) return;
    onApplyDocContent(
      group.doc.id,
      res.nextText,
      `全局替换单篇前自动备份（${res.count} 处）`
    );
    setContentTick((t) => t + 1);
    onNotify('success', `已在《${group.doc.title}》替换 ${res.count} 处`);
  };

  const handleReplaceAllGlobal = () => {
    if (!query || globalResult.groups.length === 0) return;
    if (globalResult.error) {
      onNotify('error', globalResult.error);
      return;
    }
    const updates: Array<{ docId: string; nextContent: string; count: number }> = [];
    let totalCount = 0;
    for (const group of globalResult.groups) {
      const sourceText =
        activeDoc && activeDoc.id === group.doc.id ? getLiveActiveContent() : group.doc.content;
      const res = replaceAllMatches(sourceText, query, replaceText, options);
      if (res.error) {
        onNotify('error', res.error);
        return;
      }
      if (res.count > 0 && res.nextText !== sourceText) {
        updates.push({ docId: group.doc.id, nextContent: res.nextText, count: res.count });
        totalCount += res.count;
      }
    }
    setConfirmGlobalReplace(false);
    if (updates.length === 0) {
      onNotify('error', '没有可替换的正文匹配项');
      return;
    }
    onApplyGlobalReplacements(
      updates,
      `跨文档替换 ${updates.length} 篇共 ${totalCount} 处`
    );
    setContentTick((t) => t + 1);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, isReplace = false) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (confirmGlobalReplace) {
        setConfirmGlobalReplace(false);
      } else {
        onClose();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isReplace) {
        if (scope === 'doc') {
          if (e.ctrlKey || e.metaKey) {
            handleReplaceAllInActiveDoc();
          } else {
            handleReplaceCurrent();
          }
        }
      } else {
        stepMatch(e.shiftKey ? -1 : 1);
      }
    }
  };

  const toggleOption = (key: keyof SearchOptions) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allGroupsCollapsed =
    globalResult.groups.length > 0 &&
    globalResult.groups.every((g) => Boolean(collapsedDocIds[g.doc.id]));

  const toggleAllGroups = () => {
    if (allGroupsCollapsed) {
      setCollapsedDocIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of globalResult.groups) next[g.doc.id] = true;
      setCollapsedDocIds(next);
    }
  };

  const toggleDocGroup = (docId: string) => {
    setCollapsedDocIds((prev) => ({ ...prev, [docId]: !prev[docId] }));
  };

  if (!isOpen) return null;

  const docCountLabel = !query
    ? ''
    : docResult.error
      ? '正则错误'
      : docResult.matches.length === 0
        ? '无结果'
        : `${activeMatchIdx + 1} / ${docResult.matches.length}${docResult.truncated ? '+' : ''}`;

  const globalDocsWithBodyHits = globalResult.groups.filter((g) => g.matches.length > 0).length;

  return (
    <div
      id="search-replace-bar"
      className={`absolute top-2 right-2 sm:right-4 z-30 flex flex-col rounded-xl border border-slate-700/90 theme-light:border-slate-300 bg-slate-900/96 theme-light:bg-white/98 backdrop-blur-md shadow-2xl overflow-hidden transition-[width] duration-150 ${
        scope === 'global'
          ? 'w-[min(560px,calc(100%-16px))]'
          : 'w-[min(450px,calc(100%-16px))]'
      }`}
    >
      {/* Top Row: Scope switch + controls */}
      <div className="flex items-start gap-1.5 p-2">
        {/* Collapse / Expand Replace Row */}
        <button
          type="button"
          onClick={() => onToggleReplace(!showReplace)}
          title={showReplace ? '折叠替换栏' : '展开替换栏 (Ctrl+H)'}
          className="mt-1 p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:text-slate-500 theme-light:hover:text-slate-900 theme-light:hover:bg-slate-100 transition-colors shrink-0"
        >
          {showReplace ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          {/* Search Input Row */}
          <div className="flex items-center gap-1.5">
            <div
              className={`flex-1 min-w-0 flex items-center gap-1 px-2 py-1 rounded-lg border bg-slate-950/90 theme-light:bg-slate-50 transition-colors ${
                activeError
                  ? 'border-rose-500/80 ring-1 ring-rose-500/30'
                  : 'border-slate-700/80 theme-light:border-slate-300 focus-within:border-sky-500/80 focus-within:ring-1 focus-within:ring-sky-500/30'
              }`}
            >
              <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => handleInputKeyDown(e, false)}
                placeholder={scope === 'doc' ? '在当前文档中查找...' : '在所有文档中全局搜索...'}
                className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 theme-light:text-slate-900 placeholder-slate-500 focus:outline-none font-mono"
              />

              {/* Match Case */}
              <button
                type="button"
                onClick={() => toggleOption('caseSensitive')}
                title="区分大小写 (Aa)"
                className={`px-1 py-0.5 rounded text-[11px] font-mono font-semibold leading-none transition-colors shrink-0 ${
                  options.caseSensitive
                    ? 'bg-sky-500/25 text-sky-300 theme-light:bg-sky-100 theme-light:text-sky-700 ring-1 ring-sky-500/50'
                    : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800 theme-light:hover:text-slate-800 theme-light:hover:bg-slate-200'
                }`}
              >
                Aa
              </button>

              {/* Whole Word */}
              <button
                type="button"
                onClick={() => toggleOption('wholeWord')}
                title="全字匹配"
                className={`px-1 py-0.5 rounded text-[11px] font-mono font-semibold leading-none underline decoration-1 underline-offset-2 transition-colors shrink-0 ${
                  options.wholeWord
                    ? 'bg-sky-500/25 text-sky-300 theme-light:bg-sky-100 theme-light:text-sky-700 ring-1 ring-sky-500/50'
                    : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800 theme-light:hover:text-slate-800 theme-light:hover:bg-slate-200'
                }`}
              >
                ab
              </button>

              {/* Regex */}
              <button
                type="button"
                onClick={() => toggleOption('useRegex')}
                title="使用正则表达式 (支持 $1/$2/\\n/\\t 替换)"
                className={`px-1 py-0.5 rounded text-[11px] font-mono font-semibold leading-none transition-colors shrink-0 ${
                  options.useRegex
                    ? 'bg-sky-500/25 text-sky-300 theme-light:bg-sky-100 theme-light:text-sky-700 ring-1 ring-sky-500/50'
                    : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800 theme-light:hover:text-slate-800 theme-light:hover:bg-slate-200'
                }`}
              >
                .*
              </button>
            </div>

            {/* Scope Toggle: 本文 | 全局 */}
            <div className="flex items-center p-0.5 rounded-lg bg-slate-950/90 theme-light:bg-slate-100 border border-slate-700/70 theme-light:border-slate-300 shrink-0">
              <button
                type="button"
                onClick={() => onChangeScope('doc')}
                title="仅搜索当前文档 (Ctrl+F)"
                className={`px-1.5 py-0.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                  scope === 'doc'
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                本文
              </button>
              <button
                type="button"
                onClick={() => onChangeScope('global')}
                title="跨文档全局搜索 (Ctrl+Shift+F)"
                className={`px-1.5 py-0.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                  scope === 'global'
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                全局
              </button>
            </div>

            {/* Close */}
            <button
              type="button"
              onClick={onClose}
              title="关闭 (ESC)"
              className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:text-slate-500 theme-light:hover:text-slate-900 theme-light:hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Doc Mode Status / Nav Strip */}
          {scope === 'doc' && (
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span
                className={`text-[11px] truncate ${
                  activeError
                    ? 'text-rose-400 theme-light:text-rose-600'
                    : 'text-slate-400 theme-light:text-slate-500'
                }`}
              >
                {activeError ? activeError : docCountLabel || 'Enter 下一个 · Shift+Enter 上一个'}
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  disabled={docResult.matches.length === 0}
                  onClick={() => stepMatch(-1)}
                  title="上一个匹配 (Shift+Enter)"
                  className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 disabled:opacity-35 disabled:pointer-events-none"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={docResult.matches.length === 0}
                  onClick={() => stepMatch(1)}
                  title="下一个匹配 (Enter)"
                  className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 disabled:opacity-35 disabled:pointer-events-none"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Replace Row (Collapsible) */}
          {showReplace && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-700/80 theme-light:border-slate-300 bg-slate-950/90 theme-light:bg-slate-50 focus-within:border-sky-500/80 focus-within:ring-1 focus-within:ring-sky-500/30">
                  <Replace className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <input
                    ref={replaceInputRef}
                    type="text"
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    onKeyDown={(e) => handleInputKeyDown(e, true)}
                    placeholder={
                      options.useRegex
                        ? '替换为...（支持 $1, $2, \\n, \\t）'
                        : '替换为...'
                    }
                    className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 theme-light:text-slate-900 placeholder-slate-500 focus:outline-none font-mono"
                  />
                </div>

                {scope === 'doc' ? (
                  <>
                    <button
                      type="button"
                      disabled={docResult.matches.length === 0 || Boolean(docResult.error)}
                      onClick={handleReplaceCurrent}
                      title="替换当前匹配 (Enter)"
                      className="px-2 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-200 theme-light:text-slate-800 border border-slate-700 theme-light:border-slate-300 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    >
                      替换
                    </button>
                    <button
                      type="button"
                      disabled={docResult.matches.length === 0 || Boolean(docResult.error)}
                      onClick={handleReplaceAllInActiveDoc}
                      title="全部替换当前文档 (Ctrl+Enter)"
                      className="px-2 py-1 rounded-lg text-[11px] font-medium bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 theme-light:bg-sky-50 theme-light:hover:bg-sky-100 theme-light:text-sky-700 border border-sky-500/40 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <ReplaceAll className="w-3 h-3" />
                      <span>全部</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={globalDocsWithBodyHits === 0 || Boolean(globalResult.error)}
                    onClick={() => setConfirmGlobalReplace(true)}
                    title="跨文档全部替换（会先自动创建备份快照）"
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 theme-light:bg-amber-50 theme-light:hover:bg-amber-100 theme-light:text-amber-800 border border-amber-500/40 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ReplaceAll className="w-3 h-3" />
                    <span>全局替换</span>
                  </button>
                )}
              </div>

              {/* Inline Confirmation Bar for Global Multi-Doc Replace */}
              {scope === 'global' && confirmGlobalReplace && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-200 theme-light:text-amber-900">
                  <span className="truncate">
                    将替换 <strong>{globalDocsWithBodyHits}</strong> 篇共{' '}
                    <strong>{globalResult.totalMatches}{globalResult.truncated ? '+' : ''}</strong>{' '}
                    处（自动备份原文）
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmGlobalReplace(false)}
                      className="px-2 py-0.5 rounded bg-slate-800/80 hover:bg-slate-700 theme-light:bg-white theme-light:hover:bg-slate-100 text-slate-300 theme-light:text-slate-700"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={handleReplaceAllGlobal}
                      className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold"
                    >
                      确认替换
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Global Filter Row */}
          {scope === 'global' && (
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <FolderOpen className="w-3 h-3 text-slate-500 shrink-0" />
                <select
                  value={folderScopeId}
                  onChange={(e) => setFolderScopeId(e.target.value)}
                  className="max-w-[160px] bg-slate-950/80 theme-light:bg-slate-100 border border-slate-700/70 theme-light:border-slate-300 rounded px-1.5 py-0.5 text-[11px] text-slate-300 theme-light:text-slate-700 focus:outline-none truncate"
                >
                  <option value="all">全部目录</option>
                  <option value="unfiled">未归类</option>
                  {folderOptions.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-slate-400 theme-light:text-slate-600 cursor-pointer whitespace-nowrap select-none">
                  <input
                    type="checkbox"
                    checked={includeTitles}
                    onChange={(e) => setIncludeTitles(e.target.checked)}
                    className="rounded border-slate-600 text-sky-500 focus:ring-0 w-3 h-3"
                  />
                  <span>含标题</span>
                </label>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-slate-400 theme-light:text-slate-500">
                {globalResult.error ? (
                  <span className="text-rose-400 theme-light:text-rose-600 truncate max-w-[180px]">
                    {globalResult.error}
                  </span>
                ) : query ? (
                  <>
                    <span>
                      {globalResult.totalDocs} 篇 · {globalResult.totalMatches}
                      {globalResult.truncated ? '+' : ''} 处
                    </span>
                    {globalResult.groups.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleAllGroups}
                        className="text-sky-400 hover:text-sky-300 theme-light:text-sky-600 theme-light:hover:text-sky-700"
                      >
                        {allGroupsCollapsed ? '展开' : '折叠'}
                      </button>
                    )}
                  </>
                ) : indexState.status === 'indexing' ? (
                  <span>索引 {indexState.progress}%</span>
                ) : (
                  <span>{docs.filter((d) => !d.trashed).length} 篇可搜</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Global Search Results Panel */}
      {scope === 'global' && query && (
        <div className="border-t border-slate-800 theme-light:border-slate-200 max-h-[52vh] overflow-y-auto bg-slate-950/55 theme-light:bg-slate-50/70">
          {globalResult.error ? (
            <div className="p-4 text-xs text-rose-400 theme-light:text-rose-600 text-center">
              {globalResult.error}
            </div>
          ) : globalResult.groups.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              没有找到匹配项
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70 theme-light:divide-slate-200">
              {globalResult.groups.map((group) => {
                const isCollapsed = Boolean(collapsedDocIds[group.doc.id]);
                const isActive = activeDoc?.id === group.doc.id;
                return (
                  <div key={group.doc.id} className="py-0.5">
                    {/* Doc Group Header */}
                    <div
                      className={`group flex items-center justify-between gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-slate-800/60 theme-light:hover:bg-slate-200/70 ${
                        isActive ? 'bg-sky-500/8 theme-light:bg-sky-50/70' : ''
                      }`}
                      onClick={() => toggleDocGroup(group.doc.id)}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        )}
                        <FileText className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600 shrink-0" />
                        <span
                          className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 truncate"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToMatch({
                              docId: group.doc.id,
                              query: debouncedGlobalQuery,
                              options,
                              occurrenceIndex: 0,
                              line: group.matches[0]?.line || 1,
                              snippet: group.matches[0]?.snippet || '',
                            });
                          }}
                        >
                          {group.doc.title}
                        </span>
                        {group.folderPath && (
                          <span className="text-[10px] text-slate-500 truncate hidden sm:inline">
                            {group.folderPath}
                          </span>
                        )}
                        {group.titleMatched && group.matches.length === 0 && (
                          <span className="text-[10px] px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 theme-light:bg-sky-100 theme-light:text-sky-700 shrink-0">
                            标题命中
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {showReplace && group.matches.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReplaceAllInSpecificDoc(group);
                            }}
                            title="替换此文档中的全部匹配"
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded text-[10px] bg-sky-500/20 hover:bg-sky-500/35 text-sky-300 theme-light:bg-sky-100 theme-light:text-sky-700 transition-opacity"
                          >
                            替换此篇
                          </button>
                        )}
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700">
                          {group.matches.length}
                          {group.truncated ? '+' : ''}
                        </span>
                      </div>
                    </div>

                    {/* Doc Match Lines */}
                    {!isCollapsed && group.matches.length > 0 && (
                      <div className="pb-1">
                        {group.matches.map((m: SearchMatch) => (
                          <button
                            key={`${group.doc.id}-${m.start}-${m.end}`}
                            type="button"
                            onClick={() =>
                              onJumpToMatch({
                                docId: group.doc.id,
                                query: debouncedGlobalQuery,
                                options,
                                occurrenceIndex: m.index,
                                line: m.line,
                                snippet: m.snippet,
                              })
                            }
                            className="w-full text-left flex items-baseline gap-2 pl-7 pr-2.5 py-1 hover:bg-sky-500/12 theme-light:hover:bg-sky-100/70 transition-colors font-mono text-[11px] leading-snug"
                          >
                            <span className="text-[10px] text-slate-500 w-9 shrink-0 tabular-nums">
                              L{m.line}
                            </span>
                            <span className="text-slate-300 theme-light:text-slate-700 truncate flex-1">
                              {renderHighlightedSnippet(
                                m.snippet,
                                m.snippetMatchStart,
                                m.snippetMatchEnd
                              )}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {globalResult.truncated && (
                <div className="px-3 py-1.5 text-[10px] text-amber-400/90 theme-light:text-amber-700 text-center">
                  结果过多已截断显示（建议缩小目录范围或启用全字/正则筛选）
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
