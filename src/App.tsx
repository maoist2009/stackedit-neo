import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  DocItem,
  FolderItem,
  SnapshotItem,
  EditorSettings,
  TOCHeading,
  GitHubUser,
  GitProviderType,
  GitSyncPreferences,
  GitHubSyncMeta,
  SyncConflictInfo,
  SyncProgressState,
  WorkspaceMeta,
} from './types';
import { StorageService } from './services/storage';
import {
  createWorkspace,
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspace,
  getWorkspaces,
  isLocalWipeInProgress,
  isVaultWorkspace,
  normalizeRootPath,
  setActiveWorkspaceId,
} from './services/workspace';
import { vaultSession } from './services/vaultCrypto';
import {
  calculateDocumentStats,
  exportAsMarkdown,
  exportFolderAsZip,
} from './services/exportUtils';
import {
  BackupImportMode,
  BackupImportSummary,
  parseWorkspaceBackupJson,
} from './services/backupImportUtils';
import {
  addPendingRemoteDelete,
  clearGitHubToken,
  collectScopeDocIds,
  commitWorkspaceTreeChanges,
  copyGitHubFileAtomic,
  deleteGitHubFileSafe,
  deriveDocTreePath,
  fetchGitHubFile,
  fetchGitHubUser,
  fetchOAuthConfiguredStatus,
  getPendingCommitDocs,
  getSavedGitHubToken,
  getSavedGitProviderConfig,
  getSavedGitSyncPrefs,
  GitAuthError,
  isVaultLockedError,
  moveOrRenameGitHubFileAtomic,
  pullWorkspaceTreeFromGitHub,
  pushGitHubFile,
  removePendingRemoteDelete,
  removePendingRemoteDeletesForRepo,
  saveGitProviderConfig,
  saveGitSyncPrefs,
  syncLinkedDocWithGitHub,
  WorkspacePullStrategy,
  WorkspaceTreeCommitResult,
} from './services/githubSync';
import { usePWAInstall } from './hooks/usePWAInstall';
import { Header } from './components/Header';
import { LeftSidebar } from './components/LeftSidebar';
import { RightSidebar } from './components/RightSidebar';
import { VditorEditor, VditorEditorRef } from './components/VditorEditor';
import { StatusBar } from './components/StatusBar';
import { ShortcutsModal, ResetConfirmModal } from './components/Modals';
import { SearchReplaceBar } from './components/SearchReplaceBar';
import { SearchOptions, SearchScope } from './services/searchEngine';
import { searchIndex } from './services/searchIndex';
import { GitHubSyncModal } from './components/GitHubSyncModal';
import { GitHubConflictModal } from './components/GitHubConflictModal';
import { MasterTocModal } from './components/MasterTocModal';
import { MoveCopyDocModal, MoveCopyMode } from './components/MoveCopyDocModal';
import { MoveCopyFolderModal } from './components/MoveCopyFolderModal';
import { AgentPeekTarget, AgentReplaceModal } from './components/AgentReplaceModal';
import { GitHistoryDiffModal, HistoryViewerTarget } from './components/GitHistoryDiffModal';
import { WorkspaceModal } from './components/WorkspaceModal';
import { VaultModalMode, VaultPassphraseModal } from './components/VaultPassphraseModal';
import { ShareModal } from './components/ShareModal';
import { JoinWorkspaceModal } from './components/JoinWorkspaceModal';
import { PublicDocViewer } from './components/PublicDocViewer';
import { WelcomeGuidePage } from './components/WelcomeGuidePage';
import {
  buildMissingTutorialItems,
  loadOnboardingState,
  OnboardingState,
  saveOnboardingState,
  TUTORIAL_TRACKS,
  TutorialLesson,
  TutorialQuickAction,
} from './data/tutorialFramework';
import {
  parsePublicDocViewParam,
  parseWorkspaceJoinParam,
  PublicDocSharePayload,
  stripShareQueryParams,
  WorkspaceSharePayload,
} from './services/shareLinks';

