import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Code2,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  History,
  Info,
  Play,
  RotateCcw,
  SearchCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { DocItem } from '../types';
import {
  AGENT_PROMPT_PRESETS,
  AgentExecutionResult,
  AgentLogEntry,
  DiffSegment,
  buildAgentSystemPrompt,
  executeAgentCommands,
  formatOutlineMarkdown,
  normalizeNewlines,
  removeCommandBlockLines,
  replaceCommandBlockLines,
} from '../services/agentPatchEngine';
import { getWorkspaceStorageKey } from '../services/workspace';

export interface AgentPeekTarget {
  line?: number;
  snippet?: string;
  label: string;
  errorCount?: number;
}

interface AgentReplaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPeekEditor: (target: AgentPeekTarget) => void;
  currentDoc: DocItem | null;
  onApplyContent: (newContent: string, summaryNote: string) => void;
  onExecutionSummaryChange?: (errCount: number, warnCount: number) => void;
}

type ModalTab = 'workbench' | 'prompts';
type LogFilter = 'all' | 'issues' | 'reads' | 'ok';

interface AgentHistoryEntry {
  id: string;
  time: number;
  summary: string;
  snapshot: string;
}

const SAMPLE_FIND_TEMPLATE = `<<<FIND>>>
要查找的原文精确片段（全文唯一）
<<<REPLACE>>>
替换后的文本
<<<END>>>`;

const SAMPLE_SEARCH_TEMPLATE = `<<<SEARCH>>>
关键词
<<<END>>>`;

const SAMPLE_CONTEXT_TEMPLATE = `<<<CONTEXT>>>
锚点文本
<<<OCCURRENCE>>>
1
<<<RADIUS>>>
160
<<<END>>>`;

function renderVisibleText(text: string, highlightWhitespace: boolean): string {
  if (!highlightWhitespace) return text;
  return text.replace(/\n/g, '↵\n').replace(/ /g, '·');
}

function renderDiffSegments(
  segments: DiffSegment[],
  mode: 'both' | 'expected' | 'actual' = 'both'
): React.ReactNode {
  return segments.map((seg, i) => {
    if (seg.kind === 'equal') {
      return <span key={i}>{seg.text}</span>;
    }
    if (seg.kind === 'del') {
      const cls =
        mode === 'expected'
          ? 'bg-amber-500/30 text-amber-100 theme-light:bg-amber-200 theme-light:text-amber-950 font-semibold rounded-[3px] px-0.5 ring-1 ring-amber-400/40'
          : 'bg-rose-500/25 text-rose-200 theme-light:bg-rose-100 theme-light:text-rose-800 line-through decoration-rose-400/80 rounded-[3px] px-0.5';
      return (
        <span key={i} className={cls}>
          {renderVisibleText(seg.text, mode !== 'both' || seg.text.trim() === '')}
        </span>
      );
    }
    const cls =
      mode === 'actual'
        ? 'bg-sky-500/30 text-sky-100 theme-light:bg-sky-200 theme-light:text-sky-950 font-semibold rounded-[3px] px-0.5 ring-1 ring-sky-400/40'
        : 'bg-emerald-500/25 text-emerald-200 theme-light:bg-emerald-100 theme-light:text-emerald-800 rounded-[3px] px-0.5';
    return (
      <span key={i} className={cls}>
        {renderVisibleText(seg.text, mode !== 'both' || seg.text.trim() === '')}
      </span>
    );
  });
}

