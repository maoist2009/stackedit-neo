import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Download,
  FileText,
  History,
  Info,
  ListTodo,
  Play,
  RotateCcw,
  Search,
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
  AgentSearchGroup,
  AgentTodoItem,
  buildAgentSystemPrompt,
  buildFixRequestPrompt,
  executeAgentCommands,
  formatOutlineMarkdown,
  normalizeNewlines,
  parseAgentOutline,
  runQuickSearch,
} from '../services/agentPatchEngine';

interface AgentReplaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentDoc: DocItem | null;
  onApplyContent: (newContent: string, summaryNote: string) => void;
}

type ModalTab = 'workbench' | 'prompts';
type SideTab = 'outline' | 'search' | 'todo' | 'history';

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
all
<<<RADIUS>>>
160
<<<END>>>`;

function formatChars(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export const AgentReplaceModal: React.FC<AgentReplaceModalProps> = ({
  isOpen,
  onClose,
  currentDoc,
  onApplyContent,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('workbench');
  const [sideTab, setSideTab] = useState<SideTab>('outline');
  const [commandsText, setCommandsText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [execResult, setExecResult] = useState<AgentExecutionResult | null>(null);
  const [searchGroups, setSearchGroups] = useState<AgentSearchGroup[]>([]);
  const [openSearchIds, setOpenSearchIds] = useState<Record<string, boolean>>({});
  const [localSearchInput, setLocalSearchInput] = useState('');
  const [todos, setTodos] = useState<AgentTodoItem[]>([]);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [historyEntries, setHistoryEntries] = useState<AgentHistoryEntry[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Prompt generator state
  const [presetIndex, setPresetIndex] = useState(0);
  const [taskText, setTaskText] = useState('');
  const [includeMeta, setIncludeMeta] = useState(true);

  const copyDropdownRef = useRef<HTMLDivElement>(null);
  const commandsRef = useRef<HTMLTextAreaElement>(null);
  const storageKey = currentDoc ? `stackedit_agent_cmds_${currentDoc.id}` : '';

  useEffect(() => {
    if (!isOpen) return;
    setExecResult(null);
    setCopiedKey(null);
    setCopyMenuOpen(false);
    setActionFeedback(null);
    if (storageKey) {
      try {
        setCommandsText(localStorage.getItem(storageKey) || '');
      } catch {
        setCommandsText('');
      }
    } else {
      setCommandsText('');
    }
  }, [isOpen, storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, commandsText);
    } catch {
      // ignore storage quota errors
    }
  }, [commandsText, storageKey]);

  // Reset per-doc undo/history/search/todo when switching doc
  useEffect(() => {
    setUndoStack([]);
    setHistoryEntries([]);
    setSearchGroups([]);
    setTodos([]);
    setExecResult(null);
  }, [currentDoc?.id]);

  // Close copy dropdown on outside click
  useEffect(() => {
    if (!copyMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (copyDropdownRef.current && !copyDropdownRef.current.contains(e.target as Node)) {
        setCopyMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [copyMenuOpen]);

  const docStats = useMemo(() => {
    const text = normalizeNewlines(currentDoc?.content || '');
    const paras = text.split(/\n\s*\n/).filter((p) => p.trim()).length;
    const heads = (text.match(/^#{1,6}\s+/gm) || []).length;
    return { chars: text.length, paras, heads };
  }, [currentDoc?.content]);

  const outlineItems = useMemo(
    () => parseAgentOutline(currentDoc?.content || ''),
    [currentDoc?.content]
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

  if (!isOpen) return null;

  const flashFeedback = (msg: string) => {
    setActionFeedback(msg);
    window.setTimeout(() => {
      setActionFeedback((prev) => (prev === msg ? null : prev));
    }, 2400);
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
    setTodos(result.todos);

    if (result.searchGroups.length > 0) {
      setSearchGroups((prev) => {
        const next = [...result.searchGroups, ...prev].slice(0, 20);
        return next;
      });
      setOpenSearchIds((prev) => ({
        ...prev,
        [result.searchGroups[0].id]: true,
      }));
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
        `Agent 替换（成功 ${result.summary.ok}${result.summary.warn ? ` · 警告 ${result.summary.warn}` : ''}）`
      );
      if (result.todos.length > 0) {
        setSideTab('todo');
      }
    } else if (preview) {
      if (result.todos.length > 0) {
        setSideTab('todo');
      } else if (result.searchGroups.length > 0) {
        setSideTab('search');
      }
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
    flashFeedback('已撤销上一次应用替换');
  };

  const handleRollbackHistory = (entry: AgentHistoryEntry) => {
    if (!currentDoc) return;
    setUndoStack((prev) => [...prev.slice(-19), currentDoc.content]);
    onApplyContent(
      entry.snapshot,
      `回滚到 ${new Date(entry.time).toLocaleTimeString()} 执行前状态`
    );
    flashFeedback(`已回滚至 ${new Date(entry.time).toLocaleTimeString()} 执行前`);
  };

  const handleLocalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentDoc || !localSearchInput.trim()) return;
    const res = runQuickSearch(currentDoc.content, localSearchInput, useRegex);
    if (res.error) {
      flashFeedback(res.error);
      return;
    }
    if (res.group) {
      setSearchGroups((prev) => [res.group!, ...prev].slice(0, 20));
      setOpenSearchIds((prev) => ({ ...prev, [res.group!.id]: true }));
      setLocalSearchInput('');
      setSideTab('search');
      flashFeedback(`检索「${res.group.query}」命中 ${res.group.hits.length} 处`);
    }
  };

  const handleCopyDocWithLineNumbers = () => {
    if (!currentDoc) return;
    const numbered = normalizeNewlines(currentDoc.content)
      .split('\n')
      .map((line, i) => `${String(i + 1).padStart(5, ' ')} │ ${line}`)
      .join('\n');
    void copyText(numbered, 'copy-md-line', '已复制全文（带行号）');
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

  const appendTemplate = (tpl: string) => {
    setCommandsText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${tpl}` : tpl));
  };

  const handleCopyFixRequestForTodo = (item: AgentTodoItem) => {
    const req = buildFixRequestPrompt({
      find: item.find,
      replace: item.replace,
      diagnostic: item.detail || item.message,
      readContextTexts: execResult?.readContextTexts,
    });
    void copyText(req, item.id, `已复制 #${item.idx} 修正请求`);
  };

  const handleCopyAllFixRequests = () => {
    if (todos.length === 0) return;
    const blocks = todos.map((item) =>
      buildFixRequestPrompt({
        find: item.find,
        replace: item.replace,
        diagnostic: item.detail || item.message,
        readContextTexts: [],
      })
    );
    const prefix =
      execResult?.readContextTexts && execResult.readContextTexts.length > 0
        ? `## 上一轮检索 / 上下文结果\n\n${execResult.readContextTexts.join('\n\n')}\n\n`
        : '';
    void copyText(prefix + blocks.join('\n\n---\n\n'), 'all-fix', '已复制全部待修正请求');
  };

  const errCount = todos.filter((t) => t.status === 'err').length;
  const warnCount = todos.filter((t) => t.status === 'warn').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        id="agent-replace-modal"
        className="w-full max-w-6xl h-[90vh] bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header (matching agendtior.html topbar) */}
        <div className="px-4 py-2.5 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between gap-2 bg-slate-950/75 theme-light:bg-slate-50 shrink-0 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-violet-500/15 text-violet-400 theme-light:text-violet-600 shrink-0">
              <Wand2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-slate-100 theme-light:text-slate-900 whitespace-nowrap">
                  MD 编辑 Agent
                </h2>
                {currentDoc && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700 truncate max-w-44">
                    {currentDoc.title}
                  </span>
                )}
                <div className="hidden md:flex items-center gap-2.5 text-[11px] text-slate-400 ml-1">
                  <span>
                    字数 <b className="text-slate-200 theme-light:text-slate-800">{docStats.chars.toLocaleString()}</b>
                  </span>
                  <span>
                    段落 <b className="text-slate-200 theme-light:text-slate-800">{docStats.paras.toLocaleString()}</b>
                  </span>
                  <span>
                    章节 <b className="text-slate-200 theme-light:text-slate-800">{docStats.heads.toLocaleString()}</b>
                  </span>
                </div>
              </div>
              {actionFeedback && (
                <p className="text-[11px] text-emerald-400 theme-light:text-emerald-600 truncate">
                  {actionFeedback}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {/* Switch between Workbench and System Prompt Generator */}
            <div className="flex items-center bg-slate-800/80 theme-light:bg-slate-200/80 p-0.5 rounded-lg border border-slate-700/60 theme-light:border-slate-300">
              <button
                type="button"
                onClick={() => setActiveTab('workbench')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors ${
                  activeTab === 'workbench'
                    ? 'bg-violet-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>指令工作台</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('prompts')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors ${
                  activeTab === 'prompts'
                    ? 'bg-violet-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>系统提示词</span>
              </button>
            </div>

            {/* Copy Dropdown (exact agendtior.html menu actions) */}
            {currentDoc && (
              <div className="relative" ref={copyDropdownRef}>
                <button
                  type="button"
                  onClick={() => setCopyMenuOpen((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs flex items-center gap-1"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-sky-400" />
                  <span>复制</span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
                {copyMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 shadow-xl py-1 z-30 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        void copyText(currentDoc.content, 'copy-md', '已复制全文（Markdown）');
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                    >
                      复制全文（Markdown）
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        handleCopyDocWithLineNumbers();
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                    >
                      复制全文（带行号）
                    </button>
                    <div className="my-1 border-t border-slate-800 theme-light:border-slate-200" />
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        const ol = formatOutlineMarkdown(currentDoc.content, false);
                        void copyText(ol || '（无标题）', 'copy-ol', '已复制目录大纲');
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                    >
                      复制目录大纲
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        const ol = formatOutlineMarkdown(currentDoc.content, true);
                        void copyText(ol || '（无标题）', 'copy-ol-d', '已复制详细大纲');
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                    >
                      复制详细大纲（含字数/行号）
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        if (searchGroups.length === 0) {
                          flashFeedback('还没有检索结果');
                          return;
                        }
                        const allText = searchGroups.map((g) => g.formattedText).join('\n\n');
                        void copyText(allText, 'copy-srch-all', '已复制全部检索结果');
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800"
                    >
                      复制全部检索结果
                    </button>
                    <div className="my-1 border-t border-slate-800 theme-light:border-slate-200" />
                    <button
                      type="button"
                      onClick={() => {
                        setCopyMenuOpen(false);
                        handleDownloadCurrentMd();
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                      <span>下载为 .md 文件</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="撤销上一次应用替换"
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 theme-light:text-amber-700 text-xs font-medium flex items-center gap-1 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>撤销{undoStack.length > 0 ? ` (${undoStack.length})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 hover:bg-slate-800 theme-light:hover:bg-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!currentDoc ? (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
            请先打开一篇文档后再使用 Agent 编辑工作台
          </div>
        ) : activeTab === 'workbench' ? (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800 theme-light:divide-slate-200">
            {/* Left Side Tabs: Outline / Search / Todo / History (matching agendtior.html side pane) */}
            <div className="lg:col-span-3 flex flex-col min-h-0 bg-slate-950/35 theme-light:bg-slate-50/70">
              <div className="grid grid-cols-4 border-b border-slate-800 theme-light:border-slate-200 bg-slate-950/60 theme-light:bg-slate-100/70 shrink-0 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setSideTab('outline')}
                  className={`py-2 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                    sideTab === 'outline'
                      ? 'border-violet-500 text-violet-400 theme-light:text-violet-700 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800'
                  }`}
                >
                  <span>大纲</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('search')}
                  className={`py-2 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                    sideTab === 'search'
                      ? 'border-violet-500 text-violet-400 theme-light:text-violet-700 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800'
                  }`}
                >
                  <Search className="w-3 h-3" />
                  <span>检索</span>
                  {searchGroups.length > 0 && (
                    <span className="px-1 rounded bg-sky-500/20 text-sky-400 text-[10px]">
                      {searchGroups.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('todo')}
                  className={`py-2 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                    sideTab === 'todo'
                      ? 'border-violet-500 text-violet-400 theme-light:text-violet-700 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800'
                  }`}
                >
                  <ListTodo className="w-3 h-3" />
                  <span>待办</span>
                  {(errCount > 0 || warnCount > 0) && (
                    <span
                      className={`px-1 rounded text-[10px] ${
                        errCount > 0
                          ? 'bg-rose-500/20 text-rose-400'
                          : 'bg-amber-500/20 text-amber-400'
                      }`}
                    >
                      {errCount + warnCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('history')}
                  className={`py-2 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                    sideTab === 'history'
                      ? 'border-violet-500 text-violet-400 theme-light:text-violet-700 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800'
                  }`}
                >
                  <History className="w-3 h-3" />
                  <span>历史</span>
                  {historyEntries.length > 0 && (
                    <span className="px-1 rounded bg-slate-700 theme-light:bg-slate-300 text-[10px]">
                      {historyEntries.length}
                    </span>
                  )}
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {sideTab === 'outline' && (
                  <>
                    {outlineItems.length === 0 ? (
                      <div className="text-center py-8 text-xs text-slate-500">文档暂无 Markdown 标题</div>
                    ) : (
                      <div className="space-y-1">
                        {outlineItems.map((item, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() =>
                              appendTemplate(
                                `<<<CONTEXT>>>\n@line:${item.line + 1}\n<<<RADIUS>>>\n300\n<<<END>>>`
                              )
                            }
                            style={{ paddingLeft: `${8 + (item.level - 1) * 10}px` }}
                            title="点击插入取该节上下文的 @line 指令"
                            className="w-full text-left py-1.5 pr-2 rounded-lg hover:bg-slate-800/70 theme-light:hover:bg-slate-200/70 text-xs flex items-center justify-between gap-2 group"
                          >
                            <span className="truncate text-slate-300 theme-light:text-slate-700 group-hover:text-violet-400">
                              <span className="text-[10px] font-mono text-slate-500 mr-1">
                                H{item.level}
                              </span>
                              {item.text}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                              {formatChars(item.charCount)}字·行{item.line + 1}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {sideTab === 'search' && (
                  <div className="space-y-2.5">
                    <form onSubmit={handleLocalSearch} className="flex gap-1.5">
                      <input
                        type="text"
                        value={localSearchInput}
                        onChange={(e) => setLocalSearchInput(e.target.value)}
                        placeholder={useRegex ? '正则检索...' : '本地关键词检索...'}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-600 text-white text-xs font-medium"
                      >
                        找
                      </button>
                    </form>

                    {searchGroups.length === 0 ? (
                      <div className="text-center py-6 text-xs text-slate-500">
                        暂无检索结果；可直接在上方输入，或运行 &lt;&lt;&lt;SEARCH&gt;&gt;&gt; 指令。
                      </div>
                    ) : (
                      searchGroups.map((g) => {
                        const isOpenGroup = Boolean(openSearchIds[g.id]);
                        return (
                          <div
                            key={g.id}
                            className="rounded-xl border border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white overflow-hidden"
                          >
                            <div
                              onClick={() =>
                                setOpenSearchIds((prev) => ({ ...prev, [g.id]: !isOpenGroup }))
                              }
                              className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 cursor-pointer bg-slate-950/60 theme-light:bg-slate-100 text-[11px]"
                            >
                              <span className="font-mono truncate text-slate-200 theme-light:text-slate-800">
                                {g.query}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-sky-400 font-semibold">{g.hits.length}处</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void copyText(g.formattedText, g.id, '已复制该组检索结果');
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-[10px]"
                                >
                                  复制
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSearchGroups((prev) => prev.filter((x) => x.id !== g.id));
                                  }}
                                  className="px-1 rounded text-slate-400 hover:text-rose-400"
                                >
                                  ✕
                                </button>
                              </div>
                            </div>
                            {isOpenGroup && (
                              <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/60 theme-light:divide-slate-200">
                                {g.hits.map((h, i) => {
                                  const pre = h.lineText.slice(0, Math.max(0, h.col - 1));
                                  const hitTxt = h.lineText.slice(
                                    Math.max(0, h.col - 1),
                                    Math.max(0, h.col - 1) + (h.len || g.query.length)
                                  );
                                  const post = h.lineText.slice(
                                    Math.max(0, h.col - 1) + (h.len || g.query.length)
                                  );
                                  return (
                                    <button
                                      key={i}
                                      type="button"
                                      onClick={() =>
                                        appendTemplate(
                                          `<<<CONTEXT>>>\n@line:${h.line}\n<<<RADIUS>>>\n240\n<<<END>>>`
                                        )
                                      }
                                      title="点击插入取该行上下文的 CONTEXT 指令"
                                      className="w-full text-left px-2.5 py-1.5 text-[11px] hover:bg-slate-800/60 theme-light:hover:bg-slate-50 flex gap-2"
                                    >
                                      <span className="font-mono text-slate-500 shrink-0">
                                        行{h.line}
                                      </span>
                                      <span className="truncate text-slate-300 theme-light:text-slate-700">
                                        {pre}
                                        <mark className="bg-amber-400/30 text-amber-200 theme-light:text-amber-900 rounded px-0.5">
                                          {hitTxt}
                                        </mark>
                                        {post}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {sideTab === 'todo' && (
                  <div className="space-y-2">
                    {todos.length === 0 ? (
                      <div className="text-center py-8 text-xs text-slate-500">
                        本轮没有需要待处理的失败或警告块
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleCopyAllFixRequests}
                          className="w-full py-1.5 px-2.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/40 text-violet-300 theme-light:text-violet-700 text-[11px] font-medium flex items-center justify-center gap-1"
                        >
                          <ClipboardCopy className="w-3 h-3" />
                          <span>复制全部待修正请求 ({todos.length})</span>
                        </button>
                        {todos.map((td) => (
                          <div
                            key={td.id}
                            className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                              td.status === 'err'
                                ? 'bg-rose-500/10 border-rose-500/30'
                                : 'bg-amber-500/10 border-amber-500/30'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-slate-200 theme-light:text-slate-800">
                                #{td.idx} {td.status === 'err' ? '失败' : '警告'}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyFixRequestForTodo(td)}
                                className="px-2 py-0.5 rounded bg-slate-900/80 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[10px] text-slate-200 theme-light:text-slate-800"
                              >
                                {copiedKey === td.id ? '已复制' : '复制修正请求'}
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-300 theme-light:text-slate-700">
                              {td.message}
                            </p>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}

                {sideTab === 'history' && (
                  <div className="space-y-2">
                    {historyEntries.length === 0 ? (
                      <div className="text-center py-8 text-xs text-slate-500">还没有执行应用记录</div>
                    ) : (
                      historyEntries.map((h) => (
                        <div
                          key={h.id}
                          className="p-2.5 rounded-xl border border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-200 theme-light:text-slate-800 font-medium text-[11px]">
                              {h.summary}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              {new Date(h.time).toLocaleTimeString()}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRollbackHistory(h)}
                            className="w-full py-1 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] flex items-center justify-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>回滚到此次执行前</span>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Center/Right: Command Editor + Execution Logs (9 cols) */}
            <div className="lg:col-span-9 flex flex-col min-h-0 divide-y divide-slate-800 theme-light:divide-slate-200">
              {/* Commands Editor */}
              <div className="flex-1 min-h-0 flex flex-col p-3.5 gap-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 mr-1">
                      修改指令
                    </span>
                    <button
                      type="button"
                      onClick={() => appendTemplate(SAMPLE_FIND_TEMPLATE)}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] font-mono"
                    >
                      + FIND/REPLACE
                    </button>
                    <button
                      type="button"
                      onClick={() => appendTemplate(SAMPLE_SEARCH_TEMPLATE)}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] font-mono"
                    >
                      + SEARCH
                    </button>
                    <button
                      type="button"
                      onClick={() => appendTemplate(SAMPLE_CONTEXT_TEMPLATE)}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px] font-mono"
                    >
                      + CONTEXT
                    </button>
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={useRegex}
                      onChange={(e) => setUseRegex(e.target.checked)}
                      className="accent-violet-500"
                    />
                    <span>SEARCH 按正则</span>
                  </label>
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
                  placeholder={`在此粘贴 AI 生成的指令块，例如：\n\n${SAMPLE_FIND_TEMPLATE}\n\n快捷键：Ctrl/Cmd+Shift+Enter 检查 · Ctrl/Cmd+Enter 应用 · Tab 插入缩进`}
                  className="flex-1 min-h-36 w-full p-3 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-300 text-xs font-mono leading-relaxed text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-none"
                />

                <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setCommandsText('');
                      setExecResult(null);
                    }}
                    disabled={!commandsText.trim()}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-xs flex items-center gap-1 disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>清空指令</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRun(true)}
                      disabled={!commandsText.trim()}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-100 theme-light:text-slate-900 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <SearchCheck className="w-3.5 h-3.5 text-sky-400" />
                      <span>检查 (Ctrl+Shift+Enter)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRun(false)}
                      disabled={!commandsText.trim()}
                      className="px-4 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-40"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>应用 (Ctrl+Enter)</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Execution Log & Round Echo */}
              <div className="h-[44%] min-h-44 flex flex-col p-3.5 gap-2 bg-slate-950/35 theme-light:bg-slate-50/70">
                <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                    <span className="font-semibold text-xs text-slate-200 theme-light:text-slate-800 mr-1">
                      执行日志
                    </span>
                    {execResult && (
                      <>
                        {execResult.summary.ok > 0 && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 theme-light:text-emerald-700">
                            成功 {execResult.summary.ok}
                          </span>
                        )}
                        {execResult.summary.warn > 0 && (
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 theme-light:text-amber-700">
                            警告 {execResult.summary.warn}
                          </span>
                        )}
                        {execResult.summary.err > 0 && (
                          <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 theme-light:text-rose-700">
                            失败 {execResult.summary.err}
                          </span>
                        )}
                        {execResult.summary.info > 0 && (
                          <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 theme-light:text-sky-700">
                            检索 {execResult.summary.info}
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {execResult && (
                      <button
                        type="button"
                        onClick={() => setExecResult(null)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[11px]"
                      >
                        清空日志
                      </button>
                    )}
                    {execResult?.echoReport && (
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(execResult.echoReport, 'echo', '已复制本轮回显')
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-[11px] font-medium flex items-center gap-1"
                      >
                        {copiedKey === 'echo' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <ClipboardCopy className="w-3 h-3 text-violet-400" />
                        )}
                        <span>{copiedKey === 'echo' ? '已复制回显' : '复制本轮回显'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                  {!execResult ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-6 text-xs text-slate-500 space-y-1.5">
                      <p>
                        可先切换到顶部「系统提示词」复制提示词给外部大模型，将生成的{' '}
                        <code className="text-violet-400">&lt;&lt;&lt;FIND&gt;&gt;&gt;</code> 指令贴入上方运行。
                      </p>
                    </div>
                  ) : (
                    execResult.logs.map((log) => (
                      <div
                        key={log.id}
                        className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                          log.type === 'ok'
                            ? 'bg-emerald-500/10 border-emerald-500/30'
                            : log.type === 'warn'
                              ? 'bg-amber-500/10 border-amber-500/30'
                              : log.type === 'err'
                                ? 'bg-rose-500/10 border-rose-500/30'
                                : 'bg-sky-500/10 border-sky-500/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {log.type === 'ok' && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            )}
                            {log.type === 'warn' && (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            )}
                            {log.type === 'err' && (
                              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                            {log.type === 'info' && (
                              <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            )}
                            <span className="font-mono font-semibold text-slate-200 theme-light:text-slate-800 shrink-0">
                              {log.tag}
                            </span>
                            <span className="text-slate-300 theme-light:text-slate-700 truncate">
                              {log.message}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {log.copyText && (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(log.copyText!, log.id, '已复制该条结果')
                                }
                                className="px-2 py-0.5 rounded bg-slate-900/80 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[10px] text-slate-300 theme-light:text-slate-700"
                              >
                                {copiedKey === log.id ? '已复制' : '复制结果'}
                              </button>
                            )}
                            {(log.type === 'err' || log.type === 'warn') && log.rawFind !== undefined && (
                              <button
                                type="button"
                                onClick={() => {
                                  const req = buildFixRequestPrompt({
                                    find: log.rawFind || '',
                                    replace: log.rawReplace,
                                    diagnostic: log.detail || log.message,
                                    readContextTexts: execResult.readContextTexts,
                                  });
                                  void copyText(req, `fix-${log.id}`, '已复制 AI 修正请求');
                                }}
                                className="px-2 py-0.5 rounded bg-violet-500/20 border border-violet-500/40 text-[10px] text-violet-300 theme-light:text-violet-700"
                              >
                                {copiedKey === `fix-${log.id}` ? '已复制修正请求' : '复制修正请求'}
                              </button>
                            )}
                          </div>
                        </div>

                        {log.diff && (
                          <div className="font-mono text-[11px] rounded-lg bg-slate-950/70 theme-light:bg-white p-2 border border-slate-800/80 theme-light:border-slate-200 space-y-1 overflow-x-auto">
                            <div className="text-rose-400 theme-light:text-rose-600 whitespace-pre-wrap break-all">
                              - {log.diff.del}
                            </div>
                            <div className="text-emerald-400 theme-light:text-emerald-700 whitespace-pre-wrap break-all">
                              + {log.diff.add || '(空)'}
                            </div>
                          </div>
                        )}

                        {log.detail && (
                          <details open={log.type === 'info' || log.type === 'err'}>
                            <summary className="cursor-pointer text-[11px] text-slate-400 hover:text-slate-200 select-none">
                              查看详情
                            </summary>
                            <pre className="mt-1.5 p-2 rounded-lg bg-slate-950/80 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-[11px] font-mono text-slate-300 theme-light:text-slate-800 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                              {log.detail}
                            </pre>
                          </details>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* System Prompt Generator View */
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800 theme-light:divide-slate-200">
            <div className="lg:col-span-4 p-4 overflow-y-auto space-y-2">
              <div className="text-xs font-semibold text-slate-300 theme-light:text-slate-700 mb-2">
                预制系统提示词
              </div>
              {AGENT_PROMPT_PRESETS.map((preset, idx) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setPresetIndex(idx)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                    presetIndex === idx
                      ? 'bg-violet-500/15 border-violet-500 text-slate-100 theme-light:text-slate-900'
                      : 'bg-slate-950/60 theme-light:bg-slate-50 border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{preset.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-400 theme-light:text-slate-600">
                      推荐 {preset.rounds} 轮
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{preset.desc}</p>
                </button>
              ))}
            </div>

            <div className="lg:col-span-8 p-4 flex flex-col min-h-0 gap-3">
              <div className="space-y-2 shrink-0">
                <textarea
                  value={taskText}
                  onChange={(e) => setTaskText(e.target.value)}
                  rows={2}
                  placeholder="本次修改需求，例如：统一「异化」的用法，把误用的「异化现象」改成「异化」"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-violet-500 resize-none"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300 theme-light:text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeMeta}
                    onChange={(e) => setIncludeMeta(e.target.checked)}
                    className="accent-violet-500"
                  />
                  <span>追加文章信息（标题 / 字数 / 章节 / 目录）</span>
                </label>
              </div>

              <textarea
                readOnly
                value={generatedPrompt}
                spellCheck={false}
                className="flex-1 min-h-48 w-full p-3 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-300 text-xs font-mono leading-relaxed text-slate-300 theme-light:text-slate-800 focus:outline-none resize-none"
              />

              <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span className="text-[11px] text-slate-400">
                  当前：{AGENT_PROMPT_PRESETS[presetIndex]?.name} · 推荐{' '}
                  {AGENT_PROMPT_PRESETS[presetIndex]?.rounds} 轮 · 约 {generatedPrompt.length} 字符
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPresetIndex(0);
                      setTaskText('');
                      setIncludeMeta(true);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-xs font-medium"
                  >
                    重置
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText(currentDoc.content, 'prompt-doc', '已复制全文')}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1"
                  >
                    {copiedKey === 'prompt-doc' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    <span>{copiedKey === 'prompt-doc' ? '已复制正文' : '复制全文'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(generatedPrompt, 'prompt-sys', '已复制系统提示词')
                    }
                    className="px-4 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-600 text-white text-xs font-semibold flex items-center gap-1.5"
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
