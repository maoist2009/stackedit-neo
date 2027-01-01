import React, { useState } from 'react';
import {
  X,
  Download,
  Upload,
  Settings,
  BarChart2,
  BookOpen,
  HelpCircle,
  HardDrive,
  Copy,
  Printer,
  FileCode,
  FileText,
  Check,
  RotateCcw,
  Sliders,
  Type,
  Palette,
  ListTree,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Github,
  Smartphone,
  History,
  RefreshCw,
  Camera,
  GitCommitHorizontal,
  Loader2,
} from 'lucide-react';
import {
  DocItem,
  DocumentStats,
  EditorSettings,
  FolderItem,
  GitHubUser,
  SnapshotItem,
  TOCHeading,
} from '../types';
import {
  exportAsMarkdown,
  exportAsHtml,
  printDocument,
  exportWorkspaceBackup,
  copyToClipboard,
} from '../services/exportUtils';
import { BackupImportMode, BackupImportSummary } from '../services/backupImportUtils';
import {
  fetchGitFileAtCommit,
  fetchGitFileCommits,
  GitFileCommitItem,
} from '../services/githubSync';
import { StorageService } from '../services/storage';
import { searchIndex, SearchIndexState } from '../services/searchIndex';
import { HistoryViewerTarget } from './GitHistoryDiffModal';

interface RightSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  currentDoc: DocItem | null;
  docs: DocItem[];
  folders: FolderItem[];
  stats: DocumentStats;
  settings: EditorSettings;
  onUpdateSettings: (newSettings: Partial<EditorSettings>) => void;
  onImportFiles: (files: FileList) => void;
  onImportBackup: (file: File, mode?: BackupImportMode) => Promise<BackupImportSummary>;
  onResetWorkspace: () => void;
  getRenderedHtml: () => string;
  headings: TOCHeading[];
  onScrollToHeading: (heading: TOCHeading) => void;
  isPwaInstallable?: boolean;
  onInstallPwa?: () => void;
  githubConnected?: boolean;
  githubToken?: string | null;
  githubUser?: GitHubUser | null;
  onOpenGitHubSync?: () => void;
  snapshots?: SnapshotItem[];
  onQuickSaveSnapshot?: () => void;
  onOpenHistoryViewer?: (target: HistoryViewerTarget) => void;
  onClearAutoSnapshots?: () => void;
  onOpenGuide?: () => void;
}

type TopTab = 'outline' | 'history' | 'menu';
type MenuSubPanel =
  | null
  | 'export'
  | 'import'
  | 'settings'
  | 'stats'
  | 'cheatsheet'
  | 'storage';

const SUB_PANEL_TITLES: Record<Exclude<MenuSubPanel, null>, string> = {
  export: '导出与打印',
  import: '导入与备份',
  settings: '编辑器设置',
  stats: '文档统计',
  cheatsheet: 'Markdown 速查',
  storage: '存储与离线',
};