export const AgentReplaceModal: React.FC<AgentReplaceModalProps> = ({
  isOpen,
  onClose,
  onPeekEditor,
  currentDoc,
  onApplyContent,
  onExecutionSummaryChange,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('workbench');
  const [commandsText, setCommandsText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [execResult, setExecResult] = useState<AgentExecutionResult | null>(null);
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [historyEntries, setHistoryEntries] = useState<AgentHistoryEntry[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Inline per-block edit & skip state
  const [skippedStartLines, setSkippedStartLines] = useState<Set<number>>(new Set());
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [editFind, setEditFind] = useState('');
  const [editReplace, setEditReplace] = useState('');
  const [editAnchorStart, setEditAnchorStart] = useState(false);
  const [editAnchorEnd, setEditAnchorEnd] = useState(false);

  // Prompt generator state
  const [presetIndex, setPresetIndex] = useState(0);
  const [taskText, setTaskText] = useState('');
  const [includeMeta, setIncludeMeta] = useState(true);

  const moreDropdownRef = useRef<HTMLDivElement>(null);
  const historyDropdownRef = useRef<HTMLDivElement>(null);
  const commandsRef = useRef<HTMLTextAreaElement>(null);
  const loadedDocIdRef = useRef<string | null>(null);
  const storageKey = currentDoc ? getWorkspaceStorageKey(`stackedit_agent_cmds_${currentDoc.id}`) : '';

  // Load saved command draft ONLY when switching documents (never wipe on peek/reopen)
  useEffect(() => {
    const docId = currentDoc?.id || null;
    if (loadedDocIdRef.current === docId) return;
    loadedDocIdRef.current = docId;

    setUndoStack([]);
    setHistoryEntries([]);
    setExecResult(null);
    setLogFilter('all');
    setMoreMenuOpen(false);
    setHistoryOpen(false);
    setSkippedStartLines(new Set());
    setEditingLogId(null);
    onExecutionSummaryChange?.(0, 0);

    if (docId) {
      try {
        const saved = localStorage.getItem(getWorkspaceStorageKey(`stackedit_agent_cmds_${docId}`)) || '';
        setCommandsText(saved);
      } catch {
        setCommandsText('');
      }
    } else {
      setCommandsText('');
    }
  }, [currentDoc?.id, onExecutionSummaryChange]);

  // Persist draft commands per doc (remove empty key so localStorage never accumulates blank entries)
  useEffect(() => {
    if (!storageKey) return;
    try {
      if (commandsText === '') {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(storageKey, commandsText);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [commandsText, storageKey]);

  // Close menus on outside click
  useEffect(() => {
    if (!moreMenuOpen && !historyOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (moreDropdownRef.current && !moreDropdownRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
      if (historyDropdownRef.current && !historyDropdownRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [moreMenuOpen, historyOpen]);

  // Escape closes/hides modal cleanly
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const docStats = useMemo(() => {
    const text = normalizeNewlines(currentDoc?.content || '');
    return { chars: text.length, lines: text ? text.split('\n').length : 0 };
  }, [currentDoc?.content]);

  const cmdLineCount = useMemo(
    () => (commandsText ? commandsText.split('\n').length : 0),
    [commandsText]
  );

  const generatedPrompt = useMemo(() => {
    if (!currentDoc) return '';
    return buildAgentSystemPrompt({
      presetIndex,
      taskText,
      docTitle: currentDoc.title,
      articleContent: currentDoc.content,
      includeMeta,
    });
  }, [presetIndex, taskText, includeMeta, currentDoc]);

  const filteredLogs = useMemo(() => {
    if (!execResult) return [];
    if (logFilter === 'issues') {
      return execResult.logs.filter((l) => l.type === 'err' || l.type === 'warn');
    }
    if (logFilter === 'reads') {
      return execResult.logs.filter((l) => l.type === 'info');
    }
    if (logFilter === 'ok') {
      return execResult.logs.filter((l) => l.type === 'ok');
    }
    return execResult.logs;
  }, [execResult, logFilter]);

  if (!isOpen) return null;

  const flashFeedback = (msg: string) => {
    setActionFeedback(msg);
    window.setTimeout(() => {
      setActionFeedback((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  const markCopied = (key: string, label?: string) => {
    setCopiedKey(key);
    if (label) flashFeedback(label);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const copyText = async (text: string, key: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      markCopied(key, label);
    } catch {
      flashFeedback('复制失败，请手动复制');
    }
  };

  const handleRun = (
    preview: boolean,
    opts?: { commands?: string; skipLines?: Set<number>; keepFilter?: boolean }
  ) => {
    if (!currentDoc) return;
    const before = currentDoc.content;
    const activeCommands = opts?.commands ?? commandsText;
    const activeSkipLines = opts?.skipLines ?? skippedStartLines;
    const result = executeAgentCommands(before, activeCommands, {
      preview,
      useRegex,
      skipStartLines: activeSkipLines,
    });
    setExecResult(result);
    onExecutionSummaryChange?.(result.summary.err, result.summary.warn);

    // Focus filter directly on problems when errors/warnings occur, otherwise show all
    if (!opts?.keepFilter) {
      if (result.summary.err > 0 || result.summary.warn > 0) {
        setLogFilter('issues');
      } else {
        setLogFilter('all');
      }
    }

    if (!preview && result.changed) {
      setUndoStack((prev) => [...prev.slice(-19), before]);
      const summaryLabel = `成功 ${result.summary.ok} · 警告 ${result.summary.warn} · 失败 ${result.summary.err}`;
      setHistoryEntries((prev) => [
        {
          id: `hist-${Date.now()}`,
          time: Date.now(),
          summary: summaryLabel,
          snapshot: before,
        },
        ...prev.slice(0, 29),
      ]);
      onApplyContent(
        result.article,
        `Agent 替换（成功 ${result.summary.ok}${result.summary.warn ? ` · 警告 ${result.summary.warn}` : ''}${result.summary.err ? ` · 失败 ${result.summary.err}` : ''}）`
      );
      flashFeedback(
        result.summary.err > 0 || result.summary.warn > 0
          ? `已应用 ${result.summary.ok} 项，另有 ${result.summary.err + result.summary.warn} 项待处理`
          : `已应用全部 ${result.summary.ok} 项修改`
      );
    } else if (preview) {
      flashFeedback(
        `检查完成：成功 ${result.summary.ok} · 警告 ${result.summary.warn} · 失败 ${result.summary.err}`
      );
    }
  };

  const shiftSkippedLines = (
    prev: Set<number>,
    pivotStartLine: number,
    oldEndLine: number,
    delta: number
  ): Set<number> => {
    const next = new Set<number>();
    prev.forEach((line) => {
      if (line >= pivotStartLine && line <= oldEndLine) return;
      if (line > oldEndLine) {
        next.add(line + delta);
      } else {
        next.add(line);
      }
    });
    return next;
  };

  const openInlineEditor = (log: AgentLogEntry, overrideFind?: string) => {
    if (!log.startLine || !log.endLine) return;
    setEditingLogId(log.id);
    setEditFind(overrideFind !== undefined ? overrideFind : (log.rawFind ?? ''));
    setEditReplace(log.rawReplace ?? '');
    setEditAnchorStart(Boolean(log.anchorStart));
    setEditAnchorEnd(Boolean(log.anchorEnd));
  };

  const handleSaveInlineEdit = (log: AgentLogEntry) => {
    if (!log.startLine || !log.endLine) return;
    const oldLineCount = normalizeNewlines(commandsText).split('\n').length;
    const nextCommands = replaceCommandBlockLines(
      commandsText,
      log.startLine,
      log.endLine,
      editFind,
      editReplace,
      editAnchorStart,
      editAnchorEnd
    );
    const newLineCount = normalizeNewlines(nextCommands).split('\n').length;
    const nextSkipped = shiftSkippedLines(
      skippedStartLines,
      log.startLine,
      log.endLine,
      newLineCount - oldLineCount
    );
    setCommandsText(nextCommands);
    setSkippedStartLines(nextSkipped);
    setEditingLogId(null);
    handleRun(true, { commands: nextCommands, skipLines: nextSkipped, keepFilter: true });
    flashFeedback(`已更新 ${log.tag} 并重新检查`);
  };

  const handleToggleSkip = (log: AgentLogEntry) => {
    if (!log.startLine) return;
    const nextSkipped = new Set<number>(skippedStartLines);
    const wasSkipped = nextSkipped.has(log.startLine);
    if (wasSkipped) {
      nextSkipped.delete(log.startLine);
    } else {
      nextSkipped.add(log.startLine);
    }
    setSkippedStartLines(nextSkipped);
    handleRun(true, { skipLines: nextSkipped, keepFilter: true });
    flashFeedback(wasSkipped ? `已恢复 ${log.tag}` : `已跳过 ${log.tag}`);
  };

  const handleRemoveBlock = (log: AgentLogEntry) => {
    if (!log.startLine || !log.endLine) return;
    const oldLineCount = normalizeNewlines(commandsText).split('\n').length;
    const nextCommands = removeCommandBlockLines(commandsText, log.startLine, log.endLine);
    const newLineCount = normalizeNewlines(nextCommands).split('\n').length;
    const nextSkipped = shiftSkippedLines(
      skippedStartLines,
      log.startLine,
      log.endLine,
      newLineCount - oldLineCount
    );
    setCommandsText(nextCommands);
    setSkippedStartLines(nextSkipped);
    setEditingLogId(null);
    handleRun(true, { commands: nextCommands, skipLines: nextSkipped, keepFilter: true });
    flashFeedback(`已删除 ${log.tag} 并重新检查`);
  };

  const handleUndo = () => {
    if (undoStack.length === 0 || !currentDoc) return;
    const prevContent = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    onApplyContent(prevContent, '撤销上次 Agent 替换');
    setExecResult(null);
    onExecutionSummaryChange?.(0, 0);
    flashFeedback('已撤销上一次替换');
  };

  const handleRollbackHistory = (entry: AgentHistoryEntry) => {
    if (!currentDoc) return;
    setUndoStack((prev) => [...prev.slice(-19), currentDoc.content]);
    onApplyContent(
      entry.snapshot,
      `回滚到 ${new Date(entry.time).toLocaleTimeString()} 执行前`
    );
    setHistoryOpen(false);
    flashFeedback(`已回滚至 ${new Date(entry.time).toLocaleTimeString()} 执行前`);
  };

  const jumpToCommandLine = (lineNum: number) => {
    const el = commandsRef.current;
    if (!el) return;
    const lines = commandsText.split('\n');
    const safeIdx = Math.max(0, Math.min(lineNum - 1, lines.length - 1));
    let start = 0;
    for (let i = 0; i < safeIdx; i++) {
      start += lines[i].length + 1;
    }
    const end = start + (lines[safeIdx]?.length || 0);
    el.focus();
    el.setSelectionRange(start, end);
    const approxLineHeight = 19.5;
    el.scrollTop = Math.max(0, safeIdx * approxLineHeight - el.clientHeight * 0.35);
    flashFeedback(`已定位到指令第 ${safeIdx + 1} 行`);
  };

  const handlePeekFromLog = (log: AgentLogEntry) => {
    const kindText =
      log.type === 'err'
        ? '疑似匹配'
        : log.type === 'warn'
          ? '多处首项'
          : log.type === 'info'
            ? '检索命中'
            : '已修改';
    onPeekEditor({
      line: log.hitLine,
      snippet: log.hitSnippet,
      label: `${log.tag} ${kindText}${log.hitLine ? ` · 行 ${log.hitLine}` : ''}`,
      errorCount: execResult ? execResult.summary.err + execResult.summary.warn : 0,
    });
  };

  const appendTemplate = (tpl: string) => {
    setCommandsText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${tpl}` : tpl));
    window.requestAnimationFrame(() => commandsRef.current?.focus());
  };

  const handleDownloadCurrentMd = () => {
    if (!currentDoc) return;
    const blob = new Blob([currentDoc.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentDoc.title.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 500);
    flashFeedback('已下载 .md 文件');
  };

  const hasIssues = Boolean(
    execResult && (execResult.summary.err > 0 || execResult.summary.warn > 0)
  );
  const hasReads = Boolean(execResult && execResult.summary.info > 0);
  const primaryEchoText = execResult?.errorEchoReport || '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        id="agent-replace-modal"
        className="w-full max-w-4xl h-[86vh] bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Single-Row Top Header with Close Button Strictly at Top-Right */}
        <div className="px-4 py-3 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between gap-3 bg-slate-950/60 theme-light:bg-slate-50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-violet-500/15 text-violet-400 theme-light:text-violet-600 shrink-0">
              <Wand2 className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex items-baseline gap-2 flex-wrap sm:flex-nowrap">
              <h2 className="text-sm font-semibold text-slate-100 theme-light:text-slate-900 whitespace-nowrap shrink-0">
                AI 指令替换
              </h2>
              {currentDoc && (
                <span className="text-xs text-slate-400 theme-light:text-slate-500 truncate max-w-52 tabular-nums">
                  {currentDoc.title} · {docStats.lines} 行 · {docStats.chars.toLocaleString()} 字
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center bg-slate-800/80 theme-light:bg-slate-200/80 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('workbench')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === 'workbench'
                    ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                执行台
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('prompts')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-1 ${
                  activeTab === 'prompts'
                    ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>提示词</span>
              </button>
            </div>

            {currentDoc && (
              <button
                type="button"
                onClick={() =>
                  onPeekEditor({
                    label: '已暂隐工作台，可随时返回',
                    errorCount: execResult
                      ? execResult.summary.err + execResult.summary.warn
                      : 0,
                  })
                }
                title="暂时隐藏对话框去查看或编辑原文，草稿与日志会保留"
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200 whitespace-nowrap shrink-0 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>暂隐看原文</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              title="关闭 (Esc)"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200 transition-colors shrink-0 ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Transient Action Feedback Strip */}
        {actionFeedback && (
          <div className="px-4 py-1.5 bg-violet-500/10 border-b border-violet-500/20 text-[11px] text-violet-300 theme-light:text-violet-700 shrink-0">
            {actionFeedback}
          </div>
        )}

        {!currentDoc ? (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
            请先在主界面打开一篇文档后再执行指令替换
          </div>
        ) : activeTab === 'workbench' ? (
          <div className="flex-1 min-h-0 flex flex-col divide-y divide-slate-800 theme-light:divide-slate-200">
            {/* Upper Pane: Command Paste & Edit */}
            <section className="flex-1 min-h-[38%] flex flex-col p-4 gap-2.5">
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 whitespace-nowrap">
                    粘贴 AI 指令
                  </span>
                  <button
                    type="button"
                    onClick={() => appendTemplate(SAMPLE_FIND_TEMPLATE)}
                    className="text-[11px] font-mono text-slate-400 hover:text-violet-400 theme-light:hover:text-violet-600 whitespace-nowrap transition-colors"
                  >
                    + 替换块
                  </button>
                  <div className="relative" ref={moreDropdownRef}>
                    <button
                      type="button"
                      onClick={() => setMoreMenuOpen((v) => !v)}
                      className="text-[11px] text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 flex items-center gap-0.5 whitespace-nowrap"
                    >
                      <span>更多</span>
                      <ChevronDown className="w-3 h-3" />
                    </button>
                    {moreMenuOpen && (
                      <div className="absolute left-0 mt-1.5 w-48 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 shadow-xl py-1 z-30 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            appendTemplate(SAMPLE_SEARCH_TEMPLATE);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                        >
                          插入 SEARCH 块
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            appendTemplate(SAMPLE_CONTEXT_TEMPLATE);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                        >
                          插入 CONTEXT 块
                        </button>
                        <label className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={useRegex}
                            onChange={(e) => setUseRegex(e.target.checked)}
                            className="accent-violet-500"
                          />
                          <span>SEARCH 启用正则</span>
                        </label>
                        <div className="my-1 border-t border-slate-800 theme-light:border-slate-200" />
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            void copyText(currentDoc.content, 'doc-raw', '已复制当前原文');
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                        >
                          复制原文（Markdown）
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            const ol = formatOutlineMarkdown(currentDoc.content, false);
                            void copyText(ol || '（无标题）', 'doc-ol', '已复制目录大纲');
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                        >
                          复制目录大纲
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            handleDownloadCurrentMd();
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5 text-emerald-400" />
                          <span>下载为 .md</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {undoStack.length > 0 && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-amber-400 theme-light:text-amber-700 hover:bg-amber-500/10 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span className="tabular-nums">撤销 ({undoStack.length})</span>
                    </button>
                  )}

                  {historyEntries.length > 0 && (
                    <div className="relative" ref={historyDropdownRef}>
                      <button
                        type="button"
                        onClick={() => setHistoryOpen((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 hover:bg-slate-800 theme-light:hover:bg-slate-100 whitespace-nowrap"
                      >
                        <History className="w-3 h-3" />
                        <span className="tabular-nums">记录 ({historyEntries.length})</span>
                      </button>
                      {historyOpen && (
                        <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 shadow-xl py-1 z-30 max-h-64 overflow-y-auto">
                          {historyEntries.map((h) => (
                            <div
                              key={h.id}
                              className="px-3 py-2 border-b last:border-b-0 border-slate-800 theme-light:border-slate-100 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <div className="text-slate-200 theme-light:text-slate-800 truncate">
                                  {h.summary}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                                  {new Date(h.time).toLocaleTimeString()}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRollbackHistory(h)}
                                className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 shrink-0"
                              >
                                回滚
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <textarea
                ref={commandsRef}
                value={commandsText}
                onChange={(e) => setCommandsText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = commandsRef.current;
                    if (!el) return;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const nextVal =
                      commandsText.slice(0, start) + '  ' + commandsText.slice(end);
                    setCommandsText(nextVal);
                    window.requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                    });
                    return;
                  }
                  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Enter') {
                    e.preventDefault();
                    handleRun(true);
                  } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleRun(false);
                  }
                }}
                spellCheck={false}
                placeholder={`在此粘贴 AI 输出的指令块（支持 \`\`\`text 代码围栏、多文件 <<<FILE: 文件名>>>、以及 <<<SOF>>> / <<<EOF>>> 首尾锚点）\n快捷键：Ctrl/Cmd+Shift+Enter 检查 · Ctrl/Cmd+Enter 应用`}
                className="flex-1 min-h-28 w-full p-3 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 text-xs font-mono leading-[19.5px] text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-none"
              />

              <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setCommandsText('');
                      setExecResult(null);
                      setSkippedStartLines(new Set());
                      setEditingLogId(null);
                      onExecutionSummaryChange?.(0, 0);
                    }}
                    disabled={!commandsText.trim()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 hover:bg-slate-800 theme-light:hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>清空</span>
                  </button>
                  {cmdLineCount > 0 && (
                    <span className="text-[11px] text-slate-500 tabular-nums font-mono">
                      {cmdLineCount} 行
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRun(true)}
                    disabled={!commandsText.trim()}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors"
                  >
                    <SearchCheck className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600" />
                    <span>检查</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRun(false)}
                    disabled={!commandsText.trim()}
                    className="px-4 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>应用修改</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Lower Pane: Minimal Echo & Contextual Jump Actions */}
            <section className="flex-1 min-h-[40%] flex flex-col bg-slate-950/35 theme-light:bg-slate-50/60">
              <div className="px-4 py-2.5 border-b border-slate-800/80 theme-light:border-slate-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <div className="flex items-center gap-3 min-w-0 flex-wrap">
                  <span className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 whitespace-nowrap">
                    执行回显
                  </span>

                  {execResult && (
                    <span className="text-[11px] text-slate-400 theme-light:text-slate-500 tabular-nums whitespace-nowrap">
                      成功 {execResult.summary.ok}
                      <span className="mx-1.5">·</span>
                      警告{' '}
                      <span
                        className={
                          execResult.summary.warn > 0
                            ? 'text-amber-400 theme-light:text-amber-600 font-semibold'
                            : ''
                        }
                      >
                        {execResult.summary.warn}
                      </span>
                      <span className="mx-1.5">·</span>
                      失败{' '}
                      <span
                        className={
                          execResult.summary.err > 0
                            ? 'text-rose-400 theme-light:text-rose-600 font-semibold'
                            : ''
                        }
                      >
                        {execResult.summary.err}
                      </span>
                      {execResult.summary.info > 0 && (
                        <>
                          <span className="mx-1.5">·</span>
                          检索 {execResult.summary.info}
                        </>
                      )}
                    </span>
                  )}

                  {execResult && execResult.logs.length > 1 && (
                    <div className="flex items-center gap-0.5 bg-slate-900 theme-light:bg-slate-200/70 p-0.5 rounded-lg text-[11px]">
                      {(
                        [
                          { id: 'all', label: '全部' },
                          ...(hasIssues ? [{ id: 'issues', label: '问题' }] : []),
                          ...(hasReads ? [{ id: 'reads', label: '检索' }] : []),
                          ...(execResult.summary.ok > 0 ? [{ id: 'ok', label: '已改' }] : []),
                        ] as Array<{ id: LogFilter; label: string }>
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setLogFilter(tab.id)}
                          className={`px-2 py-0.5 rounded-md transition-colors whitespace-nowrap ${
                            logFilter === tab.id
                              ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 font-medium'
                              : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {execResult && primaryEchoText ? (
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(primaryEchoText, 'echo-err', '已复制精简错误回显')
                      }
                      className="px-3 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-300 theme-light:text-violet-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      {copiedKey === 'echo-err' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <ClipboardCopy className="w-3.5 h-3.5" />
                      )}
                      <span className="tabular-nums">
                        {copiedKey === 'echo-err'
                          ? '已复制'
                          : `复制${hasIssues ? '错误回显' : '回显'} (${primaryEchoText.length}字)`}
                      </span>
                    </button>
                  ) : execResult?.echoReport ? (
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(execResult.echoReport, 'echo-ok', '已复制简短回显')
                      }
                      className="text-[11px] text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 whitespace-nowrap"
                    >
                      {copiedKey === 'echo-ok' ? '已复制简报' : '复制简报'}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70 theme-light:divide-slate-200">
                {!execResult ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 py-8 text-xs text-slate-500 gap-1.5">
                    <Terminal className="w-5 h-5 opacity-40" />
                    <p>粘贴指令并点击「应用修改」或「检查」。</p>
                    <p className="text-[11px] text-slate-600 theme-light:text-slate-400">
                      报错时会高亮显示真实差异字符（不省略），支持一键采用原文片段、手动编辑或跳过单条替换。
                    </p>
                  </div>
                ) : filteredLogs.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 py-8">
                    当前筛选下暂无条目
                  </div>
                ) : (
                  filteredLogs.map((log) => {
                    const isEditing = editingLogId === log.id;
                    const canEditBlock =
                      log.kind === 'replace' && Boolean(log.startLine && log.endLine);

                    return (
                      <div
                        key={log.id}
                        className={`px-4 py-2.5 text-xs transition-colors space-y-2 ${
                          log.skipped
                            ? 'opacity-65 bg-slate-900/20 theme-light:bg-slate-100/60'
                            : 'hover:bg-slate-900/40 theme-light:hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            {log.skipped ? (
                              <Ban className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            ) : log.type === 'ok' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 theme-light:text-emerald-600 shrink-0" />
                            ) : log.type === 'warn' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 theme-light:text-amber-600 shrink-0" />
                            ) : log.type === 'err' ? (
                              <XCircle className="w-3.5 h-3.5 text-rose-400 theme-light:text-rose-600 shrink-0" />
                            ) : (
                              <Info className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600 shrink-0" />
                            )}
                            <span className="font-mono font-semibold text-slate-200 theme-light:text-slate-800 shrink-0 tabular-nums">
                              {log.tag}
                            </span>
                            {log.fileLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 theme-light:bg-violet-50 theme-light:text-violet-700 font-mono text-[10px] max-w-44 truncate">
                                {log.fileLabel}
                              </span>
                            )}
                            {log.anchorNote && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${
                                  log.anchorWarn
                                    ? 'bg-amber-500/15 text-amber-300 theme-light:bg-amber-50 theme-light:text-amber-700'
                                    : 'bg-sky-500/15 text-sky-300 theme-light:bg-sky-50 theme-light:text-sky-700'
                                }`}
                              >
                                {log.anchorNote}
                              </span>
                            )}
                            <span className="text-slate-300 theme-light:text-slate-700 break-words">
                              {log.message}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            {canEditBlock && (
                              <button
                                type="button"
                                onClick={() =>
                                  isEditing ? setEditingLogId(null) : openInlineEditor(log)
                                }
                                title="手动编辑这条替换指令的 FIND / REPLACE"
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                                  isEditing
                                    ? 'bg-violet-500/25 text-violet-200 theme-light:bg-violet-100 theme-light:text-violet-800'
                                    : 'bg-slate-800/80 hover:bg-violet-500/20 theme-light:bg-slate-100 theme-light:hover:bg-violet-50 text-violet-300 theme-light:text-violet-700'
                                }`}
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>{isEditing ? '收起编辑' : '手动编辑'}</span>
                              </button>
                            )}

                            {canEditBlock && !isEditing && (
                              <button
                                type="button"
                                onClick={() => handleToggleSkip(log)}
                                title={log.skipped ? '恢复执行此替换块' : '本次跳过此替换块'}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] whitespace-nowrap transition-colors"
                              >
                                <Ban className="w-3 h-3" />
                                <span>{log.skipped ? '恢复' : '跳过'}</span>
                              </button>
                            )}

                            {log.hitLine && (
                              <button
                                type="button"
                                onClick={() => handlePeekFromLog(log)}
                                title="暂隐工作台，跳转到主界面原文对应位置"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800/80 hover:bg-sky-500/20 theme-light:bg-slate-100 theme-light:hover:bg-sky-50 text-sky-300 theme-light:text-sky-700 text-[11px] font-medium whitespace-nowrap transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span className="tabular-nums">
                                  {log.type === 'ok' ? '看原文' : '定位原文'} L{log.hitLine}
                                </span>
                              </button>
                            )}

                            {log.cmdLine && (log.type === 'err' || log.type === 'warn') && (
                              <button
                                type="button"
                                onClick={() => jumpToCommandLine(log.cmdLine!)}
                                title="定位到上方指令输入框对应行自行修改"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] whitespace-nowrap transition-colors"
                              >
                                <Code2 className="w-3 h-3" />
                                <span className="tabular-nums">指令 L{log.cmdLine}</span>
                              </button>
                            )}

                            {log.copyText && (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(log.copyText!, log.id, '已复制该条回显')
                                }
                                className="px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] whitespace-nowrap transition-colors"
                              >
                                {copiedKey === log.id ? '已复制' : '复制'}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Focused character-level inline diff (never elides changed characters) */}
                        {log.inlineDiff && log.inlineDiff.length > 0 && !log.skipped && (
                          <div className="ml-5 px-2.5 py-1.5 rounded-lg bg-slate-950/75 theme-light:bg-white border border-slate-800/80 theme-light:border-slate-200 font-mono text-[11px] leading-relaxed text-slate-300 theme-light:text-slate-700 whitespace-pre-wrap break-words">
                            {renderDiffSegments(log.inlineDiff, 'both')}
                          </div>
                        )}

                        {/* Prominent mismatch diagnosis (never truncates or omits the diff) */}
                        {log.diagnosis && !isEditing && (
                          <div className="ml-5 p-2.5 rounded-lg bg-rose-950/25 theme-light:bg-rose-50/70 border border-rose-500/30 theme-light:border-rose-200 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {log.diagnosis.reasons.map((r, ri) => (
                                  <span
                                    key={ri}
                                    className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-200 theme-light:bg-rose-100 theme-light:text-rose-800 text-[10px] font-medium"
                                  >
                                    {r}
                                  </span>
                                ))}
                                <span className="text-[10px] font-mono text-slate-400 theme-light:text-slate-600 tabular-nums">
                                  行 {log.diagnosis.line} 列 {log.diagnosis.col}
                                  {log.diagnosis.matchCount && log.diagnosis.matchCount > 1
                                    ? ` · 忽略格式命中 ${log.diagnosis.matchCount} 处`
                                    : ''}
                                </span>
                              </div>

                              {canEditBlock && log.diagnosis.actualExactSpan && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openInlineEditor(log, log.diagnosis!.actualExactSpan)
                                  }
                                  className="px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 theme-light:bg-amber-100 theme-light:text-amber-900 text-[10px] font-medium whitespace-nowrap transition-colors"
                                >
                                  用原文片段填入编辑
                                </button>
                              )}
                            </div>

                            <div className="space-y-1 font-mono text-[11px] leading-relaxed">
                              <div className="flex items-start gap-2">
                                <span className="shrink-0 w-8 text-[10px] text-amber-300 theme-light:text-amber-700 font-sans pt-0.5">
                                  指令
                                </span>
                                <div className="flex-1 min-w-0 px-2 py-1 rounded bg-slate-950/85 theme-light:bg-white border border-slate-800/80 theme-light:border-slate-200 text-slate-200 theme-light:text-slate-800 whitespace-pre-wrap break-words">
                                  {renderDiffSegments(log.diagnosis.expectedSegments, 'expected')}
                                </div>
                              </div>
                              <div className="flex items-start gap-2">
                                <span className="shrink-0 w-8 text-[10px] text-sky-300 theme-light:text-sky-700 font-sans pt-0.5">
                                  原文
                                </span>
                                <div className="flex-1 min-w-0 px-2 py-1 rounded bg-slate-950/85 theme-light:bg-white border border-slate-800/80 theme-light:border-slate-200 text-slate-200 theme-light:text-slate-800 whitespace-pre-wrap break-words">
                                  {renderDiffSegments(log.diagnosis.actualSegments, 'actual')}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Inline Manual Editor for a Single Block */}
                        {isEditing && canEditBlock && (
                          <div className="ml-5 p-3 rounded-xl bg-slate-950/90 theme-light:bg-white border border-violet-500/40 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[11px] font-semibold text-violet-300 theme-light:text-violet-700">
                                编辑 {log.tag}（保留 ** / 空格 / 换行原样）
                              </span>
                              <div className="flex items-center gap-3 text-[11px] text-slate-300 theme-light:text-slate-700">
                                <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={editAnchorStart}
                                    onChange={(e) => setEditAnchorStart(e.target.checked)}
                                    className="accent-violet-500"
                                  />
                                  <span className="font-mono text-[10px]">SOF(文首)</span>
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={editAnchorEnd}
                                    onChange={(e) => setEditAnchorEnd(e.target.checked)}
                                    className="accent-violet-500"
                                  />
                                  <span className="font-mono text-[10px]">EOF(文尾)</span>
                                </label>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] font-mono text-slate-400">
                                  FIND（建议保留少量前后文防重复替换）
                                </label>
                                {log.diagnosis?.actualExactSpan &&
                                  editFind !== log.diagnosis.actualExactSpan && (
                                    <button
                                      type="button"
                                      onClick={() => setEditFind(log.diagnosis!.actualExactSpan!)}
                                      className="text-[10px] text-amber-300 theme-light:text-amber-700 hover:underline whitespace-nowrap"
                                    >
                                      采用原文片段
                                    </button>
                                  )}
                              </div>
                              <textarea
                                value={editFind}
                                onChange={(e) => setEditFind(e.target.value)}
                                rows={Math.min(8, Math.max(2, editFind.split('\n').length + 1))}
                                spellCheck={false}
                                className="w-full p-2 rounded-lg bg-slate-900 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 font-mono text-[11px] leading-relaxed text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-y"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="text-[10px] font-mono text-slate-400">
                                REPLACE
                              </label>
                              <textarea
                                value={editReplace}
                                onChange={(e) => setEditReplace(e.target.value)}
                                rows={Math.min(8, Math.max(2, editReplace.split('\n').length + 1))}
                                spellCheck={false}
                                className="w-full p-2 rounded-lg bg-slate-900 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 font-mono text-[11px] leading-relaxed text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-y"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleRemoveBlock(log)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] text-rose-400 hover:bg-rose-500/15 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>删除此块</span>
                              </button>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingLogId(null)}
                                  className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px]"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveInlineEdit(log)}
                                  className="px-3 py-1 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold"
                                >
                                  保存并重检
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {log.detail && !log.diagnosis && (
                          <details className="ml-5" open={log.type === 'err'}>
                            <summary className="cursor-pointer text-[11px] text-slate-500 hover:text-slate-300 theme-light:hover:text-slate-700 select-none w-fit">
                              {log.type === 'err' ? '近似原文诊断' : '查看详情'}
                            </summary>
                            <pre className="mt-1.5 p-2.5 rounded-lg bg-slate-950/90 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-[11px] font-mono text-slate-300 theme-light:text-slate-800 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                              {log.detail}
                            </pre>
                          </details>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        ) : (
          /* Clean System Prompt Tab */
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-800 theme-light:divide-slate-200">
            <div className="md:col-span-4 p-3 overflow-y-auto divide-y divide-slate-800/60 theme-light:divide-slate-100">
              {AGENT_PROMPT_PRESETS.map((preset, idx) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setPresetIndex(idx)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors ${
                    presetIndex === idx
                      ? 'bg-violet-500/15 text-slate-100 theme-light:text-slate-900'
                      : 'text-slate-300 theme-light:text-slate-700 hover:bg-slate-800/60 theme-light:hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{preset.name}</span>
                    <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                      {preset.rounds} 轮
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{preset.desc}</p>
                </button>
              ))}
            </div>

            <div className="md:col-span-8 p-4 flex flex-col min-h-0 gap-3">
              <div className="space-y-2 shrink-0">
                <textarea
                  value={taskText}
                  onChange={(e) => setTaskText(e.target.value)}
                  rows={2}
                  placeholder="填写本次修改需求（可选）..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-none"
                />
                <label className="flex items-center gap-2 text-xs text-slate-400 theme-light:text-slate-600 cursor-pointer w-fit">
                  <input
                    type="checkbox"
                    checked={includeMeta}
                    onChange={(e) => setIncludeMeta(e.target.checked)}
                    className="accent-violet-500"
                  />
                  <span>附带标题与目录信息</span>
                </label>
              </div>

              <textarea
                readOnly
                value={generatedPrompt}
                spellCheck={false}
                className="flex-1 min-h-40 w-full p-3 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 text-xs font-mono leading-relaxed text-slate-300 theme-light:text-slate-800 focus:outline-none resize-none"
              />

              <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span className="text-[11px] text-slate-500 tabular-nums">
                  约 {generatedPrompt.length.toLocaleString()} 字符
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(currentDoc.content, 'prompt-doc', '已复制全文')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedKey === 'prompt-doc' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    <span>{copiedKey === 'prompt-doc' ? '已复制原文' : '复制原文'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(generatedPrompt, 'prompt-sys', '已复制系统提示词')
                    }
                    className="px-4 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedKey === 'prompt-sys' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <ClipboardCopy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'prompt-sys' ? '已复制提示词' : '复制系统提示词'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
