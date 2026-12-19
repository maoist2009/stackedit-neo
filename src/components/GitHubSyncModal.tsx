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
  Lock,
  Plus,
  Server,
  Search,
  GitCommitHorizontal,
  Clock,
  FolderTree,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  DocItem,
  FolderItem,
  GitCommitMode,
  GitHubRepo,
  GitHubTreeFile,
  GitHubUser,
  GitProviderType,
  GitSyncPreferences,
} from '../types';
import {
  clearGitHubToken,
  copyGitHubFileAtomic,
  createPrivateRepo,
  deriveDocTreePath,
  fetchGitHubBranches,
  fetchGitHubFile,
  fetchGitHubRepo,
  fetchGitHubRepos,
  fetchGitHubTree,
  fetchGitHubUser,
  fetchOAuthUrl,
  getPendingCommitDocs,
  getSavedGitHubAuthMode,
  getSavedGitProviderConfig,
  GitProviderConfig,
  isTrustedOAuthOrigin,
  moveOrRenameGitHubFileAtomic,
  pushGitHubFile,
  resolveGitEndpoints,
  saveGitHubToken,
  saveGitProviderConfig,
  WorkspaceTreeCommitResult,
} from '../services/githubSync';

interface GitHubSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentDoc: DocItem | null;
  docs: DocItem[];
  folders: FolderItem[];
  token: string | null;
  user: GitHubUser | null;
  configured: boolean;
  syncPrefs: GitSyncPreferences;
  onUpdateSyncPrefs: (partial: Partial<GitSyncPreferences>) => void;
  onCommitWorkspaceTree: (message?: string) => Promise<WorkspaceTreeCommitResult>;
  onPullWorkspaceTree: (
    owner: string,
    repo: string,
    branch: string
  ) => Promise<{ updated: number; imported: number; conflicts: number; upToDate: number }>;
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
    provider?: GitProviderType;
    apiBase?: string;
  }) => void;
  onSyncDocNow: (doc: DocItem) => Promise<void>;
  onSyncAllLinked: () => Promise<{ synced: number; conflicts: number; errors: string[] }>;
}

