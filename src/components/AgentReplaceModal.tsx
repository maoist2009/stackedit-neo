import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Code2,
  Download,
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
  buildAgentSystemPrompt,
  executeAgentCommands,
  formatOutlineMarkdown,
  normalizeNewlines,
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

  const handleRun = (preview: boolean) => {
    if (!currentDoc) return;
    const before = currentDoc.content;
    const result = executeAgentCommands(before, commandsText, {
      preview,
      useRegex,
    });
    setExecResult(result);
    onExecutionSummaryChange?.(result.summary.err, result.summary.warn);

    // Focus filter directly on problems when errors/warnings occur, otherwise show all
    if (result.summary.err > 0 || result.summary.warn > 0) {
      setLogFilter('issues');
    } else {
      setLogFilter('all');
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
                placeholder={`在此粘贴 AI 输出的 <<<FIND>>> / <<<REPLACE>>> / <<<END>>> 指令块\n快捷键：Ctrl/Cmd+Shift+Enter 检查 · Ctrl/Cmd+Enter 应用`}
                className="flex-1 min-h-28 w-full p-3 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 text-xs font-mono leading-[19.5px] text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-none"
              />

              <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setCommandsText('');
                      setExecResult(null);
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
                      报错时可一键复制精简回显给 AI，或直接点「定位原文 / 定位指令」自己修改。
                    </p>
                  </div>
                ) : filteredLogs.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 py-8">
                    当前筛选下暂无条目
                  </div>
                ) : (
                  filteredLogs.map((log) => (
                    <div
                      key={log.id}
                      className="px-4 py-2.5 text-xs hover:bg-slate-900/40 theme-light:hover:bg-white transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                        <div className="flex items-center gap-2 min-w-0">
                          {log.type === 'ok' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 theme-light:text-emerald-600 shrink-0" />
                          )}
                          {log.type === 'warn' && (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 theme-light:text-amber-600 shrink-0" />
                          )}
                          {log.type === 'err' && (
                            <XCircle className="w-3.5 h-3.5 text-rose-400 theme-light:text-rose-600 shrink-0" />
                          )}
                          {log.type === 'info' && (
                            <Info className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600 shrink-0" />
                          )}
                          <span className="font-mono font-semibold text-slate-200 theme-light:text-slate-800 shrink-0 tabular-nums">
                            {log.tag}
                          </span>
                          <span className="text-slate-300 theme-light:text-slate-700 truncate">
                            {log.message}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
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

                      {log.diff && (
                        <div className="ml-5 font-mono text-[11px] text-slate-400 theme-light:text-slate-600 flex flex-col gap-0.5">
                          <div className="text-rose-400/90 theme-light:text-rose-600 truncate">
                            - {log.diff.del}
                          </div>
                          <div className="text-emerald-400/90 theme-light:text-emerald-700 truncate">
                            + {log.diff.add || '(空)'}
                          </div>
                        </div>
                      )}

                      {log.detail && (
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
                  ))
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
