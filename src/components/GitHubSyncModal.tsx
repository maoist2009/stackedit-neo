import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Github,
  X,
  RefreshCw,
  LogOut,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  GitBranch,
  FolderGit2,
  FileCode2,
  ArrowDownToLine,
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
  FileText,
  SlidersHorizontal,
  Users,
  BookOpen,
  History,
  Unlock,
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
  SyncProgressState,
  WorkspaceMeta,
} from '../types';
import { SyncProgressBar } from './SyncProgressBar';
import {
  clearGitHubToken,
  copyGitHubFileAtomic,
  copyWorkspaceGitAuth,
  createGitHubBranch,
  createGitHubRepo,
  createPrivateRepo,
  deriveDocTreePath,
  fetchGitHubBranches,
  fetchGitHubFile,
  fetchGitHubRepo,
  fetchGitHubRepos,
  fetchGitHubTreeWithDirs,
  fetchGitHubUser,
  fetchGitRepoCommits,
  fetchOAuthUrl,
  getPendingCommitDocs,
  getSavedGitHubAuthMode,
  getSavedGitProviderConfig,
  getWorkspaceGitAuthSummary,
  GitFileCommitItem,
  GitProviderConfig,
  isTrustedOAuthOrigin,
  moveOrRenameGitHubFileAtomic,
  resolveGitEndpoints,
  saveGitHubToken,
  saveGitProviderConfig,
  WorkspaceTreeCommitResult,
} from '../services/githubSync';
import {
  getWorkspaces,
  isVaultWorkspace,
  normalizeRootPath,
  updateWorkspace,
} from '../services/workspace';

type CommitBannerState =
  | { phase: 'idle' }
  | { phase: 'success'; headline: string; detail?: string }
  | { phase: 'up_to_date'; headline: string }
  | { phase: 'partial_conflict'; headline: string; detail?: string }
  | { phase: 'partial_error'; headline: string; detail?: string }
  | { phase: 'error'; headline: string };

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
  onCommitWorkspaceTree: (
    message?: string,
    onProgress?: (info: SyncProgressState) => void
  ) => Promise<WorkspaceTreeCommitResult>;
  onCommitSingleDoc: (
    docId: string,
    options?: { message?: string; repoFull?: string; branch?: string; customPath?: string }
  ) => Promise<WorkspaceTreeCommitResult>;
  onPullWorkspaceTree: (
    owner: string,
    repo: string,
    branch: string,
    strategy?: 'merge' | 'overwrite_local',
    onProgress?: (info: SyncProgressState) => void
  ) => Promise<{
    updated: number;
    imported: number;
    deleted?: number;
    conflicts: number;
    upToDate: number;
    failed?: number;
  }>;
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
  onSyncDocNow: (doc: DocItem) => Promise<'synced' | 'conflict' | 'remote_deleted'>;
  onSyncAllLinked: () => Promise<{ synced: number; conflicts: number; errors: string[] }>;
  pendingDeletesVersion?: number;
  conflictQueueCount?: number;
  onDiscardPendingDelete?: (opts: { docId?: string; tombstoneId?: string; path: string }) => void;
  activeWorkspace?: WorkspaceMeta;
  onWorkspaceBindingChanged?: () => void;
  vaultUnlocked?: boolean;
  onOpenVaultUnlock?: () => void;
}

function formatCommitRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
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
  onCommitSingleDoc,
  onPullWorkspaceTree,
  onTokenChanged,
  onLinkAndUpdateDoc,
  onImportRemoteDoc,
  onSyncDocNow,
  onSyncAllLinked,
  pendingDeletesVersion,
  conflictQueueCount = 0,
  onDiscardPendingDelete,
  activeWorkspace,
  onWorkspaceBindingChanged,
  vaultUnlocked = false,
  onOpenVaultUnlock,
}) => {
  const [connecting, setConnecting] = useState(false);
  const [patInput, setPatInput] = useState('');
  const [verifyingPat, setVerifyingPat] = useState(false);
  const [banner, setBanner] = useState<CommitBannerState>({ phase: 'idle' });

  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoFull, setSelectedRepoFull] = useState(() => syncPrefs.defaultRepoFull || '');
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState(() => syncPrefs.defaultBranch || 'main');
  const [files, setFiles] = useState<GitHubTreeFile[]>([]);
  const [vaultFiles, setVaultFiles] = useState<GitHubTreeFile[]>([]);
  const [repoDirs, setRepoDirs] = useState<string[]>([]);
  const [recentCommits, setRecentCommits] = useState<GitFileCommitItem[]>([]);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [showRecentCommits, setShowRecentCommits] = useState(true);
  const [rootPathInput, setRootPathInput] = useState(() =>
    normalizeRootPath(activeWorkspace?.gitBinding?.rootPath)
  );
  const [fileSearch, setFileSearch] = useState('');
  const [showRemoteBrowser, setShowRemoteBrowser] = useState(false);

  const [singleDocMsg, setSingleDocMsg] = useState('');
  const [showCustomPathBox, setShowCustomPathBox] = useState(false);
  const [targetPath, setTargetPath] = useState('');

  const [treeCommitMessage, setTreeCommitMessage] = useState('');
  const [initialPullStrategy, setInitialPullStrategy] = useState<'merge' | 'overwrite_local'>('merge');
  const [showPendingList, setShowPendingList] = useState(true);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeErrorKind, setTreeErrorKind] = useState<
    'none' | 'repo_not_found' | 'missing_branch' | 'other'
  >('none');
  const [repoIsEmpty, setRepoIsEmpty] = useState(false);
  const [showCreateBranch, setShowCreateBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressState | null>(null);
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
  const prevConflictCountRef = useRef<number>(conflictQueueCount);

  useEffect(() => {
    if (prevConflictCountRef.current > 0 && conflictQueueCount === 0) {
      setBanner((prev) =>
        prev.phase === 'partial_conflict'
          ? { phase: 'success', headline: '所有冲突已裁决完成' }
          : prev
      );
    }
    prevConflictCountRef.current = conflictQueueCount;
  }, [conflictQueueCount]);

  const connected = Boolean(token);
  const authMode = getSavedGitHubAuthMode(activeWorkspace?.id);
  const resolvedPreview = resolveGitEndpoints(providerInput, serverUrlInput);
  const otherAuthorizedWorkspaces = useMemo(() => {
    if (!isOpen || !activeWorkspace) return [];
    return getWorkspaces()
      .filter((ws) => ws.id !== activeWorkspace.id)
      .map((ws) => ({
        ws,
        auth: getWorkspaceGitAuthSummary(ws.id),
      }))
      .filter((item) => item.auth.connected);
  }, [isOpen, activeWorkspace, token]);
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
        saveGitHubToken(event.data.token, 'oauth');
        setBanner({
          phase: 'success',
          headline: 'GitHub OAuth 授权成功！前端将直连 api.github.com 同步。',
        });
        void onTokenChanged(event.data.token);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setBanner({ phase: 'error', headline: event.data.error || 'GitHub 授权失败' });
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
    setBanner({ phase: 'idle' });
    setShowCreatePrivateRepo(false);
    setShowManualRepo(false);
    setShowCustomPathBox(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !token) return;
    setLoadingRepos(true);
    fetchGitHubRepos(token)
      .then((list) => {
        setRepos(list);
        // Workspace gitBinding / explicit syncPrefs is the single source of truth; never silently mutate binding on open
        const boundRepo =
          activeWorkspace?.gitBinding?.owner && activeWorkspace?.gitBinding?.repo
            ? `${activeWorkspace.gitBinding.owner}/${activeWorkspace.gitBinding.repo}`
            : syncPrefs.defaultRepoFull || '';
        const boundBranch = activeWorkspace?.gitBinding?.branch || syncPrefs.defaultBranch || 'main';
        setSelectedRepoFull(boundRepo);
        setSelectedBranch(boundBranch);
      })
      .catch((err) =>
        setBanner({ phase: 'error', headline: err instanceof Error ? err.message : '加载仓库失败' })
      )
      .finally(() => setLoadingRepos(false));
  }, [isOpen, token, activeWorkspace?.id]);

  useEffect(() => {
    if (!isOpen || !token || !selectedRepoFull) {
      setBranches([]);
      return;
    }
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    fetchGitHubBranches(token, owner, repo)
      .then((list) => {
        setBranches(list);
        if (list.length === 0) {
          setRepoIsEmpty(true);
        }
      })
      .catch(() => {
        setBranches([]);
      });
  }, [isOpen, token, selectedRepoFull]);

  const activeRootPath = normalizeRootPath(activeWorkspace?.gitBinding?.rootPath);
  const workspaceEncrypted = activeWorkspace ? isVaultWorkspace(activeWorkspace) : false;

  useEffect(() => {
    setRootPathInput(activeRootPath);
  }, [activeRootPath, activeWorkspace?.id, isOpen]);

  const applyTreeError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : '获取仓库目录树失败';
    setFiles([]);
    setVaultFiles([]);
    setRepoDirs([]);
    if (msg.startsWith('EMPTY_REPO:')) {
      setRepoIsEmpty(true);
      setTreeError(null);
      setTreeErrorKind('none');
    } else if (msg.startsWith('REPO_NOT_FOUND:')) {
      setRepoIsEmpty(false);
      setTreeErrorKind('repo_not_found');
      setTreeError(msg.replace(/^REPO_NOT_FOUND:\s*/, ''));
    } else if (msg.startsWith('MISSING_BRANCH:')) {
      setRepoIsEmpty(false);
      setTreeErrorKind('missing_branch');
      setTreeError(msg.replace(/^MISSING_BRANCH:\s*/, ''));
    } else {
      setRepoIsEmpty(false);
      setTreeErrorKind('other');
      setTreeError(msg);
    }
  };

  const refreshRecentCommitsBestEffort = (repoFull?: string, branchName?: string) => {
    const rFull = repoFull || selectedRepoFull;
    const bName = branchName || selectedBranch;
    if (!token || !rFull || !bName) {
      setRecentCommits([]);
      return;
    }
    const [owner, repo] = rFull.split('/');
    if (!owner || !repo) return;
    setLoadingCommits(true);
    fetchGitRepoCommits({
      token,
      owner,
      repo,
      branch: bName,
      rootPath: activeRootPath || undefined,
      perPage: 5,
    })
      .then((list) => setRecentCommits(list))
      .catch(() => setRecentCommits([]))
      .finally(() => setLoadingCommits(false));
  };

  const refreshTreeBestEffort = (repoFull?: string, branchName?: string) => {
    const rFull = repoFull || selectedRepoFull;
    const bName = branchName || selectedBranch;
    if (!token || !rFull || !bName) return;
    const [owner, repo] = rFull.split('/');
    if (!owner || !repo) return;
    fetchGitHubTreeWithDirs(token, owner, repo, bName)
      .then(({ files: list, vaultFiles: vList, dirs }) => {
        setFiles(list);
        setVaultFiles(vList);
        setRepoDirs(dirs);
        setTreeError(null);
        setTreeErrorKind('none');
        setRepoIsEmpty(false);
      })
      .catch((err) => applyTreeError(err));
  };

  useEffect(() => {
    if (!isOpen || !token || !selectedRepoFull || !selectedBranch) {
      setFiles([]);
      setVaultFiles([]);
      setRepoDirs([]);
      setRecentCommits([]);
      setTreeError(null);
      setTreeErrorKind('none');
      setRepoIsEmpty(false);
      return;
    }
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    let cancelled = false;
    setLoadingTree(true);
    setTreeError(null);
    setTreeErrorKind('none');
    setRepoIsEmpty(false);
    fetchGitHubTreeWithDirs(token, owner, repo, selectedBranch)
      .then(({ files: list, vaultFiles: vList, dirs }) => {
        if (cancelled) return;
        setFiles(list);
        setVaultFiles(vList);
        setRepoDirs(dirs);
        setTreeError(null);
        setTreeErrorKind('none');
        setRepoIsEmpty(false);
      })
      .catch((err) => {
        if (cancelled) return;
        applyTreeError(err);
      })
      .finally(() => {
        if (!cancelled) setLoadingTree(false);
      });
    setLoadingCommits(true);
    fetchGitRepoCommits({
      token,
      owner,
      repo,
      branch: selectedBranch,
      rootPath: activeRootPath || undefined,
      perPage: 5,
    })
      .then((list) => {
        if (!cancelled) setRecentCommits(list);
      })
      .catch(() => {
        if (!cancelled) setRecentCommits([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCommits(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, token, selectedRepoFull, selectedBranch, activeRootPath]);

  useEffect(() => {
    if (!currentDoc) return;
    if (currentDoc.githubSync) {
      setTargetPath(currentDoc.githubSync.path);
    } else {
      setTargetPath(deriveDocTreePath(currentDoc, folders, activeRootPath));
    }
  }, [currentDoc?.id, currentDoc?.folderId, currentDoc?.title, currentDoc?.githubSync?.path, folders, activeRootPath]);

  const applyCommitSummaryToBanner = (
    scopeLabel: string,
    summary: WorkspaceTreeCommitResult
  ) => {
    const deletedCount = summary.deleted?.length || 0;
    const doneParts: string[] = [];
    if (summary.committed.length > 0) doneParts.push(`推送 ${summary.committed.length} 篇`);
    if (deletedCount > 0) doneParts.push(`同步删除 ${deletedCount} 篇`);
    const doneText = doneParts.join('、');

    if (summary.errors.length > 0 && doneText) {
      setBanner({
        phase: 'partial_error',
        headline: `${scopeLabel}：已${doneText}，但有 ${summary.errors.length} 篇失败`,
        detail: summary.errors.map((e) => `${e.docTitle || e.path || ''}: ${e.message}`).join('；'),
      });
      return;
    }
    if (summary.errors.length > 0) {
      setBanner({
        phase: 'error',
        headline: `${scopeLabel}失败：${summary.errors.map((e) => e.message).join('；')}`,
      });
      return;
    }
    if (summary.conflicts.length > 0) {
      setBanner({
        phase: 'partial_conflict',
        headline: doneText
          ? `${scopeLabel}：已${doneText}，另有 ${summary.conflicts.length} 篇冲突待裁决`
          : `${scopeLabel}检测到 ${summary.conflicts.length} 篇冲突`,
        detail: '请在顶层冲突裁决弹窗中逐块合并或确认保留版本。',
      });
      return;
    }
    if (!doneText) {
      setBanner({
        phase: 'up_to_date',
        headline: `${scopeLabel}：当前内容与远程仓库完全一致，无需重复 Commit。`,
      });
      return;
    }
    const samplePaths = [
      ...summary.committed.map((c) => c.githubSync.path),
      ...(summary.deleted || []).map((d) => `删除 ${d.path}`),
    ];
    setBanner({
      phase: 'success',
      headline: `${scopeLabel}成功！已${doneText}`,
      detail:
        samplePaths.slice(0, 4).join('、') +
        (samplePaths.length > 4 ? ` 等 ${samplePaths.length} 个文件` : ''),
    });
  };

  const singleDocPending = useMemo(() => {
    if (!connected || !currentDoc) return null;
    const allPending = getPendingCommitDocs(
      [currentDoc],
      folders,
      syncPrefs,
      providerConfig.apiBase,
      {
        includeUnboundEvenIfDisabled: true,
        targetRepoFull: selectedRepoFull || syncPrefs.defaultRepoFull,
        targetBranch: selectedBranch || syncPrefs.defaultBranch,
      }
    );
    return allPending[0] || null;
  }, [connected, currentDoc, folders, syncPrefs, providerConfig.apiBase, selectedRepoFull, selectedBranch]);

  const scopedFiles = useMemo(() => {
    const source = workspaceEncrypted ? vaultFiles : files;
    if (!activeRootPath) {
      return workspaceEncrypted
        ? source.filter((f) => f.path.replace(/^\/+/, '').toLowerCase().startsWith('objects/'))
        : source;
    }
    const prefixLower = workspaceEncrypted
      ? `${activeRootPath.toLowerCase()}/objects/`
      : `${activeRootPath.toLowerCase()}/`;
    return source.filter((f) => f.path.replace(/^\/+/, '').toLowerCase().startsWith(prefixLower));
  }, [files, vaultFiles, activeRootPath, workspaceEncrypted]);

  const initialSyncStats = useMemo(() => {
    if (!selectedRepoFull || !selectedBranch) {
      return { linkedCount: 0, unpulledCount: 0, remoteDeletedCount: 0, unboundLocalCount: 0 };
    }
    const targetLower = selectedRepoFull.toLowerCase();
    const prefixLower = activeRootPath ? `${activeRootPath.toLowerCase()}/` : '';
    const activeDocs = docs.filter((d) => !d.trashed);
    const linkedPaths = new Set<string>();
    let linkedCount = 0;
    let unboundLocalCount = 0;
    for (const d of activeDocs) {
      if (!d.githubSync) {
        unboundLocalCount++;
        continue;
      }
      if (d.githubSync.apiBase && d.githubSync.apiBase !== providerConfig.apiBase) continue;
      if (
        `${d.githubSync.owner}/${d.githubSync.repo}`.toLowerCase() === targetLower &&
        d.githubSync.branch === selectedBranch
      ) {
        const cleanLower = d.githubSync.path.replace(/^\/+/, '').toLowerCase();
        if (prefixLower && !cleanLower.startsWith(prefixLower)) continue;
        linkedCount++;
        linkedPaths.add(cleanLower);
      }
    }
    const remotePathSet = new Set(scopedFiles.map((f) => f.path.replace(/^\/+/, '').toLowerCase()));
    const unpulledCount = scopedFiles.filter(
      (f) => !linkedPaths.has(f.path.replace(/^\/+/, '').toLowerCase())
    ).length;
    let remoteDeletedCount = 0;
    if (!loadingTree && !treeError) {
      for (const lp of linkedPaths) {
        if (!remotePathSet.has(lp)) remoteDeletedCount++;
      }
    }
    return { linkedCount, unpulledCount, remoteDeletedCount, unboundLocalCount };
  }, [docs, scopedFiles, activeRootPath, loadingTree, treeError, selectedRepoFull, selectedBranch, providerConfig.apiBase]);

  // Detect local active docs bound to a different repo/branch than the current selection
  const mismatchStats = useMemo(() => {
    if (!selectedRepoFull || !selectedBranch) {
      return { count: 0, topTarget: null as { repoFull: string; branch: string; count: number } | null };
    }
    const targetLower = selectedRepoFull.toLowerCase();
    const counts = new Map<string, { repoFull: string; branch: string; count: number }>();
    let total = 0;
    for (const d of docs) {
      if (d.trashed || !d.githubSync) continue;
      if (d.githubSync.apiBase && d.githubSync.apiBase !== providerConfig.apiBase) continue;
      const docRepoFull = `${d.githubSync.owner}/${d.githubSync.repo}`;
      const docBranch = d.githubSync.branch || 'main';
      if (docRepoFull.toLowerCase() !== targetLower || docBranch !== selectedBranch) {
        total++;
        const key = `${docRepoFull.toLowerCase()}@${docBranch}`;
        const existing = counts.get(key);
        if (existing) existing.count++;
        else counts.set(key, { repoFull: docRepoFull, branch: docBranch, count: 1 });
      }
    }
    let topTarget: { repoFull: string; branch: string; count: number } | null = null;
    for (const item of counts.values()) {
      if (!topTarget || item.count > topTarget.count) topTarget = item;
    }
    return { count: total, topTarget };
  }, [docs, selectedRepoFull, selectedBranch, providerConfig.apiBase]);

  // Detect opposite-mode files inside activeRootPath (plaintext .md in encrypted workspace, or objects/*.enc in plaintext workspace)
  const oppositeFilesCount = useMemo(() => {
    if (!selectedRepoFull || loadingTree || treeError || repoIsEmpty) return 0;
    if (workspaceEncrypted) {
      if (!activeRootPath) return files.length;
      const prefixLower = `${activeRootPath.toLowerCase()}/`;
      return files.filter((f) => f.path.replace(/^\/+/, '').toLowerCase().startsWith(prefixLower)).length;
    }
    const prefixLower = activeRootPath
      ? `${activeRootPath.toLowerCase()}/objects/`
      : 'objects/';
    return vaultFiles.filter((f) => f.path.replace(/^\/+/, '').toLowerCase().startsWith(prefixLower)).length;
  }, [files, vaultFiles, activeRootPath, workspaceEncrypted, selectedRepoFull, loadingTree, treeError, repoIsEmpty]);

  const needsInitialSync = Boolean(
    selectedRepoFull &&
    !loadingTree &&
    !treeError &&
    !repoIsEmpty &&
    initialSyncStats.unpulledCount > 0 &&
    initialSyncStats.linkedCount === 0
  );

  if (!isOpen) return null;

  const handleProviderChange = (nextProvider: GitProviderType) => {
    setProviderInput(nextProvider);
    setBanner({ phase: 'idle' });
    const saved = saveGitProviderConfig(nextProvider, serverUrlInput);
    setProviderConfig(saved);
  };

  const handleServerUrlChange = (nextUrl: string) => {
    setServerUrlInput(nextUrl);
    const saved = saveGitProviderConfig(providerInput, nextUrl);
    setProviderConfig(saved);
  };

  const handleOAuthConnect = async () => {
    setBanner({ phase: 'idle' });
    const saved = saveGitProviderConfig('github', '');
    setProviderConfig(saved);
    setConnecting(true);
    try {
      const url = await fetchOAuthUrl();
      const popup = window.open(url, 'oauth_popup', 'width=620,height=720');
      if (!popup) {
        setConnecting(false);
        setBanner({
          phase: 'error',
          headline: '浏览器拦截了授权弹窗，请允许弹出窗口后重试。',
        });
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
      setBanner({ phase: 'error', headline: err instanceof Error ? err.message : '发起 GitHub 授权失败' });
    }
  };

  const handlePatConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = patInput.trim();
    if (!cleaned) return;
    if (providerInput !== 'github' && !serverUrlInput.trim()) {
      setBanner({ phase: 'error', headline: '请先填写自建 Git 仓库服务器地址' });
      return;
    }
    const saved = saveGitProviderConfig(providerInput, serverUrlInput);
    setProviderConfig(saved);
    setBanner({ phase: 'idle' });
    setVerifyingPat(true);
    try {
      const u = await fetchGitHubUser(cleaned);
      saveGitHubToken(cleaned, 'pat');
      setPatInput('');
      const serverLabel =
        saved.provider === 'github'
          ? 'GitHub'
          : `${saved.provider === 'gitea' ? 'Gitea/Forgejo' : 'GHE'} (${saved.serverUrl})`;
      setBanner({
        phase: 'success',
        headline: `已通过 Token 连接 ${serverLabel} 账号 (@${u.login})`,
      });
      await onTokenChanged(cleaned);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : 'Token 验证失败，请检查权限或服务器跨域设置',
      });
    } finally {
      setVerifyingPat(false);
    }
  };

  const handleCopyAuthFromWorkspace = async (sourceWsId: string, sourceWsName: string) => {
    if (verifyingPat) return;
    setBanner({ phase: 'idle' });
    setVerifyingPat(true);
    try {
      const copied = copyWorkspaceGitAuth(sourceWsId, activeWorkspace?.id);
      if (!copied) {
        setBanner({ phase: 'error', headline: `「${sourceWsName}」当前没有可复用的授权` });
        return;
      }
      setProviderConfig(copied.providerConfig);
      setProviderInput(copied.providerConfig.provider);
      setServerUrlInput(copied.providerConfig.serverUrl);
      const u = await fetchGitHubUser(copied.token);
      setBanner({
        phase: 'success',
        headline: `已从「${sourceWsName}」复制授权并连接 @${u.login}（仅作用于当前工作区）`,
      });
      await onTokenChanged(copied.token);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '复用授权验证失败，请重新填写 Token 或登录',
      });
    } finally {
      setVerifyingPat(false);
    }
  };

  const handleDisconnect = async () => {
    clearGitHubToken(activeWorkspace?.id);
    await onTokenChanged(null);
    setRepos([]);
    setFiles([]);
    setSelectedRepoFull('');
    setBanner({
      phase: 'up_to_date',
      headline: `已断开「${activeWorkspace?.name || '当前工作区'}」的 Git 授权（不影响其他工作区）`,
    });
  };

  const handleSelectRepoChange = (repoFull: string) => {
    setSelectedRepoFull(repoFull);
    if (!repoFull) {
      onUpdateSyncPrefs({ defaultRepoFull: '' });
      return;
    }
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

  const handleSwitchToBoundTarget = (repoFull: string, branch: string) => {
    setSelectedRepoFull(repoFull);
    setSelectedBranch(branch);
    onUpdateSyncPrefs({
      defaultRepoFull: repoFull,
      defaultBranch: branch,
    });
    setBanner({
      phase: 'success',
      headline: `已切回原绑定：${repoFull} (${branch})`,
    });
  };

  const handleApplyRootPath = (rawPath: string) => {
    if (!activeWorkspace) return;
    const clean = normalizeRootPath(rawPath);
    setRootPathInput(clean);
    const repoTarget = selectedRepoFull || syncPrefs.defaultRepoFull;
    const [owner, repo] = repoTarget ? repoTarget.split('/') : ['', ''];
    const branch = selectedBranch || syncPrefs.defaultBranch || 'main';
    updateWorkspace(activeWorkspace.id, {
      gitBinding:
        owner && repo
          ? { owner, repo, branch, rootPath: clean || undefined }
          : clean
            ? { owner: '', repo: '', branch, rootPath: clean }
            : undefined,
    });
    onWorkspaceBindingChanged?.();
    setBanner({
      phase: 'success',
      headline: clean
        ? `已将当前工作区绑定至子目录：/${clean}`
        : '已切换为绑定整个仓库根目录',
    });
  };

  const handleCreatePrivateRepoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newPrivateRepoName.trim()) return;
    setCreatingRepo(true);
    setBanner({ phase: 'idle' });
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
      setBanner({
        phase: 'success',
        headline: `已创建并设为默认 Private 私有仓库：${created.full_name}`,
      });
      setTreeError(null);
      setTreeErrorKind('none');
      window.setTimeout(() => refreshTreeBestEffort(created.full_name, nextBranch), 600);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '创建 Private 仓库失败',
      });
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleQuickCreateMissingRepo = async (isPrivate: boolean) => {
    if (!token || !selectedRepoFull || creatingRepo) return;
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    setCreatingRepo(true);
    setBanner({ phase: 'idle' });
    try {
      const created = await createGitHubRepo({
        token,
        owner,
        name: repo,
        currentUserLogin: user?.login,
        isPrivate,
        autoInit: true,
      });
      const nextBranch = created.default_branch || selectedBranch || 'main';
      setRepos((prev) => [created, ...prev.filter((r) => r.full_name !== created.full_name)]);
      setSelectedRepoFull(created.full_name);
      setSelectedBranch(nextBranch);
      setBranches([nextBranch]);
      setTreeError(null);
      setTreeErrorKind('none');
      setRepoIsEmpty(false);
      onUpdateSyncPrefs({
        defaultRepoFull: created.full_name,
        defaultBranch: nextBranch,
      });
      setBanner({
        phase: 'success',
        headline: `已创建${isPrivate ? '私有' : '公开'}仓库：${created.full_name}（默认分支 ${nextBranch}）`,
      });
      window.setTimeout(() => {
        refreshTreeBestEffort(created.full_name, nextBranch);
        refreshRecentCommitsBestEffort(created.full_name, nextBranch);
      }, 650);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '创建仓库失败',
      });
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleQuickCreateBranch = async (branchName: string) => {
    const target = branchName.trim();
    if (!token || !selectedRepoFull || !target || creatingBranch) return;
    const [owner, repo] = selectedRepoFull.split('/');
    if (!owner || !repo) return;
    setCreatingBranch(true);
    setBanner({ phase: 'idle' });
    try {
      const base =
        selectedRepoObj?.default_branch && branches.includes(selectedRepoObj.default_branch)
          ? selectedRepoObj.default_branch
          : branches[0];
      const res = await createGitHubBranch({
        token,
        owner,
        repo,
        branch: target,
        fromBranch: base,
      });
      setBranches((prev) => (prev.includes(res.branch) ? prev : [...prev, res.branch]));
      setSelectedBranch(res.branch);
      setTreeError(null);
      setTreeErrorKind('none');
      setRepoIsEmpty(false);
      setNewBranchName('');
      setShowCreateBranch(false);
      onUpdateSyncPrefs({
        defaultRepoFull: selectedRepoFull,
        defaultBranch: res.branch,
      });
      setBanner({
        phase: 'success',
        headline: `已创建并切换到分支：${res.branch}（基于 ${res.fromBranch}）`,
      });
      refreshTreeBestEffort(selectedRepoFull, res.branch);
      refreshRecentCommitsBestEffort(selectedRepoFull, res.branch);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '创建分支失败',
      });
    } finally {
      setCreatingBranch(false);
    }
  };

  const handleCreateBranchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    await handleQuickCreateBranch(newBranchName);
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
      setBanner({
        phase: 'error',
        headline: '请输入正确的仓库路径格式，例如 owner/private-notes',
      });
      return;
    }
    const [owner, repo] = parts;
    setLoadingManualRepo(true);
    setBanner({ phase: 'idle' });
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
      setBanner({
        phase: 'success',
        headline: `已添加并切换至默认仓库：${found.full_name}${found.private ? ' (Private)' : ''}`,
      });
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '加载指定仓库失败',
      });
    } finally {
      setLoadingManualRepo(false);
    }
  };

  const handleCommitTreeNow = async () => {
    setBusyAction(true);
    setSyncProgress({
      phase: 'preparing',
      label: '正在准备待提交变更...',
      done: 0,
      total: pendingCommitDocs.length,
    });
    setBanner({ phase: 'idle' });
    try {
      const summary = await onCommitWorkspaceTree(
        treeCommitMessage.trim() || undefined,
        (info) => setSyncProgress(info)
      );
      setTreeCommitMessage('');
      applyCommitSummaryToBanner('整棵树 Commit', summary);
      refreshTreeBestEffort();
      refreshRecentCommitsBestEffort();
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '整棵树 Commit 失败',
      });
    } finally {
      setBusyAction(false);
      setSyncProgress(null);
    }
  };

  const handlePullTreeNow = async (strategy: 'merge' | 'overwrite_local' = 'merge') => {
    const repoTarget = selectedRepoFull || syncPrefs.defaultRepoFull;
    const branchTarget = selectedBranch || syncPrefs.defaultBranch || 'main';
    if (!token) {
      setBanner({ phase: 'error', headline: '尚未连接 Git 令牌，请先完成授权后再拉取。' });
      return;
    }
    if (!repoTarget) {
      setBanner({ phase: 'error', headline: '请先选择目标 Git 仓库后再拉取。' });
      return;
    }
    const [owner, repo] = repoTarget.split('/');
    if (!owner || !repo) {
      setBanner({ phase: 'error', headline: `仓库路径无效：${repoTarget}` });
      return;
    }
    if (workspaceEncrypted && !vaultUnlocked) {
      onOpenVaultUnlock?.();
      setBanner({
        phase: 'error',
        headline: '当前工作区已启用云端加密，请先输入口令解锁后再执行拉取。',
      });
      return;
    }
    setBusyAction(true);
    setSyncProgress({
      phase: 'preparing',
      label: '正在读取远程目录树...',
      done: 0,
      total: 0,
    });
    setBanner({ phase: 'idle' });
    try {
      const summary = await onPullWorkspaceTree(
        owner,
        repo,
        branchTarget,
        strategy,
        (info) => setSyncProgress(info)
      );
      const delText =
        summary.deleted && summary.deleted > 0
          ? strategy === 'overwrite_local'
            ? `，旧本地文档移入回收站 ${summary.deleted} 篇`
            : `，远程已删移入回收站 ${summary.deleted} 篇`
          : '';
      const failedText =
        summary.failed && summary.failed > 0
          ? `，另有 ${summary.failed} 个文件重试后仍失败（可再次拉取补齐）`
          : '';
      if (summary.conflicts > 0 || (summary.failed && summary.failed > 0)) {
        setBanner({
          phase: summary.conflicts > 0 ? 'partial_conflict' : 'error',
          headline: `整棵树拉取完成（新导入 ${summary.imported} 篇，更新 ${summary.updated} 篇${delText}）${summary.conflicts > 0 ? `，发现 ${summary.conflicts} 篇冲突待裁决` : ''}${failedText}`,
        });
      } else {
        setBanner({
          phase: 'success',
          headline: `${strategy === 'overwrite_local' ? '已用远程覆盖本地' : '整棵树拉取完成'}：新导入 ${summary.imported} 篇，更新 ${summary.updated} 篇${delText}，一致 ${summary.upToDate} 篇`,
        });
      }
      refreshTreeBestEffort(repoTarget, branchTarget);
      refreshRecentCommitsBestEffort(repoTarget, branchTarget);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '拉取整棵远程目录树失败',
      });
    } finally {
      setBusyAction(false);
      setSyncProgress(null);
    }
  };

  const handleCommitSingleDocNow = async () => {
    if (!token || !currentDoc) return;
    const effectiveRepo = selectedRepoFull || syncPrefs.defaultRepoFull;
    const effectiveBranch = selectedBranch || syncPrefs.defaultBranch || 'main';
    if (!currentDoc.githubSync && !effectiveRepo) {
      setBanner({ phase: 'error', headline: '请先在上方选择或新建一个默认仓库' });
      return;
    }

    setBusyAction(true);
    setBanner({ phase: 'idle' });
    try {
      const cleanCustom = showCustomPathBox ? targetPath.trim().replace(/^\/+/, '') : undefined;
      const summary = await onCommitSingleDoc(currentDoc.id, {
        message: singleDocMsg.trim() || undefined,
        repoFull: effectiveRepo,
        branch: effectiveBranch,
        customPath: cleanCustom,
      });
      setSingleDocMsg('');
      applyCommitSummaryToBanner('单篇 Commit', summary);
      refreshTreeBestEffort();
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '单篇 Commit 失败',
      });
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
    setBanner({ phase: 'idle' });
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
        message: singleDocMsg.trim() || `Move ${oldPath} -> ${cleanNew}`,
      });
      const expectedTree = deriveDocTreePath(currentDoc, folders, activeRootPath);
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
          customPath: moved.path !== expectedTree,
        },
      });
      setBanner({
        phase: 'success',
        headline: `已在单次 Commit 中原子移动：${oldPath} → ${moved.path}`,
      });
      refreshTreeBestEffort(`${owner}/${repo}`, branch);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '原子移动文件失败',
      });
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
    setBanner({ phase: 'idle' });
    try {
      const copied = await copyGitHubFileAtomic({
        token,
        owner,
        repo,
        branch,
        sourcePath: oldPath,
        destPath: cleanNew,
        content: currentDoc.content,
        message: singleDocMsg.trim() || `Copy ${oldPath} -> ${cleanNew}`,
      });
      setBanner({
        phase: 'success',
        headline: `已在仓库中原子复制创建：${copied.path}（原文件 ${oldPath} 保留不变）`,
      });
      refreshTreeBestEffort(`${owner}/${repo}`, branch);
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '原子复制文件失败',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleBindCustomPathAndPush = async () => {
    if (!token || !currentDoc || !selectedRepoFull || !targetPath.trim()) return;
    const cleanPath = targetPath.trim().replace(/^\/+/, '');
    setBusyAction(true);
    setBanner({ phase: 'idle' });
    try {
      const summary = await onCommitSingleDoc(currentDoc.id, {
        message: singleDocMsg.trim() || `Add ${cleanPath}`,
        repoFull: selectedRepoFull,
        branch: selectedBranch,
        customPath: cleanPath,
      });
      setSingleDocMsg('');
      applyCommitSummaryToBanner('自定义路径单篇 Commit', summary);
      refreshTreeBestEffort();
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '绑定/推送自定义路径失败',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handlePullFileAsNewDoc = async (file: GitHubTreeFile) => {
    if (!token || !selectedRepoFull) return;
    const [owner, repo] = selectedRepoFull.split('/');
    setBusyAction(true);
    setBanner({ phase: 'idle' });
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
      setBanner({ phase: 'success', headline: `已拉取并打开 ${file.path}` });
    } catch (err) {
      setBanner({
        phase: 'error',
        headline: err instanceof Error ? err.message : '拉取文件失败',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleBatchSyncAll = async () => {
    setBusyAction(true);
    setBanner({ phase: 'idle' });
    try {
      const summary = await onSyncAllLinked();
      if (summary.errors.length > 0 && summary.synced > 0) {
        setBanner({
          phase: 'partial_error',
          headline: `批量同步：${summary.synced} 篇完成，${summary.conflicts} 篇冲突，${summary.errors.length} 篇错误`,
          detail: summary.errors.join('；'),
        });
      } else if (summary.errors.length > 0) {
        setBanner({ phase: 'error', headline: summary.errors.join('；') });
      } else if (summary.conflicts > 0) {
        setBanner({
          phase: 'partial_conflict',
          headline: `批量同步：${summary.synced} 篇已更新/一致，${summary.conflicts} 篇存在冲突待裁决`,
        });
      } else {
        setBanner({
          phase: 'success',
          headline: `批量双向同步完成：全部 ${summary.synced} 篇已绑文档均已同步`,
        });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const pendingCommitDocs = connected
    ? (void pendingDeletesVersion, getPendingCommitDocs(docs, folders, syncPrefs, providerConfig.apiBase))
    : [];
  const filteredFiles = scopedFiles.filter((f) =>
    f.path.toLowerCase().includes(fileSearch.trim().toLowerCase())
  );

  const singleDocStatusBadge = (() => {
    if (!currentDoc) return null;
    if (singleDocPending?.isPathMoved) {
      return {
        label: '路径待迁移',
        cls: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
      };
    }
    if (!currentDoc.githubSync) {
      return {
        label: '未绑定 · 待 Add & Commit',
        cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
      };
    }
    if (singleDocPending || currentDoc.content !== currentDoc.githubSync.lastSyncedContent) {
      return {
        label: '本地有修改 · 待 Commit',
        cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
      };
    }
    return {
      label: '已与远程同步一致',
      cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    };
  })();

  const expectedSingleDocPath = currentDoc
    ? singleDocPending?.path ||
      currentDoc.githubSync?.path ||
      deriveDocTreePath(currentDoc, folders, activeRootPath)
    : '';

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
                Git 仓库直连同步与 Commit 中心
              </h2>
              <p className="text-[11px] text-slate-400">
                支持整棵树 Commit / 仅单篇 Commit / 定时自动 Commit · 支持私有与自建仓库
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
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Security Banner */}
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-slate-300 theme-light:text-slate-700 leading-relaxed">
              <strong className="text-emerald-400">按工作区独立授权 + 前端直连：</strong>
              {activeWorkspace ? `当前配置仅作用于「${activeWorkspace.name}」，` : ''}
              不同工作区可各自使用不同的 Git 服务、OAuth 或 Token；请求直连{' '}
              <code className="text-sky-400">{providerConfig.apiBase}</code>。
            </div>
          </div>

          {/* Deterministic State-Machine Status Banner (visible above the fold) */}
          {banner.phase !== 'idle' && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-2.5 ${
                banner.phase === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400 theme-light:text-emerald-800'
                  : banner.phase === 'up_to_date'
                    ? 'bg-sky-500/15 border-sky-500/35 text-sky-400 theme-light:text-sky-800'
                    : banner.phase === 'partial_conflict' || banner.phase === 'partial_error'
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 theme-light:text-amber-900'
                      : 'bg-rose-500/15 border-rose-500/35 text-rose-400 theme-light:text-rose-800'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {banner.phase === 'success' || banner.phase === 'up_to_date' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : banner.phase === 'partial_conflict' || banner.phase === 'partial_error' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-medium break-words">{banner.headline}</div>
                  {'detail' in banner && banner.detail && (
                    <div className="text-[11px] opacity-85 break-words">{banner.detail}</div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBanner({ phase: 'idle' })}
                className="p-0.5 rounded hover:bg-white/10 shrink-0 opacity-70 hover:opacity-100"
                title="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!connected ? (
            <div className="space-y-4">
              {/* Reuse Auth from Another Workspace (explicit opt-in copy) */}
              {otherAuthorizedWorkspaces.length > 0 && (
                <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-2">
                  <div className="text-xs font-semibold text-indigo-300 theme-light:text-indigo-800">
                    快捷复用其他工作区的授权（复制一份到当前工作区）
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {otherAuthorizedWorkspaces.map(({ ws, auth }) => {
                      const providerLabel =
                        auth.provider === 'github'
                          ? 'GitHub'
                          : auth.provider === 'gitea'
                            ? 'Gitea'
                            : 'GHE';
                      const modeLabel = auth.authMode === 'pat' ? 'Token' : 'OAuth';
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          disabled={verifyingPat}
                          onClick={() => void handleCopyAuthFromWorkspace(ws.id, ws.name)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white hover:bg-indigo-500/20 border border-indigo-500/35 text-[11px] text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <span className="font-medium">{ws.name}</span>
                          <span className="opacity-70 font-mono">
                            {providerLabel} · {modeLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Server / Provider Selector */}
              <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 theme-light:text-slate-800">
                    <Server className="w-4 h-4 text-sky-400" />
                    <span>选择 Git 服务与实例地址</span>
                  </div>
                  {activeWorkspace && (
                    <span className="text-[10.5px] text-slate-400 truncate max-w-[200px]">
                      仅用于：{activeWorkspace.name}
                    </span>
                  )}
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
                      自建服务器根地址（需开启 HTTPS 及 CORS 允许跨域）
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

              {/* Direct PAT */}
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
                  {providerInput === 'gitea'
                    ? '在 Gitea / Forgejo 账户设置 → 应用 中生成包含 repository (read/write) 权限的 Token。'
                    : '支持 Fine-grained PAT（勾选 Contents: Read & write）或 Classic PAT（勾选 repo）。'}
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

              {/* OAuth */}
              {providerInput === 'github' && (
                <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-200 theme-light:text-slate-800 flex items-center gap-2">
                        <Github className="w-4 h-4 text-sky-400" />
                        <span>方式二：GitHub OAuth 一键弹窗登录</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {configured
                          ? 'OAuth Gatekeeper 环境变量已就绪，点击右侧按钮授权登录。'
                          : '部署时配置 GITHUB_CLIENT_ID 与 GITHUB_CLIENT_SECRET 即可启用。'}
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

                  <div className="p-2.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 flex items-center gap-2 text-[11px] text-slate-400">
                    <span className="shrink-0">Callback URL:</span>
                    <code className="flex-1 text-sky-400 font-mono truncate">{callbackUrl}</code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(callbackUrl);
                        setCopiedCallback(true);
                        setTimeout(() => setCopiedCallback(false), 1800);
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 shrink-0"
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
                  {!needsInitialSync && !workspaceEncrypted && mismatchStats.count > 0 && (
                    <button
                      onClick={handleBatchSyncAll}
                      disabled={busyAction}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      title="仅用于同步绑定在其他仓库或分支上的旧文档"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
                      <span>跨仓库同步已绑 ({mismatchStats.count})</span>
                    </button>
                  )}
                  <button
                    onClick={handleDisconnect}
                    title={`仅断开「${activeWorkspace?.name || '当前工作区'}」的授权与 Token，不影响其他工作区`}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>断开此工作区</span>
                  </button>
                </div>
              </div>

              {/* Workspace Kind & Cloud Encryption Context Bar */}
              {activeWorkspace && (
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-950/50 theme-light:bg-slate-50 border border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between flex-wrap gap-2 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${
                        activeWorkspace.kind === 'collab'
                          ? 'bg-amber-500/12 border-amber-500/30 text-amber-300 theme-light:text-amber-800'
                          : 'bg-sky-500/12 border-sky-500/30 text-sky-300 theme-light:text-sky-800'
                      }`}
                    >
                      {activeWorkspace.kind === 'collab' ? (
                        <Users className="w-3 h-3" />
                      ) : (
                        <BookOpen className="w-3 h-3" />
                      )}
                      <span>
                        {activeWorkspace.kind === 'collab' ? '协作文档' : '个人知识库'} · {activeWorkspace.name}
                      </span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                        workspaceEncrypted
                          ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300 theme-light:text-emerald-800'
                          : 'bg-slate-800/70 theme-light:bg-slate-200/70 border-slate-700/70 theme-light:border-slate-300 text-slate-300 theme-light:text-slate-700'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>
                        {workspaceEncrypted
                          ? '已启用云端加密（个人多端与协作共用同一口令，Git 历史正常）'
                          : '明文 Markdown（支持 Git 网页直读与 PR 审阅）'}
                      </span>
                    </span>
                  </div>
                  {workspaceEncrypted && !vaultUnlocked && onOpenVaultUnlock && (
                    <button
                      type="button"
                      onClick={onOpenVaultUnlock}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 theme-light:text-amber-800 font-medium shrink-0"
                    >
                      <Unlock className="w-3 h-3" />
                      <span>先解锁口令</span>
                    </button>
                  )}
                </div>
              )}

              {/* Shared Default Repo & Branch Selector */}
              <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <span>目标 Git 仓库</span>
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
                        <option value="">-- 请先选择要同步的仓库 --</option>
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
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-slate-400">分支 (Branch)</label>
                      {selectedRepoFull && branches.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowCreateBranch((v) => !v)}
                          className="text-[11px] text-sky-400 hover:underline flex items-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          <span>新建分支</span>
                        </button>
                      )}
                    </div>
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
                          <>
                            {!branches.includes(selectedBranch) && (
                              <option value={selectedBranch}>
                                {selectedBranch}（未创建）
                              </option>
                            )}
                            {branches.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                    </div>
                    {showCreateBranch && (
                      <form onSubmit={handleCreateBranchSubmit} className="mt-1.5 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={newBranchName}
                          onChange={(e) => setNewBranchName(e.target.value)}
                          placeholder="新分支名，如 main / docs"
                          className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="submit"
                          disabled={creatingBranch || !newBranchName.trim()}
                          className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-[11px] font-medium disabled:opacity-50 shrink-0"
                        >
                          {creatingBranch ? '创建中...' : '创建'}
                        </button>
                      </form>
                    )}
                  </div>
                </div>

                {/* Specific Subdirectory Binding (rootPath) */}
                {activeWorkspace && (
                  <div className="pt-2 border-t border-slate-800/80 theme-light:border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <FolderTree className="w-3.5 h-3.5 text-sky-400" />
                        <span>绑定子目录（可选，留空表示整个仓库根目录）</span>
                      </label>
                      {activeRootPath && (
                        <button
                          type="button"
                          onClick={() => handleApplyRootPath('')}
                          className="text-[10.5px] text-slate-400 hover:text-rose-400 transition-colors"
                        >
                          清除子目录
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <select
                        value={repoDirs.includes(activeRootPath) ? activeRootPath : ''}
                        onChange={(e) => handleApplyRootPath(e.target.value)}
                        disabled={!selectedRepoFull || loadingTree}
                        className="sm:col-span-5 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500 disabled:opacity-50"
                      >
                        <option value="">(仓库根目录 /)</option>
                        {repoDirs.map((dir) => (
                          <option key={dir} value={dir}>
                            /{dir}
                          </option>
                        ))}
                      </select>
                      <div className="sm:col-span-7 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={rootPathInput}
                          onChange={(e) => setRootPathInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleApplyRootPath(rootPathInput);
                            }
                          }}
                          placeholder={
                            workspaceEncrypted
                              ? '自定义加密子目录，如 vault-a'
                              : '自定义子目录，如 docs 或 notes/team'
                          }
                          className="flex-1 min-w-0 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleApplyRootPath(rootPathInput)}
                          disabled={normalizeRootPath(rootPathInput) === activeRootPath}
                          className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                        >
                          应用
                        </button>
                      </div>
                    </div>
                  </div>
                )}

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
              </div>

              {/* Repo/Branch Mismatch Warning */}
              {selectedRepoFull && mismatchStats.count > 0 && mismatchStats.topTarget && (
                <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/40 text-xs text-amber-200 theme-light:text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold">
                        当前仓库/分支与本地 {mismatchStats.count} 篇已绑定文档不一致
                      </div>
                      <div className="text-[11px] opacity-85 break-words">
                        主要绑定为 <span className="font-mono">{mismatchStats.topTarget.repoFull} @ {mismatchStats.topTarget.branch}</span>；在此分支直接「合并拉取」可能会重复导入相同文档。
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleSwitchToBoundTarget(
                        mismatchStats.topTarget!.repoFull,
                        mismatchStats.topTarget!.branch
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-200 theme-light:text-amber-900 text-xs font-medium shrink-0"
                  >
                    切回原绑定
                  </button>
                </div>
              )}

              {/* Mixed Plaintext / Encrypted Mode Warning */}
              {selectedRepoFull && !loadingTree && !treeError && !repoIsEmpty && oppositeFilesCount > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/40 text-xs text-amber-200 theme-light:text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">
                      检测到当前目录{workspaceEncrypted ? '包含明文 Markdown 文件' : '包含云端加密对象（objects/*.enc）'}（{oppositeFilesCount} 个）
                    </div>
                    <div className="text-[11px] opacity-85">
                      {workspaceEncrypted
                        ? '当前工作区已开启云端加密，不会自动导入明文文件；建议为加密工作区绑定独立子目录或仓库，避免混放。'
                        : '当前工作区为明文模式，不会解密密文对象；若要同步这些内容，请开启工作区云端加密或切换到对应加密工作区。'}
                    </div>
                  </div>
                </div>
              )}

              {/* Initial Sync / Remote Tree Status Guard */}
              {selectedRepoFull && !loadingTree && treeError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-300 theme-light:text-rose-700 flex flex-col gap-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold">
                        {treeErrorKind === 'repo_not_found'
                          ? '远程仓库不存在或无权限'
                          : treeErrorKind === 'missing_branch'
                            ? '目标分支不存在'
                            : '读取远程仓库目录树失败'}
                      </div>
                      <div className="text-[11px] opacity-90 break-words">{treeError}</div>
                    </div>
                  </div>
                  {treeErrorKind === 'repo_not_found' && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        disabled={creatingRepo}
                        onClick={() => void handleQuickCreateMissingRepo(true)}
                        className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 disabled:opacity-50 text-white text-[11px] font-medium flex items-center gap-1"
                      >
                        <Lock className="w-3 h-3" />
                        <span>{creatingRepo ? '正在创建...' : `创建私有仓库 ${selectedRepoFull}`}</span>
                      </button>
                      <button
                        type="button"
                        disabled={creatingRepo}
                        onClick={() => void handleQuickCreateMissingRepo(false)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 theme-light:bg-white hover:bg-slate-700 theme-light:hover:bg-slate-100 border border-slate-600 theme-light:border-slate-300 text-slate-200 theme-light:text-slate-800 text-[11px] font-medium disabled:opacity-50"
                      >
                        创建公开仓库
                      </button>
                    </div>
                  )}
                  {treeErrorKind === 'missing_branch' && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        disabled={creatingBranch}
                        onClick={() => void handleQuickCreateBranch(selectedBranch)}
                        className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 disabled:opacity-50 text-white text-[11px] font-medium flex items-center gap-1"
                      >
                        <GitBranch className="w-3 h-3" />
                        <span>{creatingBranch ? '正在创建...' : `创建分支 ${selectedBranch}`}</span>
                      </button>
                      {branches.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectBranchChange(
                              selectedRepoObj?.default_branch &&
                                branches.includes(selectedRepoObj.default_branch)
                                ? selectedRepoObj.default_branch
                                : branches[0]
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-slate-800 theme-light:bg-white hover:bg-slate-700 theme-light:hover:bg-slate-100 border border-slate-600 theme-light:border-slate-300 text-slate-200 theme-light:text-slate-800 text-[11px] font-medium"
                        >
                          切换到{' '}
                          {selectedRepoObj?.default_branch &&
                          branches.includes(selectedRepoObj.default_branch)
                            ? selectedRepoObj.default_branch
                            : branches[0]}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {selectedRepoFull && !loadingTree && !treeError && repoIsEmpty && (
                <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-300 theme-light:text-sky-700 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">当前仓库为空（尚无提交）</span>
                    <span className="ml-1 opacity-90">
                      — 直接执行「Commit &amp; Push 整棵树」即可初始化分支 <code className="font-mono">{selectedBranch}</code>。
                    </span>
                  </div>
                </div>
              )}

              {needsInitialSync && (
                <div className="p-4 rounded-xl bg-indigo-500/12 border border-indigo-500/40 text-xs text-indigo-200 theme-light:text-indigo-900 space-y-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ArrowDownToLine className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold">
                        初始同步（只读预检完成，尚未写入本地）
                      </div>
                      <div className="text-[11px] opacity-85 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span>
                          远程{workspaceEncrypted ? '加密' : ' Markdown '}待导入：
                          <strong className="font-mono">{initialSyncStats.unpulledCount}</strong>
                        </span>
                        <span>
                          本地未绑定：
                          <strong className="font-mono">{initialSyncStats.unboundLocalCount}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {workspaceEncrypted && !vaultUnlocked && (
                    <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-between gap-2 text-[11px] text-amber-200 theme-light:text-amber-900">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>当前工作区已开启云端加密，拉取解密前请先输入共用口令。</span>
                      </span>
                      {onOpenVaultUnlock && (
                        <button
                          type="button"
                          onClick={onOpenVaultUnlock}
                          className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold shrink-0"
                        >
                          解锁口令
                        </button>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setInitialPullStrategy('merge')}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        initialPullStrategy === 'merge'
                          ? 'bg-indigo-500/20 border-indigo-400 text-indigo-100 theme-light:text-indigo-950'
                          : 'bg-slate-950/50 theme-light:bg-white border-slate-700/80 theme-light:border-slate-300 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                      }`}
                    >
                      <div className="font-semibold text-[12px]">合并（推荐）</div>
                      <div className="text-[11px] opacity-80 mt-0.5 leading-snug">
                        保留本地未绑定文档，同时拉取并绑定远程全部文档
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setInitialPullStrategy('overwrite_local')}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        initialPullStrategy === 'overwrite_local'
                          ? 'bg-amber-500/20 border-amber-400 text-amber-100 theme-light:text-amber-950'
                          : 'bg-slate-950/50 theme-light:bg-white border-slate-700/80 theme-light:border-slate-300 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                      }`}
                    >
                      <div className="font-semibold text-[12px]">远程覆盖本地</div>
                      <div className="text-[11px] opacity-80 mt-0.5 leading-snug">
                        以远程仓库为准；旧本地文档会自动备份快照并移入回收站
                      </div>
                    </button>
                  </div>

                  {syncProgress && <SyncProgressBar progress={syncProgress} compact />}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] opacity-80">
                      {initialPullStrategy === 'overwrite_local'
                        ? '点击前不会改动本地；执行后未匹配文档移入回收站，可随时恢复。'
                        : '完成初始同步后，才会解锁日常「拉取 / 提交」操作。'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handlePullTreeNow(initialPullStrategy)}
                      disabled={busyAction || (workspaceEncrypted && !vaultUnlocked)}
                      className={`px-3.5 py-2 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        initialPullStrategy === 'overwrite_local'
                          ? 'bg-amber-600 hover:bg-amber-500'
                          : 'bg-indigo-500 hover:bg-indigo-600'
                      }`}
                    >
                      {busyAction ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {busyAction
                          ? '正在写入本地...'
                          : workspaceEncrypted && !vaultUnlocked
                            ? '请先解锁口令'
                            : initialPullStrategy === 'overwrite_local'
                              ? `执行初始同步：覆盖本地 (${initialSyncStats.unpulledCount})`
                              : `执行初始同步：合并 (${initialSyncStats.unpulledCount})`}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Recent Collaborator / Commit Activity Strip */}
              {selectedRepoFull && !repoIsEmpty && (
                <div className="rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 overflow-hidden">
                  <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRecentCommits((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-200 theme-light:text-slate-800 hover:text-sky-400"
                    >
                      <History className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {activeWorkspace?.kind === 'collab' ? '最近协作动态' : '最近提交记录'}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        ({selectedBranch}{activeRootPath ? ` · /${activeRootPath}` : ''})
                      </span>
                      {showRecentCommits ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => refreshRecentCommitsBestEffort()}
                      disabled={loadingCommits}
                      className="p-1 rounded text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800 disabled:opacity-50"
                      title="刷新最近提交动态"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingCommits ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                  {showRecentCommits && (
                    <div className="px-3.5 pb-2.5 space-y-1.5 border-t border-slate-800/70 theme-light:border-slate-200 pt-2">
                      {loadingCommits && recentCommits.length === 0 ? (
                        <div className="text-[11px] text-slate-500">正在加载最近提交...</div>
                      ) : recentCommits.length === 0 ? (
                        <div className="text-[11px] text-slate-500">
                          当前分支{activeRootPath ? ` /${activeRootPath}` : ''}暂无提交记录。
                        </div>
                      ) : (
                        recentCommits.map((c) => (
                          <div
                            key={c.sha}
                            className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg bg-slate-900/70 theme-light:bg-white border border-slate-800/60 theme-light:border-slate-200/80"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 theme-light:text-amber-800 font-medium shrink-0 max-w-28 truncate">
                                {c.authorName}
                              </span>
                              <span className="text-slate-300 theme-light:text-slate-700 truncate">
                                {c.message.split('\n')[0]}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500 font-mono">
                              <span>{formatCommitRelativeTime(c.date)}</span>
                              {c.htmlUrl ? (
                                <a
                                  href={c.htmlUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-sky-400 hover:underline"
                                >
                                  {c.shortSha}
                                </a>
                              ) : (
                                <span>{c.shortSha}</span>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 1. Whole-Tree Sync Panel (gated behind Initial Sync when applicable) */}
              {!needsInitialSync && (
              <div className="p-4 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-sky-500/30 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-100 theme-light:text-slate-900">
                    <FolderTree className="w-4 h-4 text-sky-400" />
                    <span>工作区整树同步（主入口）</span>
                    {workspaceEncrypted && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        <ShieldCheck className="w-3 h-3" />
                        <span>云端加密</span>
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    <span className="text-sky-400">{syncPrefs.defaultRepoFull || '未选仓库'}</span>
                    {syncPrefs.defaultRepoFull && (
                      <span className="text-slate-500">
                        {' '}({syncPrefs.defaultBranch || 'main'}){activeRootPath ? ` / ${activeRootPath}` : ''}
                      </span>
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
                      随时手动一键将全树新增、修改及路径迁移原子提交。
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
                      按设定时间自动检查整棵树未提交变动并推送。
                    </p>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[11px] text-slate-300 theme-light:text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncPrefs.autoBindTree}
                    onChange={(e) => onUpdateSyncPrefs({ autoBindTree: e.target.checked })}
                    className="accent-sky-500"
                  />
                  <span>
                    全树默认启用同步：未单独指定路径的文档自动按工作区目录树（
                    <code className="text-sky-400">目录/子目录/标题.md</code>）纳入 Commit
                  </span>
                </label>

                {/* Step A: Remote -> Local (Read-only preview + explicit Pull) */}
                {selectedRepoFull && !repoIsEmpty && (
                  <div className="p-3 rounded-xl bg-slate-900/90 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-medium text-slate-200 theme-light:text-slate-800 flex items-center gap-1.5">
                        <ArrowDownToLine className="w-3.5 h-3.5 text-indigo-400" />
                        <span>远程 → 本地（只读预检，点击拉取才写入）</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        {loadingTree ? (
                          <span>正在预检远程目录树...</span>
                        ) : treeError ? (
                          <span className="text-rose-400">预检失败，请检查上方错误信息</span>
                        ) : (
                          <>
                            <span>
                              新增待拉取：<strong className="font-mono text-slate-200 theme-light:text-slate-800">{initialSyncStats.unpulledCount}</strong>
                            </span>
                            <span
                              className={
                                initialSyncStats.remoteDeletedCount > 0
                                  ? 'text-amber-400 font-medium'
                                  : ''
                              }
                            >
                              远程已删：<strong className="font-mono">{initialSyncStats.remoteDeletedCount}</strong>
                            </span>
                            {initialSyncStats.unpulledCount === 0 &&
                              initialSyncStats.remoteDeletedCount === 0 && (
                                <span className="text-emerald-400/90">目录结构一致（点击可检查内容更新）</span>
                              )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => refreshTreeBestEffort()}
                        disabled={loadingTree || busyAction}
                        title="仅重新预检远程目录树（不写入本地）"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 disabled:opacity-40"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingTree ? 'animate-spin' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePullTreeNow('merge')}
                        disabled={busyAction || loadingTree || Boolean(treeError)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap ${
                          initialSyncStats.remoteDeletedCount > 0
                            ? 'bg-amber-600 hover:bg-amber-500 text-white'
                            : 'bg-indigo-500 hover:bg-indigo-600 text-white'
                        }`}
                      >
                        {busyAction ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {busyAction
                            ? '拉取中...'
                            : initialSyncStats.unpulledCount > 0 || initialSyncStats.remoteDeletedCount > 0
                              ? `拉取远程变更 (${initialSyncStats.unpulledCount > 0 ? `+${initialSyncStats.unpulledCount}` : ''}${initialSyncStats.unpulledCount > 0 && initialSyncStats.remoteDeletedCount > 0 ? ' / ' : ''}${initialSyncStats.remoteDeletedCount > 0 ? `-${initialSyncStats.remoteDeletedCount}` : ''})`
                              : '检查并拉取更新'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {syncProgress && <SyncProgressBar progress={syncProgress} compact />}

                {/* Step B: Local -> Remote (Preview pending changes + explicit Commit & Push) */}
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
                      <span>本地 → 远程待提交预览 ({pendingCommitDocs.length} 篇，未推送)</span>
                    </button>
                    {syncPrefs.lastAutoCommitAt && (
                      <span className="text-[10px] text-slate-500">
                        上次自动 Commit：{new Date(syncPrefs.lastAutoCommitAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  {showPendingList && pendingCommitDocs.length > 0 && (
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                      {pendingCommitDocs.map((item) => (
                        <div
                          key={item.tombstoneId ? `del:${item.tombstoneId}` : item.doc.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-950/70 theme-light:bg-slate-50 text-[11px] font-mono"
                        >
                          <span
                            className={`truncate ${
                              item.isDeleted
                                ? 'line-through text-rose-400/90 theme-light:text-rose-700'
                                : 'text-slate-300 theme-light:text-slate-700'
                            }`}
                          >
                            {item.isPathMoved && item.oldPath
                              ? `${item.oldPath} → ${item.path}`
                              : item.path}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.isDeleted && onDiscardPendingDelete && (
                              <button
                                type="button"
                                onClick={() =>
                                  onDiscardPendingDelete({
                                    docId: item.tombstoneId ? undefined : item.doc.id,
                                    tombstoneId: item.tombstoneId,
                                    path: item.path,
                                  })
                                }
                                title="撤回此删除（从回收站恢复或保留远程文件）"
                                className="px-1.5 py-0.2 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-[10px] font-sans"
                              >
                                撤回
                              </button>
                            )}
                            <span
                              className={`shrink-0 px-1.5 py-0.2 rounded text-[10px] font-sans ${
                                item.isDeleted
                                  ? 'bg-rose-500/15 text-rose-400 theme-light:text-rose-700'
                                  : item.isPathMoved
                                    ? 'bg-indigo-500/15 text-indigo-400'
                                    : item.isUnbound
                                      ? 'bg-sky-500/15 text-sky-400'
                                      : 'bg-amber-500/15 text-amber-400'
                              }`}
                            >
                              {item.isDeleted
                                ? '待删除'
                                : item.isPathMoved
                                  ? '树迁移'
                                  : item.isUnbound
                                    ? '新增树路径'
                                    : '已修改'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={treeCommitMessage}
                      onChange={(e) => setTreeCommitMessage(e.target.value)}
                      placeholder={
                        activeWorkspace?.kind === 'collab'
                          ? `整棵树 Commit 备注（将以 ${user?.login ? `@${user.login}` : '当前身份'} 记录，留空自动生成）`
                          : '整棵树 Commit 备注（留空自动生成）'
                      }
                      className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleCommitTreeNow}
                      disabled={busyAction || !selectedRepoFull || pendingCommitDocs.length === 0}
                      className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                      <span>
                        {busyAction
                          ? '正在 Commit...'
                          : `Commit & Push (${pendingCommitDocs.length})`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
              )}

              {/* 2. Single-Doc Commit Panel (focused, clean replacement) */}
              {!needsInitialSync && currentDoc && (
                <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-100 theme-light:text-slate-900 truncate">
                        单篇快捷操作（特例）：{currentDoc.title}
                      </span>
                      {singleDocStatusBadge && (
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-medium shrink-0 ${singleDocStatusBadge.cls}`}
                        >
                          {singleDocStatusBadge.label}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowCustomPathBox((v) => !v)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-[11px] flex items-center gap-1"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>{showCustomPathBox ? '收起自定义路径' : '自定义路径/移动'}</span>
                      </button>
                      {currentDoc.githubSync && (
                        <>
                          {workspaceEncrypted ? (
                            <span className="px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[11px]">
                              加密空间请用整树同步
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                setBusyAction(true);
                                setBanner({ phase: 'idle' });
                                try {
                                  const r = await onSyncDocNow(currentDoc);
                                  setBanner(
                                    r === 'conflict'
                                      ? { phase: 'partial_conflict', headline: '检测到远程冲突或删除冲突，请确认裁决方式' }
                                      : r === 'remote_deleted'
                                        ? { phase: 'up_to_date', headline: `远程已删除「${currentDoc.title}」，已备份并移入回收站` }
                                        : { phase: 'success', headline: `单篇「${currentDoc.title}」同步完成` }
                                  );
                                } catch (e) {
                                  setBanner({
                                    phase: 'error',
                                    headline: e instanceof Error ? e.message : '同步失败',
                                  });
                                } finally {
                                  setBusyAction(false);
                                }
                              }}
                              disabled={busyAction}
                              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-sky-400 theme-light:text-sky-700 text-[11px] flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>双向同步</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onLinkAndUpdateDoc(currentDoc.id, { githubSync: undefined })}
                            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-400 text-[11px] flex items-center gap-1"
                            title="解除该文档与远程 Git 路径的绑定"
                          >
                            <Unlink className="w-3 h-3" />
                            <span>解绑</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Single doc target info */}
                  <div className="px-3 py-2 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-[11px] flex items-center justify-between flex-wrap gap-2">
                    <div className="font-mono text-slate-300 theme-light:text-slate-700 truncate">
                      {currentDoc.githubSync ? (
                        <>
                          <span>
                            {currentDoc.githubSync.owner}/{currentDoc.githubSync.repo} (
                            {currentDoc.githubSync.branch}) →{' '}
                          </span>
                          {singleDocPending?.isPathMoved ? (
                            <span className="text-indigo-400">
                              {currentDoc.githubSync.path} → {singleDocPending.path}
                            </span>
                          ) : (
                            <span className="text-sky-400">{currentDoc.githubSync.path}</span>
                          )}
                        </>
                      ) : (
                        <>
                          <span>
                            将按树路径提交至 {selectedRepoFull || syncPrefs.defaultRepoFull || '默认仓库'} →{' '}
                          </span>
                          <span className="text-sky-400">{expectedSingleDocPath}</span>
                        </>
                      )}
                    </div>
                    {currentDoc.githubSync?.htmlUrl && (
                      <a
                        href={currentDoc.githubSync.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sky-400 hover:underline flex items-center gap-0.5 shrink-0"
                      >
                        <span>查看远程</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  {showCustomPathBox && (
                    <div className="p-3 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 space-y-2">
                      <label className="text-[11px] text-slate-400 block">
                        自定义远程路径（仅需偏离目录树时填写，例如 README.md 或 docs/intro.md）
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={targetPath}
                          onChange={(e) => setTargetPath(e.target.value)}
                          placeholder="目录/子目录/文档名.md"
                          className="flex-1 min-w-48 bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                        />
                        {currentDoc.githubSync &&
                        targetPath.trim().replace(/^\/+/, '') !== currentDoc.githubSync.path ? (
                          <>
                            <button
                              type="button"
                              onClick={handleAtomicGitHubMove}
                              disabled={busyAction || !targetPath.trim()}
                              className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 theme-light:text-indigo-700 text-xs font-medium disabled:opacity-50"
                            >
                              原子移动至该路径
                            </button>
                            <button
                              type="button"
                              onClick={handleAtomicGitHubCopy}
                              disabled={busyAction || !targetPath.trim()}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium disabled:opacity-50"
                            >
                              原子复制为新路径
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={handleBindCustomPathAndPush}
                            disabled={busyAction || !selectedRepoFull || !targetPath.trim()}
                            className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50"
                          >
                            按此路径绑定并推送
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Single-Doc Commit Action Row */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={singleDocMsg}
                      onChange={(e) => setSingleDocMsg(e.target.value)}
                      placeholder={`单篇 Commit 备注（默认 Commit ${expectedSingleDocPath}）`}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleCommitSingleDocNow}
                      disabled={
                        busyAction ||
                        (!currentDoc.githubSync && !(selectedRepoFull || syncPrefs.defaultRepoFull))
                      }
                      className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                      <span>
                        {busyAction
                          ? '提交中...'
                          : currentDoc.githubSync
                            ? '单篇 Commit & Push'
                            : '单篇 Add & Commit'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* 3. Collapsible Remote File Browser */}
              {!needsInitialSync && (
              <div className="rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRemoteBrowser((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-300 theme-light:text-slate-700 hover:bg-slate-900/50 theme-light:hover:bg-slate-100"
                >
                  <span className="flex items-center gap-1.5">
                    <FileCode2 className="w-4 h-4 text-indigo-400" />
                    <span>浏览并单篇拉取远程仓库文件 ({files.length})</span>
                  </span>
                  {showRemoteBrowser ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </button>

                {showRemoteBrowser && (
                  <div className="px-4 pb-4 space-y-3 border-t border-slate-800/80 theme-light:border-slate-200 pt-3">
                    <input
                      type="text"
                      value={fileSearch}
                      onChange={(e) => setFileSearch(e.target.value)}
                      placeholder="按路径过滤仓库文件..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                    />
                    {loadingTree ? (
                      <div className="py-5 text-center text-xs text-slate-500">
                        正在读取仓库目录树...
                      </div>
                    ) : treeError ? (
                      <div className="py-5 text-center text-xs text-rose-400 break-words px-2">
                        {treeError}
                      </div>
                    ) : repoIsEmpty ? (
                      <div className="py-5 text-center text-xs text-sky-400">
                        当前仓库为空，首次 Commit 后将自动初始化分支。
                      </div>
                    ) : filteredFiles.length === 0 ? (
                      <div className="py-5 text-center text-xs text-slate-500">
                        {workspaceEncrypted
                          ? '该分支下暂无匹配的云端加密对象 (.enc)'
                          : '该分支下暂无匹配的 .md / .markdown / .txt 文件'}
                      </div>
                    ) : (
                      <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/70 theme-light:divide-slate-200 rounded-lg border border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white">
                        {filteredFiles.map((file) => (
                          <div
                            key={file.path}
                            className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-800/60 theme-light:hover:bg-slate-50 text-xs"
                          >
                            <span className="font-mono text-slate-300 theme-light:text-slate-700 truncate">
                              {file.path}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {workspaceEncrypted || /\.enc$/i.test(file.path) ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-medium">
                                  密文对象 · 请用整树拉取解密
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTargetPath(file.path);
                                      setShowCustomPathBox(true);
                                    }}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                                  >
                                    设为目标
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handlePullFileAsNewDoc(file)}
                                    disabled={busyAction}
                                    className="px-2.5 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-400 text-[11px] font-medium flex items-center gap-1"
                                  >
                                    <ArrowDownToLine className="w-3 h-3" />
                                    <span>拉取打开</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
