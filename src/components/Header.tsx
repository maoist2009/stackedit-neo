import React, { useState, useEffect } from 'react';
import {
  Menu,
  FileText,
  Eye,
  Columns,
  Sparkles,
  Sun,
  Moon,
  Maximize2,
  Minimize2,
  CheckCircle2,
  RefreshCw,
  Download,
  Search,
  Bookmark,
  Share2,
  FolderOpen,
  Layers,
  Github,
  Wand2,
  Lock,
  Unlock,
  Users,
} from 'lucide-react';
import { DocItem, EditorMode, AppTheme } from '../types';

interface HeaderProps {
  currentDoc: DocItem | null;
  onUpdateTitle: (newTitle: string) => void;
  isLeftSidebarOpen: boolean;
  onToggleLeftSidebar: () => void;
  isRightSidebarOpen: boolean;
  onToggleRightSidebar: () => void;
  mode: EditorMode;
  onChangeMode: (mode: EditorMode) => void;
  theme: AppTheme;
  onToggleTheme: () => void;
  isSaving: boolean;
  onOpenSearch: () => void;
  onQuickExport: () => void;
  onOpenShare?: () => void;
  isPwaInstallable?: boolean;
  onInstallPwa?: () => void;
  githubConnected?: boolean;
  githubSyncing?: boolean;
  pendingCommitCount?: number;
  commitMode?: 'manual' | 'interval';
  onOpenGitHubSync?: () => void;
  onOpenAgentReplace?: () => void;
  isVault?: boolean;
  vaultUnlocked?: boolean;
  onOpenVaultAction?: () => void;
  workspaceKind?: 'personal' | 'collab';
  workspaceName?: string;
}

