import React, { useEffect, useRef, useState } from 'react';
import {
  Github,
  X,
  RefreshCw,
  LogOut,
  CheckCircle2,
  AlertCircle,
  GitBranch,
  FolderGit2,
  FileCode2,
  ArrowDownToLine,
  ArrowUpFromLine,
  Link2,
  Unlink,
  Copy,
  Check,
  ShieldCheck,
  ExternalLink,
  KeyRound,
} from 'lucide-react';
import { DocItem, GitHubRepo, GitHubTreeFile, GitHubUser } from '../types';
import {
  clearGitHubToken,
  copyGitHubFileAtomic,
  fetchGitHubBranches,
  fetchGitHubFile,
  fetchGitHubRepos,
  fetchGitHubTree,
  fetchGitHubUser,
  fetchOAuthUrl,
  getSavedGitHubAuthMode,
  isTrustedOAuthOrigin,
  moveOrRenameGitHubFileAtomic,
  pushGitHubFile,
  saveGitHubToken,
} from '../services/githubSync';

interface GitHubSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentDoc: DocItem | null;
  docs: DocItem[];
  token: string | null;
  user: GitHubUser | null;
  configured: boolean;
  onTokenChanged: (newToken: string | null) => Promise<void>;
  onLinkAndUpdateDoc: (docId: string, updates: Partial<DocItem>) => void;
  onImportRemoteDoc: (params: {
    title: string;
    content: string;
    owner: string;
    repo: string;
    branch: string;
    path: string;
    sha: string;
    htmlUrl?: string;
  }) => void;
  onSyncDocNow: (doc: DocItem) => Promise<void>;
  onSyncAllLinked: () => Promise<{ synced: number; conflicts: number; errors: string[] }>;
}

