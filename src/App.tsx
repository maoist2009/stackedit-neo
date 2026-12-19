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
  SyncConflictInfo,
} from './types';
import { StorageService } from './services/storage';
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
  clearGitHubToken,
  commitWorkspaceTreeChanges,
  copyGitHubFileAtomic,
  deriveDocTreePath,
  fetchGitHubUser,
  fetchOAuthConfiguredStatus,
  getPendingCommitDocs,
  getSavedGitHubToken,
  getSavedGitSyncPrefs,
  moveOrRenameGitHubFileAtomic,
  pullWorkspaceTreeFromGitHub,
  pushGitHubFile,
  saveGitSyncPrefs,
  syncLinkedDocWithGitHub,
  WorkspaceTreeCommitResult,
} from './services/githubSync';
import { usePWAInstall } from './hooks/usePWAInstall';
import { Header } from './components/Header';
import { LeftSidebar } from './components/LeftSidebar';
import { RightSidebar } from './components/RightSidebar';
import { VditorEditor, VditorEditorRef } from './components/VditorEditor';
import { StatusBar } from './components/StatusBar';
import { SearchModal, ShortcutsModal, ResetConfirmModal } from './components/Modals';
import { GitHubSyncModal } from './components/GitHubSyncModal';
import { GitHubConflictModal } from './components/GitHubConflictModal';
import { MasterTocModal } from './components/MasterTocModal';
import { MoveCopyDocModal, MoveCopyMode } from './components/MoveCopyDocModal';
import { AgentReplaceModal } from './components/AgentReplaceModal';