export const Header: React.FC<HeaderProps> = ({
  currentDoc,
  onUpdateTitle,
  isLeftSidebarOpen,
  onToggleLeftSidebar,
  isRightSidebarOpen,
  onToggleRightSidebar,
  mode,
  onChangeMode,
  theme,
  onToggleTheme,
  isSaving,
  onOpenSearch,
  onQuickExport,
  onOpenShare,
  isPwaInstallable,
  onInstallPwa,
  githubConnected,
  githubSyncing,
  pendingCommitCount = 0,
  commitMode = 'manual',
  onOpenGitHubSync,
  onOpenAgentReplace,
  isVault = false,
  vaultUnlocked = false,
  onOpenVaultAction,
  workspaceKind = 'personal',
  workspaceName,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tempTitle, setTempTitle] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (currentDoc) {
      setTempTitle(currentDoc.title);
    }
  }, [currentDoc?.id, currentDoc?.title]);

  const handleTitleSubmit = () => {
    setIsEditingTitle(false);
    if (tempTitle.trim() && currentDoc && tempTitle !== currentDoc.title) {
      onUpdateTitle(tempTitle.trim());
    } else if (currentDoc) {
      setTempTitle(currentDoc.title);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleTitleSubmit();
    } else if (e.key === 'Escape') {
      setIsEditingTitle(false);
      if (currentDoc) setTempTitle(currentDoc.title);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  return (
    <header
      id="app-header"
      className="min-h-14 pt-[env(safe-area-inset-top)] bg-slate-900/95 dark:bg-slate-900/95 theme-light:bg-white border-b border-slate-800 dark:border-slate-800 theme-light:border-slate-200 px-3 flex items-center justify-between select-none z-30 shrink-0 transition-colors shadow-sm"
    >
      {/* Left section: Sidebar toggle & Title */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <button
          id="btn-toggle-left-sidebar"
          onClick={onToggleLeftSidebar}
          title={isLeftSidebarOpen ? '收起文件浏览器 (Ctrl+Shift+E)' : '展开文件浏览器 (Ctrl+Shift+E)'}
          className={`p-2 rounded-lg transition-colors flex items-center justify-center ${
            isLeftSidebarOpen
              ? 'bg-sky-500/15 text-sky-400 theme-light:bg-sky-100 theme-light:text-sky-700'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 theme-light:text-slate-600 theme-light:hover:bg-slate-100'
          }`}
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="h-4 w-px bg-slate-700 theme-light:bg-slate-300 mx-0.5 hidden sm:block" />

        {/* Document Title with Inline Edit */}
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md">
          <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" />
          {isEditingTitle ? (
            <input
              id="input-document-title"
              type="text"
              value={tempTitle}
              onChange={(e) => setTempTitle(e.target.value)}
              onBlur={handleTitleSubmit}
              onKeyDown={handleKeyDown}
              autoFocus
              className="px-2 py-0.5 text-sm font-medium bg-slate-800 dark:bg-slate-800 theme-light:bg-slate-100 text-slate-100 theme-light:text-slate-900 rounded border border-sky-500 focus:outline-none w-full"
            />
          ) : (
            <div
              id="display-document-title"
              onClick={() => setIsEditingTitle(true)}
              title="点击重命名文档"
              className="text-sm font-medium text-slate-200 theme-light:text-slate-800 truncate cursor-pointer hover:text-sky-400 theme-light:hover:text-sky-600 transition-colors py-0.5 px-1.5 rounded hover:bg-slate-800/50 theme-light:hover:bg-slate-100"
            >
              {currentDoc?.title || '无标题文档'}
            </div>
          )}

          {/* Auto-save status */}
          <div className="flex items-center gap-1 flex-shrink-0" title={isSaving ? '正在保存...' : '已自动同步至本地缓存'}>
            {isSaving ? (
              <RefreshCw className="w-3.5 h-3.5 text-amber-400 animate-spin" />
            ) : (
              <span className="flex items-center gap-1 text-[11px] text-emerald-400/90 font-medium px-1.5 py-0.5 rounded bg-emerald-950/40 border border-emerald-800/40 theme-light:bg-emerald-50 theme-light:text-emerald-700 theme-light:border-emerald-200">
                <CheckCircle2 className="w-3 h-3" />
                <span className="hidden md:inline">已保存</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Center: Editor Mode Switcher (StackEdit / Vditor Modes) */}
      <div className="hidden lg:flex items-center bg-slate-800/80 theme-light:bg-slate-100 p-1 rounded-lg border border-slate-700/60 theme-light:border-slate-300">
        <button
          id="btn-mode-ir"
          onClick={() => onChangeMode('ir')}
          title="即时渲染模式 (Instant Rendering)"
          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
            mode === 'ir'
              ? 'bg-sky-500 text-white shadow-sm font-semibold'
              : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>即时渲染</span>
        </button>
        <button
          id="btn-mode-wysiwyg"
          onClick={() => onChangeMode('wysiwyg')}
          title="所见即所得排版模式 (WYSIWYG)"
          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
            mode === 'wysiwyg'
              ? 'bg-sky-500 text-white shadow-sm font-semibold'
              : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>所见即所得</span>
        </button>
        <button
          id="btn-mode-sv"
          onClick={() => onChangeMode('sv')}
          title="分屏双栏实时预览模式 (Split View)"
          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
            mode === 'sv'
              ? 'bg-sky-500 text-white shadow-sm font-semibold'
              : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
          }`}
        >
          <Columns className="w-3.5 h-3.5" />
          <span>分屏预览</span>
        </button>
      </div>

      {/* Right section: Action Tools & StackEdit Menu Button */}
      <div className="flex items-center gap-1 sm:gap-1.5">
        {/* Quick Search / Replace */}
        <button
          id="btn-header-search"
          onClick={onOpenSearch}
          title="高级搜索与替换（本文 Ctrl+F / 替换 Ctrl+H / 全局 Ctrl+Shift+F）"
          className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5 transition-colors"
        >
          <Search className="w-4 h-4" />
          <span className="hidden xl:inline">搜索</span>
          <kbd className="hidden xl:inline text-[10px] bg-slate-800 theme-light:bg-slate-200 px-1 py-0.5 rounded border border-slate-700 theme-light:border-slate-300">
            ⌘F
          </kbd>
        </button>

        {/* Quick Export .md */}
        <button
          id="btn-header-quick-export"
          onClick={onQuickExport}
          title="一键导出 Markdown (.md)"
          className="p-1.5 sm:px-2 sm:py-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 text-xs font-medium flex items-center gap-1 transition-colors"
        >
          <Download className="w-4 h-4 text-sky-400" />
          <span className="hidden md:inline">导出</span>
        </button>

        {/* Share Article / Workspace */}
        {onOpenShare && (
          <button
            id="btn-header-share"
            onClick={onOpenShare}
            title={
              workspaceKind === 'collab'
                ? '分享协作链接或邀请成员加入工作区'
                : '分享文章查看链接或工作区'
            }
            className="p-1.5 sm:px-2 sm:py-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 text-xs font-medium flex items-center gap-1 transition-colors"
          >
            <Share2 className="w-4 h-4 text-emerald-400 theme-light:text-emerald-600" />
            <span className="hidden md:inline">分享</span>
          </button>
        )}

        {/* Collaborator Workspace Indicator */}
        {workspaceKind === 'collab' && onOpenGitHubSync && (
          <button
            type="button"
            onClick={onOpenGitHubSync}
            title={`当前为团队协作工作区「${workspaceName || '协作文档'}」（点击打开 Git 同步与协作动态）`}
            className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/12 border border-amber-500/30 text-amber-300 theme-light:text-amber-700 hover:bg-amber-500/20 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">协作</span>
          </button>
        )}

        {/* Vault Cloud-E2EE Lock Status Button */}
        {isVault && onOpenVaultAction && (
          <button
            id="btn-header-vault"
            onClick={onOpenVaultAction}
            title={vaultUnlocked ? '加密空间已解锁（点击锁定或修改口令）' : '加密空间已锁定（点击输入口令解锁云端同步）'}
            className={`p-1.5 sm:px-2 sm:py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors border whitespace-nowrap shrink-0 ${
              vaultUnlocked
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-400 theme-light:text-emerald-700 hover:bg-emerald-500/20'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300 theme-light:text-amber-700 hover:bg-amber-500/25'
            }`}
          >
            {vaultUnlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            <span className="hidden lg:inline">{vaultUnlocked ? '已解锁' : '未解锁'}</span>
          </button>
        )}

        {/* Agent Replace Workbench */}
        {onOpenAgentReplace && (
          <button
            id="btn-header-agent-replace"
            onClick={onOpenAgentReplace}
            title="打开 Agent 精准替换工作台 (FIND/REPLACE/SEARCH)"
            className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg text-slate-400 hover:text-violet-300 hover:bg-violet-500/15 theme-light:text-slate-600 theme-light:hover:text-violet-700 theme-light:hover:bg-violet-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Wand2 className="w-4 h-4 text-violet-400 theme-light:text-violet-600" />
            <span className="hidden md:inline">Agent替换</span>
          </button>
        )}

        {/* Git Sync / Commit Button */}
        {onOpenGitHubSync && (
          <button
            id="btn-header-github-sync"
            onClick={onOpenGitHubSync}
            title={
              githubConnected
                ? `Git 仓库同步（${commitMode === 'interval' ? '定时自动 Commit' : '手动 Commit'} · ${pendingCommitCount} 篇待提交）`
                : '连接 Git 仓库（支持 Private 与自建仓库）'
            }
            className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors border whitespace-nowrap shrink-0 ${
              githubConnected && pendingCommitCount > 0
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 theme-light:text-amber-700 hover:bg-amber-500/25'
                : currentDoc?.githubSync
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 theme-light:text-emerald-700 hover:bg-emerald-500/20'
                  : githubConnected
                    ? 'bg-slate-800 border-slate-700 text-sky-400 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:border-slate-300 theme-light:text-sky-700'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100'
            }`}
          >
            <Github className={`w-4 h-4 ${githubSyncing ? 'animate-pulse' : ''}`} />
            <span className="hidden md:inline">
              {githubConnected && pendingCommitCount > 0
                ? `Commit (${pendingCommitCount})`
                : currentDoc?.githubSync
                  ? '已同步'
                  : githubConnected
                    ? 'Git已连'
                    : 'Git同步'}
            </span>
          </button>
        )}

        {/* PWA Install Button (If browser supports install) */}
        {isPwaInstallable && onInstallPwa && (
          <button
            id="btn-header-install-pwa"
            onClick={onInstallPwa}
            title="安装为离线 PWA 应用程序"
            className="px-2 py-1 bg-gradient-to-r from-sky-500 to-indigo-600 text-white rounded-lg text-xs font-medium hover:opacity-90 transition-opacity flex items-center gap-1 shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">安装PWA</span>
          </button>
        )}

        {/* Theme Toggle */}
        <button
          id="btn-header-theme"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
        </button>

        {/* Fullscreen */}
        <button
          id="btn-header-fullscreen"
          onClick={toggleFullscreen}
          title={isFullscreen ? '退出全屏' : '全屏专注模式 (F11)'}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:text-slate-600 theme-light:hover:bg-slate-100 transition-colors hidden sm:flex"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>

        <div className="h-5 w-px bg-slate-800 theme-light:bg-slate-200 mx-1" />

        {/* StackEdit Right Drawer Button */}
        <button
          id="btn-toggle-right-sidebar"
          onClick={onToggleRightSidebar}
          title={isRightSidebarOpen ? '收起大纲与菜单' : '展开大纲与菜单'}
          className={`px-2.5 py-1.5 rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
            isRightSidebarOpen
              ? 'bg-sky-500 text-white shadow-xs'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 theme-light:bg-slate-100 theme-light:text-slate-700 theme-light:hover:bg-slate-200'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span className="hidden md:inline text-xs font-medium">菜单</span>
        </button>
      </div>
    </header>
  );
};