export const GitHubSyncModal: React.FC<GitHubSyncModalProps> = ({
  isOpen,
  onClose,
  currentDoc,
  docs,
  folders,
  token,
  user,
  configured,
  syncPrefs,
  onUpdateSyncPrefs,
  onCommitWorkspaceTree,
  onPullWorkspaceTree,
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
  const [selectedRepoFull, setSelectedRepoFull] = useState(() => syncPrefs.defaultRepoFull || '');
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState(() => syncPrefs.defaultBranch || 'main');
  const [files, setFiles] = useState<GitHubTreeFile[]>([]);
  const [fileSearch, setFileSearch] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [treeCommitMessage, setTreeCommitMessage] = useState('');
  const [showPendingList, setShowPendingList] = useState(true);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const [providerConfig, setProviderConfig] = useState<GitProviderConfig>(() =>
    getSavedGitProviderConfig()
  );
  const [providerInput, setProviderInput] = useState<GitProviderType>(
    () => getSavedGitProviderConfig().provider
  );
  const [serverUrlInput, setServerUrlInput] = useState<string>(
    () => getSavedGitProviderConfig().serverUrl
  );

  const [showCreatePrivateRepo, setShowCreatePrivateRepo] = useState(false);
  const [newPrivateRepoName, setNewPrivateRepoName] = useState('');
  const [newPrivateRepoDesc, setNewPrivateRepoDesc] = useState('');
  const [creatingRepo, setCreatingRepo] = useState(false);

  const [showManualRepo, setShowManualRepo] = useState(false);
  const [manualRepoInput, setManualRepoInput] = useState('');
  const [loadingManualRepo, setLoadingManualRepo] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const connected = Boolean(token);
  const authMode = getSavedGitHubAuthMode();
  const resolvedPreview = resolveGitEndpoints(providerInput, serverUrlInput);
  const selectedRepoObj = repos.find((r) => r.full_name === selectedRepoFull) || null;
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

  useEffect(() => {
    if (!isOpen) return;
    const saved = getSavedGitProviderConfig();
    setProviderConfig(saved);
    setProviderInput(saved.provider);
    setServerUrlInput(saved.serverUrl);
    setError(null);
    setStatusMsg(null);
    setShowCreatePrivateRepo(false);
    setShowManualRepo(false);
  }, [isOpen]);

  // Load repos directly from configured Git server when connected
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
          if (!syncPrefs.defaultRepoFull) {
            onUpdateSyncPrefs({
              defaultRepoFull: linkedFull,
              defaultBranch: currentDoc.githubSync.branch,
            });
          }
        } else if (syncPrefs.defaultRepoFull) {
          setSelectedRepoFull(syncPrefs.defaultRepoFull);
          setSelectedBranch(syncPrefs.defaultBranch || 'main');
        } else if (list.length > 0) {
          const defaultBranch = list[0].default_branch || 'main';
          setSelectedRepoFull(list[0].full_name);
          setSelectedBranch(defaultBranch);
          onUpdateSyncPrefs({
            defaultRepoFull: list[0].full_name,
            defaultBranch,
          });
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
          if (syncPrefs.defaultRepoFull === selectedRepoFull) {
            onUpdateSyncPrefs({ defaultBranch: list[0] });
          }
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
      setTargetPath(deriveDocTreePath(currentDoc, folders));
    }
  }, [currentDoc?.id, currentDoc?.folderId, currentDoc?.title, folders]);

  if (!isOpen) return null;

  const handleProviderChange = (nextProvider: GitProviderType) => {
    setProviderInput(nextProvider);
    setError(null);
    const saved = saveGitProviderConfig(nextProvider, serverUrlInput);
    setProviderConfig(saved);
  };

  const handleServerUrlChange = (nextUrl: string) => {
    setServerUrlInput(nextUrl);
    const saved = saveGitProviderConfig(providerInput, nextUrl);
    setProviderConfig(saved);
  };

  const handleOAuthConnect = async () => {
    setError(null);
    setStatusMsg(null);
    const saved = saveGitProviderConfig('github', '');
    setProviderConfig(saved);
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
    if (providerInput !== 'github' && !serverUrlInput.trim()) {
      setError('请先填写自建 Git 仓库服务器地址');
      return;
    }
    const saved = saveGitProviderConfig(providerInput, serverUrlInput);
    setProviderConfig(saved);
    setError(null);
    setStatusMsg(null);
    setVerifyingPat(true);
    try {
      const u = await fetchGitHubUser(cleaned);
      saveGitHubToken(cleaned, 'pat');
      setPatInput('');
      const serverLabel =
        saved.provider === 'github'
          ? 'GitHub'
          : `${saved.provider === 'gitea' ? 'Gitea/Forgejo' : 'GHE'} (${saved.serverUrl})`;
      setStatusMsg(`已通过 Token 连接 ${serverLabel} 账号 (@${u.login})`);
      await onTokenChanged(cleaned);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token 验证失败，请检查权限或服务器跨域设置');
    } finally {
      setVerifyingPat(false);
    }
  };

  const handleDisconnect = async () => {
    clearGitHubToken();
    await onTokenChanged(null);
    setRepos([]);
    setFiles([]);
    setSelectedRepoFull('');
    setStatusMsg('已退出 Git 仓库同步会话');
  };

  const handleSelectRepoChange = (repoFull: string) => {
    setSelectedRepoFull(repoFull);
    const repoObj = repos.find((r) => r.full_name === repoFull);
    const nextBranch = repoObj?.default_branch || selectedBranch || 'main';
    setSelectedBranch(nextBranch);
    onUpdateSyncPrefs({
      defaultRepoFull: repoFull,
      defaultBranch: nextBranch,
    });
  };

  const handleSelectBranchChange = (branch: string) => {
    setSelectedBranch(branch);
    onUpdateSyncPrefs({
      defaultRepoFull: selectedRepoFull || syncPrefs.defaultRepoFull,
      defaultBranch: branch,
    });
  };

  const handleCreatePrivateRepoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newPrivateRepoName.trim()) return;
    setCreatingRepo(true);
    setError(null);
    setStatusMsg(null);
    try {
      const created = await createPrivateRepo(token, newPrivateRepoName, newPrivateRepoDesc);
      const nextBranch = created.default_branch || 'main';
      setRepos((prev) => [created, ...prev.filter((r) => r.full_name !== created.full_name)]);
      setSelectedRepoFull(created.full_name);
      setSelectedBranch(nextBranch);
      onUpdateSyncPrefs({
        defaultRepoFull: created.full_name,
        defaultBranch: nextBranch,
      });
      setNewPrivateRepoName('');
      setNewPrivateRepoDesc('');
      setShowCreatePrivateRepo(false);
      setStatusMsg(`已创建并设为默认 Private 私有仓库：${created.full_name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建 Private 仓库失败');
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleManualRepoLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !manualRepoInput.trim()) return;
    const parts = manualRepoInput
      .trim()
      .replace(/^https?:\/\/[^/]+\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '')
      .split('/');
    if (parts.length < 2 || !parts[0] || !parts[1]) {
      setError('请输入正确的仓库路径格式，例如 owner/private-notes');
      return;
    }
    const [owner, repo] = parts;
    setLoadingManualRepo(true);
    setError(null);
    setStatusMsg(null);
    try {
      const found = await fetchGitHubRepo(token, owner, repo);
      const nextBranch = found.default_branch || 'main';
      setRepos((prev) => [found, ...prev.filter((r) => r.full_name !== found.full_name)]);
      setSelectedRepoFull(found.full_name);
      setSelectedBranch(nextBranch);
      onUpdateSyncPrefs({
        defaultRepoFull: found.full_name,
        defaultBranch: nextBranch,
      });
      setManualRepoInput('');
      setShowManualRepo(false);
      setStatusMsg(`已添加并切换至默认仓库：${found.full_name}${found.private ? ' (Private)' : ''}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载指定仓库失败');
    } finally {
      setLoadingManualRepo(false);
    }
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
      const isCustomPath = cleanPath !== deriveDocTreePath(currentDoc, folders);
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
            provider: providerConfig.provider,
            apiBase: providerConfig.apiBase,
            customPath: isCustomPath,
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
              provider: providerConfig.provider,
              apiBase: providerConfig.apiBase,
              customPath: isCustomPath,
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
          provider: providerConfig.provider,
          apiBase: providerConfig.apiBase,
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
        provider: providerConfig.provider,
        apiBase: providerConfig.apiBase,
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

  const handleCommitTreeNow = async () => {
    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const summary = await onCommitWorkspaceTree(treeCommitMessage.trim() || undefined);
      setTreeCommitMessage('');
      if (summary.committed.length === 0 && summary.conflicts.length === 0) {
        setStatusMsg('整棵树工作区当前没有需要 Commit 的修改。');
      } else {
        setStatusMsg(
          `整棵树 Commit 完成：已推送 ${summary.committed.length} 篇文档，${summary.conflicts.length} 篇冲突待处理`
        );
      }
      if (selectedRepoFull && selectedBranch && token) {
        const [owner, repo] = selectedRepoFull.split('/');
        if (owner && repo) {
          fetchGitHubTree(token, owner, repo, selectedBranch)
            .then((list) => setFiles(list))
            .catch(() => {});
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '整棵树 Commit 失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePullTreeNow = async () => {
    const repoTarget = selectedRepoFull || syncPrefs.defaultRepoFull;
    const branchTarget = selectedBranch || syncPrefs.defaultBranch || 'main';
    if (!token || !repoTarget) return;
    const [owner, repo] = repoTarget.split('/');
    if (!owner || !repo) return;
    setBusyAction(true);
    setError(null);
    setStatusMsg(null);
    try {
      const summary = await onPullWorkspaceTree(owner, repo, branchTarget);
      setStatusMsg(
        `整棵树拉取完成：新导入 ${summary.imported} 篇，更新 ${summary.updated} 篇，无变化 ${summary.upToDate} 篇，冲突 ${summary.conflicts} 篇`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取整棵远程目录树失败');
    } finally {
      setBusyAction(false);
    }
  };

  const pendingCommitDocs = connected
    ? getPendingCommitDocs(docs, folders, syncPrefs, providerConfig.apiBase)
    : [];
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
              {providerConfig.provider === 'github' ? (
                <Github className="w-5 h-5" />
              ) : (
                <Server className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100 theme-light:text-slate-900">
                Git 仓库直连同步（支持 Private 与自建仓库）
              </h2>
              <p className="text-[11px] text-slate-400">
                支持 GitHub 私有仓库、自建 Gitea / Forgejo、GitHub Enterprise · 基于 Git SHA 乐观锁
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
              <strong className="text-emerald-400">前端直连 + 私有仓库安全同步：</strong>
              Token 仅保存在当前浏览器本地，文件拉取/推送直接访问{' '}
              <code className="text-sky-400">{providerConfig.apiBase}</code>；
              仅当本地与远程同时修改时拦截自动合并，弹出逐行 Diff 解决器并自动备份快照。
            </div>
          </div>

          {/* Auth Section */}
          {!connected ? (
            <div className="space-y-4">
              {/* Server / Provider Selector */}
              <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 theme-light:text-slate-800">
                  <Server className="w-4 h-4 text-sky-400" />
                  <span>选择 Git 服务与实例地址</span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'github', label: 'GitHub.com' },
                      { id: 'gitea', label: '自建 Gitea / Forgejo' },
                      { id: 'ghe', label: 'GitHub Enterprise' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleProviderChange(item.id)}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        providerInput === item.id
                          ? 'bg-sky-500/15 border-sky-500 text-sky-300 theme-light:text-sky-700'
                          : 'bg-slate-900 theme-light:bg-white border-slate-700 theme-light:border-slate-300 text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {providerInput !== 'github' && (
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[11px] text-slate-400 block">
                      自建服务器根地址（需要开启 HTTPS 及浏览器 CORS 允许跨域）
                    </label>
                    <input
                      type="url"
                      value={serverUrlInput}
                      onChange={(e) => handleServerUrlChange(e.target.value)}
                      placeholder={
                        providerInput === 'gitea'
                          ? 'https://git.yourdomain.com'
                          : 'https://github.yourcompany.com'
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                    />
                    {serverUrlInput.trim() && (
                      <div className="text-[11px] text-slate-400">
                        将直连 API：<code className="text-sky-400">{resolvedPreview.apiBase}</code>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Option A-1: Direct PAT (GitHub Private / Gitea / GHE) */}
              <form
                onSubmit={handlePatConnect}
                className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 theme-light:text-slate-800">
                    <KeyRound className="w-4 h-4 text-amber-400" />
                    <span>
                      {providerInput === 'github'
                        ? '方式一：Access Token / PAT 令牌直连（支持 Private 仓库）'
                        : '通过 Access Token 连接自建私有仓库'}
                    </span>
                  </div>
                  {(providerInput === 'github' || serverUrlInput.trim()) && (
                    <a
                      href={
                        providerInput === 'gitea'
                          ? `${resolvedPreview.webBase}/user/settings/applications`
                          : providerInput === 'ghe'
                            ? `${resolvedPreview.webBase}/settings/tokens`
                            : 'https://github.com/settings/personal-access-tokens/new'
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-sky-400 hover:underline flex items-center gap-1"
                    >
                      <span>去生成访问令牌</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {providerInput === 'gitea' ? (
                    <>
                      在 Gitea / Forgejo 账户设置 → 应用 中生成包含{' '}
                      <code className="text-sky-400">repository (read/write)</code> 权限的 Token，即可读写自建实例的私有笔记仓库。
                    </>
                  ) : (
                    <>
                      支持 Fine-grained PAT（勾选 <code className="text-sky-400">Contents: Read & write</code>，如需一键新建私有库请额外勾选{' '}
                      <code className="text-sky-400">Administration</code>）或 Classic PAT（勾选 <code className="text-sky-400">repo</code>）。
                    </>
                  )}
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder={
                      providerInput === 'gitea'
                        ? '粘贴 Gitea / Forgejo Access Token...'
                        : '粘贴 github_pat_... 或 ghp_...'
                    }
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={verifyingPat || !patInput.trim()}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {verifyingPat ? '验证中...' : '令牌直连'}
                  </button>
                </div>
              </form>

              {/* Option A-2: GitHub.com OAuth Gatekeeper */}
              {providerInput === 'github' && (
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
              )}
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
                    <div className="text-xs font-semibold text-slate-100 theme-light:text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>{user?.name || user?.login || 'Git 仓库已连接'}</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px]">
                        {authMode === 'pat' ? 'Token 直连' : 'OAuth 直连'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[10px] font-mono">
                        {providerConfig.provider === 'github'
                          ? 'GitHub.com'
                          : `${providerConfig.provider.toUpperCase()} · ${providerConfig.serverUrl}`}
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
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      title="双向同步全部已绑定文档（拉取远程更新并推送本地修改）"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
                      <span>双向拉取/同步 ({linkedDocsCount})</span>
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

              {/* Whole-Tree Default Sync & Manual/Timed Commit Panel */}
              <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-sky-500/30 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-100 theme-light:text-slate-900">
                    <FolderTree className="w-4 h-4 text-sky-400" />
                    <span>整棵树默认同步与 Commit 策略</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    默认仓库：
                    <span className="text-sky-400">
                      {syncPrefs.defaultRepoFull || '请在下方选择仓库'}
                    </span>
                    {syncPrefs.defaultRepoFull && (
                      <span className="text-slate-500"> ({syncPrefs.defaultBranch || 'main'})</span>
                    )}
                  </div>
                </div>

                {/* Commit Mode Switcher: Manual (default) vs Timed Auto-Commit */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateSyncPrefs({ commitMode: 'manual' as GitCommitMode })}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${
                      syncPrefs.commitMode === 'manual'
                        ? 'bg-sky-500/15 border-sky-500 text-sky-300 theme-light:text-sky-700'
                        : 'bg-slate-900 theme-light:bg-white border-slate-800 theme-light:border-slate-200 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                      <span>手动 Commit（默认）</span>
                    </div>
                    <p className="text-[11px] opacity-80 mt-0.5">
                      本地编辑不打扰，需要时一键将整棵树改动合并 Commit 推送。
                    </p>
                  </button>

                  <div
                    onClick={() => onUpdateSyncPrefs({ commitMode: 'interval' as GitCommitMode })}
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      syncPrefs.commitMode === 'interval'
                        ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300 theme-light:text-emerald-700'
                        : 'bg-slate-900 theme-light:bg-white border-slate-800 theme-light:border-slate-200 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <Clock className="w-3.5 h-3.5" />
                        <span>定时自动 Commit</span>
                      </div>
                      <select
                        value={syncPrefs.autoCommitMinutes}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          onUpdateSyncPrefs({
                            commitMode: 'interval',
                            autoCommitMinutes: Number(e.target.value) || 5,
                          })
                        }
                        className="px-2 py-0.5 rounded bg-slate-950 theme-light:bg-slate-100 border border-slate-700 theme-light:border-slate-300 text-[11px] text-slate-200 theme-light:text-slate-900"
                      >
                        <option value={1}>每 1 分钟</option>
                        <option value={5}>每 5 分钟</option>
                        <option value={10}>每 10 分钟</option>
                        <option value={15}>每 15 分钟</option>
                        <option value={30}>每 30 分钟</option>
                        <option value={60}>每 60 分钟</option>
                      </select>
                    </div>
                    <p className="text-[11px] opacity-80 mt-0.5">
                      按设定的时间间隔自动检查未提交文档并提交至默认树路径。
                    </p>
                  </div>
                </div>

                {/* Whole-tree default auto-bind option */}
                <label className="flex items-center gap-2 text-[11px] text-slate-300 theme-light:text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncPrefs.autoBindTree}
                    onChange={(e) => onUpdateSyncPrefs({ autoBindTree: e.target.checked })}
                    className="accent-sky-500"
                  />
                  <span>
                    全树默认启用同步：未单独指定路径的文档自动按工作区目录树（如{' '}
                    <code className="text-sky-400">目录/子目录/标题.md</code>）纳入 Commit
                  </span>
                </label>

                {/* Pending Tree Changes + Commit & Push Button */}
                <div className="p-3 rounded-xl bg-slate-900/90 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPendingList((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-200 theme-light:text-slate-800 hover:text-sky-400"
                    >
                      {showPendingList ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                      <span>
                        待 Commit 变更 ({pendingCommitDocs.length} 篇)
                      </span>
                    </button>
                    {syncPrefs.lastAutoCommitAt && (
                      <span className="text-[10px] text-slate-500">
                        上次自动 Commit：
                        {new Date(syncPrefs.lastAutoCommitAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  {showPendingList && pendingCommitDocs.length > 0 && (
                    <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                      {pendingCommitDocs.map((item) => (
                        <div
                          key={item.doc.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-950/70 theme-light:bg-slate-50 text-[11px] font-mono"
                        >
                          <span className="truncate text-slate-300 theme-light:text-slate-700">
                            {item.isPathMoved && item.oldPath
                              ? `${item.oldPath} → ${item.path}`
                              : item.path}
                          </span>
                          <span
                            className={`shrink-0 px-1.5 py-0.2 rounded text-[10px] ${
                              item.isPathMoved
                                ? 'bg-indigo-500/15 text-indigo-400'
                                : item.isUnbound
                                  ? 'bg-sky-500/15 text-sky-400'
                                  : 'bg-amber-500/15 text-amber-400'
                            }`}
                          >
                            {item.isPathMoved ? '树迁移' : item.isUnbound ? '新增树路径' : '已修改'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={treeCommitMessage}
                      onChange={(e) => setTreeCommitMessage(e.target.value)}
                      placeholder="整棵树 Commit 备注（留空自动生成）"
                      className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handlePullTreeNow}
                      disabled={busyAction || !(selectedRepoFull || syncPrefs.defaultRepoFull)}
                      title="将选定仓库分支下的整棵 Markdown 目录树拉取到本地对应目录"
                      className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 theme-light:text-indigo-700 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                      <span>拉取远程树</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCommitTreeNow}
                      disabled={busyAction || pendingCommitDocs.length === 0}
                      className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                      <span>
                        {busyAction
                          ? '正在 Commit...'
                          : `Commit & Push 整棵树 (${pendingCommitDocs.length})`}
                      </span>
                    </button>
                  </div>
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
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
                          <span>选择仓库</span>
                          {selectedRepoObj?.private && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400 text-[10px]">
                              <Lock className="w-2.5 h-2.5" />
                              <span>Private</span>
                            </span>
                          )}
                        </label>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setShowCreatePrivateRepo((v) => !v);
                              setShowManualRepo(false);
                            }}
                            className="text-sky-400 hover:underline flex items-center gap-0.5"
                          >
                            <Plus className="w-3 h-3" />
                            <span>新建 Private 库</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowManualRepo((v) => !v);
                              setShowCreatePrivateRepo(false);
                            }}
                            className="text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 flex items-center gap-0.5"
                          >
                            <Search className="w-3 h-3" />
                            <span>手动指定</span>
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <FolderGit2 className="w-4 h-4 text-slate-500 shrink-0" />
                        <select
                          value={selectedRepoFull}
                          onChange={(e) => handleSelectRepoChange(e.target.value)}
                          disabled={loadingRepos}
                          className="flex-1 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        >
                          {selectedRepoFull &&
                            !repos.some((r) => r.full_name === selectedRepoFull) && (
                              <option value={selectedRepoFull}>{selectedRepoFull}</option>
                            )}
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
                          onChange={(e) => handleSelectBranchChange(e.target.value)}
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

                  {/* Inline Create Private Repo Form */}
                  {showCreatePrivateRepo && (
                    <form
                      onSubmit={handleCreatePrivateRepoSubmit}
                      className="p-3 rounded-lg bg-slate-900 theme-light:bg-white border border-amber-500/35 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-medium text-amber-400">
                        <span className="flex items-center gap-1">
                          <Lock className="w-3.5 h-3.5" />
                          <span>一键新建 Private 私有仓库</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowCreatePrivateRepo(false)}
                          className="text-slate-400 hover:text-slate-200"
                        >
                          取消
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={newPrivateRepoName}
                          onChange={(e) => setNewPrivateRepoName(e.target.value)}
                          placeholder="私有仓库名称，如 my-private-notes"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                        <input
                          type="text"
                          value={newPrivateRepoDesc}
                          onChange={(e) => setNewPrivateRepoDesc(e.target.value)}
                          placeholder="描述（可选）"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={creatingRepo || !newPrivateRepoName.trim()}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold disabled:opacity-50"
                        >
                          {creatingRepo ? '创建中...' : '创建 Private 仓库'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Inline Manual owner/repo Lookup Form */}
                  {showManualRepo && (
                    <form
                      onSubmit={handleManualRepoLookup}
                      className="p-3 rounded-lg bg-slate-900 theme-light:bg-white border border-sky-500/35 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-medium text-sky-400">
                        <span>手动指定 owner/repo（适用于受限令牌未列出的私有仓库）</span>
                        <button
                          type="button"
                          onClick={() => setShowManualRepo(false)}
                          className="text-slate-400 hover:text-slate-200"
                        >
                          取消
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={manualRepoInput}
                          onChange={(e) => setManualRepoInput(e.target.value)}
                          placeholder="输入 owner/repo 或仓库 URL"
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="submit"
                          disabled={loadingManualRepo || !manualRepoInput.trim()}
                          className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {loadingManualRepo ? '加载中...' : '添加并加载'}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-400 mb-1 block">
                        绑定到仓库文件路径 (.md)
                      </label>
                      <input
                        type="text"
                        value={targetPath}
                        onChange={(e) => setTargetPath(e.target.value)}
                        placeholder="目录/子目录/文档名.md"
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