export const GitHubSyncModal: React.FC<GitHubSyncModalProps> = ({
  isOpen,
  onClose,
  currentDoc,
  docs,
  token,
  user,
  configured,
  onTokenChanged,
  onLinkAndUpdateDoc,
  onImportRemoteDoc,
  onSyncDocNow,
  onSyncAllLinked,
}) => {
  const [connecting, setConnecting] = useState(false);
  const [patInput, setPatInput] = useState('');
  const [verifyingPat, setVerifyingPat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoFull, setSelectedRepoFull] = useState('');
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('main');
  const [files, setFiles] = useState<GitHubTreeFile[]>([]);
  const [fileSearch, setFileSearch] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const connected = Boolean(token);
  const authMode = getSavedGitHubAuthMode();
  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback';

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' && typeof event.data.token === 'string') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        saveGitHubToken(event.data.token, 'oauth');
        setStatusMsg('GitHub OAuth 授权成功！前端将直连 api.github.com 同步。');
        void onTokenChanged(event.data.token);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(event.data.error || 'GitHub 授权失败');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onTokenChanged]);

  // Load repos directly from api.github.com when connected
  useEffect(() => {
    if (!isOpen || !token) return;
    setLoadingRepos(true);
    setError(null);
    fetchGitHubRepos(token)
      .then((list) => {
        setRepos(list);
        if (currentDoc?.githubSync) {
          const linkedFull = `${currentDoc.githubSync.owner}/${currentDoc.githubSync.repo}`;
          setSelectedRepoFull(linkedFull);
          setSelectedBranch(currentDoc.githubSync.branch);
          setTargetPath(currentDoc.githubSync.path);
        } else if (list.length > 0 && !selectedRepoFull) {
          setSelectedRepoFull(list[0].full_name);
          setSelectedBranch(list[0].default_branch || 'main');
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载仓库失败'))
      .finally(() => setLoadingRepos(false));
  }, [isOpen, token]);

  // Load branches directly from api.github.com
  useEffect(() => {
    if (!isOpen || !token || !selectedRepoFull) return;
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    fetchGitHubBranches(token, owner, repo)
      .then((list) => {
        setBranches(list);
        if (list.length > 0 && !list.includes(selectedBranch)) {
          setSelectedBranch(list[0]);
        }
      })
      .catch(() => {});
  }, [isOpen, token, selectedRepoFull]);

  // Load markdown tree directly from api.github.com
  useEffect(() => {
    if (!isOpen || !token || !selectedRepoFull || !selectedBranch) return;
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    setLoadingTree(true);
    fetchGitHubTree(token, owner, repo, selectedBranch)
      .then((list) => setFiles(list))
      .catch(() => setFiles([]))
      .finally(() => setLoadingTree(false));
  }, [isOpen, token, selectedRepoFull, selectedBranch]);

  useEffect(() => {
    if (currentDoc?.githubSync) {
      setTargetPath(currentDoc.githubSync.path);
    } else if (currentDoc) {
      const safeName = currentDoc.title.replace(/[\\/:*?"<>|]/g, '-').trim() || 'untitled';
      setTargetPath(`notes/${safeName}.md`);
    }
  }, [currentDoc?.id]);

  if (!isOpen) return null;

  const handleOAuthConnect = async () => {
    setError(null);
    setStatusMsg(null);
    setConnecting(true);
    try {
      const url = await fetchOAuthUrl();
      const popup = window.open(url, 'oauth_popup', 'width=620,height=720');
      if (!popup) {
        setConnecting(false);
        setError('浏览器拦截了授权弹窗，请允许弹出窗口后重试。');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : '发起 GitHub 授权失败');
    }
  };

  const handlePatConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = patInput.trim();
    if (!cleaned) return;
    setError(null);
    setStatusMsg(null);
    setVerifyingPat(true);
    try {
      const u = await fetchGitHubUser(cleaned);
      saveGitHubToken(cleaned, 'pat');
      setPatInput('');
      setStatusMsg(`已通过 Token 连接 GitHub 账号 (@${u.login})`);
      await onTokenChanged(cleaned);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token 验证失败，请检查权限');
    } finally {
      setVerifyingPat(false);
    }
  };

  const handleDisconnect = async () => {
    clearGitHubToken();
    await onTokenChanged(null);
    setRepos([]);
    setFiles([]);
    setStatusMsg('已退出 GitHub 同步会话');
  };

  const handleBindAndPushCurrentDoc = async () => {
    if (!token || !currentDoc || !selectedRepoFull || !targetPath.trim()) return;
    const [owner, repo] = selectedRepoFull.split('/');
    const cleanPath = targetPath.trim().replace(/^\/+/, '');
    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const existingRemote = await fetchGitHubFile(token, owner, repo, cleanPath, selectedBranch);
      if (existingRemote) {
        const updatedDoc: DocItem = {
          ...currentDoc,
          githubSync: {
            owner,
            repo,
            branch: selectedBranch,
            path: cleanPath,
            lastSyncedSha: existingRemote.sha,
            lastSyncedContent:
              currentDoc.githubSync?.path === cleanPath
                ? currentDoc.githubSync.lastSyncedContent
                : '',
            lastSyncedAt: Date.now(),
            htmlUrl: existingRemote.html_url,
          },
        };
        if (currentDoc.content === existingRemote.content) {
          onLinkAndUpdateDoc(currentDoc.id, {
            githubSync: {
              ...updatedDoc.githubSync!,
              lastSyncedContent: existingRemote.content,
            },
          });
          setStatusMsg(`已绑定并确认与 ${cleanPath} 内容完全一致`);
        } else {
          onLinkAndUpdateDoc(currentDoc.id, { githubSync: updatedDoc.githubSync });
          await onSyncDocNow(updatedDoc);
        }
      } else {
        const res = await pushGitHubFile({
          token,
          owner,
          repo,
          branch: selectedBranch,
          path: cleanPath,
          content: currentDoc.content,
          message: commitMessage.trim() || `Add ${cleanPath} from StackEdit MD Editor`,
        });
        if (res.status === 'pushed') {
          onLinkAndUpdateDoc(currentDoc.id, {
            githubSync: {
              owner,
              repo,
              branch: selectedBranch,
              path: cleanPath,
              lastSyncedSha: res.sha,
              lastSyncedContent: currentDoc.content,
              lastSyncedAt: Date.now(),
              htmlUrl: res.html_url,
            },
          });
          setStatusMsg(`成功创建并推送至 ${owner}/${repo}/${cleanPath}`);
          const refreshedTree = await fetchGitHubTree(token, owner, repo, selectedBranch);
          setFiles(refreshedTree);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '绑定/推送失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAtomicGitHubMove = async () => {
    if (!token || !currentDoc?.githubSync || !targetPath.trim()) return;
    const { owner, repo, branch, path: oldPath, lastSyncedSha, lastSyncedContent } =
      currentDoc.githubSync;
    const cleanNew = targetPath.trim().replace(/^\/+/, '');
    if (cleanNew === oldPath) return;

    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const localDirty = currentDoc.content !== lastSyncedContent;
      const moved = await moveOrRenameGitHubFileAtomic({
        token,
        owner,
        repo,
        branch,
        oldPath,
        newPath: cleanNew,
        expectedSourceSha: lastSyncedSha,
        contentOverride: localDirty ? currentDoc.content : undefined,
        message: commitMessage.trim() || `Move ${oldPath} -> ${cleanNew}`,
      });
      onLinkAndUpdateDoc(currentDoc.id, {
        githubSync: {
          owner,
          repo,
          branch,
          path: moved.path,
          lastSyncedSha: moved.sha,
          lastSyncedContent: currentDoc.content,
          lastSyncedAt: Date.now(),
          htmlUrl: moved.htmlUrl,
        },
      });
      setStatusMsg(`已在单次 Commit 中原子移动：${oldPath} → ${moved.path}`);
      const refreshedTree = await fetchGitHubTree(token, owner, repo, branch);
      setFiles(refreshedTree);
    } catch (err) {
      setError(err instanceof Error ? err.message : '原子移动文件失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAtomicGitHubCopy = async () => {
    if (!token || !currentDoc?.githubSync || !targetPath.trim()) return;
    const { owner, repo, branch, path: oldPath } = currentDoc.githubSync;
    const cleanNew = targetPath.trim().replace(/^\/+/, '');
    if (cleanNew === oldPath) return;

    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const copied = await copyGitHubFileAtomic({
        token,
        owner,
        repo,
        branch,
        sourcePath: oldPath,
        destPath: cleanNew,
        content: currentDoc.content,
        message: commitMessage.trim() || `Copy ${oldPath} -> ${cleanNew}`,
      });
      setStatusMsg(`已在仓库中原子复制创建：${copied.path}（原文件 ${oldPath} 保留不变）`);
      const refreshedTree = await fetchGitHubTree(token, owner, repo, branch);
      setFiles(refreshedTree);
    } catch (err) {
      setError(err instanceof Error ? err.message : '原子复制文件失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePullFileAsNewDoc = async (file: GitHubTreeFile) => {
    if (!token || !selectedRepoFull) return;
    const [owner, repo] = selectedRepoFull.split('/');
    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const data = await fetchGitHubFile(token, owner, repo, file.path, selectedBranch);
      if (!data) throw new Error('文件不存在');
      const fileName = file.path.split('/').pop() || file.path;
      const title = fileName.replace(/\.(md|markdown|txt)$/i, '');
      onImportRemoteDoc({
        title,
        content: data.content,
        owner,
        repo,
        branch: selectedBranch,
        path: data.path,
        sha: data.sha,
        htmlUrl: data.html_url,
      });
      setStatusMsg(`已拉取并打开 ${file.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取文件失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handleBatchSyncAll = async () => {
    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const summary = await onSyncAllLinked();
      setStatusMsg(
        `批量同步完成：${summary.synced} 个文档已更新/一致，${summary.conflicts} 个冲突待处理`
      );
      if (summary.errors.length > 0) {
        setError(summary.errors.join('；'));
      }
    } finally {
      setBusyAction(false);
    }
  };

  const linkedDocsCount = docs.filter((d) => !d.trashed && d.githubSync).length;
  const filteredFiles = files.filter((f) =>
    f.path.toLowerCase().includes(fileSearch.trim().toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between bg-slate-950/60 theme-light:bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-slate-800 theme-light:bg-slate-200 text-slate-100 theme-light:text-slate-900">
              <Github className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100 theme-light:text-slate-900">
                GitHub 仓库直连同步 (方案 A · CF Pages + Gatekeeper)
              </h2>
              <p className="text-[11px] text-slate-400">
                浏览器直连 api.github.com · 基于 Git Blob SHA 乐观锁，杜绝 StackEdit 式错乱合并
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Anti-merge banner */}
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-slate-300 theme-light:text-slate-700 leading-relaxed">
              <strong className="text-emerald-400">零后端损耗 + 防错乱同步：</strong>
              文件拉取/推送全部由前端直连 <code className="text-sky-400">api.github.com</code>（不占用 Worker 流量）；
              仅当本地与远程同时修改时拦截自动合并，弹出逐行 Diff 解决器并自动备份快照。
            </div>
          </div>

          {/* Auth Section */}
          {!connected ? (
            <div className="space-y-4">
              {/* Option A-1: Direct Fine-Grained PAT (Zero config!) */}
              <form
                onSubmit={handlePatConnect}
                className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 theme-light:text-slate-800">
                    <KeyRound className="w-4 h-4 text-amber-400" />
                    <span>方式一：Fine-Grained PAT 令牌直连（免配置立即可用）</span>
                  </div>
                  <a
                    href="https://github.com/settings/personal-access-tokens/new"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-sky-400 hover:underline flex items-center gap-1"
                  >
                    <span>去 GitHub 生成令牌</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  推荐在 GitHub 创建仅授权指定笔记仓库 <code className="text-sky-400">Contents: Read and write</code> 权限的
                  Fine-grained Token，令牌仅保存在当前浏览器本地。
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder="粘贴 github_pat_... 或 ghp_..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={verifyingPat || !patInput.trim()}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {verifyingPat ? '验证中...' : '令牌直连'}
                  </button>
                </div>
              </form>

              {/* Option A-2: OAuth Gatekeeper (CF Pages Functions / Dev server) */}
              <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 flex items-center gap-2">
                      <Github className="w-4 h-4 text-sky-400" />
                      <span>方式二：GitHub OAuth / App 一键弹窗登录（Worker Gatekeeper）</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {configured
                        ? 'OAuth Gatekeeper 环境变量已就绪，点击右侧按钮授权登录。'
                        : '部署到 Cloudflare Pages 后，在 Pages Secrets 添加 GITHUB_CLIENT_ID 与 GITHUB_CLIENT_SECRET 即可启用。'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleOAuthConnect}
                    disabled={connecting}
                    className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold flex items-center gap-2 transition-colors shadow-sm disabled:opacity-50"
                  >
                    <Github className="w-4 h-4" />
                    <span>{connecting ? '等待授权...' : 'OAuth 弹窗登录'}</span>
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 space-y-1.5 text-[11px] text-slate-400">
                  <div>
                    当前环境 <strong>Authorization callback URL</strong>：
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 px-2 py-1 rounded bg-slate-950 theme-light:bg-slate-100 text-sky-400 font-mono truncate border border-slate-800">
                      {callbackUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(callbackUrl);
                        setCopiedCallback(true);
                        setTimeout(() => setCopiedCallback(false), 1800);
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1"
                    >
                      {copiedCallback ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>复制</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Connected User Bar */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  {user?.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={user.login}
                      className="w-9 h-9 rounded-full border border-slate-700"
                    />
                  ) : (
                    <Github className="w-8 h-8 text-sky-400" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-slate-100 theme-light:text-slate-900 flex items-center gap-1.5">
                      <span>{user?.name || user?.login || 'GitHub 已连接'}</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px]">
                        {authMode === 'pat' ? 'PAT 直连' : 'OAuth 直连'}
                      </span>
                    </div>
                    {user?.login && (
                      <div className="text-[11px] text-slate-400">@{user.login}</div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {linkedDocsCount > 0 && (
                    <button
                      onClick={handleBatchSyncAll}
                      disabled={busyAction}
                      className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
                      <span>同步全部绑定文档 ({linkedDocsCount})</span>
                    </button>
                  )}
                  <button
                    onClick={handleDisconnect}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>断开</span>
                  </button>
                </div>
              </div>

              {/* Current Document Binding Status */}
              {currentDoc && (
                <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-sky-400" />
                      <span>当前文档：{currentDoc.title}</span>
                    </div>
                    {currentDoc.githubSync && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onSyncDocNow(currentDoc)}
                          disabled={busyAction}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 text-xs font-medium flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>立即同步此文档</span>
                        </button>
                        <button
                          onClick={() => onLinkAndUpdateDoc(currentDoc.id, { githubSync: undefined })}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 text-xs flex items-center gap-1"
                        >
                          <Unlink className="w-3 h-3" />
                          <span>解绑</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {currentDoc.githubSync && (
                    <div className="p-2.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-[11px] flex items-center justify-between flex-wrap gap-2">
                      <div className="text-slate-300 theme-light:text-slate-700 font-mono">
                        {currentDoc.githubSync.owner}/{currentDoc.githubSync.repo} (
                        {currentDoc.githubSync.branch}) → {currentDoc.githubSync.path}
                      </div>
                      <div className="flex items-center gap-2 text-slate-400">
                        <span>
                          {currentDoc.content === currentDoc.githubSync.lastSyncedContent
                            ? '本地与上次同步一致'
                            : '本地有未同步修改'}
                        </span>
                        {currentDoc.githubSync.htmlUrl && (
                          <a
                            href={currentDoc.githubSync.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-400 hover:underline flex items-center gap-0.5"
                          >
                            <span>GitHub</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Repo + Branch + Path Binding Controls */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-[11px] text-slate-400 mb-1 block">选择 GitHub 仓库</label>
                      <div className="flex items-center gap-1.5">
                        <FolderGit2 className="w-4 h-4 text-slate-500 shrink-0" />
                        <select
                          value={selectedRepoFull}
                          onChange={(e) => setSelectedRepoFull(e.target.value)}
                          disabled={loadingRepos}
                          className="flex-1 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        >
                          {repos.map((r) => (
                            <option key={r.id} value={r.full_name}>
                              {r.full_name} {r.private ? '(Private)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-400 mb-1 block">分支 (Branch)</label>
                      <div className="flex items-center gap-1.5">
                        <GitBranch className="w-4 h-4 text-slate-500 shrink-0" />
                        <select
                          value={selectedBranch}
                          onChange={(e) => setSelectedBranch(e.target.value)}
                          className="flex-1 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        >
                          {branches.length === 0 ? (
                            <option value={selectedBranch}>{selectedBranch}</option>
                          ) : (
                            branches.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-400 mb-1 block">
                        绑定到仓库文件路径 (.md)
                      </label>
                      <input
                        type="text"
                        value={targetPath}
                        onChange={(e) => setTargetPath(e.target.value)}
                        placeholder="notes/my-note.md"
                        className="w-full bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 mb-1 block">
                        Commit 提交备注 (可选)
                      </label>
                      <input
                        type="text"
                        value={commitMessage}
                        onChange={(e) => setCommitMessage(e.target.value)}
                        placeholder={`Update ${targetPath || 'note.md'}`}
                        className="w-full bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {currentDoc.githubSync &&
                      targetPath.trim().replace(/^\/+/, '') !== currentDoc.githubSync.path && (
                        <>
                          <button
                            type="button"
                            onClick={handleAtomicGitHubMove}
                            disabled={busyAction || !targetPath.trim()}
                            title="使用 Git Tree API 单次 Commit 原子重命名/移动，不使用删除+重建"
                            className="px-3 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 theme-light:text-indigo-700 text-xs font-medium transition-colors disabled:opacity-50"
                          >
                            原子移动/重命名至此路径
                          </button>
                          <button
                            type="button"
                            onClick={handleAtomicGitHubCopy}
                            disabled={busyAction || !targetPath.trim()}
                            title="在 GitHub 仓库中原子复制为新文件，保留原绑定不变"
                            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium transition-colors disabled:opacity-50"
                          >
                            原子复制为新路径
                          </button>
                        </>
                      )}
                    <button
                      onClick={handleBindAndPushCurrentDoc}
                      disabled={busyAction || !selectedRepoFull || !targetPath.trim()}
                      className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <ArrowUpFromLine className="w-3.5 h-3.5" />
                      <span>绑定并同步当前文档</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Remote Markdown Browser */}
              <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5">
                    <FileCode2 className="w-4 h-4 text-indigo-400" />
                    <span>从仓库拉取 Markdown 文档 ({filteredFiles.length})</span>
                  </div>
                  <input
                    type="text"
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="过滤仓库文件..."
                    className="px-2.5 py-1 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500 w-48"
                  />
                </div>

                {loadingTree ? (
                  <div className="py-6 text-center text-xs text-slate-500">正在读取仓库目录树...</div>
                ) : filteredFiles.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500">
                    该分支下暂无匹配的 .md / .markdown 文件
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/70 theme-light:divide-slate-200 rounded-lg border border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white">
                    {filteredFiles.map((file) => (
                      <div
                        key={file.path}
                        className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-800/60 theme-light:hover:bg-slate-50 text-xs"
                      >
                        <span className="font-mono text-slate-300 theme-light:text-slate-700 truncate">
                          {file.path}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => setTargetPath(file.path)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                            title="填入上方绑定路径"
                          >
                            选为目标
                          </button>
                          <button
                            onClick={() => handlePullFileAsNewDoc(file)}
                            disabled={busyAction}
                            className="px-2.5 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-400 text-[11px] font-medium flex items-center gap-1"
                          >
                            <ArrowDownToLine className="w-3 h-3" />
                            <span>拉取打开</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Status & Error Banners */}
          {statusMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