export default function App() {
  // Persistence state
  const [docs, setDocs] = useState<DocItem[]>(() => StorageService.getDocs());
  const [folders, setFolders] = useState<FolderItem[]>(() => StorageService.getFolders());
  const [activeDocId, setActiveDocId] = useState<string>(() => StorageService.getActiveDocId());
  const [settings, setSettings] = useState<EditorSettings>(() => StorageService.getSettings());
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>(() => StorageService.getSnapshots());

  // UI layout state
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState(true);
  const [isRightSidebarOpen, setIsRightSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false
  );
  const [isSaving, setIsSaving] = useState(false);
  const [headings, setHeadings] = useState<TOCHeading[]>([]);

  // Modals state
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isAgentModalOpen, setIsAgentModalOpen] = useState(false);
  const [masterTocScopeId, setMasterTocScopeId] = useState<string | null>(null);
  const [moveCopyModalState, setMoveCopyModalState] = useState<{
    mode: MoveCopyMode;
    docId: string;
  } | null>(null);

  // GitHub Auth & Sync state (Option A: token stored locally, direct api.github.com)
  const [githubToken, setGithubToken] = useState<string | null>(() => getSavedGitHubToken());
  const [githubConfigured, setGithubConfigured] = useState(false);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [githubSyncing, setGithubSyncing] = useState(false);
  const [syncPrefs, setSyncPrefs] = useState<GitSyncPreferences>(() => getSavedGitSyncPrefs());
  const [activeConflict, setActiveConflict] = useState<SyncConflictInfo | null>(null);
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
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const handleUpdateSyncPrefs = useCallback((partial: Partial<GitSyncPreferences>) => {
    const next = saveGitSyncPrefs(partial);
    latestSyncPrefsRef.current = next;
    setSyncPrefs(next);
  }, []);

  const showImportToast = useCallback((type: 'success' | 'error', message: string) => {
    setImportToast({ type, message });
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => setImportToast(null), 5000);
  }, []);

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
  }, [docs, folders, syncPrefs, githubConnected]);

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
    } catch {
      clearGitHubToken();
      setGithubToken(null);
      setGithubUser(null);
    }
  }, []);

  useEffect(() => {
    void refreshGitHubAuth();
  }, [refreshGitHubAuth]);

  // Sync activeDocId to storage
  useEffect(() => {
    if (activeDocId) {
      StorageService.saveActiveDocId(activeDocId);
    }
  }, [activeDocId]);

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

  // Keyboard shortcuts listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCmdOrCtrl = e.metaKey || e.ctrlKey;

      if (isCmdOrCtrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleQuickSaveSnapshot();
      } else if (isCmdOrCtrl && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchModalOpen((prev) => !prev);
      } else if (isCmdOrCtrl && e.key === '/') {
        e.preventDefault();
        setIsShortcutsModalOpen((prev) => !prev);
      } else if (isCmdOrCtrl && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setIsLeftSidebarOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentDoc]);

  // Auto-save content handler (with debounce)
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (!currentDoc) return;
      setIsSaving(true);

      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }

      saveTimeoutRef.current = setTimeout(() => {
        setDocs((prevDocs) => {
          const updated = prevDocs.map((d) =>
            d.id === currentDoc.id
              ? { ...d, content: newContent, updatedAt: Date.now() }
              : d
          );
          latestDocsRef.current = updated;
          StorageService.saveDocs(updated);
          return updated;
        });
        setIsSaving(false);
      }, (settings.autoSaveInterval || 0.8) * 1000);
    },
    [currentDoc?.id, settings.autoSaveInterval]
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

  // Create new document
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
  };

  // Generate or update Notebook Master TOC document
  const handleGenerateMasterTocDoc = (
    folderId: string | 'all',
    scopeTitle: string,
    markdown: string
  ) => {
    const targetFolderId = folderId !== 'all' && folderId !== 'unfiled' ? folderId : undefined;
    const docTitle = `📚 总目录 - ${scopeTitle}`;
    const existing = docs.find(
      (d) => !d.trashed && d.title === docTitle && d.folderId === targetFolderId
    );

    if (existing) {
      const updated = docs.map((d) =>
        d.id === existing.id ? { ...d, content: markdown, updatedAt: Date.now() } : d
      );
      latestDocsRef.current = updated;
      setDocs(updated);
      StorageService.saveDocs(updated);
      setActiveDocId(existing.id);
      if (currentDoc?.id === existing.id && editorRef.current) {
        editorRef.current.setValue(markdown);
      }
    } else {
      const tocDoc: DocItem = {
        id: 'doc-toc-' + Date.now(),
        title: docTitle,
        content: markdown,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        folderId: targetFolderId,
      };
      const updated = [tocDoc, ...docs];
      latestDocsRef.current = updated;
      setDocs(updated);
      StorageService.saveDocs(updated);
      setActiveDocId(tocDoc.id);
    }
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

  // Confirmed Move from MoveCopyDocModal (in-place local move + optional atomic GitHub rename/move)
  const handleConfirmMoveDoc = async (params: {
    docId: string;
    targetFolderId?: string;
    syncGitHubMove: boolean;
    newGitHubPath?: string;
  }) => {
    const targetDoc = docs.find((d) => d.id === params.docId);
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
        latestFoldersRef.current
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
    const targetDoc = docs.find((d) => d.id === params.docId);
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

  // Permanently delete doc
  const handlePermanentDeleteDoc = (id: string) => {
    const updated = docs.filter((d) => d.id !== id);
    latestDocsRef.current = updated;
    setDocs(updated);
    StorageService.saveDocs(updated);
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
        setActiveConflict({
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
        });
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
  const handleSyncDocNow = async (doc: DocItem): Promise<'synced' | 'conflict'> => {
    if (!doc.githubSync || !githubToken) return 'synced';
    setGithubSyncing(true);
    try {
      const result = await syncLinkedDocWithGitHub(githubToken, doc);
      if (result.status === 'up-to-date') {
        return 'synced';
      }
      if (result.status === 'pulled') {
        handleUpdateDocFields(doc.id, {
          content: result.content,
          githubSync: {
            ...doc.githubSync,
            lastSyncedSha: result.sha,
            lastSyncedContent: result.content,
            lastSyncedAt: Date.now(),
            htmlUrl: result.htmlUrl ?? doc.githubSync.htmlUrl,
          },
        });
        if (currentDoc?.id === doc.id && editorRef.current) {
          editorRef.current.setValue(result.content);
        }
        return 'synced';
      }
      if (result.status === 'pushed') {
        handleUpdateDocFields(doc.id, {
          githubSync: {
            ...doc.githubSync,
            lastSyncedSha: result.sha,
            lastSyncedContent: doc.content,
            lastSyncedAt: Date.now(),
            htmlUrl: result.htmlUrl ?? doc.githubSync.htmlUrl,
          },
        });
        return 'synced';
      }
      // Conflict detected -> NEVER auto-mangle; open interactive Diff & Resolution modal
      setActiveConflict({
        docId: doc.id,
        docTitle: doc.title,
        owner: doc.githubSync.owner,
        repo: doc.githubSync.repo,
        branch: doc.githubSync.branch,
        path: doc.githubSync.path,
        baseContent: doc.githubSync.lastSyncedContent,
        localContent: doc.content,
        remoteContent: result.remoteContent,
        remoteSha: result.remoteSha,
        htmlUrl: result.htmlUrl,
      });
      return 'conflict';
    } finally {
      setGithubSyncing(false);
    }
  };

  const handleSyncAllLinked = async () => {
    const linked = docs.filter((d) => !d.trashed && d.githubSync);
    let synced = 0;
    let conflicts = 0;
    const errors: string[] = [];

    for (const d of linked) {
      try {
        const res = await handleSyncDocNow(d);
        if (res === 'conflict') conflicts++;
        else synced++;
      } catch (err) {
        errors.push(`${d.title}: ${err instanceof Error ? err.message : '同步失败'}`);
      }
    }
    return { synced, conflicts, errors };
  };

  // Manual or Timed Whole-Tree Commit & Push
  const handleCommitWorkspaceTree = useCallback(
    async (message?: string, isAuto?: boolean): Promise<WorkspaceTreeCommitResult> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken) {
        throw new Error('请先连接 Git 仓库后再执行 Commit');
      }
      setGithubSyncing(true);
      try {
        const res = await commitWorkspaceTreeChanges({
          token: activeToken,
          docs: latestDocsRef.current,
          folders: latestFoldersRef.current,
          prefs: latestSyncPrefsRef.current,
          message,
        });

        if (res.committed.length > 0) {
          const committedMap = new Map(res.committed.map((c) => [c.docId, c.githubSync]));
          setDocs((prev) => {
            const updated = prev.map((d) => {
              const syncMeta = committedMap.get(d.id);
              return syncMeta ? { ...d, githubSync: syncMeta } : d;
            });
            latestDocsRef.current = updated;
            StorageService.saveDocs(updated);
            return updated;
          });
        }

        if (isAuto) {
          const nextPrefs = saveGitSyncPrefs({ lastAutoCommitAt: Date.now() });
          latestSyncPrefsRef.current = nextPrefs;
          setSyncPrefs(nextPrefs);
        }

        if (res.conflicts.length > 0) {
          const firstConflict = res.conflicts[0];
          setActiveConflict({
            docId: firstConflict.doc.id,
            docTitle: firstConflict.doc.title,
            owner: firstConflict.owner,
            repo: firstConflict.repo,
            branch: firstConflict.branch,
            path: firstConflict.path,
            baseContent: firstConflict.doc.githubSync?.lastSyncedContent || '',
            localContent: firstConflict.doc.content,
            remoteContent: firstConflict.remoteContent,
            remoteSha: firstConflict.remoteSha,
            htmlUrl: firstConflict.htmlUrl,
          });
          showImportToast(
            'error',
            `已提交 ${res.committed.length} 篇，但有 ${res.conflicts.length} 篇文档存在远程冲突需要手动确认`
          );
        } else if (res.committed.length > 0) {
          showImportToast(
            'success',
            `${isAuto ? '定时自动 ' : ''}Commit 成功：已推送 ${res.committed.length} 篇文档`
          );
        }

        return res;
      } finally {
        setGithubSyncing(false);
      }
    },
    [showImportToast]
  );

  // Pull full remote Markdown tree into matching local workspace folder tree
  const handlePullWorkspaceTree = useCallback(
    async (
      owner: string,
      repo: string,
      branch: string
    ): Promise<{ updated: number; imported: number; conflicts: number; upToDate: number }> => {
      const activeToken = githubTokenRef.current;
      if (!activeToken) {
        throw new Error('请先连接 Git 仓库后再拉取目录树');
      }
      setGithubSyncing(true);
      try {
        const res = await pullWorkspaceTreeFromGitHub({
          token: activeToken,
          owner,
          repo,
          branch,
          docs: latestDocsRef.current,
        });

        const nextFolders = [...latestFoldersRef.current];
        let foldersAdded = false;

        const resolveFolderPath = (path: string): string | undefined => {
          const dirSegments = path.split('/').slice(0, -1).filter(Boolean);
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

        const updatedById = new Map(res.updatedDocs.map((u) => [u.docId, u]));
        const newDocsToAdd: DocItem[] = res.importedDocs.map((imp) => ({
          id:
            'doc-gh-' +
            Date.now().toString(36) +
            '-' +
            Math.random().toString(36).substring(2, 7),
          title: imp.title,
          content: imp.content,
          folderId: resolveFolderPath(imp.path),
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
          },
        }));

        if (foldersAdded) {
          latestFoldersRef.current = nextFolders;
          setFolders(nextFolders);
          StorageService.saveFolders(nextFolders);
        }

        if (updatedById.size > 0 || newDocsToAdd.length > 0) {
          setDocs((prev) => {
            const mapped = prev.map((d) => {
              const upd = updatedById.get(d.id);
              if (!upd) return d;
              return {
                ...d,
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
          if (currentDoc?.id && updatedById.has(currentDoc.id) && editorRef.current) {
            editorRef.current.setValue(updatedById.get(currentDoc.id)!.content);
          }
        }

        if (res.conflicts.length > 0) {
          const first = res.conflicts[0];
          setActiveConflict({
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
          });
          showImportToast(
            'error',
            `拉取目录树完成（导入 ${newDocsToAdd.length}，更新 ${updatedById.size}），发现 ${res.conflicts.length} 个冲突待处理`
          );
        } else {
          showImportToast(
            'success',
            `远程目录树已同步：导入 ${newDocsToAdd.length} 篇，更新 ${updatedById.size} 篇`
          );
        }

        return {
          updated: updatedById.size,
          imported: newDocsToAdd.length,
          conflicts: res.conflicts.length,
          upToDate: res.upToDateCount,
        };
      } finally {
        setGithubSyncing(false);
      }
    },
    [currentDoc?.id, showImportToast]
  );

  // Optional timed interval auto-commit worker (manual Commit remains default)
  useEffect(() => {
    if (!githubToken || syncPrefs.commitMode !== 'interval' || !syncPrefs.defaultRepoFull) {
      return;
    }
    const intervalMs = Math.max(1, syncPrefs.autoCommitMinutes || 5) * 60 * 1000;
    const timer = window.setInterval(() => {
      if (githubSyncingRef.current) return;
      const pending = getPendingCommitDocs(
        latestDocsRef.current,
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
    handleCommitWorkspaceTree,
    showImportToast,
  ]);

  // Conflict resolution handlers (all auto-snapshot before overwriting!)
  const handleKeepLocalOverwriteRemote = async () => {
    if (!activeConflict) return;
    // Save remote version as safety snapshot first
    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.remoteContent,
      note: 'GitHub 冲突备份（被覆盖的远程版本）',
    });
    setSnapshots(StorageService.getSnapshots());

    const res = await pushGitHubFile({
      token: githubToken || '',
      owner: activeConflict.owner,
      repo: activeConflict.repo,
      branch: activeConflict.branch,
      path: activeConflict.path,
      content: activeConflict.localContent,
      sha: activeConflict.remoteSha,
      message: `Resolve conflict (keep local) for ${activeConflict.path}`,
    });
    if (res.status === 'conflict') {
      throw new Error('远程仓库在刚才又被更新，请重新拉取后再试');
    }
    const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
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
      },
    });
  };

  const handleAcceptRemoteKeepLocalSnapshot = async () => {
    if (!activeConflict) return;
    // Save local unsynced changes as safety snapshot first
    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.localContent,
      note: 'GitHub 冲突备份（本地未推送版本）',
    });
    setSnapshots(StorageService.getSnapshots());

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
      },
    });
    if (currentDoc?.id === activeConflict.docId && editorRef.current) {
      editorRef.current.setValue(activeConflict.remoteContent);
    }
  };

  const handleKeepBothAsCopy = async () => {
    if (!activeConflict) return;
    const copyDoc: DocItem = {
      id: 'doc-conflict-' + Date.now(),
      title: `${activeConflict.docTitle} (本地冲突副本)`,
      content: activeConflict.localContent,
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
                },
              }
            : d
        ),
      ];
      StorageService.saveDocs(updated);
      return updated;
    });
    if (currentDoc?.id === activeConflict.docId && editorRef.current) {
      editorRef.current.setValue(activeConflict.remoteContent);
    }
  };

  const handleApplyManualMerge = async (mergedContent: string) => {
    if (!activeConflict) return;
    StorageService.addSnapshot({
      docId: activeConflict.docId,
      title: activeConflict.docTitle,
      content: activeConflict.localContent,
      note: '手动合并前的本地快照',
    });
    setSnapshots(StorageService.getSnapshots());

    const res = await pushGitHubFile({
      token: githubToken || '',
      owner: activeConflict.owner,
      repo: activeConflict.repo,
      branch: activeConflict.branch,
      path: activeConflict.path,
      content: mergedContent,
      sha: activeConflict.remoteSha,
      message: `Manual merge for ${activeConflict.path} via StackEdit MD Editor`,
    });
    if (res.status === 'conflict') {
      throw new Error('远程仓库在合并期间发生变化，请刷新冲突对比');
    }
    const existingMeta = latestDocsRef.current.find((d) => d.id === activeConflict.docId)?.githubSync;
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
      },
    });
    if (currentDoc?.id === activeConflict.docId && editorRef.current) {
      editorRef.current.setValue(mergedContent);
    }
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
    StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      note: '手动保存的版本快照',
    });
    setSnapshots(StorageService.getSnapshots());
  };

  const handleManualSnapshot = (note: string) => {
    if (!currentDoc) return;
    StorageService.addSnapshot({
      docId: currentDoc.id,
      title: currentDoc.title,
      content: currentDoc.content,
      note,
    });
    setSnapshots(StorageService.getSnapshots());
  };

  const handleRestoreSnapshot = (snapshot: SnapshotItem) => {
    if (!currentDoc) return;
    if (editorRef.current) {
      editorRef.current.setValue(snapshot.content);
    }
    const updated = docs.map((d) =>
      d.id === currentDoc.id
        ? { ...d, content: snapshot.content, updatedAt: Date.now() }
        : d
    );
    setDocs(updated);
    StorageService.saveDocs(updated);
  };

  const handleDeleteSnapshot = (id: string) => {
    StorageService.deleteSnapshot(id);
    setSnapshots(StorageService.getSnapshots());
  };

  // Reset workspace
  const handleResetWorkspace = () => {
    StorageService.resetAllData();
    setDocs(StorageService.getDocs());
    setFolders(StorageService.getFolders());
    setSettings(StorageService.getSettings());
    setSnapshots([]);
    setActiveDocId('doc-welcome');
  };

  const handleScrollToHeading = (heading: TOCHeading) => {
    if (editorRef.current) {
      editorRef.current.scrollToHeading(heading);
    }
  };

  const handleJumpToDocHeading = (docId: string, heading: TOCHeading) => {
    if (docId === currentDoc?.id) {
      editorRef.current?.scrollToHeading(heading);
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

  return (
    <div
      id="stackedit-app"
      className="h-screen w-screen flex flex-col overflow-hidden bg-slate-900 theme-light:bg-white text-slate-100 theme-light:text-slate-900 font-sans"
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
        onQuickSaveSnapshot={handleQuickSaveSnapshot}
        onOpenSearch={() => setIsSearchModalOpen(true)}
        onOpenAgentReplace={() => setIsAgentModalOpen(true)}
        onQuickExport={() => currentDoc && exportAsMarkdown(currentDoc)}
        isPwaInstallable={!isPwaInstalled && isPwaInstallable}
        onInstallPwa={() => void installPwa()}
        githubConnected={githubConnected}
        githubSyncing={githubSyncing}
        pendingCommitCount={pendingCommitDocs.length}
        commitMode={syncPrefs.commitMode}
        onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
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
            const updated = docs.map((d) => (d.id === id ? { ...d, title } : d));
            latestDocsRef.current = updated;
            setDocs(updated);
            StorageService.saveDocs(updated);
          }}
          onRequestMoveDoc={(docId) => setMoveCopyModalState({ mode: 'move', docId })}
          onRequestCopyDoc={(docId) => setMoveCopyModalState({ mode: 'copy', docId })}
          onDirectMoveDoc={handleDirectMoveDoc}
          onToggleStarDoc={handleToggleStarDoc}
          onTrashDoc={handleTrashDoc}
          onRestoreDoc={handleRestoreDoc}
          onPermanentDeleteDoc={handlePermanentDeleteDoc}
          onImportFiles={handleImportFiles}
          onOpenMasterToc={(scopeId) => setMasterTocScopeId(scopeId)}
          onDownloadFolderZip={(scopeId) => void handleDownloadFolderZip(scopeId)}
          snapshots={snapshots.filter((s) => s.docId === currentDoc?.id)}
          onRestoreSnapshot={handleRestoreSnapshot}
          onDeleteSnapshot={handleDeleteSnapshot}
          onCreateManualSnapshot={handleManualSnapshot}
        />

        {/* Center Editor (Vditor core + TikZJax) */}
        <main
          id="editor-workspace"
          className="flex-1 h-full overflow-hidden flex flex-col relative bg-slate-900 theme-light:bg-white min-w-0"
        >
          {currentDoc ? (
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
            <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-3">
              <p className="text-sm">暂无打开的文档</p>
              <button
                onClick={() => handleCreateDoc()}
                className="px-4 py-2 bg-sky-500 text-white rounded-xl text-xs font-semibold hover:bg-sky-600 transition-colors"
              >
                新建文档
              </button>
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
          githubUser={githubUser}
          onOpenGitHubSync={() => setIsGitHubModalOpen(true)}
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
      <SearchModal
        isOpen={isSearchModalOpen}
        onClose={() => setIsSearchModalOpen(false)}
        docs={docs}
        onSelectDoc={(id) => setActiveDocId(id)}
      />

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
        onCommitWorkspaceTree={(message) => handleCommitWorkspaceTree(message, false)}
        onPullWorkspaceTree={handlePullWorkspaceTree}
        onTokenChanged={refreshGitHubAuth}
        onLinkAndUpdateDoc={handleUpdateDocFields}
        onImportRemoteDoc={handleImportRemoteGitHubDoc}
        onSyncDocNow={async (d) => {
          await handleSyncDocNow(d);
        }}
        onSyncAllLinked={handleSyncAllLinked}
      />

      <GitHubConflictModal
        conflict={activeConflict}
        onClose={() => setActiveConflict(null)}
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
        onSelectDoc={(id) => setActiveDocId(id)}
        onJumpToDocHeading={handleJumpToDocHeading}
        onGenerateMasterTocDoc={handleGenerateMasterTocDoc}
        onDownloadScopeZip={(scopeId) => void handleDownloadFolderZip(scopeId)}
      />

      <AgentReplaceModal
        isOpen={isAgentModalOpen}
        onClose={() => setIsAgentModalOpen(false)}
        currentDoc={currentDoc}
        onApplyContent={handleApplyAgentContent}
      />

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
    </div>
  );
}
