import React, { useState } from 'react';
import {
  X,
  Download,
  Upload,
  Settings,
  BarChart2,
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
} from 'lucide-react';
import {
  DocItem,
  DocumentStats,
  EditorSettings,
  FolderItem,
  GitHubUser,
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
import { StorageService } from '../services/storage';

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
  githubUser?: GitHubUser | null;
  onOpenGitHubSync?: () => void;
}

type TopTab = 'outline' | 'menu';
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
  githubUser,
  onOpenGitHubSync,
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

  const storageUsage = StorageService.getStorageUsage();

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
        className="fixed inset-0 bg-black/40 z-20 md:hidden backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside
        id="right-sidebar"
        className="fixed md:relative top-14 md:top-0 right-0 bottom-0 z-20 w-72 md:w-[276px] bg-slate-950 theme-light:bg-slate-50 border-l border-slate-800/90 theme-light:border-slate-200 flex flex-col select-none h-[calc(100vh-3.5rem)] md:h-auto overflow-hidden shrink-0"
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
                  className={`flex-1 h-7 rounded-[5px] text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    topTab === 'outline'
                      ? 'bg-slate-800 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                      : 'text-slate-400 theme-light:text-slate-600 hover:text-slate-200 theme-light:hover:text-slate-900'
                  }`}
                >
                  <ListTree className="w-3.5 h-3.5" />
                  <span>大纲</span>
                </button>
                <button
                  id="right-tab-menu"
                  type="button"
                  onClick={() => setTopTab('menu')}
                  className={`flex-1 h-7 rounded-[5px] text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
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
                    {headings.length} 节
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
                    const indentPx = 12 + (heading.level - 1) * 14;
                    const isMajor = heading.level <= 2;
                    return (
                      <button
                        key={`${heading.id}-${index}`}
                        type="button"
                        onClick={() => onScrollToHeading(heading)}
                        style={{ paddingLeft: `${indentPx}px` }}
                        className="w-full text-left pr-3 py-1.5 hover:bg-slate-800/60 theme-light:hover:bg-slate-200/60 transition-colors flex items-baseline gap-2 group"
                      >
                        <span className="text-[10px] font-mono tabular-nums text-slate-500 group-hover:text-sky-400 theme-light:group-hover:text-sky-600 shrink-0">
                          H{heading.level}
                        </span>
                        <span
                          className={`text-[13px] leading-snug truncate transition-colors ${
                            isMajor
                              ? 'font-medium text-slate-200 theme-light:text-slate-800 group-hover:text-sky-300 theme-light:group-hover:text-sky-700'
                              : 'text-slate-400 theme-light:text-slate-600 group-hover:text-slate-100 theme-light:group-hover:text-slate-900'
                          }`}
                        >
                          {heading.text}
                        </span>
                      </button>
                    );
                  })}
                </nav>
              )}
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
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400 theme-light:text-slate-600">本地存储占用</span>
                  <span className="font-medium tabular-nums text-slate-200 theme-light:text-slate-800">
                    {storageUsage.usedKb} KB / 5 MB
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 theme-light:bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-sky-500 rounded-full transition-all"
                    style={{ width: `${storageUsage.percent}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  所有文档均保存在浏览器本地缓存中，离线状态也可正常编辑。
                </p>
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