export default function App() {
  // Persistence state
  const [docs, setDocs] = useState<DocItem[]>(() => StorageService.getDocs());
  const [docsHydrated, setDocsHydrated] = useState<boolean>(
    () => StorageService.isDocsHydrated() || StorageService.hasLegacyDocs()
  );
  const [folders, setFolders] = useState<FolderItem[]>(() => StorageService.getFolders());
  const [activeDocId, setActiveDocId] = useState<string>(() => StorageService.getActiveDocId());
  const [settings, setSettings] = useState<EditorSettings>(() => StorageService.getSettings());
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>(() => StorageService.getSnapshots());

  // Multi-workspace & cloud E2EE vault state
  const [workspaces, setWorkspaces] = useState<WorkspaceMeta[]>(() => getWorkspaces());
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceMeta>(() => getActiveWorkspace());
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(() =>
    vaultSession.isUnlocked(getActiveWorkspace().id)
  );
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [workspaceModalTab, setWorkspaceModalTab] = useState<'list' | 'create'>('list');
  const [vaultModalState, setVaultModalState] = useState<{
    open: boolean;
    mode: VaultModalMode;
    targetWorkspace: WorkspaceMeta;
  } | null>(null);
  const [shareModalState, setShareModalState] = useState<{
    open: boolean;
    tab: 'doc' | 'workspace';
    workspace: WorkspaceMeta | null;
  }>({ open: false, tab: 'doc', workspace: null });
  const [pendingJoinPayload, setPendingJoinPayload] = useState<WorkspaceSharePayload | null>(() =>
    parseWorkspaceJoinParam(window.location.search)
  );
  const [publicViewPayload, setPublicViewPayload] = useState<PublicDocSharePayload | null>(() =>
    parsePublicDocViewParam(window.location.search)
  );

  useEffect(() => {
    setVaultUnlocked(vaultSession.isUnlocked(activeWorkspace.id));
    void vaultSession.hydrateDek(activeWorkspace.id);
    return vaultSession.subscribe(() => {
      setVaultUnlocked(vaultSession.isUnlocked(activeWorkspace.id));
    });
  }, [activeWorkspace.id]);

  const refreshWorkspaces = useCallback(() => {
    setWorkspaces(getWorkspaces());
    setActiveWorkspace(getActiveWorkspace());
    setVaultUnlocked(vaultSession.isUnlocked(getActiveWorkspace().id));
  }, []);

  const openVaultModalFor = useCallback((ws: WorkspaceMeta, mode: VaultModalMode) => {
    setVaultModalState({ open: true, mode, targetWorkspace: ws });
  }, []);

  // UI layout state
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState(true);
  const [isRightSidebarOpen, setIsRightSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false
  );
  const [isSaving, setIsSaving] = useState(false);
  const [headings, setHeadings] = useState<TOCHeading[]>([]);
  const [pendingRenameDocId, setPendingRenameDocId] = useState<string | null>(null);

  // Modals & floating search/replace bar state
  const [isSearchBarOpen, setIsSearchBarOpen] = useState(false);
  const [searchScope, setSearchScope] = useState<SearchScope>('doc');
  const [searchShowReplace, setSearchShowReplace] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState('');
  const [searchQuerySeed, setSearchQuerySeed] = useState(0);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isAgentModalOpen, setIsAgentModalOpen] = useState(false);
  const [onboardingState, setOnboardingState] = useState<OnboardingState>(() =>
    loadOnboardingState()
  );
  const [isWelcomeGuideOpen, setIsWelcomeGuideOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (parseWorkspaceJoinParam(window.location.search)) return false;
    if (parsePublicDocViewParam(window.location.search)) return false;
    if (getActiveWorkspace().id !== DEFAULT_WORKSPACE_ID) return false;
    return !loadOnboardingState().seen;
  });
  const [agentPeekState, setAgentPeekState] = useState<{
    label: string;
    errorCount: number;
  } | null>(null);
  const [masterTocScopeId, setMasterTocScopeId] = useState<string | null>(null);
  const [moveCopyModalState, setMoveCopyModalState] = useState<{
    mode: MoveCopyMode;
    docId: string;
  } | null>(null);
  const [moveCopyFolderModalState, setMoveCopyFolderModalState] = useState<{
    mode: MoveCopyMode;
    folderId: string;
  } | null>(null);
  const [historyViewerTarget, setHistoryViewerTarget] = useState<HistoryViewerTarget | null>(null);

  // GitHub Auth & Sync state (Option A: token stored locally, direct api.github.com)
  const [githubToken, setGithubToken] = useState<string | null>(() => getSavedGitHubToken());
  const [githubConfigured, setGithubConfigured] = useState(false);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [githubSyncing, setGithubSyncing] = useState(false);
  const [syncPrefs, setSyncPrefs] = useState<GitSyncPreferences>(() => getSavedGitSyncPrefs());
  const [conflictQueue, setConflictQueue] = useState<SyncConflictInfo[]>([]);
  const activeConflict = conflictQueue[0] || null;
  const [pendingDeletesVersion, setPendingDeletesVersion] = useState(0);
  const [importToast, setImportToast] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const githubConnected = Boolean(githubToken);

  // PWA install hook (handles standalone suppression + beforeinstallprompt)
  const { isInstallable: isPwaInstallable, isInstalled: isPwaInstalled, install: installPwa } =
    usePWAInstall();

  // Refs
  const editorRef = useRef<VditorEditorRef | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoHistoryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAutoHistoryRef = useRef<{
    docId: string;
    title: string;
    content: string;
  } | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoHistoryAtRef = useRef<Map<string, number>>(new Map());
  const lastAutoHistoryContentRef = useRef<Map<string, string>>(new Map());
  const pendingScrollHeadingRef = useRef<{ docId: string; heading: TOCHeading } | null>(null);
  const latestDocsRef = useRef<DocItem[]>(docs);
  latestDocsRef.current = docs;
  const latestFoldersRef = useRef<FolderItem[]>(folders);
  latestFoldersRef.current = folders;
  const latestSyncPrefsRef = useRef<GitSyncPreferences>(syncPrefs);
  latestSyncPrefsRef.current = syncPrefs;
  const githubTokenRef = useRef<string | null>(githubToken);
  githubTokenRef.current = githubToken;
  const githubSyncingRef = useRef<boolean>(githubSyncing);
  githubSyncingRef.current = githubSyncing;
  const activeDocIdRef = useRef<string>(activeDocId);
  activeDocIdRef.current = activeDocId;

  const showImportToast = useCallback((type: 'success' | 'error', message: string) => {
    setImportToast({ type, message });
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => setImportToast(null), 5000);
  }, []);

  // Hydrate documents & snapshots from IndexedDB and migrate legacy localStorage entries out of the 5MB quota
  useEffect(() => {
    const unsubDocs = StorageService.subscribeDocs((items) => {
      latestDocsRef.current = items;
      setDocs(items);
      setDocsHydrated(true);
    });
    const unsubSnaps = StorageService.subscribeSnapshots((items) => {
      setSnapshots(items);
    });
    const unsubErr = StorageService.subscribeStorageError((msg) => {
      showImportToast('error', msg);
    });
    void StorageService.hydrateDocs().then((items) => {
      latestDocsRef.current = items;
      setDocs(items);
      setDocsHydrated(true);
    });
    void StorageService.hydrateSnapshots();
    return () => {
      unsubDocs();
      unsubSnaps();
      unsubErr();
    };
  }, [showImportToast]);

  const handleUpdateSyncPrefs = useCallback(
    (partial: Partial<GitSyncPreferences>) => {
      const next = saveGitSyncPrefs(partial);
      latestSyncPrefsRef.current = next;
      setSyncPrefs(next);
      if ('defaultRepoFull' in partial || 'defaultBranch' in partial) {
        refreshWorkspaces();
      }
    },
    [refreshWorkspaces]
  );

  // Active document
  const currentDoc = useMemo(() => {
    return (
      docs.find((d) => d.id === activeDocId) || docs.find((d) => !d.trashed) || docs[0] || null
    );
  }, [docs, activeDocId]);

  // Statistics
  const stats = useMemo(() => {
    return calculateDocumentStats(currentDoc?.content || '');
  }, [currentDoc?.content]);

  const pendingCommitDocs = useMemo(() => {
    if (!githubConnected) return [];
    return getPendingCommitDocs(docs, folders, syncPrefs);
  }, [docs, folders, syncPrefs, githubConnected, pendingDeletesVersion]);

  // Load GitHub OAuth gatekeeper config & validate saved token directly against api.github.com
  const refreshGitHubAuth = useCallback(async (overrideToken?: string | null) => {
    const activeToken = overrideToken !== undefined ? overrideToken : getSavedGitHubToken();
    setGithubToken(activeToken);
    fetchOAuthConfiguredStatus()
      .then((cfg) => setGithubConfigured(cfg.configured))
      .catch(() => setGithubConfigured(false));

    if (!activeToken) {
      setGithubUser(null);
      return;
    }
    try {
      const user = await fetchGitHubUser(activeToken);
      setGithubUser(user);
    } catch (err) {
      // Only wipe saved token on explicit auth rejection (401/403), never on transient network errors
      if (err instanceof GitAuthError) {
        clearGitHubToken();
        setGithubToken(null);
        setGithubUser(null);
      } else {
        setGithubUser(null);
      }
    }
  }, []);

  useEffect(() => {
    void refreshGitHubAuth();
  }, [refreshGitHubAuth]);

  // Ensure baseline & cooldown seed once IndexedDB snapshots finish hydrating
  const ensureAutoHistoryBaseline = useCallback(
    (docId: string, title: string, prevContent: string, now: number): boolean => {
      if (!StorageService.isSnapshotsHydrated()) return false;
      const existingDocSnaps = StorageService.getSnapshots(docId);
      if (existingDocSnaps.length === 0) {
        StorageService.addSnapshot({
          docId,
          title,
          content: prevContent,
          kind: 'backup',
          note: '修改前自动基线',
        });
        lastAutoHistoryContentRef.current.set(docId, prevContent);
        lastAutoHistoryAtRef.current.set(docId, now);
        if (lastAutoHistoryContentRef.current.size > 20) {
          const oldestKey = lastAutoHistoryContentRef.current.keys().next().value;
          if (oldestKey !== undefined) {
            lastAutoHistoryContentRef.current.delete(oldestKey);
            lastAutoHistoryAtRef.current.delete(oldestKey);
          }
        }
        return true;
      }
      if (!lastAutoHistoryAtRef.current.has(docId)) {
        const latest = existingDocSnaps[0];
        if (latest) {
          lastAutoHistoryAtRef.current.set(docId, latest.timestamp);
          lastAutoHistoryContentRef.current.set(docId, latest.content);
          if (lastAutoHistoryContentRef.current.size > 20) {
            const oldestKey = lastAutoHistoryContentRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              lastAutoHistoryContentRef.current.delete(oldestKey);
              lastAutoHistoryAtRef.current.delete(oldestKey);
            }
          }
        }
      }
      return false;
    },
    []
  );

  // Flush any queued automatic local history snapshot immediately (strict byte-exact)
  const flushPendingAutoHistory = useCallback(() => {
    if (autoHistoryTimeoutRef.current) {
      clearTimeout(autoHistoryTimeoutRef.current);
      autoHistoryTimeoutRef.current = null;
    }
    const pending = pendingAutoHistoryRef.current;
    pendingAutoHistoryRef.current = null;
    if (!pending || !StorageService.isSnapshotsHydrated()) return;

    const existingDocSnaps = StorageService.getSnapshots(pending.docId);
    if (!lastAutoHistoryAtRef.current.has(pending.docId) && existingDocSnaps[0]) {
      lastAutoHistoryAtRef.current.set(pending.docId, existingDocSnaps[0].timestamp);
      lastAutoHistoryContentRef.current.set(pending.docId, existingDocSnaps[0].content);
    }

    const lastSavedText = lastAutoHistoryContentRef.current.get(pending.docId);
    if (lastSavedText === undefined || pending.content !== lastSavedText) {
      const now = Date.now();
      StorageService.addSnapshot({
        docId: pending.docId,
        title: pending.title,
        content: pending.content,
        kind: 'auto',
        note: '自动修改历史',
      });
      lastAutoHistoryAtRef.current.set(pending.docId, now);
      lastAutoHistoryContentRef.current.delete(pending.docId);
      lastAutoHistoryContentRef.current.set(pending.docId, pending.content);
      if (lastAutoHistoryContentRef.current.size > 20) {
        const oldestKey = lastAutoHistoryContentRef.current.keys().next().value;
        if (oldestKey !== undefined) {
          lastAutoHistoryContentRef.current.delete(oldestKey);
          lastAutoHistoryAtRef.current.delete(oldestKey);
        }
      }
      setSnapshots(StorageService.getSnapshots());
    }
  }, []);

  const cancelPendingAutoHistory = useCallback((docId?: string, nextContent?: string) => {
    if (!docId || pendingAutoHistoryRef.current?.docId === docId) {
      if (autoHistoryTimeoutRef.current) {
        clearTimeout(autoHistoryTimeoutRef.current);
        autoHistoryTimeoutRef.current = null;
      }
      pendingAutoHistoryRef.current = null;
    }
    if (docId) {
      if (nextContent !== undefined) {
        lastAutoHistoryContentRef.current.delete(docId);
        lastAutoHistoryContentRef.current.set(docId, nextContent);
        lastAutoHistoryAtRef.current.set(docId, Date.now());
        if (lastAutoHistoryContentRef.current.size > 20) {
          const oldestKey = lastAutoHistoryContentRef.current.keys().next().value;
          if (oldestKey !== undefined) {
            lastAutoHistoryContentRef.current.delete(oldestKey);
            lastAutoHistoryAtRef.current.delete(oldestKey);
          }
        }
      } else {
        lastAutoHistoryContentRef.current.delete(docId);
        lastAutoHistoryAtRef.current.delete(docId);
      }
    }
  }, []);

  // Sync activeDocId to storage, clear stale Agent peek banner, and flush pending history on switch
  useEffect(() => {
    if (activeDocId && docsHydrated) {
      StorageService.saveActiveDocId(activeDocId);
    }
    setAgentPeekState(null);
    return () => {
      flushPendingAutoHistory();
    };
  }, [activeDocId, docsHydrated, flushPendingAutoHistory]);

  // Keep the persistent n-gram search index synchronized with the user's storage preference.
  // Disabling immediately frees memory & IndexedDB; re-enabling incrementally backfills missing docs.
  useEffect(() => {
    const enabled = settings.searchIndexEnabled !== false;
    if (!enabled) {
      searchIndex.setEnabled(false, docs);
      return;
    }
    if (!docsHydrated) return;
    const timer = window.setTimeout(() => {
      searchIndex.setEnabled(true, docs);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [docs, docsHydrated, settings.searchIndexEnabled]);

  // Execute queued cross-doc heading scroll after Vditor mounts the new doc
  useEffect(() => {
    const pending = pendingScrollHeadingRef.current;
    if (pending && pending.docId === currentDoc?.id) {
      const timer = setTimeout(() => {
        editorRef.current?.scrollToHeading(pending.heading);
        pendingScrollHeadingRef.current = null;
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [currentDoc?.id]);

  // Sync settings to storage and apply theme class to document body
  useEffect(() => {
    StorageService.saveSettings(settings);
    if (settings.theme === 'light') {
      document.documentElement.classList.add('theme-light');
      document.body.classList.add('theme-light');
      document.body.classList.remove('bg-slate-900', 'text-slate-100');
      document.body.classList.add('bg-slate-100', 'text-slate-900');
    } else {
      document.documentElement.classList.remove('theme-light');
      document.body.classList.remove('theme-light', 'bg-slate-100', 'text-slate-900');
      document.body.classList.add('bg-slate-900', 'text-slate-100');
    }
  }, [settings]);

  const openSearchBar = useCallback((scope: SearchScope, showReplace: boolean) => {
    const selText = editorRef.current?.getSelectionText?.() || '';
    setSearchScope(scope);
    setSearchShowReplace(showReplace);
    if (selText) {
      setSearchInitialQuery(selText);
    } else {
      setSearchInitialQuery('');
    }
    setSearchQuerySeed((s) => s + 1);
    setIsSearchBarOpen(true);
  }, []);

  // Keyboard shortcuts listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      const lowerKey = e.key.toLowerCase();

      if (isCmdOrCtrl && lowerKey === 's') {
        e.preventDefault();
        handleQuickSaveSnapshot();
      } else if (isCmdOrCtrl && e.shiftKey && lowerKey === 'f') {
        e.preventDefault();
        openSearchBar('global', false);
      } else if (isCmdOrCtrl && e.shiftKey && lowerKey === 'h') {
        e.preventDefault();
        openSearchBar('global', true);
      } else if (isCmdOrCtrl && lowerKey === 'f') {
        e.preventDefault();
        openSearchBar('doc', false);
      } else if (isCmdOrCtrl && lowerKey === 'h') {
        e.preventDefault();
        openSearchBar('doc', true);
      } else if (isCmdOrCtrl && lowerKey === 'k') {
        e.preventDefault();
        if (isSearchBarOpen && searchScope === 'global') {
          setIsSearchBarOpen(false);
        } else {
          openSearchBar('global', false);
        }
      } else if (isCmdOrCtrl && e.key === '/') {
        e.preventDefault();
        setIsShortcutsModalOpen((prev) => !prev);
      } else if (isCmdOrCtrl && e.shiftKey && lowerKey === 'e') {
        e.preventDefault();
        setIsLeftSidebarOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentDoc, isSearchBarOpen, searchScope, openSearchBar]);

  // Auto-save content handler (with debounce + VSCode-style automatic local history)
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (!currentDoc) return;
      const targetDocId = currentDoc.id;
      const existing = latestDocsRef.current.find((d) => d.id === targetDocId);
      if (existing && existing.content === newContent) {
        return;
      }
      setIsSaving((prev) => (prev ? prev : true));

      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }

      saveTimeoutRef.current = setTimeout(() => {
        const now = Date.now();
        const prevDoc = latestDocsRef.current.find((d) => d.id === targetDocId);
        const prevContent = prevDoc?.content ?? '';

        if (prevDoc && prevContent === newContent) {
          setIsSaving(false);
          return;
        }

        setDocs((prevDocs) => {
          const updated = prevDocs.map((d) =>
            d.id === targetDocId
              ? { ...d, content: newContent, updatedAt: now }
              : d
          );
          latestDocsRef.current = updated;
          StorageService.saveDocs(updated);
          return updated;
        });

        // Automatic local modification history (never commits to Git):
        // idle debounce (15s) + max continuous editing interval (2m), guarded on hydration.
        if (prevDoc && newContent !== prevContent && StorageService.isSnapshotsHydrated()) {
          const didCreateBaseline = ensureAutoHistoryBaseline(
            targetDocId,
            prevDoc.title,
            prevContent,
            now
          );
          if (didCreateBaseline) {
            setSnapshots(StorageService.getSnapshots());
          }

          const lastSavedText = lastAutoHistoryContentRef.current.get(targetDocId);
          if (lastSavedText !== undefined && newContent === lastSavedText) {
            // Reverted to last recorded state; cancel any pending auto-history timer
            if (autoHistoryTimeoutRef.current) {
              clearTimeout(autoHistoryTimeoutRef.current);
              autoHistoryTimeoutRef.current = null;
            }
            if (pendingAutoHistoryRef.current?.docId === targetDocId) {
              pendingAutoHistoryRef.current = null;
            }
          } else {
            // If another doc had a pending entry, flush it before overwriting the slot
            if (
              pendingAutoHistoryRef.current &&
              pendingAutoHistoryRef.current.docId !== targetDocId
            ) {
              flushPendingAutoHistory();
            }
            pendingAutoHistoryRef.current = {
              docId: targetDocId,
              title: prevDoc.title,
              content: newContent,
            };

            const lastAt = lastAutoHistoryAtRef.current.get(targetDocId) || 0;
            const AUTO_HISTORY_IDLE_MS = 15_000;
            const AUTO_HISTORY_MAX_INTERVAL_MS = 120_000;

            if (now - lastAt >= AUTO_HISTORY_MAX_INTERVAL_MS) {
              flushPendingAutoHistory();
            } else {
              if (autoHistoryTimeoutRef.current) {
                clearTimeout(autoHistoryTimeoutRef.current);
              }
              autoHistoryTimeoutRef.current = setTimeout(() => {
                flushPendingAutoHistory();
              }, AUTO_HISTORY_IDLE_MS);
            }
          }
        }

        setIsSaving(false);
      }, Math.max(0.5, settings.autoSaveInterval || 2) * 1000);
    },
    [currentDoc?.id, settings.autoSaveInterval, ensureAutoHistoryBaseline, flushPendingAutoHistory]
  );

  // Update title
  const handleUpdateTitle = (newTitle: string) => {
    if (!currentDoc) return;
    const updated = docs.map((d) =>
      d.id === currentDoc.id ? { ...d, title: newTitle, updatedAt: Date.now() } : d
    );
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
  };

  // Update arbitrary doc fields (used by GitHub Sync)
  const handleUpdateDocFields = useCallback((docId: string, updates: Partial<DocItem>) => {
    setDocs((prev) => {
      const next = prev.map((d) =>
        d.id === docId ? { ...d, ...updates, updatedAt: Date.now() } : d
      );
      latestDocsRef.current = next;
      StorageService.saveDocs(next);
      return next;
    });
  }, []);

  // Create new document and request inline rename focus in the sidebar
  const handleCreateDoc = (folderId?: string) => {
    const newDoc: DocItem = {
      id: 'doc-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      title: '未命名文档 ' + (docs.length + 1),
      content: '# 未命名文档\n\n开始记录你的精彩灵感...\n',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      folderId,
    };
    const updated = [newDoc, ...docs];
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
    setActiveDocId(newDoc.id);
    setPendingRenameDocId(newDoc.id);
  };

  // Create new folder (optionally nested under parentId)
  const handleCreateFolder = (name: string, parentId?: string) => {
    const newFolder: FolderItem = {
      id: 'folder-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      name,
      parentId,
      createdAt: Date.now(),
    };
    const updated = [...folders, newFolder];
    latestFoldersRef.current = updated;
    setFolders(updated);
    StorageService.saveFolders(updated);
  };

  // Rename folder
  const handleRenameFolder = (folderId: string, newName: string) => {
    const updated = folders.map((f) =>
      f.id === folderId ? { ...f, name: newName } : f
    );
    latestFoldersRef.current = updated;
    setFolders(updated);
    StorageService.saveFolders(updated);
  };

  // Delete folder safely (promotes child folders and docs up to parentId rather than dropping them)
  const handleDeleteFolder = (folderId: string) => {
    const targetFolder = folders.find((f) => f.id === folderId);
    const promotedParentId = targetFolder?.parentId;

    const updatedFolders = folders
      .filter((f) => f.id !== folderId)
      .map((f) => (f.parentId === folderId ? { ...f, parentId: promotedParentId } : f));
    latestFoldersRef.current = updatedFolders;
    setFolders(updatedFolders);
    StorageService.saveFolders(updatedFolders);

    setDocs((prev) => {
      const updatedDocs = prev.map((d) =>
        d.folderId === folderId ? { ...d, folderId: promotedParentId } : d
      );
      latestDocsRef.current = updatedDocs;
      StorageService.saveDocs(updatedDocs);
      return updatedDocs;
    });
  };

  // Star / Favorite doc
  const handleToggleStarDoc = (id: string) => {
    const updated = docs.map((d) => (d.id === id ? { ...d, starred: !d.starred } : d));
    setDocs(updated);
    StorageService.saveDocs(updated);
  };

  // Direct in-place move (via drag-and-drop) preserving doc id, snapshots & githubSync
  const handleDirectMoveDoc = (docId: string, targetFolderId?: string) => {
    setDocs((prev) => {
      const updated = prev.map((d) =>
        d.id === docId ? { ...d, folderId: targetFolderId, updatedAt: Date.now() } : d
      );
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
  };

  // Direct folder move via drag-and-drop with strict cycle prevention
  const handleDirectMoveFolder = (folderId: string, targetParentId?: string) => {
    if (folderId === targetParentId) return;
    setFolders((prev) => {
      const moving = prev.find((f) => f.id === folderId);
      if (!moving) return prev;
      if ((moving.parentId || undefined) === (targetParentId || undefined)) return prev;

      if (targetParentId) {
        const byId = new Map<string, FolderItem>(prev.map((f) => [f.id, f]));
        const visited = new Set<string>();
        let curr: string | undefined = targetParentId;
        while (curr && !visited.has(curr)) {
          if (curr === folderId) return prev; // Prevent dropping a folder into its own descendant
          visited.add(curr);
          curr = byId.get(curr)?.parentId;
        }
      }

      const updated = prev.map((f) =>
        f.id === folderId ? { ...f, parentId: targetParentId } : f
      );
      latestFoldersRef.current = updated;
      StorageService.saveFolders(updated);
      return updated;
    });
  };

  // Recursive folder copy (clones subtree folders + non-trashed docs with fresh IDs & stripped Git bindings)
  const handleConfirmCopyFolder = (params: {
    folderId: string;
    targetParentId?: string;
    newName: string;
  }) => {
    const flushedDocs = flushActiveEditorContent();
    const allFolders = latestFoldersRef.current;
    const sourceRoot = allFolders.find((f) => f.id === params.folderId);
    if (!sourceRoot) return;

    const childrenMap = new Map<string, FolderItem[]>();
    for (const f of allFolders) {
      if (f.parentId && f.parentId !== f.id) {
        const list = childrenMap.get(f.parentId) || [];
        list.push(f);
        childrenMap.set(f.parentId, list);
      }
    }

    const now = Date.now();
    const suffix = () => Math.random().toString(36).slice(2, 7);
    const idMap = new Map<string, string>();
    const clonedFolders: FolderItem[] = [];
    const visited = new Set<string>();

    const walkClone = (src: FolderItem, newParentId: string | undefined, isRoot: boolean) => {
      if (visited.has(src.id)) return;
      visited.add(src.id);
      const newId = `folder-${now.toString(36)}-${suffix()}`;
      idMap.set(src.id, newId);
      clonedFolders.push({
        id: newId,
        name: isRoot ? params.newName : src.name,
        parentId: newParentId,
        createdAt: now,
      });
      for (const child of childrenMap.get(src.id) || []) {
        walkClone(child, newId, false);
      }
    };
    walkClone(sourceRoot, params.targetParentId, true);

    const clonedDocs: DocItem[] = [];
    for (const d of flushedDocs) {
      if (d.trashed || !d.folderId) continue;
      const mappedFolderId = idMap.get(d.folderId);
      if (!mappedFolderId) continue;
      clonedDocs.push({
        id: `doc-${now.toString(36)}-${suffix()}`,
        title: d.title,
        content: d.content,
        createdAt: now,
        updatedAt: now,
        folderId: mappedFolderId,
        starred: false,
      });
    }

    const nextFolders = [...allFolders, ...clonedFolders];
    latestFoldersRef.current = nextFolders;
    setFolders(nextFolders);
    StorageService.saveFolders(nextFolders);

    if (clonedDocs.length > 0) {
      const nextDocs = [...clonedDocs, ...flushedDocs];
      latestDocsRef.current = nextDocs;
      setDocs(nextDocs);
      StorageService.saveDocs(nextDocs);
    }

    showImportToast(
      'success',
      `已复制目录「${params.newName}」（${clonedFolders.length} 个目录，${clonedDocs.length} 篇文档）`
    );
  };

  // Confirmed Move from MoveCopyDocModal (in-place local move + optional atomic GitHub rename/move)
  const handleConfirmMoveDoc = async (params: {
    docId: string;
    targetFolderId?: string;
    syncGitHubMove: boolean;
    newGitHubPath?: string;
  }) => {
    const flushed = flushActiveEditorContent();
    const targetDoc = flushed.find((d) => d.id === params.docId);
    if (!targetDoc) return;

    let updatedGitHubSync = targetDoc.githubSync;
    if (params.syncGitHubMove && targetDoc.githubSync && githubToken && params.newGitHubPath) {
      const meta = targetDoc.githubSync;
      const localDirty = targetDoc.content !== meta.lastSyncedContent;
      const moved = await moveOrRenameGitHubFileAtomic({
        token: githubToken,
        owner: meta.owner,
        repo: meta.repo,
        branch: meta.branch,
        oldPath: meta.path,
        newPath: params.newGitHubPath,
        expectedSourceSha: meta.lastSyncedSha,
        contentOverride: localDirty ? targetDoc.content : undefined,
        message: `Move ${meta.path} -> ${params.newGitHubPath}`,
      });
      const expectedTreePath = deriveDocTreePath(
        { ...targetDoc, folderId: params.targetFolderId },
        latestFoldersRef.current,
        getActiveWorkspace().gitBinding?.rootPath
      );
      updatedGitHubSync = {
        ...meta,
        path: moved.path,
        lastSyncedSha: moved.sha,
        lastSyncedContent: targetDoc.content,
        lastSyncedAt: Date.now(),
        htmlUrl: moved.htmlUrl,
        customPath: moved.path !== expectedTreePath,
      };
    }

    setDocs((prev) => {
      const updated = prev.map((d) =>
        d.id === params.docId
          ? {
              ...d,
              folderId: params.targetFolderId,
              githubSync: updatedGitHubSync,
              updatedAt: Date.now(),
            }
          : d
      );
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
  };

  // Confirmed Copy from MoveCopyDocModal (independent local copy + optional atomic GitHub copy)
  const handleConfirmCopyDoc = async (params: {
    docId: string;
    targetFolderId?: string;
    newTitle: string;
    syncGitHubCopy: boolean;
    newGitHubPath?: string;
  }) => {
    const flushed = flushActiveEditorContent();
    const targetDoc = flushed.find((d) => d.id === params.docId);
    if (!targetDoc) return;

    let copiedGitHubSync = undefined;
    if (params.syncGitHubCopy && targetDoc.githubSync && githubToken && params.newGitHubPath) {
      const meta = targetDoc.githubSync;
      const copied = await copyGitHubFileAtomic({
        token: githubToken,
        owner: meta.owner,
        repo: meta.repo,
        branch: meta.branch,
        sourcePath: meta.path,
        destPath: params.newGitHubPath,
        content: targetDoc.content,
        message: `Copy ${meta.path} -> ${params.newGitHubPath}`,
      });
      copiedGitHubSync = {
        owner: meta.owner,
        repo: meta.repo,
        branch: meta.branch,
        path: copied.path,
        lastSyncedSha: copied.sha,
        lastSyncedContent: targetDoc.content,
        lastSyncedAt: Date.now(),
        htmlUrl: copied.htmlUrl,
        provider: meta.provider,
        apiBase: meta.apiBase,
      };
    }

    const newDoc: DocItem = {
      id: 'doc-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      title: params.newTitle,
      content: targetDoc.content,
      folderId: params.targetFolderId,
      starred: false,
      trashed: false,
      githubSync: copiedGitHubSync,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    setDocs((prev) => {
      const updated = [newDoc, ...prev];
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
    setActiveDocId(newDoc.id);
  };

  // Move doc to trash
  const handleTrashDoc = (id: string) => {
    const updated = docs.map((d) => (d.id === id ? { ...d, trashed: true } : d));
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
    if (activeDocId === id) {
      const remaining = updated.find((d) => !d.trashed);
      if (remaining) setActiveDocId(remaining.id);
    }
  };

  // Restore doc from trash
  const handleRestoreDoc = (id: string) => {
    const updated = docs.map((d) => (d.id === id ? { ...d, trashed: false } : d));
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
  };

  // Permanently delete doc (records a remote-delete tombstone if doc was synced to Git)
  const handlePermanentDeleteDoc = (id: string) => {
    const target = latestDocsRef.current.find((d) => d.id === id);
    if (target?.githubSync) {
      addPendingRemoteDelete({
        title: target.title,
        owner: target.githubSync.owner,
        repo: target.githubSync.repo,
        branch: target.githubSync.branch,
        path: target.githubSync.path,
        lastSyncedSha: target.githubSync.lastSyncedSha,
        lastSyncedContent: target.githubSync.lastSyncedContent,
        provider: target.githubSync.provider,
        apiBase: target.githubSync.apiBase,
      });
      setPendingDeletesVersion((v) => v + 1);
      showImportToast('success', `已移出回收站；「${target.githubSync.path}」已记为待删除，下次 Commit 将同步删除远程文件`);
    }
    const updated = latestDocsRef.current.filter((d) => d.id !== id);
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);

    // Clean up orphan local history snapshots & cooldown state for the deleted doc
    if (pendingAutoHistoryRef.current?.docId === id) {
      pendingAutoHistoryRef.current = null;
      if (autoHistoryTimeoutRef.current) {
        clearTimeout(autoHistoryTimeoutRef.current);
        autoHistoryTimeoutRef.current = null;
      }
    }
    lastAutoHistoryAtRef.current.delete(id);
    lastAutoHistoryContentRef.current.delete(id);
    StorageService.deleteSnapshotsForDocs([id]);
    StorageService.deleteAgentCmdsForDocs([id]);
    setSnapshots(StorageService.getSnapshots());
  };

  // Empty all trashed docs (preserving remote-delete tombstones for synced ones)
  const handleEmptyTrash = () => {
    const trashed = latestDocsRef.current.filter((d) => d.trashed);
    if (trashed.length === 0) return;
    let tombstoneAdded = 0;
    for (const target of trashed) {
      if (target.githubSync) {
        addPendingRemoteDelete({
          title: target.title,
          owner: target.githubSync.owner,
          repo: target.githubSync.repo,
          branch: target.githubSync.branch,
          path: target.githubSync.path,
          lastSyncedSha: target.githubSync.lastSyncedSha,
          lastSyncedContent: target.githubSync.lastSyncedContent,
          provider: target.githubSync.provider,
          apiBase: target.githubSync.apiBase,
        });
        tombstoneAdded++;
      }
    }
    if (tombstoneAdded > 0) {
      setPendingDeletesVersion((v) => v + 1);
    }
    const trashedIds = trashed.map((d) => d.id);
    const trashedIdSet = new Set(trashedIds);
    const updated = latestDocsRef.current.filter((d) => !d.trashed);
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);

    if (
      pendingAutoHistoryRef.current &&
      trashedIdSet.has(pendingAutoHistoryRef.current.docId)
    ) {
      pendingAutoHistoryRef.current = null;
      if (autoHistoryTimeoutRef.current) {
        clearTimeout(autoHistoryTimeoutRef.current);
        autoHistoryTimeoutRef.current = null;
      }
    }
    for (const tid of trashedIds) {
      lastAutoHistoryAtRef.current.delete(tid);
      lastAutoHistoryContentRef.current.delete(tid);
    }
    StorageService.deleteSnapshotsForDocs(trashedIds);
    StorageService.deleteAgentCmdsForDocs(trashedIds);
    setSnapshots(StorageService.getSnapshots());

    showImportToast(
      'success',
      tombstoneAdded > 0
        ? `已清空回收站（${tombstoneAdded} 篇远程同步文档将在下次 Commit 时从 Git 删除）`
        : '已清空回收站'
    );
  };

  // Undo a pending local deletion (restore from Trash or discard tombstone)
  const handleDiscardPendingDelete = (opts: { docId?: string; tombstoneId?: string; path: string }) => {
    if (opts.tombstoneId) {
      removePendingRemoteDelete(opts.tombstoneId);
      setPendingDeletesVersion((v) => v + 1);
      showImportToast('success', `已撤回待删除记录：${opts.path}（可通过拉取远程树重新下载）`);
      return;
    }
    if (opts.docId) {
      handleRestoreDoc(opts.docId);
      showImportToast('success', `已从回收站恢复文档并撤回待删除：${opts.path}`);
    }
  };

  // Import markdown, text, or StackEdit/workspace JSON backup files
  const handleImportFiles = (fileList: FileList) => {
    const files = Array.from(fileList);
    const jsonFiles = files.filter((f) => /\.json$/i.test(f.name));
    const docFiles = files.filter((f) => !/\.json$/i.test(f.name));

    if (jsonFiles.length > 0) {
      void (async () => {
        for (const jf of jsonFiles) {
          try {
            const summary = await handleImportBackup(jf, 'merge');
            showImportToast(
              'success',
              `已导入「${summary.formatLabel}」：${summary.importedDocsCount} 篇文档，${summary.importedFoldersCount} 个新目录`
            );
          } catch (err) {
            showImportToast(
              'error',
              err instanceof Error ? err.message : `导入 ${jf.name} 失败`
            );
          }
        }
      })();
    }

    docFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (typeof text === 'string') {
          const title = file.name.replace(/\.(md|markdown|txt)$/i, '');
          const newDoc: DocItem = {
            id: 'doc-import-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
            title,
            content: text,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          setDocs((prev) => {
            const updated = [newDoc, ...prev];
            latestDocsRef.current = updated;
            StorageService.saveDocs(updated);
            return updated;
          });
          setActiveDocId(newDoc.id);
        }
      };
      reader.readAsText(file);
    });
  };

  const enqueueConflicts = useCallback((items: SyncConflictInfo[]) => {
    if (items.length === 0) return;
    setConflictQueue((prev) => {
      const next = [...prev];
      for (const item of items) {
        const idx = next.findIndex((c) => c.docId === item.docId);
        if (idx >= 0) {
          next[idx] = item;
        } else {
          next.push(item);
        }
      }
      return next;
    });
  }, []);

  const shiftConflict = useCallback(() => {
    setConflictQueue((prev) => prev.slice(1));
  }, []);

  const rotateConflict = useCallback(() => {
    setConflictQueue((prev) => (prev.length > 1 ? [...prev.slice(1), prev[0]] : prev));
  }, []);

  const flushActiveEditorContent = useCallback((): DocItem[] => {
    const hadPendingSave = saveTimeoutRef.current !== null;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    setIsSaving(false);
    const activeId = activeDocId;
    const editorHasPendingEdit = Boolean(editorRef.current?.hasPendingEdit?.());
    let resultDocs = latestDocsRef.current;
    // Never pull Vditor's getValue() on untouched documents — Vditor's SV/IR/WYSIWYG
    // serializers can rewrite raw bytes even when the user never typed anything.
    if (activeId && (hadPendingSave || editorHasPendingEdit)) {
      const editorVal = editorRef.current?.getValue();
      editorRef.current?.markClean?.();
      if (typeof editorVal === 'string') {
        const currentTarget = latestDocsRef.current.find((d) => d.id === activeId);
      if (currentTarget && currentTarget.content !== editorVal) {
        const now = Date.now();
        if (StorageService.isSnapshotsHydrated()) {
          ensureAutoHistoryBaseline(activeId, currentTarget.title, currentTarget.content, now);
          if (
            pendingAutoHistoryRef.current &&
            pendingAutoHistoryRef.current.docId !== activeId
          ) {
            flushPendingAutoHistory();
          }
          pendingAutoHistoryRef.current = {
            docId: activeId,
            title: currentTarget.title,
            content: editorVal,
          };
        }
        const nextDocs = latestDocsRef.current.map((d) =>
          d.id === activeId ? { ...d, content: editorVal, updatedAt: now } : d
        );
        latestDocsRef.current = nextDocs;
        StorageService.saveDocs(nextDocs);
        setDocs(nextDocs);
        resultDocs = nextDocs;
      }
      }
    }
    flushPendingAutoHistory();
    return resultDocs;
  }, [activeDocId, ensureAutoHistoryBaseline, flushPendingAutoHistory]);

  // Flush pending debounced edits whenever the tab closes, hides, or enters mobile background
  useEffect(() => {
    const handleFlush = () => {
      if (isLocalWipeInProgress()) return;
      const nextDocs = flushActiveEditorContent();
      const nextActive = nextDocs.find((d) => d.id === activeDocIdRef.current);
      if (nextActive && !StorageService.isDocPersisted(nextActive)) {
        StorageService.savePendingDraft(nextActive);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        handleFlush();
      }
    };
    window.addEventListener('beforeunload', handleFlush);
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleFlush);
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushActiveEditorContent]);

  const applyCommittedDocsToState = useCallback(
    (committed: Array<{ docId: string; githubSync: GitHubSyncMeta }>) => {
      if (committed.length === 0) return;
      const committedMap = new Map(committed.map((c) => [c.docId, c.githubSync]));
      const syncUpdated = latestDocsRef.current.map((d) => {
        const syncMeta = committedMap.get(d.id);
        return syncMeta ? { ...d, githubSync: syncMeta } : d;
      });
      latestDocsRef.current = syncUpdated;
      StorageService.saveDocs(syncUpdated);
      setDocs((prev) => {
        const updated = prev.map((d) => {
          const syncMeta = committedMap.get(d.id);
          return syncMeta ? { ...d, githubSync: syncMeta } : d;
        });
        latestDocsRef.current = updated;
        StorageService.saveDocs(updated);
        return updated;
      });
    },
    []
  );

  const applyCommittedDeletionsToState = useCallback(
    (deleted: WorkspaceTreeCommitResult['deleted']) => {
      if (!deleted || deleted.length === 0) return;
      const docIdsToClearSync = new Set<string>();
      let removedTombstone = false;
      for (const del of deleted) {
        if (del.tombstoneId) {
          removePendingRemoteDelete(del.tombstoneId);
          removedTombstone = true;
        }
        if (del.docId) {
          docIdsToClearSync.add(del.docId);
        }
      }
      if (removedTombstone) {
        setPendingDeletesVersion((v) => v + 1);
      }
      if (docIdsToClearSync.size > 0) {
        setDocs((prev) => {
          const updated = prev.map((d) =>
            docIdsToClearSync.has(d.id) ? { ...d, githubSync: undefined } : d
          );
          latestDocsRef.current = updated;
          StorageService.saveDocs(updated);
          return updated;
        });
      }
    },
    []
  );

  // Import remote GitHub/Git file as linked doc
  const handleImportRemoteGitHubDoc = (params: {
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
  }) => {
    const existing = docs.find(
      (d) =>
        !d.trashed &&
        d.githubSync?.owner === params.owner &&
        d.githubSync?.repo === params.repo &&
        d.githubSync?.branch === params.branch &&
        d.githubSync?.path === params.path
    );

    if (existing) {
      if (existing.content !== existing.githubSync!.lastSyncedContent && existing.content !== params.content) {
        enqueueConflicts([
          {
            docId: existing.id,
            docTitle: existing.title,
            owner: params.owner,
            repo: params.repo,
            branch: params.branch,
            path: params.path,
            baseContent: existing.githubSync!.lastSyncedContent,
            localContent: existing.content,
            remoteContent: params.content,
            remoteSha: params.sha,
            htmlUrl: params.htmlUrl,
            reason: 'diverged',
          },
        ]);
        setActiveDocId(existing.id);
        return;
      }

      handleUpdateDocFields(existing.id, {
        content: params.content,
        githubSync: {
          owner: params.owner,
          repo: params.repo,
          branch: params.branch,
          path: params.path,
          lastSyncedSha: params.sha,
          lastSyncedContent: params.content,
          lastSyncedAt: Date.now(),
          htmlUrl: params.htmlUrl,
          provider: params.provider ?? existing.githubSync?.provider,
          apiBase: params.apiBase ?? existing.githubSync?.apiBase,
          customPath: existing.githubSync?.customPath,
        },
      });
      setActiveDocId(existing.id);
      if (currentDoc?.id === existing.id && editorRef.current) {
        editorRef.current.setValue(params.content);
      }
      return;
    }

    // Mirror remote folder path into local workspace tree folders
    const dirSegments = params.path.split('/').slice(0, -1).filter(Boolean);
    let resolvedFolderId: string | undefined = undefined;
    if (dirSegments.length > 0) {
      const nextFolders = [...latestFoldersRef.current];
      let added = false;
      for (const segName of dirSegments) {
        const cleanSeg = segName.trim();
        if (!cleanSeg) continue;
        const existingFolder = nextFolders.find(
          (f) => f.name === cleanSeg && (f.parentId || undefined) === resolvedFolderId
        );
        if (existingFolder) {
          resolvedFolderId = existingFolder.id;
        } else {
          const newFolder: FolderItem = {
            id: 'folder-gh-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
            name: cleanSeg,
            parentId: resolvedFolderId,
            createdAt: Date.now(),
          };
          nextFolders.push(newFolder);
          resolvedFolderId = newFolder.id;
          added = true;
        }
      }
      if (added) {
        latestFoldersRef.current = nextFolders;
        setFolders(nextFolders);
        StorageService.saveFolders(nextFolders);
      }
    }

    const newDoc: DocItem = {
      id: 'doc-gh-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      title: params.title,
      content: params.content,
      folderId: resolvedFolderId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      githubSync: {
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        path: params.path,
        lastSyncedSha: params.sha,
        lastSyncedContent: params.content,
        lastSyncedAt: Date.now(),
        htmlUrl: params.htmlUrl,
        provider: params.provider,
        apiBase: params.apiBase,
      },
    };
    const updated = [newDoc, ...docs];
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
    setActiveDocId(newDoc.id);
  };

  // Export folder / workspace Markdown files as ZIP
  const handleDownloadFolderZip = async (scopeId: string) => {
    try {
      const result = await exportFolderAsZip(
        scopeId,
        latestDocsRef.current,
        latestFoldersRef.current
      );
      if (result.fileCount === 0) {
        showImportToast('error', '该目录下暂无可打包下载的 Markdown 文档');
        return;
      }
      showImportToast(
        'success',
        `已打包下载 ${result.fileCount} 篇 Markdown 文档 (${result.filename})`
      );
    } catch (err) {
      showImportToast('error', err instanceof Error ? err.message : '目录打包下载失败');
    }
  };

  // Sync a single linked doc deterministically directly against api.github.com
  const handleSyncDocNow = async (
    doc: DocItem
  ): Promise<'synced' | 'conflict' | 'remote_deleted'> => {
    flushActiveEditorContent();
    const freshDoc = latestDocsRef.current.find((d) => d.id === doc.id) || doc;
    if (!freshDoc.githubSync || !githubToken) return 'synced';
    setGithubSyncing(true);
    try {
      const result = await syncLinkedDocWithGitHub(githubToken, freshDoc);
      if (result.status === 'up-to-date') {
        return 'synced';
      }
      if (result.status === 'remote_deleted') {
        if (freshDoc.content.trim()) {
          StorageService.addSnapshot({
            docId: freshDoc.id,
            title: freshDoc.title,
            content: freshDoc.content,
            note: `远程删除同步前备份 (${freshDoc.githubSync.owner}/${freshDoc.githubSync.repo}@${freshDoc.githubSync.branch})`,
          });
          setSnapshots(StorageService.getSnapshots());
        }
        handleUpdateDocFields(freshDoc.id, { trashed: true, githubSync: undefined });
        if (activeDocIdRef.current === freshDoc.id) {
          const nextActive = latestDocsRef.current.find((x) => !x.trashed && x.id !== freshDoc.id);
          if (nextActive) setActiveDocId(nextActive.id);
        }
        showImportToast('info', `远程已删除「${freshDoc.title}」，已备份并移入回收站`);
        return 'remote_deleted';
      }
      if (result.status === 'pulled') {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        setIsSaving(false);
        handleUpdateDocFields(freshDoc.id, {
          content: result.content,
          githubSync: {
            ...freshDoc.githubSync,
            lastSyncedSha: result.sha,
            lastSyncedContent: result.content,
            lastSyncedAt: Date.now(),
            htmlUrl: result.htmlUrl ?? freshDoc.githubSync.htmlUrl,
          },
        });
        if (activeDocIdRef.current === freshDoc.id && editorRef.current) {
          editorRef.current.setValue(result.content);
        }
        return 'synced';
      }
      if (result.status === 'pushed') {
        handleUpdateDocFields(freshDoc.id, {
          githubSync: {
            ...freshDoc.githubSync,
            lastSyncedSha: result.sha,
            lastSyncedContent: freshDoc.content,
            lastSyncedAt: Date.now(),
            htmlUrl: result.htmlUrl ?? freshDoc.githubSync.htmlUrl,
          },
        });
        return 'synced';
      }
      // Conflict detected -> queue interactive 3-way conflict modal
      enqueueConflicts([
        {
          docId: freshDoc.id,
          docTitle: freshDoc.title,
          owner: freshDoc.githubSync.owner,
          repo: freshDoc.githubSync.repo,
          branch: freshDoc.githubSync.branch,
          path: freshDoc.githubSync.path,
          baseContent: freshDoc.githubSync.lastSyncedContent,
          localContent: freshDoc.content,
          remoteContent: result.remoteContent,
          remoteSha: result.remoteSha,
          htmlUrl: result.htmlUrl,
          reason: result.reason || 'diverged',
        },
      ]);
      return 'conflict';
    } finally {
      setGithubSyncing(false);
    }
  };

  const handleSyncAllLinked = async () => {
    if (!githubToken) {
      throw new Error('请先连接 Git 仓库后再执行批量同步');
    }
    const flushed = flushActiveEditorContent();
    const cfg = getSavedGitProviderConfig();
    const linked = flushed.filter((d) => !d.trashed && d.githubSync);
    if (linked.length === 0) {
      return { synced: 0, conflicts: 0, errors: [] };
    }

    const pendingByDocId = new Map(
      getPendingCommitDocs(flushed, latestFoldersRef.current, latestSyncPrefsRef.current, cfg.apiBase)
        .filter((p) => !p.isUnbound)
        .map((p) => [p.doc.id, p])
    );

    setGithubSyncing(true);
    let synced = 0;
    let conflicts = 0;
    const errors: string[] = [];
    const localDirtyDocIds: string[] = [];
    const forceDocIds: string[] = [];

    try {
      // Phase 1: Check remote files, pull clean remote updates, detect moves & conflicts
      for (const d of linked) {
        try {
          const meta = d.githubSync!;
          if (meta.apiBase && meta.apiBase !== cfg.apiBase) {
            errors.push(`${d.title}: 绑定于其他 Git 服务器 (${meta.apiBase})，已跳过`);
            continue;
          }

          const pendingMove = pendingByDocId.get(d.id);
          if (pendingMove?.isPathMoved) {
            localDirtyDocIds.push(d.id);
            continue;
          }

          const remote = await fetchGitHubFile(
            githubToken,
            meta.owner,
            meta.repo,
            meta.path,
            meta.branch
          );
          const localDirty = d.content !== meta.lastSyncedContent;

          if (!remote) {
            if (!localDirty) {
              // Remote deleted file while local has no edits -> safely move to local Trash
              handleUpdateDocFields(d.id, { trashed: true, githubSync: undefined });
              if (activeDocIdRef.current === d.id) {
                const nextActive = latestDocsRef.current.find((x) => !x.trashed && x.id !== d.id);
                if (nextActive) setActiveDocId(nextActive.id);
              }
              synced++;
            } else {
              // Remote deleted file while local has unsynced edits -> raise delete conflict
              conflicts++;
              enqueueConflicts([
                {
                  docId: d.id,
                  docTitle: d.title,
                  owner: meta.owner,
                  repo: meta.repo,
                  branch: meta.branch,
                  path: meta.path,
                  baseContent: meta.lastSyncedContent,
                  localContent: d.content,
                  remoteContent: '',
                  remoteSha: '',
                  reason: 'remote_deleted_local_modified',
                },
              ]);
            }
            continue;
          }

          const remoteDirty = remote.sha !== meta.lastSyncedSha;

          if (!localDirty && !remoteDirty) {
            synced++;
            continue;
          }

          if (!localDirty && remoteDirty) {
            // Remote updated, local clean -> Pull safely
            handleUpdateDocFields(d.id, {
              content: remote.content,
              githubSync: {
                ...meta,
                lastSyncedSha: remote.sha,
                lastSyncedContent: remote.content,
                lastSyncedAt: Date.now(),
                htmlUrl: remote.html_url ?? meta.htmlUrl,
              },
            });
            if (activeDocIdRef.current === d.id && editorRef.current) {
              if (saveTimeoutRef.current) {
                clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
              }
              setIsSaving(false);
              editorRef.current.setValue(remote.content);
            }
            synced++;
            continue;
          }

          if (localDirty && !remoteDirty) {
            // Local edited, remote clean -> Collect for single atomic tree commit!
            localDirtyDocIds.push(d.id);
            continue;
          }

          // Both local and remote diverged
          if (d.content === remote.content) {
            handleUpdateDocFields(d.id, {
              githubSync: {
                ...meta,
                lastSyncedSha: remote.sha,
                lastSyncedContent: remote.content,
                lastSyncedAt: Date.now(),
                htmlUrl: remote.html_url ?? meta.htmlUrl,
              },
            });
            synced++;
          } else {
            conflicts++;
            enqueueConflicts([
              {
                docId: d.id,
                docTitle: d.title,
                owner: meta.owner,
                repo: meta.repo,
                branch: meta.branch,
                path: meta.path,
                baseContent: meta.lastSyncedContent,
                localContent: d.content,
                remoteContent: remote.content,
                remoteSha: remote.sha,
                htmlUrl: remote.html_url,
                reason: 'diverged',
              },
            ]);
          }
        } catch (err) {
          errors.push(`${d.title}: ${err instanceof Error ? err.message : '检查同步状态失败'}`);
        }
      }

      // Phase 2: Commit all outgoing edits / moves / re-creates in ONE atomic Git Tree commit per repo/branch
      if (localDirtyDocIds.length > 0) {
        try {
          const treeRes = await commitWorkspaceTreeChanges({
            token: githubToken,
            docs: latestDocsRef.current,
            folders: latestFoldersRef.current,
            prefs: latestSyncPrefsRef.current,
            message: `Sync ${localDirtyDocIds.length} documents via workspace tree commit`,
            onlyDocIds: localDirtyDocIds,
            includeUnboundEvenIfDisabled: true,
            forceDocIds: forceDocIds.length > 0 ? forceDocIds : undefined,
          });
          applyCommittedDocsToState(treeRes.committed);
          synced += treeRes.committed.length;
          if (treeRes.conflicts.length > 0) {
            conflicts += treeRes.conflicts.length;
            enqueueConflicts(
              treeRes.conflicts.map((c) => ({
                docId: c.doc.id,
                docTitle: c.doc.title,
                owner: c.owner,
                repo: c.repo,
                branch: c.branch,
                path: c.path,
                baseContent: c.doc.githubSync?.lastSyncedContent || '',
                localContent: c.doc.content,
                remoteContent: c.remoteContent,
                remoteSha: c.remoteSha,
                htmlUrl: c.htmlUrl,
                reason: c.reason || 'diverged',
                oldPath: c.oldPath,
                oldSha: c.oldSha,
              }))
            );
          }
          for (const err of treeRes.errors) {
            errors.push(err.message);
          }
        } catch (err) {
          errors.push(`原子提交推送失败: ${err instanceof Error ? err.message : '未知错误'}`);
        }
      }
    } finally {
      setGithubSyncing(false);
    }

    return { synced, conflicts, errors };
  };

  const processCommitResult = useCallback(
    (label: string, res: WorkspaceTreeCommitResult, isAuto?: boolean) => {
      applyCommittedDocsToState(res.committed);
      applyCommittedDeletionsToState(res.deleted);

      if (isAuto) {
        const nextPrefs = saveGitSyncPrefs({ lastAutoCommitAt: Date.now() });
        latestSyncPrefsRef.current = nextPrefs;
        setSyncPrefs(nextPrefs);
      }

      if (res.conflicts.length > 0) {
        enqueueConflicts(
          res.conflicts.map((c) => ({
            docId: c.doc.id,
            docTitle: c.doc.title,
            owner: c.owner,
            repo: c.repo,
            branch: c.branch,
            path: c.path,
            baseContent: c.doc.githubSync?.lastSyncedContent || '',
            localContent: c.doc.content,
            remoteContent: c.remoteContent,
            remoteSha: c.remoteSha,
            htmlUrl: c.htmlUrl,
            reason: c.reason || 'diverged',
            oldPath: c.oldPath,
            oldSha: c.oldSha,
            tombstoneId: c.tombstoneId,
          }))
        );
      }

      const deletedCount = res.deleted?.length || 0;
      const doneParts: string[] = [];
      if (res.committed.length > 0) doneParts.push(`推送 ${res.committed.length} 篇`);
      if (deletedCount > 0) doneParts.push(`同步删除 ${deletedCount} 篇`);
      const doneSummary = doneParts.join('、');

      if (res.errors.length > 0) {
        showImportToast(
          'error',
          doneSummary
            ? `${label}：已${doneSummary}，${res.errors.length} 篇出错 (${res.errors[0].message})`
            : `${label}失败：${res.errors[0].message}`
        );
      } else if (res.conflicts.length > 0) {
        showImportToast(
          'error',
          doneSummary
            ? `${label}：已${doneSummary}，另有 ${res.conflicts.length} 篇存在冲突待裁决`
            : `${label}检测到 ${res.conflicts.length} 篇远程冲突，请逐块解决`
        );
      } else if (doneSummary) {
        showImportToast(
          'success',
          `${isAuto ? '定时自动 ' : ''}${label}成功：已${doneSummary}`
        );
      } else {
        showImportToast('success', `${label}：内容均已与远程一致，无需重复 Commit`);
      }
    },
    [applyCommittedDocsToState, applyCommittedDeletionsToState, enqueueConflicts, showImportToast]
  );

  // Manual or Timed Whole-Tree Commit & Push
  const handleCommitWorkspaceTree = useCallback(
    async (
      message?: string,
      isAuto?: boolean,
      onProgress?: (info: SyncProgressState) => void
    ): Promise<WorkspaceTreeCommitResult> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken) {
        throw new Error('请先连接 Git 仓库后再执行 Commit');
      }
      const docsSnapshot = flushActiveEditorContent();
      setGithubSyncing(true);
      try {
        const res = await commitWorkspaceTreeChanges({
          token: activeToken,
          docs: docsSnapshot,
          folders: latestFoldersRef.current,
          prefs: latestSyncPrefsRef.current,
          message,
          onProgress,
        });
        processCommitResult('整棵树 Commit ', res, isAuto);
        return res;
      } catch (err) {
        if (isVaultLockedError(err)) {
          const ws = getActiveWorkspace();
          openVaultModalFor(ws, ws.vaultMeta ? 'unlock' : 'setup');
        }
        throw err;
      } finally {
        setGithubSyncing(false);
      }
    },
    [flushActiveEditorContent, openVaultModalFor, processCommitResult]
  );

  // Single-Doc Commit & Push (commits only the selected/active doc via the unified state machine)
  const handleCommitSingleDoc = useCallback(
    async (
      docId: string,
      options?: { message?: string; repoFull?: string; branch?: string; customPath?: string }
    ): Promise<WorkspaceTreeCommitResult> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken) {
        throw new Error('请先连接 Git 仓库后再执行单篇 Commit');
      }
      const docsSnapshot = flushActiveEditorContent();
      setGithubSyncing(true);
      try {
        const res = await commitWorkspaceTreeChanges({
          token: activeToken,
          docs: docsSnapshot,
          folders: latestFoldersRef.current,
          prefs: latestSyncPrefsRef.current,
          message: options?.message,
          onlyDocIds: [docId],
          includeUnboundEvenIfDisabled: true,
          targetRepoFull: options?.repoFull,
          targetBranch: options?.branch,
          customPathByDocId: options?.customPath ? { [docId]: options.customPath } : undefined,
        });
        processCommitResult('单篇 Commit ', res, false);
        return res;
      } catch (err) {
        if (isVaultLockedError(err)) {
          const ws = getActiveWorkspace();
          openVaultModalFor(ws, ws.vaultMeta ? 'unlock' : 'setup');
        }
        throw err;
      } finally {
        setGithubSyncing(false);
      }
    },
    [flushActiveEditorContent, openVaultModalFor, processCommitResult]
  );

  // Scoped Folder Add & Commit (from folder long-press menu or MasterTocModal)
  const handleCommitFolderScope = useCallback(
    async (scopeId: string, message?: string): Promise<WorkspaceTreeCommitResult> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken || !latestSyncPrefsRef.current.defaultRepoFull) {
        setIsGitHubModalOpen(true);
        throw new Error('请先连接 Git 仓库并选择默认仓库后再执行目录 Commit');
      }
      const docsSnapshot = flushActiveEditorContent();
      const scopeDocIds = collectScopeDocIds(scopeId, docsSnapshot, latestFoldersRef.current);
      if (scopeDocIds.length === 0) {
        showImportToast('error', '该目录下暂无可提交的 Markdown 文档');
        return { committed: [], deleted: [], conflicts: [], errors: [], upToDateCount: 0 };
      }

      setGithubSyncing(true);
      try {
        const folderName =
          scopeId === 'all'
            ? '全工作区'
            : scopeId === 'unfiled'
              ? '根目录'
              : latestFoldersRef.current.find((f) => f.id === scopeId)?.name || '选定目录';
        const res = await commitWorkspaceTreeChanges({
          token: activeToken,
          docs: docsSnapshot,
          folders: latestFoldersRef.current,
          prefs: latestSyncPrefsRef.current,
          message: message || `Add & commit folder: ${folderName}`,
          onlyDocIds: scopeDocIds,
          includeUnboundEvenIfDisabled: true,
        });
        processCommitResult(`目录「${folderName}」Add & Commit `, res, false);
        return res;
      } catch (err) {
        if (isVaultLockedError(err)) {
          const ws = getActiveWorkspace();
          openVaultModalFor(ws, ws.vaultMeta ? 'unlock' : 'setup');
        }
        throw err;
      } finally {
        setGithubSyncing(false);
      }
    },
    [flushActiveEditorContent, openVaultModalFor, processCommitResult, showImportToast]
  );

  // Pull full remote Markdown tree into matching local workspace folder tree
  const handlePullWorkspaceTree = useCallback(
    async (
      owner: string,
      repo: string,
      branch: string,
      strategy: WorkspacePullStrategy = 'merge',
      onProgress?: (info: SyncProgressState) => void
    ): Promise<{
      updated: number;
      imported: number;
      deleted: number;
      conflicts: number;
      upToDate: number;
      failed: number;
    }> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken) {
        throw new Error('请先连接 Git 仓库后再拉取目录树');
      }
      const docsSnapshot = flushActiveEditorContent();
      setGithubSyncing(true);
      try {
        const res = await pullWorkspaceTreeFromGitHub({
          token: activeToken,
          owner,
          repo,
          branch,
          docs: docsSnapshot,
          strategy,
          onProgress,
        });

        const nextFolders = [...latestFoldersRef.current];
        let foldersAdded = false;
        const wsNow = getActiveWorkspace();
        const wsRootPrefix = normalizeRootPath(wsNow.gitBinding?.rootPath);

        const resolveFolderSegments = (dirSegments: string[]): string | undefined => {
          let parentId: string | undefined = undefined;
          for (const rawSeg of dirSegments) {
            const cleanSeg = rawSeg.trim();
            if (!cleanSeg) continue;
            const match = nextFolders.find(
              (f) => f.name === cleanSeg && (f.parentId || undefined) === parentId
            );
            if (match) {
              parentId = match.id;
            } else {
              const newFolder: FolderItem = {
                id:
                  'folder-gh-' +
                  Date.now().toString(36) +
                  '-' +
                  Math.random().toString(36).slice(2, 7),
                name: cleanSeg,
                parentId,
                createdAt: Date.now(),
              };
              nextFolders.push(newFolder);
              parentId = newFolder.id;
              foldersAdded = true;
            }
          }
          return parentId;
        };

        const resolveFolderPath = (path: string, explicitFolderPath?: string): string | undefined => {
          if (explicitFolderPath !== undefined) {
            const segs = explicitFolderPath.split('/').map((s) => s.trim()).filter(Boolean);
            return segs.length > 0 ? resolveFolderSegments(segs) : undefined;
          }
          let relPath = path;
          if (wsRootPrefix && relPath.toLowerCase().startsWith(`${wsRootPrefix.toLowerCase()}/`)) {
            relPath = relPath.slice(wsRootPrefix.length + 1);
          }
          const dirSegments = relPath.split('/').slice(0, -1).filter(Boolean);
          return resolveFolderSegments(dirSegments);
        };

        const updatedById = new Map(res.updatedDocs.map((u) => [u.docId, u]));
        const resolvedUpdateFolderIds = new Map<string, string | undefined>();
        for (const upd of res.updatedDocs) {
          if (upd.folderPath !== undefined) {
            resolvedUpdateFolderIds.set(
              upd.docId,
              resolveFolderPath(upd.githubSync.path, upd.folderPath)
            );
          }
        }

        const newDocsToAdd: DocItem[] = res.importedDocs.map((imp) => ({
          id:
            'doc-gh-' +
            Date.now().toString(36) +
            '-' +
            Math.random().toString(36).substring(2, 7),
          title: imp.title,
          content: imp.content,
          folderId: resolveFolderPath(imp.path, imp.folderPath),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          githubSync: {
            owner: imp.owner,
            repo: imp.repo,
            branch: imp.branch,
            path: imp.path,
            lastSyncedSha: imp.sha,
            lastSyncedContent: imp.content,
            lastSyncedAt: Date.now(),
            htmlUrl: imp.htmlUrl,
            provider: imp.provider,
            apiBase: imp.apiBase,
            vaultPayloadSig: imp.vaultPayloadSig,
          },
        }));

        const deletedById = new Set(res.deletedDocs.map((x) => x.docId));

        // Build post-pull active doc folder occupancy and collect folders affected by deletes/moves
        const folderByIdBeforePrune = new Map(nextFolders.map((f) => [f.id, f]));
        const affectedFolderIds = new Set<string>();
        const markFolderChainAffected = (startId?: string) => {
          let curr = startId;
          const seen = new Set<string>();
          while (curr && !seen.has(curr)) {
            seen.add(curr);
            affectedFolderIds.add(curr);
            curr = folderByIdBeforePrune.get(curr)?.parentId;
          }
        };

        const occupiedFolderIds = new Set<string>();
        for (const d of newDocsToAdd) {
          if (d.folderId) occupiedFolderIds.add(d.folderId);
        }
        for (const d of latestDocsRef.current) {
          if (d.trashed) continue;
          if (deletedById.has(d.id)) {
            markFolderChainAffected(d.folderId);
            continue;
          }
          if (resolvedUpdateFolderIds.has(d.id)) {
            const nextF = resolvedUpdateFolderIds.get(d.id);
            if (nextF !== d.folderId) {
              markFolderChainAffected(d.folderId);
            }
            if (nextF) occupiedFolderIds.add(nextF);
            continue;
          }
          if (d.folderId) occupiedFolderIds.add(d.folderId);
        }

        // Bottom-up prune: in overwrite_local remove all empty folders;
        // in merge only prune empty folders that actually lost docs/moved docs during this pull
        const prunedFolderIds = new Set<string>();
        let removedInPass = true;
        while (removedInPass) {
          removedInPass = false;
          const hasRemainingChild = new Set<string>();
          for (const f of nextFolders) {
            if (!prunedFolderIds.has(f.id) && f.parentId) {
              hasRemainingChild.add(f.parentId);
            }
          }
          for (const f of nextFolders) {
            if (prunedFolderIds.has(f.id)) continue;
            if (occupiedFolderIds.has(f.id) || hasRemainingChild.has(f.id)) continue;
            const eligible =
              strategy === 'overwrite_local' || affectedFolderIds.has(f.id);
            if (eligible) {
              prunedFolderIds.add(f.id);
              removedInPass = true;
            }
          }
        }

        const prunedFolders =
          prunedFolderIds.size > 0
            ? nextFolders.filter((f) => !prunedFolderIds.has(f.id))
            : nextFolders;

        if (foldersAdded || prunedFolderIds.size > 0) {
          latestFoldersRef.current = prunedFolders;
          setFolders(prunedFolders);
          StorageService.saveFolders(prunedFolders);
        }

        // Backup local docs before overwriting or moving them to Trash under overwrite_local mode
        if (strategy === 'overwrite_local') {
          let snapshotsAdded = false;
          for (const d of docsSnapshot) {
            if (d.trashed || !d.content.trim()) continue;
            if (deletedById.has(d.id) || updatedById.has(d.id)) {
              StorageService.addSnapshot({
                docId: d.id,
                title: d.title,
                content: d.content,
                note: `初始/拉取覆盖远程前备份 (${owner}/${repo}@${branch})`,
              });
              snapshotsAdded = true;
            }
          }
          if (snapshotsAdded) {
            setSnapshots(StorageService.getSnapshots());
          }
          removePendingRemoteDeletesForRepo(owner, repo, branch);
          setPendingDeletesVersion((v) => v + 1);
          setConflictQueue((prev) =>
            prev.filter(
              (c) =>
                !(
                  c.owner.toLowerCase() === owner.toLowerCase() &&
                  c.repo.toLowerCase() === repo.toLowerCase() &&
                  c.branch === branch
                )
            )
          );
        }

        if (
          updatedById.size > 0 ||
          newDocsToAdd.length > 0 ||
          deletedById.size > 0 ||
          prunedFolderIds.size > 0
        ) {
          setDocs((prev) => {
            const mapped = prev.map((d) => {
              if (deletedById.has(d.id)) {
                return {
                  ...d,
                  trashed: true,
                  folderId:
                    d.folderId && prunedFolderIds.has(d.folderId) ? undefined : d.folderId,
                  githubSync: undefined,
                  updatedAt: Date.now(),
                };
              }
              const upd = updatedById.get(d.id);
              if (!upd) {
                if (d.folderId && prunedFolderIds.has(d.folderId)) {
                  return { ...d, folderId: undefined };
                }
                return d;
              }
              const nextFolderId = resolvedUpdateFolderIds.has(d.id)
                ? resolvedUpdateFolderIds.get(d.id)
                : d.folderId;
              return {
                ...d,
                title: upd.title || d.title,
                folderId:
                  nextFolderId && prunedFolderIds.has(nextFolderId)
                    ? undefined
                    : nextFolderId,
                content: upd.content,
                githubSync: upd.githubSync,
                updatedAt: Date.now(),
              };
            });
            const nextDocs = [...newDocsToAdd, ...mapped];
            latestDocsRef.current = nextDocs;
            StorageService.saveDocs(nextDocs);
            return nextDocs;
          });
          if (activeDocIdRef.current && deletedById.has(activeDocIdRef.current)) {
            const nextActive = latestDocsRef.current.find((d) => !d.trashed);
            if (nextActive) setActiveDocId(nextActive.id);
          }
          if (activeDocIdRef.current && updatedById.has(activeDocIdRef.current) && editorRef.current) {
            if (saveTimeoutRef.current) {
              clearTimeout(saveTimeoutRef.current);
              saveTimeoutRef.current = null;
            }
            setIsSaving(false);
            editorRef.current.setValue(updatedById.get(activeDocIdRef.current)!.content);
          }
        }

        const pullSummaryParts: string[] = [];
        if (newDocsToAdd.length > 0) pullSummaryParts.push(`导入 ${newDocsToAdd.length}`);
        if (updatedById.size > 0) pullSummaryParts.push(`更新 ${updatedById.size}`);
        if (deletedById.size > 0) {
          pullSummaryParts.push(
            strategy === 'overwrite_local'
              ? `旧本地文档移入回收站 ${deletedById.size}`
              : `远程已删并移入回收站 ${deletedById.size}`
          );
        }
        if (prunedFolderIds.size > 0) {
          pullSummaryParts.push(`清理空目录 ${prunedFolderIds.size}`);
        }
        const pullSummaryText = pullSummaryParts.length > 0 ? pullSummaryParts.join('，') : '无变更';

        if (res.conflicts.length > 0) {
          enqueueConflicts(
            res.conflicts.map((first) => ({
              docId: first.doc.id,
              docTitle: first.doc.title,
              owner: first.owner,
              repo: first.repo,
              branch: first.branch,
              path: first.path,
              baseContent: first.doc.githubSync?.lastSyncedContent || '',
              localContent: first.doc.content,
              remoteContent: first.remoteContent,
              remoteSha: first.remoteSha,
              htmlUrl: first.htmlUrl,
              reason: first.reason || 'diverged',
            }))
          );
          showImportToast(
            'error',
            `拉取目录树完成（${pullSummaryText}），发现 ${res.conflicts.length} 个冲突待裁决`
          );
        } else {
          showImportToast(
            'success',
            strategy === 'overwrite_local'
              ? `已用远程覆盖本地：${pullSummaryText}`
              : `远程目录树已同步：${pullSummaryText}`
          );
        }

        return {
          updated: updatedById.size,
          imported: newDocsToAdd.length,
          deleted: deletedById.size,
          conflicts: res.conflicts.length,
          upToDate: res.upToDateCount,
          failed: res.failedCount || 0,
        };
      } catch (err) {
        if (isVaultLockedError(err)) {
          const ws = getActiveWorkspace();
          refreshWorkspaces();
          openVaultModalFor(ws, ws.vaultMeta ? 'unlock' : 'setup');
        }
        throw err;
      } finally {
        setGithubSyncing(false);
      }
    },
    [currentDoc?.id, enqueueConflicts, flushActiveEditorContent, openVaultModalFor, refreshWorkspaces, showImportToast]
  );

  // Optional timed interval auto-commit worker (manual Commit remains default)
  useEffect(() => {
    if (!githubToken || syncPrefs.commitMode !== 'interval' || !syncPrefs.defaultRepoFull) {
      return;
    }
    const intervalMs = Math.max(1, syncPrefs.autoCommitMinutes || 5) * 60 * 1000;
    const timer = window.setInterval(() => {
      if (githubSyncingRef.current) return;
      const docsSnapshot = flushActiveEditorContent();
      const pending = getPendingCommitDocs(
        docsSnapshot,
        latestFoldersRef.current,
        latestSyncPrefsRef.current
      );
      if (pending.length === 0) return;
      void handleCommitWorkspaceTree(
        `Auto commit (${pending.length} notes) from workspace tree`,
        true
      ).catch((err) => {
        showImportToast('error', err instanceof Error ? err.message : '定时自动 Commit 失败');
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [
    githubToken,
    syncPrefs.commitMode,
    syncPrefs.autoCommitMinutes,
    syncPrefs.defaultRepoFull,
    flushActiveEditorContent,
    handleCommitWorkspaceTree,
    showImportToast,
  ]);

  // Conflict resolution handlers (all auto-snapshot before overwriting & advance conflictQueue!)
  const handleKeepLocalOverwriteRemote = async () => {
    if (!activeConflict) return;

    // Case A: Local deleted (trashed / tombstone), remote modified -> confirm remote deletion
    if (activeConflict.reason === 'remote_modified_local_deleted') {
      if (!githubToken) throw new Error('请先连接 Git 仓库');
      const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
      const overrideConfig = existingMeta
        ? { provider: existingMeta.provider, apiBase: existingMeta.apiBase }
        : undefined;
      const ok = await deleteGitHubFileSafe({
        token: githubToken,
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.path,
        sha: activeConflict.remoteSha,
        message: `Confirm delete ${activeConflict.path} (resolve conflict)`,
        overrideConfig,
      });
      if (!ok) {
        throw new Error('远程文件删除失败（可能又发生了并发更新或无写入权限），请重新同步确认');
      }
      if (activeConflict.remoteContent) {
        StorageService.addSnapshot({
          docId: activeConflict.docId,
          title: activeConflict.docTitle,
          content: activeConflict.remoteContent,
          kind: 'backup',
          note: 'GitHub 删除冲突备份（被删除的远程版本）',
        });
        setSnapshots(StorageService.getSnapshots());
      }
      cancelPendingAutoHistory(activeConflict.docId);
      if (activeConflict.tombstoneId) {
        removePendingRemoteDelete(activeConflict.tombstoneId);
        setPendingDeletesVersion((v) => v + 1);
      } else {
        handleUpdateDocFields(activeConflict.docId, { githubSync: undefined });
      }
      showImportToast('success', `已确认删除远程文件：${activeConflict.path}`);
      shiftConflict();
      return;
    }

    // Case B: Remote deleted, local modified -> re-create file on remote with local content
    if (activeConflict.reason === 'remote_deleted_local_modified') {
      const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
      const overrideConfig = existingMeta
        ? { provider: existingMeta.provider, apiBase: existingMeta.apiBase }
        : undefined;
      const res = await pushGitHubFile({
        token: githubToken || '',
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.path,
        content: activeConflict.localContent,
        message: `Restore locally modified ${activeConflict.path}`,
        overrideConfig,
      });
      if (res.status === 'conflict') {
        throw new Error('远程同名文件已重新出现，请重新同步查看最新差异');
      }
      handleUpdateDocFields(activeConflict.docId, {
        githubSync: {
          owner: activeConflict.owner,
          repo: activeConflict.repo,
          branch: activeConflict.branch,
          path: activeConflict.path,
          lastSyncedSha: res.sha,
          lastSyncedContent: activeConflict.localContent,
          lastSyncedAt: Date.now(),
          htmlUrl: res.html_url ?? activeConflict.htmlUrl,
          provider: existingMeta?.provider,
          apiBase: existingMeta?.apiBase,
          customPath: existingMeta?.customPath,
        },
      });
      showImportToast('success', `已保留本地修改并重新 Commit：${activeConflict.path}`);
      shiftConflict();
      return;
    }

    const existingDoc = latestDocsRef.current.find((d) => d.id === activeConflict.docId);
    const existingMeta = existingDoc?.githubSync;
    const overrideConfig = existingMeta
      ? { provider: existingMeta.provider, apiBase: existingMeta.apiBase }
      : undefined;

    const res = await pushGitHubFile({
      token: githubToken || '',
      owner: activeConflict.owner,
      repo: activeConflict.repo,
      branch: activeConflict.branch,
      path: activeConflict.path,
      content: activeConflict.localContent,
      sha: activeConflict.remoteSha,
      message: `Resolve conflict (keep local) for ${activeConflict.path}`,
      overrideConfig,
    });
    if (res.status === 'conflict') {
      setConflictQueue((prev) =>
        prev.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                remoteSha: res.remoteSha,
                remoteContent: res.remoteContent,
                htmlUrl: res.html_url ?? c.htmlUrl,
              }
            : c
        )
      );
      throw new Error('远程仓库在刚才又被更新，已为您刷新最新远程版本与差异对比');
    }

    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.remoteContent,
      kind: 'backup',
      note: 'GitHub 冲突备份（被覆盖的远程版本）',
    });
    setSnapshots(StorageService.getSnapshots());

    let oldCleanupFailed = false;
    if (activeConflict.oldPath && githubToken) {
      const deleted = await deleteGitHubFileSafe({
        token: githubToken,
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.oldPath,
        sha: activeConflict.oldSha,
        message: `Remove moved source ${activeConflict.oldPath} after resolving collision`,
        overrideConfig,
      });
      oldCleanupFailed = !deleted;
    }

    const expectedTreePath = existingDoc
      ? deriveDocTreePath(
          { ...existingDoc, title: activeConflict.docTitle },
          latestFoldersRef.current,
          getActiveWorkspace().gitBinding?.rootPath
        )
      : undefined;
    const resolvedCustomPath = activeConflict.oldPath && expectedTreePath
      ? activeConflict.path !== expectedTreePath
        ? true
        : existingMeta?.customPath
      : existingMeta?.customPath;

    handleUpdateDocFields(activeConflict.docId, {
      githubSync: {
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.path,
        lastSyncedSha: res.sha,
        lastSyncedContent: activeConflict.localContent,
        lastSyncedAt: Date.now(),
        htmlUrl: res.html_url ?? activeConflict.htmlUrl,
        provider: existingMeta?.provider,
        apiBase: existingMeta?.apiBase,
        customPath: resolvedCustomPath,
      },
    });
    if (oldCleanupFailed) {
      showImportToast(
        'error',
        `已写入 ${activeConflict.path}，但旧路径 ${activeConflict.oldPath} 未能自动删除，请手动清理`
      );
    } else {
      showImportToast('success', `已保留本地版本并 Commit：${activeConflict.path}`);
    }
    shiftConflict();
  };

  const handleAcceptRemoteKeepLocalSnapshot = async () => {
    if (!activeConflict) return;

    // Case A: Remote deleted, local modified -> backup local & move to Trash
    if (activeConflict.reason === 'remote_deleted_local_modified') {
      StorageService.addSnapshot({
        docId: activeConflict.docId,
        title: activeConflict.docTitle,
        content: activeConflict.localContent,
        kind: 'backup',
        note: '远程删除冲突备份（本地未推送修改）',
      });
      setSnapshots(StorageService.getSnapshots());
      cancelPendingAutoHistory(activeConflict.docId);
      handleUpdateDocFields(activeConflict.docId, {
        trashed: true,
        githubSync: undefined,
      });
      if (activeDocIdRef.current === activeConflict.docId) {
        const nextActive = latestDocsRef.current.find((d) => !d.trashed && d.id !== activeConflict.docId);
        if (nextActive) setActiveDocId(nextActive.id);
      }
      showImportToast('success', `已接受远程删除并移入回收站（已备份本地快照）：${activeConflict.path}`);
      shiftConflict();
      return;
    }

    // Case B: Local deleted (trashed / tombstone), remote modified -> keep remote & restore locally
    if (activeConflict.reason === 'remote_modified_local_deleted') {
      cancelPendingAutoHistory(activeConflict.docId, activeConflict.remoteContent);
      if (activeConflict.tombstoneId) {
        removePendingRemoteDelete(activeConflict.tombstoneId);
        setPendingDeletesVersion((v) => v + 1);
        const fileName = activeConflict.path.split('/').pop() || activeConflict.path;
        handleImportRemoteGitHubDoc({
          title: fileName.replace(/\.(md|markdown|txt)$/i, '') || activeConflict.docTitle,
          content: activeConflict.remoteContent,
          owner: activeConflict.owner,
          repo: activeConflict.repo,
          branch: activeConflict.branch,
          path: activeConflict.path,
          sha: activeConflict.remoteSha,
          htmlUrl: activeConflict.htmlUrl,
        });
      } else {
        const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
        handleUpdateDocFields(activeConflict.docId, {
          trashed: false,
          content: activeConflict.remoteContent,
          githubSync: {
            owner: activeConflict.owner,
            repo: activeConflict.repo,
            branch: activeConflict.branch,
            path: activeConflict.path,
            lastSyncedSha: activeConflict.remoteSha,
            lastSyncedContent: activeConflict.remoteContent,
            lastSyncedAt: Date.now(),
            htmlUrl: activeConflict.htmlUrl,
            provider: existingMeta?.provider,
            apiBase: existingMeta?.apiBase,
            customPath: existingMeta?.customPath,
          },
        });
      }
      showImportToast('success', `已保留远程版本并恢复文档：${activeConflict.path}`);
      shiftConflict();
      return;
    }

    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.localContent,
      kind: 'backup',
      note: 'GitHub 冲突备份（本地未推送版本）',
    });
    setSnapshots(StorageService.getSnapshots());
    cancelPendingAutoHistory(activeConflict.docId, activeConflict.remoteContent);

    const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
    handleUpdateDocFields(activeConflict.docId, {
      content: activeConflict.remoteContent,
      githubSync: {
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.path,
        lastSyncedSha: activeConflict.remoteSha,
        lastSyncedContent: activeConflict.remoteContent,
        lastSyncedAt: Date.now(),
        htmlUrl: activeConflict.htmlUrl,
        provider: existingMeta?.provider,
        apiBase: existingMeta?.apiBase,
        customPath: existingMeta?.customPath,
      },
    });
    if (activeDocIdRef.current === activeConflict.docId && editorRef.current) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      setIsSaving(false);
      editorRef.current.setValue(activeConflict.remoteContent);
    }
    showImportToast('success', `已采用远程版本并备份本地快照：${activeConflict.path}`);
    shiftConflict();
  };

  const handleKeepBothAsCopy = async () => {
    if (!activeConflict) return;
    cancelPendingAutoHistory(activeConflict.docId, activeConflict.remoteContent);
    const origDoc = latestDocsRef.current.find((d) => d.id === activeConflict.docId);
    const copyDoc: DocItem = {
      id: 'doc-conflict-' + Date.now(),
      title: `${activeConflict.docTitle} (本地冲突副本)`,
      content: activeConflict.localContent,
      folderId: origDoc?.folderId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setDocs((prev) => {
      const updated = [
        copyDoc,
        ...prev.map((d) =>
          d.id === activeConflict.docId
            ? {
                ...d,
                content: activeConflict.remoteContent,
                updatedAt: Date.now(),
                githubSync: {
                  owner: activeConflict.owner,
                  repo: activeConflict.repo,
                  branch: activeConflict.branch,
                  path: activeConflict.path,
                  lastSyncedSha: activeConflict.remoteSha,
                  lastSyncedContent: activeConflict.remoteContent,
                  lastSyncedAt: Date.now(),
                  htmlUrl: activeConflict.htmlUrl,
                  provider: d.githubSync?.provider,
                  apiBase: d.githubSync?.apiBase,
                  customPath: d.githubSync?.customPath,
                },
              }
            : d
        ),
      ];
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
    if (activeDocIdRef.current === activeConflict.docId && editorRef.current) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      setIsSaving(false);
      editorRef.current.setValue(activeConflict.remoteContent);
    }
    showImportToast('success', `已保留双端内容，本地副本已另存至原目录`);
    shiftConflict();
  };

  const handleApplyManualMerge = async (mergedContent: string) => {
    if (!activeConflict) return;
    const existingDoc = latestDocsRef.current.find((d) => d.id === activeConflict.docId);
    const existingMeta = existingDoc?.githubSync;
    const overrideConfig = existingMeta
      ? { provider: existingMeta.provider, apiBase: existingMeta.apiBase }
      : undefined;

    const res = await pushGitHubFile({
      token: githubToken || '',
      owner: activeConflict.owner,
      repo: activeConflict.repo,
      branch: activeConflict.branch,
      path: activeConflict.path,
      content: mergedContent,
      sha: activeConflict.remoteSha,
      message: `Manual merge for ${activeConflict.path} via StackEdit MD Editor`,
      overrideConfig,
    });
    if (res.status === 'conflict') {
      setConflictQueue((prev) =>
        prev.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                remoteSha: res.remoteSha,
                remoteContent: res.remoteContent,
                htmlUrl: res.html_url ?? c.htmlUrl,
              }
            : c
        )
      );
      throw new Error('远程仓库在合并期间又发生变化，已为您更新最新远程差异');
    }

    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.localContent,
      kind: 'backup',
      note: '手动合并前的本地快照',
    });
    setSnapshots(StorageService.getSnapshots());
    cancelPendingAutoHistory(activeConflict.docId, mergedContent);

    let oldCleanupFailed = false;
    if (activeConflict.oldPath && githubToken) {
      const deleted = await deleteGitHubFileSafe({
        token: githubToken,
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.oldPath,
        sha: activeConflict.oldSha,
        message: `Remove moved source ${activeConflict.oldPath} after manual merge`,
        overrideConfig,
      });
      oldCleanupFailed = !deleted;
    }

    const expectedTreePath = existingDoc
      ? deriveDocTreePath(
          { ...existingDoc, title: activeConflict.docTitle },
          latestFoldersRef.current,
          getActiveWorkspace().gitBinding?.rootPath
        )
      : undefined;
    const resolvedCustomPath = activeConflict.oldPath && expectedTreePath
      ? activeConflict.path !== expectedTreePath
        ? true
        : existingMeta?.customPath
      : existingMeta?.customPath;

    handleUpdateDocFields(activeConflict.docId, {
      content: mergedContent,
      githubSync: {
        owner: activeConflict.owner,
        repo: activeConflict.repo,
        branch: activeConflict.branch,
        path: activeConflict.path,
        lastSyncedSha: res.sha,
        lastSyncedContent: mergedContent,
        lastSyncedAt: Date.now(),
        htmlUrl: res.html_url ?? activeConflict.htmlUrl,
        provider: existingMeta?.provider,
        apiBase: existingMeta?.apiBase,
        customPath: resolvedCustomPath,
      },
    });
    if (activeDocIdRef.current === activeConflict.docId && editorRef.current) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      setIsSaving(false);
      editorRef.current.setValue(mergedContent);
    }
    if (oldCleanupFailed) {
      showImportToast(
        'error',
        `手动合并已提交至 ${activeConflict.path}，但旧路径 ${activeConflict.oldPath} 未能自动删除，请手动清理`
      );
    } else {
      showImportToast('success', `手动合并已完成并 Commit：${activeConflict.path}`);
    }
    shiftConflict();
  };

  // Import workspace or StackEdit (v5/v4) JSON backup
  const handleImportBackup = async (
    file: File,
    mode: BackupImportMode = 'merge'
  ): Promise<BackupImportSummary> => {
    const rawText = await file.text();
    const parsed = parseWorkspaceBackupJson(rawText);

    if (mode === 'replace') {
      latestDocsRef.current = parsed.docs;
      latestFoldersRef.current = parsed.folders;
      setDocs(parsed.docs);
      StorageService.saveDocs(parsed.docs);
      setFolders(parsed.folders);
      StorageService.saveFolders(parsed.folders);
      const firstDoc = parsed.docs.find((d) => !d.trashed) || parsed.docs[0];
      if (firstDoc) {
        setActiveDocId(firstDoc.id);
      }
      return {
        formatLabel: parsed.formatLabel,
        mode,
        importedDocsCount: parsed.docs.length,
        importedFoldersCount: parsed.folders.length,
        skippedCount: parsed.skippedCount,
      };
    }

    // Merge mode: preserve existing docs/folders, deduplicate by (resolvedParentId, name) in parent-first order
    const currentFolders = latestFoldersRef.current;
    const currentDocs = latestDocsRef.current;

    const existingFolderByKey = new Map<string, string>();
    const existingFolderIds = new Set<string>();
    for (const f of currentFolders) {
      const key = `${f.parentId || ''}::${f.name.trim()}`;
      existingFolderByKey.set(key, f.id);
      existingFolderIds.add(f.id);
    }

    const folderIdMap = new Map<string, string>();
    const newFoldersToAdd: FolderItem[] = [];

    // Ensure topological parent-first processing even if caller passes unordered folders
    const parsedById = new Map(parsed.folders.map((f) => [f.id, f]));
    const processedParsedIds = new Set<string>();
    const visitImpFolder = (impFolder: FolderItem, chain: Set<string>) => {
      if (processedParsedIds.has(impFolder.id)) return;
      if (chain.has(impFolder.id)) return;
      chain.add(impFolder.id);

      let resolvedParentId: string | undefined;
      if (impFolder.parentId) {
        const parentNode = parsedById.get(impFolder.parentId);
        if (parentNode && !processedParsedIds.has(parentNode.id)) {
          visitImpFolder(parentNode, chain);
        }
        resolvedParentId = folderIdMap.get(impFolder.parentId);
      }

      processedParsedIds.add(impFolder.id);
      const normalizedName = impFolder.name.trim() || '导入目录';
      const dedupKey = `${resolvedParentId || ''}::${normalizedName}`;
      const matchedId = existingFolderByKey.get(dedupKey);
      if (matchedId) {
        folderIdMap.set(impFolder.id, matchedId);
        return;
      }

      let assignedId = impFolder.id;
      if (!assignedId || existingFolderIds.has(assignedId)) {
        assignedId = `folder-imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      }
      existingFolderIds.add(assignedId);
      existingFolderByKey.set(dedupKey, assignedId);
      folderIdMap.set(impFolder.id, assignedId);
      newFoldersToAdd.push({
        ...impFolder,
        id: assignedId,
        name: normalizedName,
        parentId: resolvedParentId,
      });
    };

    for (const impFolder of parsed.folders) {
      visitImpFolder(impFolder, new Set());
    }

    const existingDocIds = new Set(currentDocs.map((d) => d.id));
    const remappedDocs: DocItem[] = parsed.docs.map((impDoc) => {
      let docId = impDoc.id;
      if (!docId || existingDocIds.has(docId)) {
        docId = `doc-imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      }
      existingDocIds.add(docId);

      const mappedFolderId = impDoc.folderId
        ? folderIdMap.get(impDoc.folderId)
        : undefined;

      return {
        ...impDoc,
        id: docId,
        folderId: mappedFolderId,
      };
    });

    const mergedFolders = [...currentFolders, ...newFoldersToAdd];
    const mergedDocs = [...remappedDocs, ...currentDocs];

    latestFoldersRef.current = mergedFolders;
    latestDocsRef.current = mergedDocs;
    setFolders(mergedFolders);
    StorageService.saveFolders(mergedFolders);
    setDocs(mergedDocs);
    StorageService.saveDocs(mergedDocs);

    const firstImported = remappedDocs.find((d) => !d.trashed) || remappedDocs[0];
    if (firstImported) {
      setActiveDocId(firstImported.id);
    }

    return {
      formatLabel: parsed.formatLabel,
      mode,
      importedDocsCount: remappedDocs.length,
      importedFoldersCount: newFoldersToAdd.length,
      skippedCount: parsed.skippedCount,
    };
  };

  // Quick save snapshot
  const handleQuickSaveSnapshot = () => {
    if (!currentDoc) return;
    const prevLatest = StorageService.getSnapshots(currentDoc.id)[0];
    const saved = StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      kind: 'manual',
      note: '手动保存的版本快照',
    });
    setSnapshots(StorageService.getSnapshots());
    if (prevLatest && saved.id === prevLatest.id) {
      showImportToast(
        'success',
        prevLatest.kind !== 'manual' || prevLatest.note !== saved.note
          ? '内容与最新记录一致，已标记为手动快照'
          : '内容与最新快照完全一致，未重复保存'
      );
    } else {
      showImportToast('success', '已保存手动版本快照');
    }
  };

  const handleManualSnapshot = (note: string) => {
    if (!currentDoc) return;
    const prevLatest = StorageService.getSnapshots(currentDoc.id)[0];
    const saved = StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      kind: 'manual',
      note,
    });
    setSnapshots(StorageService.getSnapshots());
    if (prevLatest && saved.id === prevLatest.id) {
      showImportToast(
        'success',
        prevLatest.note !== saved.note || prevLatest.kind !== 'manual'
          ? '内容与最新记录一致，已更新快照备注'
          : '内容与最新快照完全一致，未重复保存'
      );
    } else {
      showImportToast('success', '已保存手动版本快照');
    }
  };

  const handleRestoreSnapshot = (snapshot: SnapshotItem) => {
    if (!currentDoc) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    setIsSaving(false);

    StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      kind: 'backup',
      note: '还原快照前自动备份',
    });
    setSnapshots(StorageService.getSnapshots());
    cancelPendingAutoHistory(currentDoc.id, snapshot.content);

    if (editorRef.current) {
      editorRef.current.setValue(snapshot.content);
    }
    setDocs((prev) => {
      const updated = prev.map((d) =>
        d.id === currentDoc.id
          ? { ...d, content: snapshot.content, updatedAt: Date.now() }
          : d
      );
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
    showImportToast('success', '已还原快照（当前版本已自动备份）');
  };

  // Safe restore from Git history or local snapshot:
  // Always auto-backs up current local content, and preserves the latest githubSync.lastSyncedSha
  // so restoring produces a normal pending Commit (never force-pushes or rewrites Git history).
  const handleRestoreHistoryVersion = (content: string, note: string) => {
    if (!currentDoc) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    setIsSaving(false);

    StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      kind: 'backup',
      note: '还原历史版本前自动备份',
    });
    setSnapshots(StorageService.getSnapshots());
    cancelPendingAutoHistory(currentDoc.id, content);

    if (editorRef.current) {
      editorRef.current.setValue(content);
    }
    setDocs((prev) => {
      const updated = prev.map((d) =>
        d.id === currentDoc.id
          ? { ...d, content, updatedAt: Date.now() }
          : d
      );
      latestDocsRef.current = updated;
      StorageService.saveDocs(updated);
      return updated;
    });
    showImportToast(
      'success',
      currentDoc.githubSync
        ? `${note}（已保留最新 SHA，请按正常流程 Commit）`
        : `${note}（已自动备份原内容）`
    );
  };

  const handleDeleteSnapshot = (id: string) => {
    StorageService.deleteSnapshot(id);
    setSnapshots(StorageService.getSnapshots());
  };

  // Reset workspace
  const handleResetWorkspace = () => {
    StorageService.resetAllData();
    void searchIndex.clear();
    setDocs(StorageService.getDocs());
    setDocsHydrated(true);
    setFolders(StorageService.getFolders());
    setSettings(StorageService.getSettings());
    setSnapshots([]);
    setActiveDocId('doc-welcome');
    if (activeWorkspace.id === DEFAULT_WORKSPACE_ID) {
      const resetState = loadOnboardingState();
      setOnboardingState(resetState);
      setIsWelcomeGuideOpen(true);
    }
  };

  const handleUpdateOnboardingState = useCallback((next: OnboardingState) => {
    setOnboardingState(next);
    saveOnboardingState(next);
  }, []);

  const handleCloseWelcomeGuide = useCallback(
    (dontShowAgain: boolean) => {
      setIsWelcomeGuideOpen(false);
      if (dontShowAgain) {
        setOnboardingState((prev) => {
          const next: OnboardingState = {
            ...prev,
            seen: true,
            dismissedAt: Date.now(),
          };
          saveOnboardingState(next);
          return next;
        });
      }
    },
    []
  );

  const handleRestoreAllTutorials = useCallback((): number => {
    const { nextDocs, nextFolders, addedDocs, addedFolders } = buildMissingTutorialItems(
      latestDocsRef.current,
      latestFoldersRef.current
    );
    if (addedFolders > 0) {
      latestFoldersRef.current = nextFolders;
      setFolders(nextFolders);
      StorageService.saveFolders(nextFolders);
    }
    if (addedDocs > 0) {
      latestDocsRef.current = nextDocs;
      setDocs(nextDocs);
      StorageService.saveDocs(nextDocs);
    }
    return addedDocs;
  }, []);

  const handleOpenTutorialDoc = useCallback((lesson: TutorialLesson) => {
    const track = TUTORIAL_TRACKS.find((t) => t.id === lesson.trackId);
    const folderId = track?.folderId || 'folder-guides';

    if (!latestFoldersRef.current.some((f) => f.id === folderId) && track) {
      const nextFolders = [
        ...latestFoldersRef.current,
        { id: track.folderId, name: track.folderName, createdAt: Date.now() },
      ];
      latestFoldersRef.current = nextFolders;
      setFolders(nextFolders);
      StorageService.saveFolders(nextFolders);
    }

    const existing = latestDocsRef.current.find((d) => d.id === lesson.docId);
    if (existing) {
      if (existing.trashed) {
        const restored = latestDocsRef.current.map((d) =>
          d.id === lesson.docId ? { ...d, trashed: false, updatedAt: Date.now() } : d
        );
        latestDocsRef.current = restored;
        setDocs(restored);
        StorageService.saveDocs(restored);
      }
    } else {
      const now = Date.now();
      const newDoc: DocItem = {
        id: lesson.docId,
        title: `${lesson.chapter} · ${lesson.title}`,
        folderId,
        createdAt: now,
        updatedAt: now,
        content: lesson.content,
      };
      const nextDocs = [newDoc, ...latestDocsRef.current];
      latestDocsRef.current = nextDocs;
      setDocs(nextDocs);
      StorageService.saveDocs(nextDocs);
    }

    setActiveDocId(lesson.docId);
    setOnboardingState((prev) => {
      const nextLessons = prev.completedLessons.includes(lesson.id)
        ? prev.completedLessons
        : [...prev.completedLessons, lesson.id];
      const next: OnboardingState = {
        ...prev,
        seen: true,
        completedLessons: nextLessons,
        dismissedAt: Date.now(),
      };
      saveOnboardingState(next);
      return next;
    });
    setIsWelcomeGuideOpen(false);
  }, []);

  const handleGuideQuickAction = useCallback(
    (action: TutorialQuickAction, lesson?: TutorialLesson) => {
      if (action === 'open-doc' && lesson) {
        handleOpenTutorialDoc(lesson);
        return;
      }
      if (action === 'open-shortcuts') {
        handleCloseWelcomeGuide(false);
        setIsShortcutsModalOpen(true);
        return;
      }
      handleCloseWelcomeGuide(true);
      if (action === 'open-new-doc') {
        const now = Date.now();
        const currentDocs = latestDocsRef.current;
        const newDoc: DocItem = {
          id: 'doc-' + now + '-' + Math.random().toString(36).substring(2, 6),
          title: '未命名文档 ' + (currentDocs.length + 1),
          content: '# 未命名文档\n\n开始记录你的精彩灵感...\n',
          createdAt: now,
          updatedAt: now,
        };
        const updated = [newDoc, ...currentDocs];
        latestDocsRef.current = updated;
        setDocs(updated);
        StorageService.saveDocs(updated);
        setActiveDocId(newDoc.id);
        setPendingRenameDocId(newDoc.id);
      } else if (action === 'open-git') {
        setIsGitHubModalOpen(true);
      } else if (action === 'open-workspace') {
        setWorkspaceModalTab('list');
        setWorkspaceModalOpen(true);
      } else if (action === 'open-agent') {
        setIsAgentModalOpen(true);
      }
    },
    [handleCloseWelcomeGuide, handleOpenTutorialDoc]
  );

  const restoreMainUiShell = useCallback((clearHighlight = true) => {
    if (clearHighlight) {
      editorRef.current?.clearJumpHighlight();
    }
    editorRef.current?.resetShellScroll();
    if (typeof window !== 'undefined' && (window.scrollX !== 0 || window.scrollY !== 0)) {
      window.scrollTo(0, 0);
    }
    const shell = document.getElementById('stackedit-app');
    if (shell) {
      if (shell.scrollTop !== 0) shell.scrollTop = 0;
      if (shell.scrollLeft !== 0) shell.scrollLeft = 0;
    }
    const ws = document.getElementById('editor-workspace');
    if (ws) {
      if (ws.scrollTop !== 0) ws.scrollTop = 0;
      if (ws.scrollLeft !== 0) ws.scrollLeft = 0;
    }
  }, []);

  const handleScrollToHeading = (heading: TOCHeading) => {
    if (editorRef.current) {
      editorRef.current.scrollToHeading(heading);
    }
    restoreMainUiShell(false);
  };

  const handleJumpToDocHeading = (docId: string, heading: TOCHeading) => {
    if (docId === currentDoc?.id) {
      editorRef.current?.scrollToHeading(heading);
      restoreMainUiShell(false);
    } else {
      pendingScrollHeadingRef.current = { docId, heading };
      setActiveDocId(docId);
    }
  };

  const getRenderedHtml = () => {
    return editorRef.current ? editorRef.current.getHtml() : '';
  };

  const handleApplyAgentContent = useCallback(
    (newContent: string, summaryNote: string) => {
      if (!currentDoc) return;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      setIsSaving(false);

      StorageService.addSnapshot({
        docId: currentDoc.id,
        title: currentDoc.title,
        content: currentDoc.content,
        note: summaryNote || 'Agent 替换前自动快照',
      });
      setSnapshots(StorageService.getSnapshots());

      setDocs((prev) => {
        const updated = prev.map((d) =>
          d.id === currentDoc.id
            ? { ...d, content: newContent, updatedAt: Date.now() }
            : d
        );
        latestDocsRef.current = updated;
        StorageService.saveDocs(updated);
        return updated;
      });

      if (editorRef.current) {
        editorRef.current.setValue(newContent);
      }
      showImportToast('success', summaryNote || 'Agent 替换已应用到当前文档');
    },
    [currentDoc, showImportToast]
  );

  const handlePeekEditorFromAgent = useCallback(
    (target: AgentPeekTarget) => {
      setAgentPeekState({
        label: target.label,
        errorCount: target.errorCount ?? 0,
      });
      setIsAgentModalOpen(false);
      restoreMainUiShell(false);
      if (target.line || target.snippet) {
        window.setTimeout(() => {
          editorRef.current?.scrollToLineOrSnippet({
            line: target.line,
            snippet: target.snippet,
          });
          restoreMainUiShell(false);
        }, 60);
      }
    },
    [restoreMainUiShell]
  );

  // Closing the floating peek bar restores the main interface only (does NOT reopen Agent modal)
  const handleDismissAgentPeek = useCallback(() => {
    setAgentPeekState(null);
    restoreMainUiShell(true);
    window.requestAnimationFrame(() => restoreMainUiShell(false));
  }, [restoreMainUiShell]);

  // Clicking "返回 Agent" restores the main interface AND reopens the Agent modal
  const handleReturnToAgent = useCallback(() => {
    setAgentPeekState(null);
    restoreMainUiShell(true);
    setIsAgentModalOpen(true);
  }, [restoreMainUiShell]);

  // Physically isolated workspace switch: flush pending IDB writes, persist ID, reload for full memory release
  const handleSwitchWorkspace = useCallback(
    async (nextWorkspaceId: string) => {
      try {
        flushActiveEditorContent();
        await StorageService.flushPendingWrites();
      } catch {
        // proceed cleanly even if flush encountered a non-fatal error
      }
      setActiveWorkspaceId(nextWorkspaceId);
      window.location.reload();
    },
    [flushActiveEditorContent]
  );

  // One-shot handoff when joining a shared workspace via ?ws_join=
  useEffect(() => {
    try {
      const openSync = sessionStorage.getItem('stackedit_open_git_sync_once');
      if (openSync === '1') {
        sessionStorage.removeItem('stackedit_open_git_sync_once');
        setIsGitHubModalOpen(true);
      }
      const targetDocPath = sessionStorage.getItem('stackedit_open_doc_path_once');
      if (targetDocPath && docsHydrated) {
        const match = latestDocsRef.current.find(
          (d) => !d.trashed && d.githubSync?.path?.replace(/^\/+/, '').toLowerCase() === targetDocPath.toLowerCase()
        );
        if (match) {
          setActiveDocId(match.id);
          sessionStorage.removeItem('stackedit_open_doc_path_once');
        }
      }
    } catch {
      // ignore sessionStorage errors
    }
  }, [docsHydrated, docs.length]);

  const existingJoinWorkspace = useMemo(() => {
    if (!pendingJoinPayload) return null;
    const targetOwner = pendingJoinPayload.owner.toLowerCase();
    const targetRepo = pendingJoinPayload.repo.toLowerCase();
    const targetBranch = pendingJoinPayload.branch;
    const targetRoot = normalizeRootPath(pendingJoinPayload.rootPath).toLowerCase();
    return (
      workspaces.find(
        (ws) =>
          ws.gitBinding?.owner?.toLowerCase() === targetOwner &&
          ws.gitBinding?.repo?.toLowerCase() === targetRepo &&
          (ws.gitBinding?.branch || 'main') === targetBranch &&
          normalizeRootPath(ws.gitBinding?.rootPath).toLowerCase() === targetRoot
      ) || null
    );
  }, [pendingJoinPayload, workspaces]);

  const handleConfirmJoinWorkspace = useCallback(
    async (payload: WorkspaceSharePayload) => {
      let targetWs = existingJoinWorkspace;
      const isNew = !targetWs;
      if (!targetWs) {
        targetWs = createWorkspace({
          name: payload.name,
          kind: payload.kind,
          encrypted: payload.encrypted,
          gitBinding: {
            owner: payload.owner,
            repo: payload.repo,
            branch: payload.branch,
            rootPath: payload.rootPath,
          },
        });
      }
      if (payload.provider && payload.provider !== 'github' && payload.serverUrl) {
        saveGitProviderConfig(payload.provider, payload.serverUrl, targetWs.id);
      }
      try {
        if (payload.docPath) {
          sessionStorage.setItem('stackedit_open_doc_path_once', payload.docPath);
        }
        if (isNew) {
          sessionStorage.setItem('stackedit_open_git_sync_once', '1');
        }
      } catch {
        // ignore storage errors
      }
      stripShareQueryParams();
      setPendingJoinPayload(null);
      if (targetWs.id === activeWorkspace.id) {
        refreshWorkspaces();
        if (payload.docPath) {
          const match = latestDocsRef.current.find(
            (d) =>
              !d.trashed &&
              d.githubSync?.path?.replace(/^\/+/, '').toLowerCase() ===
                payload.docPath!.toLowerCase()
          );
          if (match) setActiveDocId(match.id);
        }
        setIsGitHubModalOpen(true);
      } else {
        await handleSwitchWorkspace(targetWs.id);
      }
    },
    [activeWorkspace.id, existingJoinWorkspace, handleSwitchWorkspace, refreshWorkspaces]
  );

  const handleImportPublicDocCopy = useCallback(
    (title: string, content: string) => {
      const now = Date.now();
      const newDoc: DocItem = {
        id: `doc_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        title: title || '导入的分享文章',
        content,
        createdAt: now,
        updatedAt: now,
      };
      const next = [newDoc, ...latestDocsRef.current];
      latestDocsRef.current = next;
      setDocs(next);
      StorageService.saveDocs(next);
      setActiveDocId(newDoc.id);
      StorageService.saveActiveDocId(newDoc.id);
      stripShareQueryParams();
      setPublicViewPayload(null);
      showImportToast('success', `已将「${newDoc.title}」导入为本地副本`);
    },
    [showImportToast]
  );

  return (
    <div
      id="stackedit-app"
      className="h-full h-dvh w-full flex flex-col overflow-hidden bg-slate-900 theme-light:bg-white text-slate-100 theme-light:text-slate-900 font-sans"
    >
      {/* Top Header */}
      <Header
        currentDoc={currentDoc}
        onUpdateTitle={handleUpdateTitle}
        isLeftSidebarOpen={isLeftSidebarOpen}
        onToggleLeftSidebar={() => setIsLeftSidebarOpen((prev) => !prev)}
        isRightSidebarOpen={isRightSidebarOpen}
        onToggleRightSidebar={() => setIsRightSidebarOpen((prev) => !prev)}
        mode={settings.mode}
        onChangeMode={(mode) => setSettings((s) => ({ ...s, mode }))}
        theme={settings.theme}
        onToggleTheme={() =>
          setSettings((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))
        }
        isSaving={isSaving}
        onOpenSearch={() => openSearchBar('doc', false)}
        onOpenAgentReplace={() => {
          setAgentPeekState(null);
          setIsAgentModalOpen(true);
        }}
        onQuickExport={() => currentDoc && exportAsMarkdown(currentDoc)}
        onOpenShare={() =>
          setShareModalState({ open: true, tab: 'doc', workspace: activeWorkspace })
        }
        isPwaInstallable={!isPwaInstalled && isPwaInstallable}
        onInstallPwa={() => void installPwa()}
        githubConnected={githubConnected}
        githubSyncing={githubSyncing}
        pendingCommitCount={pendingCommitDocs.length}
        commitMode={syncPrefs.commitMode}
        onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
        isVault={isVaultWorkspace(activeWorkspace)}
        vaultUnlocked={vaultUnlocked}
        onOpenVaultAction={() =>
          openVaultModalFor(
            activeWorkspace,
            activeWorkspace.vaultMeta ? (vaultUnlocked ? 'change' : 'unlock') : 'setup'
          )
        }
        workspaceKind={activeWorkspace.kind === 'collab' ? 'collab' : 'personal'}
        workspaceName={activeWorkspace.name}
      />

      {/* Main Workspace Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <LeftSidebar
          isOpen={isLeftSidebarOpen}
          onClose={() => setIsLeftSidebarOpen(false)}
          docs={docs}
          folders={folders}
          activeDocId={currentDoc?.id || ''}
          onSelectDoc={(id) => setActiveDocId(id)}
          onCreateDoc={handleCreateDoc}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onRenameDoc={(id, title) => {
            setDocs((prev) => {
              const updated = prev.map((d) => (d.id === id ? { ...d, title } : d));
              latestDocsRef.current = updated;
              StorageService.saveDocs(updated);
              return updated;
            });
          }}
          onRequestMoveDoc={(docId) => setMoveCopyModalState({ mode: 'move', docId })}
          onRequestCopyDoc={(docId) => setMoveCopyModalState({ mode: 'copy', docId })}
          onRequestMoveFolder={(folderId) =>
            setMoveCopyFolderModalState({ mode: 'move', folderId })
          }
          onRequestCopyFolder={(folderId) =>
            setMoveCopyFolderModalState({ mode: 'copy', folderId })
          }
          onDirectMoveDoc={handleDirectMoveDoc}
          onDirectMoveFolder={handleDirectMoveFolder}
          pendingRenameDocId={pendingRenameDocId}
          onClearPendingRenameDoc={() => setPendingRenameDocId(null)}
          onToggleStarDoc={handleToggleStarDoc}
          onTrashDoc={handleTrashDoc}
          onRestoreDoc={handleRestoreDoc}
          onPermanentDeleteDoc={handlePermanentDeleteDoc}
          onEmptyTrash={handleEmptyTrash}
          onImportFiles={handleImportFiles}
          onOpenMasterToc={(scopeId) => setMasterTocScopeId(scopeId)}
          onDownloadFolderZip={(scopeId) => void handleDownloadFolderZip(scopeId)}
          onCommitFolderScope={(scopeId) => {
            void handleCommitFolderScope(scopeId).catch((err) => {
              showImportToast('error', err instanceof Error ? err.message : '目录 Add & Commit 失败');
            });
          }}
          snapshots={snapshots.filter((s) => s.docId === currentDoc?.id)}
          onRestoreSnapshot={handleRestoreSnapshot}
          onDeleteSnapshot={handleDeleteSnapshot}
          onCreateManualSnapshot={handleManualSnapshot}
          onInspectSnapshot={(snap) => {
            if (!currentDoc) return;
            setHistoryViewerTarget({
              kind: 'snapshot',
              title: snap.note || '本地历史快照',
              subtitle: snap.title,
              dateLabel: new Date(snap.timestamp).toLocaleString(),
              content: snap.content,
              currentContent: currentDoc.content,
            });
          }}
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          vaultUnlocked={vaultUnlocked}
          onSwitchWorkspace={(id) => void handleSwitchWorkspace(id)}
          onOpenWorkspaceModal={(tab) => {
            setWorkspaceModalTab(tab || 'list');
            setWorkspaceModalOpen(true);
          }}
          onOpenVaultUnlock={() =>
            openVaultModalFor(
              activeWorkspace,
              activeWorkspace.vaultMeta ? (vaultUnlocked ? 'change' : 'unlock') : 'setup'
            )
          }
        />

        {/* Center Editor (Vditor core + TikZJax) */}
        <main
          id="editor-workspace"
          className="flex-1 h-full overflow-hidden flex flex-col relative bg-slate-900 theme-light:bg-white min-w-0"
        >
          <SearchReplaceBar
            isOpen={isSearchBarOpen}
            onClose={() => setIsSearchBarOpen(false)}
            scope={searchScope}
            onChangeScope={setSearchScope}
            showReplace={searchShowReplace}
            onToggleReplace={setSearchShowReplace}
            initialQuery={searchInitialQuery}
            querySeed={searchQuerySeed}
            docs={docs}
            folders={folders}
            activeDoc={currentDoc}
            getLiveActiveContent={() => {
              if (!currentDoc) return '';
              if (editorRef.current?.hasPendingEdit?.()) {
                const live = editorRef.current.getValue();
                if (typeof live === 'string') return live;
              }
              return latestDocsRef.current.find((d) => d.id === currentDoc.id)?.content ?? currentDoc.content;
            }}
            onHighlightActiveDoc={(params: {
              query: string;
              options: SearchOptions;
              activeIndex: number;
              scroll: boolean;
              fallbackLine?: number;
              fallbackSnippet?: string;
            }) => {
              editorRef.current?.highlightSearchMatches?.(params);
            }}
            onClearHighlights={() => {
              editorRef.current?.clearSearchHighlights?.();
            }}
            onJumpToMatch={({ docId, query, options, occurrenceIndex, line, snippet }) => {
              const runHighlight = () => {
                if (!editorRef.current) return;
                if (query) {
                  const found = editorRef.current.highlightSearchMatches({
                    query,
                    options,
                    activeIndex: occurrenceIndex,
                    scroll: true,
                    fallbackLine: line,
                    fallbackSnippet: snippet,
                  });
                  if (found === 0 && (line || snippet)) {
                    editorRef.current.scrollToLineOrSnippet({ line, snippet });
                  }
                } else {
                  editorRef.current.scrollToLineOrSnippet({ line, snippet });
                }
              };
              if (docId === activeDocIdRef.current) {
                runHighlight();
              } else {
                setActiveDocId(docId);
                window.setTimeout(runHighlight, 200);
                window.setTimeout(runHighlight, 480);
              }
            }}
            onApplyDocContent={(docId, nextContent, backupNote) => {
              const target = latestDocsRef.current.find((d) => d.id === docId);
              if (!target || target.content === nextContent) return;
              if (docId === activeDocIdRef.current && saveTimeoutRef.current) {
                clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
                setIsSaving(false);
              }
              if (backupNote) {
                StorageService.addSnapshot({
                  docId: target.id,
                  title: target.title,
                  content: target.content,
                  kind: 'backup',
                  note: backupNote,
                });
                setSnapshots(StorageService.getSnapshots());
              }
              cancelPendingAutoHistory(target.id, nextContent);
              const now = Date.now();
              const updated = latestDocsRef.current.map((d) =>
                d.id === docId ? { ...d, content: nextContent, updatedAt: now } : d
              );
              latestDocsRef.current = updated;
              StorageService.saveDocs(updated);
              setDocs(updated);
              if (docId === activeDocIdRef.current && editorRef.current) {
                editorRef.current.setValue(nextContent);
              }
            }}
            onApplyGlobalReplacements={(updates, summaryLabel) => {
              if (updates.length === 0) return;
              const updateMap = new Map<string, (typeof updates)[number]>();
              for (const u of updates) updateMap.set(u.docId, u);
              if (
                activeDocIdRef.current &&
                updateMap.has(activeDocIdRef.current) &&
                saveTimeoutRef.current
              ) {
                clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
                setIsSaving(false);
              }
              for (const u of updates) {
                const target = latestDocsRef.current.find((d) => d.id === u.docId);
                if (target && target.content !== u.nextContent) {
                  StorageService.addSnapshot({
                    docId: target.id,
                    title: target.title,
                    content: target.content,
                    kind: 'backup',
                    note: `全局替换前自动备份（${u.count} 处）`,
                  });
                  cancelPendingAutoHistory(target.id, u.nextContent);
                }
              }
              setSnapshots(StorageService.getSnapshots());
              const now = Date.now();
              const updated = latestDocsRef.current.map((d) => {
                const u = updateMap.get(d.id);
                return u && d.content !== u.nextContent
                  ? { ...d, content: u.nextContent, updatedAt: now }
                  : d;
              });
              latestDocsRef.current = updated;
              StorageService.saveDocs(updated);
              setDocs(updated);
              const activeUpdate = activeDocIdRef.current
                ? updateMap.get(activeDocIdRef.current)
                : undefined;
              if (activeUpdate && editorRef.current) {
                editorRef.current.setValue(activeUpdate.nextContent);
              }
              showImportToast('success', summaryLabel);
            }}
            onNotify={showImportToast}
          />
          {!docsHydrated ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-2">
              <p className="text-xs">正在从本地数据库加载文档...</p>
            </div>
          ) : currentDoc ? (
            <VditorEditor
              ref={editorRef}
              key={currentDoc.id}
              docId={currentDoc.id}
              initialValue={currentDoc.content}
              mode={settings.mode}
              settings={settings}
              theme={settings.theme}
              onChange={handleContentChange}
              onHeadingsChange={setHeadings}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 gap-3 px-6 text-center">
              <p className="text-sm font-medium text-slate-300 theme-light:text-slate-700">
                「{activeWorkspace.name}」暂无打开的文档
              </p>
              <p className="text-xs text-slate-500 max-w-sm">
                {isVaultWorkspace(activeWorkspace)
                  ? `已启用云端端到端加密（${activeWorkspace.kind === 'collab' ? '协作文档' : '个人知识库'}）：本地保持明文以便极速检索，同步到 Git 时自动使用口令派生密钥进行 AES-256-GCM 加密。`
                  : activeWorkspace.kind === 'collab'
                    ? '协作文档工作区支持绑定独立 Git 仓库与特定子目录前缀。'
                    : '您可以新建本地文档，或通过 Git 同步拉取已有仓库或指定子目录。'}
              </p>
              <div className="flex items-center gap-2 mt-1 flex-wrap justify-center">
                <button
                  onClick={() => handleCreateDoc()}
                  className="px-4 py-2 bg-sky-500 text-white rounded-xl text-xs font-semibold hover:bg-sky-600 transition-colors"
                >
                  新建文档
                </button>
                <button
                  onClick={() => setIsGitHubModalOpen(true)}
                  className="px-4 py-2 bg-slate-800 theme-light:bg-slate-100 text-slate-200 theme-light:text-slate-700 border border-slate-700 theme-light:border-slate-300 rounded-xl text-xs font-semibold hover:bg-slate-700 theme-light:hover:bg-slate-200 transition-colors"
                >
                  连接 Git 并拉取
                </button>
                {isVaultWorkspace(activeWorkspace) && !vaultUnlocked && (
                  <button
                    onClick={() =>
                      openVaultModalFor(
                        activeWorkspace,
                        activeWorkspace.vaultMeta ? 'unlock' : 'setup'
                      )
                    }
                    className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold hover:bg-emerald-500 transition-colors"
                  >
                    {activeWorkspace.vaultMeta ? '解锁云端密钥' : '初始化加密口令'}
                  </button>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Right Sidebar (Outline + Tools) */}
        <RightSidebar
          isOpen={isRightSidebarOpen}
          onClose={() => setIsRightSidebarOpen(false)}
          currentDoc={currentDoc}
          docs={docs}
          folders={folders}
          stats={stats}
          settings={settings}
          onUpdateSettings={(newSettings) =>
            setSettings((prev) => ({ ...prev, ...newSettings }))
          }
          onImportFiles={handleImportFiles}
          onImportBackup={handleImportBackup}
          onResetWorkspace={() => setIsResetModalOpen(true)}
          getRenderedHtml={getRenderedHtml}
          headings={headings}
          onScrollToHeading={handleScrollToHeading}
          isPwaInstallable={!isPwaInstalled && isPwaInstallable}
          onInstallPwa={() => void installPwa()}
          githubConnected={githubConnected}
          githubToken={githubToken}
          githubUser={githubUser}
          onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
          snapshots={snapshots.filter((s) => s.docId === currentDoc?.id)}
          onQuickSaveSnapshot={handleQuickSaveSnapshot}
          onOpenHistoryViewer={(target) => setHistoryViewerTarget(target)}
          onClearAutoSnapshots={() => {
            const removed = StorageService.clearAutoSnapshots();
            setSnapshots(StorageService.getSnapshots());
            showImportToast(
              'success',
              removed > 0
                ? `已清理 ${removed} 条自动历史（手动快照与备份已保留）`
                : '当前没有可清理的自动历史'
            );
          }}
          onOpenGuide={() => setIsWelcomeGuideOpen(true)}
        />
      </div>

      {/* Bottom Status Bar */}
      <StatusBar
        stats={stats}
        mode={settings.mode}
        isSaving={isSaving}
        onOpenShortcuts={() => setIsShortcutsModalOpen(true)}
      />

      {/* Global Modals */}
      <ShortcutsModal
        isOpen={isShortcutsModalOpen}
        onClose={() => setIsShortcutsModalOpen(false)}
      />

      <ResetConfirmModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        onConfirm={handleResetWorkspace}
      />

      <GitHubSyncModal
        isOpen={isGitHubModalOpen}
        onClose={() => setIsGitHubModalOpen(false)}
        currentDoc={currentDoc}
        docs={docs}
        folders={folders}
        token={githubToken}
        user={githubUser}
        configured={githubConfigured}
        syncPrefs={syncPrefs}
        onUpdateSyncPrefs={handleUpdateSyncPrefs}
        onCommitWorkspaceTree={(message, onProgress) =>
          handleCommitWorkspaceTree(message, false, onProgress)
        }
        onCommitSingleDoc={handleCommitSingleDoc}
        onPullWorkspaceTree={handlePullWorkspaceTree}
        onTokenChanged={refreshGitHubAuth}
        onLinkAndUpdateDoc={handleUpdateDocFields}
        onImportRemoteDoc={handleImportRemoteGitHubDoc}
        onSyncDocNow={handleSyncDocNow}
        onSyncAllLinked={handleSyncAllLinked}
        pendingDeletesVersion={pendingDeletesVersion}
        conflictQueueCount={conflictQueue.length}
        onDiscardPendingDelete={handleDiscardPendingDelete}
        activeWorkspace={activeWorkspace}
        onWorkspaceBindingChanged={refreshWorkspaces}
        vaultUnlocked={vaultUnlocked}
        onOpenVaultUnlock={() =>
          openVaultModalFor(
            activeWorkspace,
            activeWorkspace.vaultMeta ? 'unlock' : 'setup'
          )
        }
      />

      <GitHubConflictModal
        conflict={activeConflict}
        queueTotal={conflictQueue.length}
        onClose={() => setConflictQueue([])}
        onSkip={conflictQueue.length > 1 ? rotateConflict : undefined}
        onKeepLocalOverwriteRemote={handleKeepLocalOverwriteRemote}
        onAcceptRemoteKeepLocalSnapshot={handleAcceptRemoteKeepLocalSnapshot}
        onKeepBothAsCopy={handleKeepBothAsCopy}
        onApplyManualMerge={handleApplyManualMerge}
      />

      <MasterTocModal
        isOpen={masterTocScopeId !== null}
        onClose={() => setMasterTocScopeId(null)}
        initialScopeId={masterTocScopeId || 'all'}
        docs={docs}
        folders={folders}
        activeDocId={currentDoc?.id || ''}
        githubConnected={githubConnected}
        conflictQueueCount={conflictQueue.length}
        syncPrefs={syncPrefs}
        onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
        onCommitFolderScope={handleCommitFolderScope}
        onSelectDoc={(id) => setActiveDocId(id)}
        onJumpToDocHeading={handleJumpToDocHeading}
        onDownloadScopeZip={(scopeId) => void handleDownloadFolderZip(scopeId)}
      />

      <GitHistoryDiffModal
        target={historyViewerTarget}
        onClose={() => setHistoryViewerTarget(null)}
        onRestoreVersion={handleRestoreHistoryVersion}
      />

      <AgentReplaceModal
        isOpen={isAgentModalOpen}
        onClose={() => {
          setIsAgentModalOpen(false);
          setAgentPeekState(null);
          restoreMainUiShell(true);
        }}
        onPeekEditor={handlePeekEditorFromAgent}
        currentDoc={currentDoc}
        onApplyContent={handleApplyAgentContent}
      />

      {/* Compact floating return control when Agent Workbench is temporarily hidden to inspect source */}
      {!isAgentModalOpen && agentPeekState && (
        <div
          id="agent-peek-return-bar"
          className="fixed bottom-11 right-4 z-40 flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-xl bg-slate-900/95 theme-light:bg-white/95 border border-violet-500/45 shadow-2xl backdrop-blur-md text-xs max-w-[90vw]"
        >
          <span className="text-slate-300 theme-light:text-slate-700 truncate max-w-52 tabular-nums">
            {agentPeekState.label}
          </span>
          <button
            type="button"
            onClick={handleReturnToAgent}
            className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums"
          >
            返回 Agent{agentPeekState.errorCount > 0 ? ` (${agentPeekState.errorCount})` : ''}
          </button>
          <button
            type="button"
            onClick={handleDismissAgentPeek}
            aria-label="关闭返回条并还原主界面"
            title="还原主界面"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 shrink-0"
          >
            ×
          </button>
        </div>
      )}

      <MoveCopyDocModal
        isOpen={moveCopyModalState !== null}
        mode={moveCopyModalState?.mode || 'move'}
        doc={
          moveCopyModalState
            ? docs.find((d) => d.id === moveCopyModalState.docId) || null
            : null
        }
        folders={folders}
        githubConnected={githubConnected}
        onClose={() => setMoveCopyModalState(null)}
        onConfirmMove={handleConfirmMoveDoc}
        onConfirmCopy={handleConfirmCopyDoc}
      />

      <MoveCopyFolderModal
        isOpen={moveCopyFolderModalState !== null}
        mode={moveCopyFolderModalState?.mode || 'move'}
        folder={
          moveCopyFolderModalState
            ? folders.find((f) => f.id === moveCopyFolderModalState.folderId) || null
            : null
        }
        folders={folders}
        docs={docs}
        onClose={() => setMoveCopyFolderModalState(null)}
        onConfirmMove={({ folderId, targetParentId }) =>
          handleDirectMoveFolder(folderId, targetParentId)
        }
        onConfirmCopy={handleConfirmCopyFolder}
      />

      {importToast && (
        <div
          className={`fixed bottom-10 right-4 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-2xl text-xs flex items-start gap-2.5 backdrop-blur-md ${
            importToast.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-950/90 border-rose-500/40 text-rose-100'
          }`}
        >
          <span className="flex-1 leading-relaxed">{importToast.message}</span>
          <button
            onClick={() => setImportToast(null)}
            className="text-slate-400 hover:text-white shrink-0 font-bold"
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}
      <WorkspaceModal
        isOpen={workspaceModalOpen}
        initialTab={workspaceModalTab}
        activeWorkspaceId={activeWorkspace.id}
        theme={settings.theme}
        onClose={() => setWorkspaceModalOpen(false)}
        onSwitchWorkspace={(id) => void handleSwitchWorkspace(id)}
        onWorkspacesChanged={refreshWorkspaces}
        onOpenVaultModal={(ws, mode) => openVaultModalFor(ws, mode)}
        onShareWorkspace={(ws) => {
          setWorkspaceModalOpen(false);
          setShareModalState({ open: true, tab: 'workspace', workspace: ws });
        }}
      />

      <ShareModal
        isOpen={shareModalState.open}
        initialTab={shareModalState.tab}
        onClose={() => setShareModalState((prev) => ({ ...prev, open: false }))}
        workspace={shareModalState.workspace || activeWorkspace}
        currentDoc={
          shareModalState.workspace && shareModalState.workspace.id !== activeWorkspace.id
            ? null
            : currentDoc
        }
        token={githubToken}
        onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
      />

      <JoinWorkspaceModal
        payload={pendingJoinPayload}
        existingWorkspace={existingJoinWorkspace}
        onConfirm={(p) => void handleConfirmJoinWorkspace(p)}
        onCancel={() => {
          stripShareQueryParams();
          setPendingJoinPayload(null);
        }}
      />

      {publicViewPayload && (
        <PublicDocViewer
          payload={publicViewPayload}
          theme={settings.theme}
          onImportCopy={handleImportPublicDocCopy}
          onClose={() => {
            stripShareQueryParams();
            setPublicViewPayload(null);
          }}
        />
      )}

      {vaultModalState && (
        <VaultPassphraseModal
          isOpen={vaultModalState.open}
          mode={vaultModalState.mode}
          workspace={vaultModalState.targetWorkspace}
          theme={settings.theme}
          onClose={() => setVaultModalState(null)}
          onSuccess={() => {
            refreshWorkspaces();
            showImportToast(
              'success',
              vaultModalState.mode === 'unlock'
                ? '加密空间云端密钥已解锁'
                : vaultModalState.mode === 'change'
                  ? '云端加密口令已更新'
                  : '云端加密口令与密钥已初始化'
            );
          }}
        />
      )}
      <WelcomeGuidePage
        isOpen={isWelcomeGuideOpen}
        mode={settings.mode}
        theme={settings.theme}
        onboardingState={onboardingState}
        onUpdateOnboardingState={handleUpdateOnboardingState}
        onChangeMode={(nextMode) => setSettings((prev) => ({ ...prev, mode: nextMode }))}
        onToggleTheme={() =>
          setSettings((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }))
        }
        onClose={handleCloseWelcomeGuide}
        onOpenTutorialDoc={handleOpenTutorialDoc}
        onRestoreAllTutorials={handleRestoreAllTutorials}
        onRunQuickAction={handleGuideQuickAction}
      />
    </div>
  );
}