export const RightSidebar: React.FC<RightSidebarProps> = ({
  isOpen,
  onClose,
  currentDoc,
  docs,
  folders,
  stats,
  settings,
  onUpdateSettings,
  onImportFiles,
  onImportBackup,
  onResetWorkspace,
  getRenderedHtml,
  headings,
  onScrollToHeading,
  isPwaInstallable,
  onInstallPwa,
  githubConnected,
  githubToken,
  githubUser,
  onOpenGitHubSync,
  snapshots = [],
  onQuickSaveSnapshot,
  onOpenHistoryViewer,
  onClearAutoSnapshots,
  onOpenGuide,
}) => {
  const [topTab, setTopTab] = useState<TopTab>('outline');
  const [subPanel, setSubPanel] = useState<MenuSubPanel>(null);
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [backupImportMode, setBackupImportMode] = useState<BackupImportMode>('merge');
  const [importingBackup, setImportingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    type: 'success' | 'error';
    title: string;
    detail?: string;
  } | null>(null);

  // Git commit history state for current linked document
  const [gitCommits, setGitCommits] = useState<GitFileCommitItem[]>([]);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<string | null>(null);
  const [commitsPage, setCommitsPage] = useState(1);
  const [commitsHasMore, setCommitsHasMore] = useState(false);
  const [loadingCommitSha, setLoadingCommitSha] = useState<string | null>(null);
  const [loadedHistoryKey, setLoadedHistoryKey] = useState<string>('');

  const [quotaEstimate, setQuotaEstimate] = useState<{ usageMb: number; quotaMb: number } | null>(
    null
  );
  const [searchIndexState, setSearchIndexState] = useState<SearchIndexState>(() =>
    searchIndex.getState()
  );

  React.useEffect(() => {
    if (!isOpen || topTab !== 'menu' || subPanel !== 'storage') return;
    let active = true;
    void StorageService.getBrowserStorageEstimate().then((est) => {
      if (active) setQuotaEstimate(est);
    });
    setSearchIndexState(searchIndex.getState());
    const unsubIndex = searchIndex.subscribe(setSearchIndexState);
    return () => {
      active = false;
      unsubIndex();
    };
  }, [isOpen, topTab, subPanel, snapshots.length]);

  const searchIndexKb = Math.round((searchIndexState.persistedBytes / 1024) * 10) / 10;

  const storageUsage = React.useMemo(() => {
    if (!isOpen || topTab !== 'menu' || (subPanel !== null && subPanel !== 'storage')) {
      return {
        usedKb: 0,
        percent: 0,
        localDocsKb: 0,
        largestLocalKey: '',
        largestLocalKb: 0,
        docsKb: 0,
        docsLogicalKb: 0,
        docsCount: 0,
        docsInIdb: true,
        snapshotsKb: 0,
        snapshotsLogicalKb: 0,
        snapshotsCount: 0,
        autoSnapshotsCount: 0,
      };
    }
    return StorageService.getStorageUsage();
  }, [isOpen, topTab, subPanel, docs, snapshots]);

  const linkedMeta = currentDoc?.githubSync || null;
  const historyKey = linkedMeta
    ? `${linkedMeta.provider || 'github'}:${linkedMeta.apiBase || ''}:${linkedMeta.owner}/${linkedMeta.repo}@${linkedMeta.branch}:${linkedMeta.path}@${linkedMeta.lastSyncedSha || ''}`
    : '';

  const loadGitCommits = React.useCallback(
    async (page = 1, append = false) => {
      if (!linkedMeta || !githubToken) return;
      setCommitsLoading(true);
      setCommitsError(null);
      try {
        const list = await fetchGitFileCommits({
          token: githubToken,
          owner: linkedMeta.owner,
          repo: linkedMeta.repo,
          branch: linkedMeta.branch,
          path: linkedMeta.path,
          perPage: 20,
          page,
          overrideConfig: {
            provider: linkedMeta.provider,
            apiBase: linkedMeta.apiBase,
          },
        });
        setGitCommits((prev) => (append ? [...prev, ...list] : list));
        setCommitsPage(page);
        setCommitsHasMore(list.length === 20);
        setLoadedHistoryKey(historyKey);
      } catch (err) {
        setCommitsError(err instanceof Error ? err.message : '加载 Git 提交历史失败');
      } finally {
        setCommitsLoading(false);
      }
    },
    [linkedMeta, githubToken, historyKey]
  );

  React.useEffect(() => {
    if (!isOpen || topTab !== 'history') return;
    if (!linkedMeta || !githubToken) {
      setGitCommits([]);
      setCommitsError(null);
      setCommitsHasMore(false);
      setLoadedHistoryKey('');
      return;
    }
    if (loadedHistoryKey !== historyKey) {
      void loadGitCommits(1, false);
    }
  }, [isOpen, topTab, linkedMeta, githubToken, loadedHistoryKey, historyKey, loadGitCommits]);

  const formatCommitDate = (iso: string | number) => {
    const ts = typeof iso === 'number' ? iso : Date.parse(iso);
    if (Number.isNaN(ts)) return String(iso || '');
    const d = new Date(ts);
    const diffMin = Math.floor((Date.now() - ts) / 60000);
    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
      d.getMinutes()
    ).padStart(2, '0')}`;
  };

  const handleInspectCommit = async (commit: GitFileCommitItem, idx: number) => {
    if (!linkedMeta || !githubToken || !currentDoc || !onOpenHistoryViewer) return;
    setLoadingCommitSha(commit.sha);
    setCommitsError(null);
    try {
      const file = await fetchGitFileAtCommit({
        token: githubToken,
        owner: linkedMeta.owner,
        repo: linkedMeta.repo,
        path: linkedMeta.path,
        commitSha: commit.sha,
        overrideConfig: {
          provider: linkedMeta.provider,
          apiBase: linkedMeta.apiBase,
        },
      });
      if (!file) {
        throw new Error('该提交下未找到此文件路径（可能曾重命名或删除）');
      }
      const prevCommit = gitCommits[idx + 1];
      let prevContent: string | undefined;
      if (prevCommit) {
        try {
          const prevFile = await fetchGitFileAtCommit({
            token: githubToken,
            owner: linkedMeta.owner,
            repo: linkedMeta.repo,
            path: linkedMeta.path,
            commitSha: prevCommit.sha,
            overrideConfig: {
              provider: linkedMeta.provider,
              apiBase: linkedMeta.apiBase,
            },
          });
          prevContent = prevFile?.content;
        } catch {
          prevContent = undefined;
        }
      }
      onOpenHistoryViewer({
        kind: 'git',
        title: commit.message.split('\n')[0] || '(无提交说明)',
        subtitle: `${linkedMeta.owner}/${linkedMeta.repo}:${linkedMeta.path}`,
        shortSha: commit.shortSha,
        author: commit.authorName,
        dateLabel: formatCommitDate(commit.date),
        htmlUrl: commit.htmlUrl,
        content: file.content,
        prevContent,
        prevLabel: prevCommit ? `上一提交 ${prevCommit.shortSha}` : undefined,
        currentContent: currentDoc.content,
      });
    } catch (err) {
      setCommitsError(err instanceof Error ? err.message : '读取历史版本失败');
    } finally {
      setLoadingCommitSha(null);
    }
  };

  const handleInspectSnapshot = (snap: SnapshotItem) => {
    if (!currentDoc || !onOpenHistoryViewer) return;
    onOpenHistoryViewer({
      kind: 'snapshot',
      title: snap.note || '本地历史快照',
      subtitle: snap.title,
      dateLabel: formatCommitDate(snap.timestamp),
      content: snap.content,
      currentContent: currentDoc.content,
    });
  };

  const handleCopy = async (type: 'md' | 'html' | 'text') => {
    if (!currentDoc) return;
    let text = '';
    if (type === 'md') text = currentDoc.content;
    else if (type === 'html') text = getRenderedHtml();
    else if (type === 'text') text = currentDoc.content.replace(/[#*`~>[\]]/g, '');

    const success = await copyToClipboard(text);
    if (success) {
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 1800);
    }
  };

  const handleExportMd = () => {
    if (currentDoc) exportAsMarkdown(currentDoc);
  };

  const handleExportHtml = () => {
    if (currentDoc) {
      exportAsHtml(currentDoc, getRenderedHtml(), currentDoc.title);
    }
  };

  const handlePrint = () => {
    if (currentDoc) {
      printDocument(getRenderedHtml(), currentDoc.title);
    }
  };

  const handleBackup = () => {
    exportWorkspaceBackup(docs, folders);
  };

  const handleBackupFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingBackup(true);
    setBackupFeedback(null);
    try {
      const summary = await onImportBackup(file, backupImportMode);
      const skippedPart =
        summary.skippedCount > 0 ? `，跳过 ${summary.skippedCount} 项已删除条目` : '';
      setBackupFeedback({
        type: 'success',
        title: `已导入「${summary.formatLabel}」`,
        detail: `${
          summary.mode === 'merge' ? '合并' : '覆盖'
        } ${summary.importedDocsCount} 篇文档、${summary.importedFoldersCount} 个目录${skippedPart}`,
      });
    } catch (err) {
      setBackupFeedback({
        type: 'error',
        title: '备份导入失败',
        detail: err instanceof Error ? err.message : '无法解析所选 JSON 文件',
      });
    } finally {
      setImportingBackup(false);
    }
  };

  if (!isOpen) return null;

  const isInSubPanel = topTab === 'menu' && subPanel !== null;
  const githubStatusLabel = currentDoc?.githubSync
    ? currentDoc.content === currentDoc.githubSync.lastSyncedContent
      ? `${currentDoc.githubSync.owner}/${currentDoc.githubSync.repo} · 已同步`
      : `${currentDoc.githubSync.owner}/${currentDoc.githubSync.repo} · 有修改`
    : githubConnected
    ? githubUser
      ? `已登录 @${githubUser.login}`
      : '已连接 GitHub'
    : '绑定仓库双向同步';

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 z-20 md:hidden backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside
        id="right-sidebar"
        className="absolute md:relative inset-y-0 right-0 z-20 w-76 md:w-[300px] bg-slate-950 theme-light:bg-slate-50 border-l border-slate-800/90 theme-light:border-slate-200 flex flex-col select-none min-h-0 overflow-hidden shrink-0"
      >
        {/* Top Bar: either clean 2-tab switch (Outline | Menu) or Sub-panel Back Header */}
        <div className="h-11 px-2 border-b border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {isInSubPanel ? (
            <>
              <button
                type="button"
                onClick={() => setSubPanel(null)}
                className="flex items-center gap-1 px-1.5 py-1 rounded text-xs text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>菜单</span>
              </button>
              <span className="text-[13px] font-semibold text-slate-200 theme-light:text-slate-800 truncate">
                {subPanel ? SUB_PANEL_TITLES[subPanel] : ''}
              </span>
              <button
                type="button"
                onClick={onClose}
                title="收起右侧栏"
                className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900 theme-light:bg-slate-200/70 flex-1 min-w-0">
                <button
                  id="right-tab-outline"
                  type="button"
                  onClick={() => {
                    setTopTab('outline');
                    setSubPanel(null);
                  }}
                  className={`flex-1 h-7 rounded-[5px] text-xs font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    topTab === 'outline'
                      ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                      : 'text-slate-400 theme-light:text-slate-600 hover:text-slate-200 theme-light:hover:text-slate-900'
                  }`}
                >
                  <ListTree className="w-3.5 h-3.5" />
                  <span>大纲</span>
                </button>
                <button
                  id="right-tab-history"
                  type="button"
                  onClick={() => {
                    setTopTab('history');
                    setSubPanel(null);
                  }}
                  className={`flex-1 h-7 rounded-[5px] text-xs font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    topTab === 'history'
                      ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                      : 'text-slate-400 theme-light:text-slate-600 hover:text-slate-200 theme-light:hover:text-slate-900'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>历史</span>
                </button>
                <button
                  id="right-tab-menu"
                  type="button"
                  onClick={() => setTopTab('menu')}
                  className={`flex-1 h-7 rounded-[5px] text-xs font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    topTab === 'menu'
                      ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                      : 'text-slate-400 theme-light:text-slate-600 hover:text-slate-200 theme-light:hover:text-slate-900'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>菜单</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onClose}
                title="收起右侧栏"
                className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {/* OUTLINE TAB */}
          {topTab === 'outline' && (
            <div className="py-2">
              {currentDoc && (
                <div className="px-3.5 pb-2 mb-1 border-b border-slate-800/70 theme-light:border-slate-200/80 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400 theme-light:text-slate-500 truncate">
                    {currentDoc.title}
                  </span>
                  <span className="text-[11px] tabular-nums text-slate-500 shrink-0">
                    {headings.length} 节 · {stats.words.toLocaleString()} 字
                  </span>
                </div>
              )}

              {headings.length === 0 ? (
                <div className="px-6 py-14 text-center space-y-1.5">
                  <div className="text-xs font-medium text-slate-400 theme-light:text-slate-600">
                    暂无章节标题
                  </div>
                  <div className="text-[11px] text-slate-500 leading-relaxed">
                    在正文中使用 #、## 添加标题即可自动生成文档大纲
                  </div>
                </div>
              ) : (
                <nav aria-label="文档大纲" className="space-y-0.5 py-1">
                  {headings.map((heading, index) => {
                    const indentPx = 12 + (heading.level - 1) * 12;
                    const isMajor = heading.level <= 2;
                    const wc = heading.wordCount ?? 0;
                    return (
                      <button
                        key={`${heading.id}-${index}`}
                        type="button"
                        onClick={() => onScrollToHeading(heading)}
                        style={{ paddingLeft: `${indentPx}px` }}
                        title={`${heading.text} · 约 ${wc.toLocaleString()} 字（含子节）`}
                        className="w-full text-left pr-3 py-1.5 hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors flex items-baseline gap-2 group"
                      >
                        <span className="text-[10px] font-mono tabular-nums text-slate-500 group-hover:text-sky-400 theme-light:group-hover:text-sky-600 shrink-0">
                          H{heading.level}
                        </span>
                        <span
                          className={`flex-1 min-w-0 text-[13px] leading-snug truncate transition-colors ${
                            isMajor
                              ? 'font-medium text-slate-200 theme-light:text-slate-800 group-hover:text-sky-300 theme-light:group-hover:text-sky-700'
                              : 'text-slate-400 theme-light:text-slate-600 group-hover:text-slate-100 theme-light:group-hover:text-slate-900'
                          }`}
                        >
                          {heading.text}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-slate-500/80 group-hover:text-slate-300 theme-light:group-hover:text-slate-700 shrink-0">
                          {wc.toLocaleString()}
                        </span>
                      </button>
                    );
                  })}
                </nav>
              )}
            </div>
          )}

          {/* HISTORY TAB (Git commits + Local snapshots) */}
          {topTab === 'history' && (
            <div className="py-2 space-y-4">
              {/* Git Remote History */}
              <section className="space-y-1">
                <div className="px-3.5 pb-1.5 border-b border-slate-800/70 theme-light:border-slate-200/80 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-slate-300 theme-light:text-slate-700">
                      Git 提交历史
                    </div>
                    {linkedMeta && (
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {linkedMeta.path} ({linkedMeta.branch})
                      </div>
                    )}
                  </div>
                  {linkedMeta && githubToken && (
                    <button
                      type="button"
                      onClick={() => void loadGitCommits(1, false)}
                      disabled={commitsLoading}
                      title="刷新提交历史"
                      className="p-1 rounded text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200 disabled:opacity-40 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${commitsLoading ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>

                {!linkedMeta ? (
                  <div className="px-4 py-5 text-center space-y-2">
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      当前文档尚未绑定 Git 仓库，仅显示下方本地快照。
                    </p>
                    {onOpenGitHubSync && (
                      <button
                        type="button"
                        onClick={onOpenGitHubSync}
                        className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-[11px] font-medium transition-colors"
                      >
                        去绑定 Git 仓库
                      </button>
                    )}
                  </div>
                ) : !githubToken ? (
                  <div className="px-4 py-5 text-center space-y-2">
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      需要连接 Git 令牌后才能读取远端提交记录。
                    </p>
                    {onOpenGitHubSync && (
                      <button
                        type="button"
                        onClick={onOpenGitHubSync}
                        className="px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-600 text-white text-[11px] font-medium transition-colors"
                      >
                        连接仓库
                      </button>
                    )}
                  </div>
                ) : commitsError ? (
                  <div className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-400 theme-light:text-rose-700 leading-relaxed">
                    {commitsError}
                  </div>
                ) : commitsLoading && gitCommits.length === 0 ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>正在加载提交历史…</span>
                  </div>
                ) : gitCommits.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[11px] text-slate-500">
                    此路径暂无远端提交记录
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/60 theme-light:divide-slate-200/80">
                    {gitCommits.map((commit, idx) => {
                      const isOpening = loadingCommitSha === commit.sha;
                      const firstLine = commit.message.split('\n')[0] || '(无提交说明)';
                      return (
                        <button
                          key={commit.sha}
                          type="button"
                          onClick={() => void handleInspectCommit(commit, idx)}
                          disabled={loadingCommitSha !== null}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors disabled:opacity-60 space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-medium text-slate-200 theme-light:text-slate-800 leading-snug line-clamp-2 flex-1 min-w-0">
                              {firstLine}
                            </span>
                            {isOpening ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0 mt-0.5" />
                            ) : (
                              <GitCommitHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                            <span className="font-mono text-sky-400/90 theme-light:text-sky-700">
                              {commit.shortSha}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-28">{commit.authorName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatCommitDate(commit.date)}</span>
                          </div>
                        </button>
                      );
                    })}

                    {commitsHasMore && (
                      <div className="px-3.5 py-2">
                        <button
                          type="button"
                          onClick={() => void loadGitCommits(commitsPage + 1, true)}
                          disabled={commitsLoading}
                          className="w-full py-1.5 rounded-md bg-slate-800/80 hover:bg-slate-700 theme-light:bg-slate-200/80 theme-light:hover:bg-slate-300 text-[11px] text-slate-300 theme-light:text-slate-700 transition-colors disabled:opacity-50"
                        >
                          {commitsLoading ? '加载中…' : '加载更早提交'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />

              {/* Local Snapshots */}
              <section className="space-y-1">
                <div className="px-3.5 pb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300 theme-light:text-slate-700 tabular-nums">
                    本地快照 ({snapshots.length})
                  </span>
                  {onQuickSaveSnapshot && (
                    <button
                      type="button"
                      onClick={onQuickSaveSnapshot}
                      title="立即存一份本地快照 (Ctrl+S)"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200 transition-colors"
                    >
                      <Camera className="w-3 h-3 text-amber-400 theme-light:text-amber-600" />
                      <span>存快照</span>
                    </button>
                  )}
                </div>

                {snapshots.length === 0 ? (
                  <div className="px-4 py-4 text-center text-[11px] text-slate-500">
                    暂无本地历史（编辑时会自动记录修改历史，Ctrl+S 可手动存快照）
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/60 theme-light:divide-slate-200/80">
                    {snapshots.slice(0, 25).map((snap) => (
                      <button
                        key={snap.id}
                        type="button"
                        onClick={() => handleInspectSnapshot(snap)}
                        className="w-full px-3.5 py-2 text-left hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors space-y-0.5"
                      >
                        <div className="text-xs text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{snap.note || '手动保存的版本快照'}</span>
                          {snap.kind === 'auto' && (
                            <span className="text-[10px] shrink-0 px-1 py-0 rounded bg-slate-800 text-slate-400 theme-light:bg-slate-200 theme-light:text-slate-600">
                              自动
                            </span>
                          )}
                          {snap.kind === 'backup' && (
                            <span className="text-[10px] shrink-0 px-1 py-0 rounded bg-amber-500/15 text-amber-400 theme-light:text-amber-700">
                              备份
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {formatCommitDate(snap.timestamp)} · {snap.content.length.toLocaleString()} 字
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* STACKEDIT-STYLE VERTICAL MAIN MENU */}
          {topTab === 'menu' && subPanel === null && (
            <div className="py-1.5">
              {/* Group 1: Document actions */}
              <div className="pb-1.5">
                <MenuRow
                  icon={<Download className="w-4 h-4" />}
                  title="导出与打印"
                  subtitle="Markdown、HTML、PDF 与复制"
                  onClick={() => setSubPanel('export')}
                />
                <MenuRow
                  icon={<Upload className="w-4 h-4" />}
                  title="导入与备份"
                  subtitle="本地文档、StackEdit 备份 JSON"
                  onClick={() => setSubPanel('import')}
                />
                <MenuRow
                  icon={<BarChart2 className="w-4 h-4" />}
                  title="文档统计"
                  subtitle={`${stats.words} 词 · ${stats.chars} 字符 · ~${stats.readingTimeMinutes} 分钟`}
                  onClick={() => setSubPanel('stats')}
                />
              </div>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200 my-1" />

              {/* Group 2: Sync & Preferences */}
              <div className="py-1.5">
                {onOpenGitHubSync && (
                  <MenuRow
                    icon={<Github className="w-4 h-4" />}
                    title="GitHub 同步"
                    subtitle={githubStatusLabel}
                    onClick={onOpenGitHubSync}
                  />
                )}
                <MenuRow
                  icon={<Sliders className="w-4 h-4" />}
                  title="编辑器设置"
                  subtitle="排版模式、主题、字体与字号"
                  onClick={() => setSubPanel('settings')}
                />
                <MenuRow
                  icon={<HardDrive className="w-4 h-4" />}
                  title="存储与离线"
                  subtitle={`已用 ${storageUsage.usedKb} KB · 离线可用`}
                  onClick={() => setSubPanel('storage')}
                />
              </div>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200 my-1" />

              {/* Group 3: Help */}
              <div className="pt-1.5">
                {onOpenGuide && (
                  <MenuRow
                    icon={<BookOpen className="w-4 h-4" />}
                    title="使用指引与教程"
                    subtitle="首开导览、教程目录与快速开始"
                    onClick={onOpenGuide}
                  />
                )}
                <MenuRow
                  icon={<HelpCircle className="w-4 h-4" />}
                  title="Markdown 速查"
                  subtitle="标题、公式与 TikZ / Mermaid"
                  onClick={() => setSubPanel('cheatsheet')}
                />
              </div>

              {/* Optional direct PWA install CTA */}
              {isPwaInstallable && onInstallPwa && (
                <>
                  <div className="h-px bg-slate-800/80 theme-light:bg-slate-200 my-2" />
                  <div className="px-3 py-1">
                    <button
                      type="button"
                      onClick={onInstallPwa}
                      className="w-full py-2 px-3 rounded-md bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>安装为桌面 / 移动应用</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-PANEL: Export & Print */}
          {topTab === 'menu' && subPanel === 'export' && (
            <div className="py-1.5">
              <div className="px-3.5 py-1.5 text-[11px] font-medium text-slate-500">
                导出文件
              </div>
              <ActionRow
                icon={<FileCode className="w-4 h-4" />}
                title="导出 Markdown (.md)"
                subtitle="标准纯文本源码"
                onClick={handleExportMd}
              />
              <ActionRow
                icon={<FileText className="w-4 h-4" />}
                title="导出 HTML (.html)"
                subtitle="含排版、公式与矢量图"
                onClick={handleExportHtml}
              />
              <ActionRow
                icon={<Printer className="w-4 h-4" />}
                title="打印 / 另存为 PDF"
                subtitle="打开浏览器打印排版"
                onClick={handlePrint}
              />

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200 my-2" />

              <div className="px-3.5 py-1.5 text-[11px] font-medium text-slate-500">
                复制到剪贴板
              </div>
              <ActionRow
                icon={
                  copiedType === 'md' ? (
                    <Check className="w-4 h-4 text-emerald-400 theme-light:text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )
                }
                title={copiedType === 'md' ? '已复制 Markdown' : '复制 Markdown'}
                onClick={() => handleCopy('md')}
              />
              <ActionRow
                icon={
                  copiedType === 'html' ? (
                    <Check className="w-4 h-4 text-emerald-400 theme-light:text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )
                }
                title={copiedType === 'html' ? '已复制 HTML' : '复制 HTML'}
                onClick={() => handleCopy('html')}
              />
              <ActionRow
                icon={
                  copiedType === 'text' ? (
                    <Check className="w-4 h-4 text-emerald-400 theme-light:text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )
                }
                title={copiedType === 'text' ? '已复制纯文本' : '复制纯文本'}
                onClick={() => handleCopy('text')}
              />

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200 my-2" />

              <div className="px-3.5 py-1.5 text-[11px] font-medium text-slate-500">
                完整备份
              </div>
              <ActionRow
                icon={<HardDrive className="w-4 h-4" />}
                title="导出全部工作区 (.json)"
                subtitle="包含所有目录与文档"
                onClick={handleBackup}
              />
            </div>
          )}

          {/* SUB-PANEL: Import & Backup */}
          {topTab === 'menu' && subPanel === 'import' && (
            <div className="p-3.5 space-y-5">
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500">
                  导入 Markdown / 文本
                </div>
                <label className="block border border-dashed border-slate-700 theme-light:border-slate-300 hover:border-sky-500 rounded-lg px-4 py-6 text-center cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 text-slate-400 mx-auto mb-2" />
                  <div className="text-xs font-medium text-slate-200 theme-light:text-slate-800">
                    选择 .md 或 .txt 文件
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">支持多选批量导入</div>
                  <input
                    type="file"
                    multiple
                    accept=".md,.markdown,.txt"
                    onChange={(e) => e.target.files && onImportFiles(e.target.files)}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />

              <div className="space-y-2.5">
                <div className="text-[11px] font-medium text-slate-500">
                  恢复 StackEdit / 工作区备份 (.json)
                </div>

                <div className="grid grid-cols-2 gap-1 bg-slate-900 theme-light:bg-slate-200/70 p-0.5 rounded-md">
                  <button
                    type="button"
                    onClick={() => setBackupImportMode('merge')}
                    className={`py-1.5 text-xs font-medium rounded-[5px] transition-colors ${
                      backupImportMode === 'merge'
                        ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                        : 'text-slate-400 theme-light:text-slate-600'
                    }`}
                  >
                    合并导入
                  </button>
                  <button
                    type="button"
                    onClick={() => setBackupImportMode('replace')}
                    className={`py-1.5 text-xs font-medium rounded-[5px] transition-colors ${
                      backupImportMode === 'replace'
                        ? 'bg-rose-500/90 text-white shadow-xs'
                        : 'text-slate-400 theme-light:text-slate-600'
                    }`}
                  >
                    覆盖工作区
                  </button>
                </div>

                <label className="w-full py-2.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 theme-light:bg-white theme-light:hover:bg-slate-100 border border-slate-700 theme-light:border-slate-300 text-xs font-medium text-slate-200 theme-light:text-slate-800 flex items-center justify-center gap-2 cursor-pointer transition-colors">
                  <HardDrive className="w-4 h-4 text-slate-400" />
                  <span>
                    {importingBackup ? '正在解析备份...' : '选择 JSON 备份文件'}
                  </span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={importingBackup}
                    onChange={handleBackupFileInput}
                    className="hidden"
                  />
                </label>

                <p className="text-[11px] text-slate-500 leading-relaxed">
                  兼容 StackEdit v5、旧版导出以及本编辑器 JSON 备份，自动还原树状目录结构。
                </p>

                {backupFeedback && (
                  <div
                    className={`p-2.5 rounded-md border text-xs flex items-start gap-2 ${
                      backupFeedback.type === 'success'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 theme-light:text-emerald-700'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300 theme-light:text-rose-700'
                    }`}
                  >
                    {backupFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium">{backupFeedback.title}</div>
                      {backupFeedback.detail && (
                        <div className="text-[11px] opacity-90 leading-relaxed">
                          {backupFeedback.detail}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SUB-PANEL: Editor Settings */}
          {topTab === 'menu' && subPanel === 'settings' && (
            <div className="p-3.5 space-y-5">
              {/* Editor Mode */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-400 theme-light:text-slate-600 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5" />
                  <span>编辑模式</span>
                </label>
                <div className="grid grid-cols-3 gap-1 bg-slate-900 theme-light:bg-slate-200/70 p-0.5 rounded-md">
                  {(
                    [
                      ['ir', '即时渲染'],
                      ['wysiwyg', '所见所得'],
                      ['sv', '分屏双栏'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onUpdateSettings({ mode: val })}
                      className={`py-1.5 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                        settings.mode === val
                          ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                          : 'text-slate-400 theme-light:text-slate-600'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Code Highlight Theme */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-400 theme-light:text-slate-600 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5" />
                  <span>代码高亮主题</span>
                </label>
                <select
                  value={settings.codeTheme}
                  onChange={(e) => onUpdateSettings({ codeTheme: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-md text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                >
                  <option value="github">GitHub</option>
                  <option value="monokai">Monokai</option>
                  <option value="dracula">Dracula</option>
                  <option value="solarized-light">Solarized Light</option>
                  <option value="vs">VS Code Default</option>
                  <option value="atom-one-dark">Atom One Dark</option>
                </select>
              </div>

              {/* Font Family */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-400 theme-light:text-slate-600 flex items-center gap-1.5">
                  <Type className="w-3.5 h-3.5" />
                  <span>正文字体</span>
                </label>
                <div className="grid grid-cols-3 gap-1 bg-slate-900 theme-light:bg-slate-200/70 p-0.5 rounded-md">
                  {(
                    [
                      ['sans', '无衬线', 'font-sans'],
                      ['mono', '等宽', 'font-mono'],
                      ['serif', '衬线', 'font-serif'],
                    ] as const
                  ).map(([val, label, cls]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onUpdateSettings({ fontFamily: val })}
                      className={`py-1.5 text-xs font-medium rounded-[5px] transition-colors ${cls} ${
                        settings.fontFamily === val
                          ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                          : 'text-slate-400 theme-light:text-slate-600'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Size & Line Height */}
              <div className="space-y-3 pt-1">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 theme-light:text-slate-600 mb-1.5">
                    <span>字号</span>
                    <span className="tabular-nums text-slate-200 theme-light:text-slate-800">
                      {settings.fontSize} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={13}
                    max={20}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) => onUpdateSettings({ fontSize: Number(e.target.value) })}
                    className="w-full accent-sky-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 theme-light:text-slate-600 mb-1.5">
                    <span>行高</span>
                    <span className="tabular-nums text-slate-200 theme-light:text-slate-800">
                      {settings.lineHeight.toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.4}
                    max={2.2}
                    step={0.1}
                    value={settings.lineHeight}
                    onChange={(e) => onUpdateSettings({ lineHeight: Number(e.target.value) })}
                    className="w-full accent-sky-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 theme-light:text-slate-600 mb-1.5">
                    <span>自动保存间隔</span>
                    <span className="tabular-nums text-slate-200 theme-light:text-slate-800">
                      {settings.autoSaveInterval} 秒
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={Math.max(1, Math.min(10, Math.round(settings.autoSaveInterval || 2)))}
                    onChange={(e) =>
                      onUpdateSettings({ autoSaveInterval: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500"
                  />
                </div>
              </div>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />

              {/* Toggles */}
              <div className="space-y-3">
                <label className="flex items-center justify-between text-xs text-slate-300 theme-light:text-slate-700 cursor-pointer">
                  <span>打字机居中模式</span>
                  <input
                    type="checkbox"
                    checked={settings.typewriterMode}
                    onChange={(e) => onUpdateSettings({ typewriterMode: e.target.checked })}
                    className="w-4 h-4 accent-sky-500 rounded"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-slate-300 theme-light:text-slate-700 cursor-pointer">
                  <span>全宽无边距排版</span>
                  <input
                    type="checkbox"
                    checked={settings.fullWidth}
                    onChange={(e) => onUpdateSettings({ fullWidth: e.target.checked })}
                    className="w-4 h-4 accent-sky-500 rounded"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-slate-300 theme-light:text-slate-700 cursor-pointer gap-2">
                  <span>中英文自动空格（Lute）</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoSpace)}
                    onChange={(e) => onUpdateSettings({ autoSpace: e.target.checked })}
                    className="w-4 h-4 accent-sky-500 rounded shrink-0"
                  />
                </label>
              </div>
            </div>
          )}

          {/* SUB-PANEL: Stats */}
          {topTab === 'menu' && subPanel === 'stats' && (
            <div className="divide-y divide-slate-800/70 theme-light:divide-slate-200">
              <StatRow label="字数（中英文）" value={String(stats.words)} />
              <StatRow label="总字符（含空格）" value={String(stats.chars)} />
              <StatRow label="有效字符（无空格）" value={String(stats.charsNoSpaces)} />
              <StatRow label="段落数" value={String(stats.paragraphs)} />
              <StatRow label="标题数" value={String(stats.headings)} />
              <StatRow label="总行数" value={String(stats.lines)} />
              <StatRow label="预计阅读时间" value={`约 ${stats.readingTimeMinutes} 分钟`} />
            </div>
          )}

          {/* SUB-PANEL: Markdown Cheatsheet */}
          {topTab === 'menu' && subPanel === 'cheatsheet' && (
            <div className="divide-y divide-slate-800/70 theme-light:divide-slate-200 text-xs">
              {[
                ['# 标题 / ## 二级标题', '层级标题，自动同步右侧大纲'],
                ['**粗体** / *斜体* / ~~删除~~', '常用行内强调样式'],
                ['- [x] 已完成 / - [ ] 待办', '可勾选的任务列表'],
                ['$E=mc^2$ 或 $$ ... $$', 'LaTeX 行内与块级公式'],
                ['```tikz caption="图1"', 'TikZ / PGFPlots 行内矢量图'],
                ['```mermaid', '流程图、时序图等 Mermaid 图表'],
                ['> 引用文字', '段落引用块'],
              ].map(([syntax, desc]) => (
                <div key={syntax} className="px-3.5 py-2.5 space-y-1">
                  <div className="font-mono text-[11px] text-sky-400 theme-light:text-sky-700">
                    {syntax}
                  </div>
                  <div className="text-[11px] text-slate-400 theme-light:text-slate-600">
                    {desc}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* SUB-PANEL: Storage & Offline */}
          {topTab === 'menu' && subPanel === 'storage' && (
            <div className="p-3.5 space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400 theme-light:text-slate-600">
                    localStorage（设置与偏好）
                  </span>
                  <span className="font-medium tabular-nums text-slate-200 theme-light:text-slate-800">
                    {storageUsage.usedKb} KB / 5 MB
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 theme-light:bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      storageUsage.percent >= 80 ? 'bg-amber-500' : 'bg-sky-500'
                    }`}
                    style={{ width: `${storageUsage.percent}%` }}
                  />
                </div>
                {storageUsage.largestLocalKey && (
                  <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums gap-2">
                    <span className="truncate" title={storageUsage.largestLocalKey}>
                      最大项：{storageUsage.largestLocalKey}
                    </span>
                    <span className="shrink-0">{storageUsage.largestLocalKb} KB</span>
                  </div>
                )}
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {storageUsage.docsInIdb
                    ? '文档正文与历史快照已全部迁移至 IndexedDB，不再占用 5 MB localStorage 配额。'
                    : storageUsage.localDocsKb > 0
                      ? '检测到旧版文档仍在 localStorage，迁移完成后会自动清理释放空间。'
                      : '当前浏览器不支持或阻止了 IndexedDB，暂回退至 localStorage。'}
                </p>
              </div>

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400 theme-light:text-slate-600">
                    IndexedDB（文档、历史与缓存）
                  </span>
                  <span className="font-medium tabular-nums text-slate-200 theme-light:text-slate-800">
                    {Math.round((storageUsage.docsKb + storageUsage.snapshotsKb + searchIndexKb) * 10) / 10} KB
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 space-y-1 tabular-nums leading-relaxed">
                  <div className="flex items-center justify-between">
                    <span>文档正文（{storageUsage.docsCount} 篇）</span>
                    <span>
                      {storageUsage.docsLogicalKb > storageUsage.docsKb
                        ? `${storageUsage.docsKb} KB（去重前 ${storageUsage.docsLogicalKb} KB）`
                        : `${storageUsage.docsKb} KB`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>
                      本地快照（{storageUsage.snapshotsCount} 条，自动 {storageUsage.autoSnapshotsCount}）
                    </span>
                    <span>
                      {storageUsage.snapshotsLogicalKb > storageUsage.snapshotsKb
                        ? `${storageUsage.snapshotsKb} KB（原始 ${storageUsage.snapshotsLogicalKb} KB）`
                        : `${storageUsage.snapshotsKb} KB`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>
                      搜索索引（
                      {settings.searchIndexEnabled === false
                        ? '已关闭'
                        : searchIndexState.status === 'indexing'
                          ? `补建中 ${searchIndexState.progress}%`
                          : `${searchIndexState.indexedCount} / ${searchIndexState.totalCount} 篇`}
                      ）
                    </span>
                    <span>
                      {settings.searchIndexEnabled === false ? '已释放' : `${searchIndexKb} KB`}
                    </span>
                  </div>
                  {quotaEstimate && (
                    <div>
                      浏览器总空间：已用 {quotaEstimate.usageMb} MB / 约{' '}
                      {quotaEstimate.quotaMb >= 1024
                        ? `${Math.round((quotaEstimate.quotaMb / 1024) * 10) / 10} GB`
                        : `${quotaEstimate.quotaMb} MB`}
                    </div>
                  )}
                </div>
                <div className="pt-1 space-y-2 border-t border-slate-800/70 theme-light:border-slate-200/80">
                  <label className="flex items-center justify-between gap-2 text-xs text-slate-300 theme-light:text-slate-700 cursor-pointer">
                    <span>启用全文搜索索引（关闭节约存储）</span>
                    <input
                      type="checkbox"
                      checked={settings.searchIndexEnabled !== false}
                      onChange={(e) =>
                        onUpdateSettings({ searchIndexEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-sky-500 rounded shrink-0"
                    />
                  </label>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    {settings.searchIndexEnabled === false
                      ? '已关闭并清空索引缓存；全局与侧栏搜索仍可用，自动回退为内存缓存直扫。'
                      : '中英文分离索引：中文采用类微信单/双字切分（one_or_binary），英文采用词+词内三元组，保持严格逐字节匹配。首次同步或重开时仅增量补建缺失文档。'}
                  </p>
                  {settings.searchIndexEnabled !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        if (searchIndexState.missingCount > 0) {
                          searchIndex.supplement(docs);
                        } else {
                          void searchIndex.rebuild(docs);
                        }
                      }}
                      className="w-full py-1.5 px-3 rounded-md border border-slate-700 theme-light:border-slate-300 text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200 text-xs font-medium transition-colors"
                    >
                      {searchIndexState.missingCount > 0
                        ? `补建缺失索引（${searchIndexState.missingCount} 篇）`
                        : '重建搜索索引'}
                    </button>
                  )}
                </div>
                {onClearAutoSnapshots && storageUsage.autoSnapshotsCount > 0 && (
                  <button
                    type="button"
                    onClick={onClearAutoSnapshots}
                    className="w-full py-1.5 px-3 rounded-md border border-slate-700 theme-light:border-slate-300 text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200 text-xs font-medium transition-colors"
                  >
                    清理自动历史（保留手动与备份）
                  </button>
                )}
              </div>

              {isPwaInstallable && onInstallPwa && (
                <>
                  <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />
                  <button
                    type="button"
                    onClick={onInstallPwa}
                    className="w-full py-2 px-3 rounded-md bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>安装为独立桌面 / 移动应用</span>
                  </button>
                </>
              )}

              <div className="h-px bg-slate-800/80 theme-light:bg-slate-200" />

              <div className="space-y-2">
                <div className="text-xs font-medium text-rose-400 theme-light:text-rose-600 flex items-center gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>重置工作区</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  恢复为默认示例文档与设置。建议操作前先导出 JSON 备份。
                </p>
                <button
                  type="button"
                  onClick={onResetWorkspace}
                  className="w-full py-2 px-3 rounded-md border border-rose-500/40 text-rose-400 theme-light:text-rose-600 hover:bg-rose-500/10 text-xs font-medium transition-colors"
                >
                  恢复默认文档与设置
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};

interface MenuRowProps {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  onClick: () => void;
}

const MenuRow: React.FC<MenuRowProps> = ({ icon, title, subtitle, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors group"
  >
    <div className="flex items-start gap-3 min-w-0">
      <span className="text-slate-400 theme-light:text-slate-500 group-hover:text-sky-400 theme-light:group-hover:text-sky-600 mt-0.5 shrink-0 transition-colors">
        {icon}
      </span>
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-slate-200 theme-light:text-slate-800 truncate">
          {title}
        </div>
        {subtitle && (
          <div className="text-[11px] text-slate-500 truncate mt-0.5">{subtitle}</div>
        )}
      </div>
    </div>
    <ChevronRight className="w-4 h-4 text-slate-600 group-hover:text-slate-300 theme-light:group-hover:text-slate-700 shrink-0 transition-colors" />
  </button>
);

interface ActionRowProps {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  onClick: () => void;
}

const ActionRow: React.FC<ActionRowProps> = ({ icon, title, subtitle, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full px-3.5 py-2.5 flex items-center gap-3 text-left hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors group"
  >
    <span className="text-slate-400 theme-light:text-slate-500 group-hover:text-sky-400 theme-light:group-hover:text-sky-600 shrink-0 transition-colors">
      {icon}
    </span>
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-slate-200 theme-light:text-slate-800 truncate">
        {title}
      </div>
      {subtitle && <div className="text-[11px] text-slate-500 truncate">{subtitle}</div>}
    </div>
  </button>
);

const StatRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
    <span className="text-slate-400 theme-light:text-slate-600">{label}</span>
    <span className="font-medium tabular-nums text-slate-200 theme-light:text-slate-900">
      {value}
    </span>
  </div>
);
