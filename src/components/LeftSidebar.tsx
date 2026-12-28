import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FilePlus,
  FolderPlus,
  Search,
  Star,
  Trash2,
  History,
  FileText,
  Folder,
  FolderOpen,
  MoreHorizontal,
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  Upload,
  Copy,
  Edit2,
  RotateCcw,
  X,
  BookOpen,
  FolderInput,
  Github,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  GitCommitHorizontal,
  GitCompare,
  FolderGit2,
  ShieldCheck,
  Lock,
  Unlock,
  Plus,
  Settings2,
  Check,
} from 'lucide-react';
import { DocItem, FolderItem, SnapshotItem, WorkspaceMeta } from '../types';
import { searchIndex } from '../services/searchIndex';
import { getWorkspaceStorageKey } from '../services/workspace';

const STARRED_EXPANDED_KEY = getWorkspaceStorageKey('stackedit_starred_expanded_v1');
const OPEN_FOLDERS_KEY = getWorkspaceStorageKey('stackedit_open_folders_v1');

interface LeftSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  docs: DocItem[];
  folders: FolderItem[];
  activeDocId: string;
  onSelectDoc: (id: string) => void;
  onCreateDoc: (folderId?: string) => void;
  onCreateFolder: (name: string, parentId?: string) => void;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onRenameDoc: (id: string, newTitle: string) => void;
  onRequestMoveDoc: (docId: string) => void;
  onRequestCopyDoc: (docId: string) => void;
  onRequestMoveFolder?: (folderId: string) => void;
  onRequestCopyFolder?: (folderId: string) => void;
  onDirectMoveDoc: (docId: string, targetFolderId?: string) => void;
  onDirectMoveFolder?: (folderId: string, targetParentId?: string) => void;
  pendingRenameDocId?: string | null;
  onClearPendingRenameDoc?: () => void;
  onToggleStarDoc: (id: string) => void;
  onTrashDoc: (id: string) => void;
  onRestoreDoc: (id: string) => void;
  onPermanentDeleteDoc: (id: string) => void;
  onEmptyTrash?: () => void;
  onImportFiles: (files: FileList) => void;
  onOpenMasterToc: (scopeId: string) => void;
  onDownloadFolderZip: (scopeId: string) => void;
  onCommitFolderScope?: (scopeId: string) => void;
  snapshots: SnapshotItem[];
  onRestoreSnapshot: (snapshot: SnapshotItem) => void;
  onDeleteSnapshot: (id: string) => void;
  onCreateManualSnapshot: (note: string) => void;
  onInspectSnapshot?: (snapshot: SnapshotItem) => void;
  workspaces?: WorkspaceMeta[];
  activeWorkspace?: WorkspaceMeta;
  vaultUnlocked?: boolean;
  onSwitchWorkspace?: (workspaceId: string) => void;
  onOpenWorkspaceModal?: (tab?: 'list' | 'create') => void;
  onOpenVaultUnlock?: () => void;
}

type LeftView = 'files' | 'snapshots' | 'trash';

type ContextMenuState =
  | { type: 'folder'; folderId: string; x: number; y: number }
  | { type: 'root'; x: number; y: number }
  | { type: 'doc'; docId: string; x: number; y: number }
  | null;

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  isOpen,
  onClose,
  docs,
  folders,
  activeDocId,
  onSelectDoc,
  onCreateDoc,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onRenameDoc,
  onRequestMoveDoc,
  onRequestCopyDoc,
  onRequestMoveFolder,
  onRequestCopyFolder,
  onDirectMoveDoc,
  onDirectMoveFolder,
  pendingRenameDocId,
  onClearPendingRenameDoc,
  onToggleStarDoc,
  onTrashDoc,
  onRestoreDoc,
  onPermanentDeleteDoc,
  onEmptyTrash,
  onImportFiles,
  onOpenMasterToc,
  onDownloadFolderZip,
  onCommitFolderScope,
  snapshots,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onCreateManualSnapshot,
  onInspectSnapshot,
  workspaces = [],
  activeWorkspace,
  vaultUnlocked = false,
  onSwitchWorkspace,
  onOpenWorkspaceModal,
  onOpenVaultUnlock,
}) => {
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const wsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wsMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [wsMenuOpen]);
  const [activeView, setActiveView] = useState<LeftView>('files');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [starredExpanded, setStarredExpanded] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(STARRED_EXPANDED_KEY);
      if (raw === '0' || raw === 'false') return false;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(OPEN_FOLDERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, boolean>;
        }
      }
    } catch {
      // ignore storage errors
    }
    return {
      'folder-guides': true,
      'folder-tech': true,
    };
  });
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingSubfolderParentId, setCreatingSubfolderParentId] = useState<string | null>(null);
  const [newSubfolderName, setNewSubfolderName] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [newSnapshotNote, setNewSnapshotNote] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const filesScrollRef = useRef<HTMLDivElement>(null);
  const snapshotsScrollRef = useRef<HTMLDivElement>(null);
  const trashScrollRef = useRef<HTMLDivElement>(null);
  const scrollTopByViewRef = useRef<Record<LeftView, number>>({
    files: 0,
    snapshots: 0,
    trash: 0,
  });
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const knownFolderIdsRef = useRef<Set<string>>(new Set(folders.map((f) => f.id)));
  const prevActiveDocIdRef = useRef<string>(activeDocId);

  // Close transient menus on collapse and restore saved scroll position on reopen / tab switch
  useEffect(() => {
    if (!isOpen) {
      setContextMenu(null);
      setWsMenuOpen(false);
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const el =
      activeView === 'files'
        ? filesScrollRef.current
        : activeView === 'snapshots'
          ? snapshotsScrollRef.current
          : trashScrollRef.current;
    if (!el) return;
    const saved = scrollTopByViewRef.current[activeView];
    el.scrollTop = saved;
    const raf = requestAnimationFrame(() => {
      if (el.scrollTop !== saved) {
        el.scrollTop = saved;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, activeView]);

  const activeDocs = useMemo(() => docs.filter((d) => !d.trashed), [docs]);
  const trashedDocs = useMemo(() => docs.filter((d) => d.trashed), [docs]);
  const trashedPendingRemoteDeleteCount = useMemo(
    () => trashedDocs.filter((d) => Boolean(d.githubSync)).length,
    [trashedDocs]
  );
  const starredDocs = useMemo(() => activeDocs.filter((d) => d.starred), [activeDocs]);

  const folderById = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const { rootFolders, childrenByParentId } = useMemo(() => {
    const roots: FolderItem[] = [];
    const childMap = new Map<string, FolderItem[]>();

    const wouldCycle = (folderId: string, parentId: string): boolean => {
      const seen = new Set<string>([folderId]);
      let curr: string | undefined = parentId;
      while (curr) {
        if (seen.has(curr)) return true;
        seen.add(curr);
        curr = folderById.get(curr)?.parentId;
      }
      return false;
    };

    for (const f of folders) {
      const validParent =
        f.parentId &&
        f.parentId !== f.id &&
        folderById.has(f.parentId) &&
        !wouldCycle(f.id, f.parentId)
          ? f.parentId
          : undefined;

      if (!validParent) {
        roots.push(f);
      } else {
        const list = childMap.get(validParent) || [];
        list.push(f);
        childMap.set(validParent, list);
      }
    }

    return { rootFolders: roots, childrenByParentId: childMap };
  }, [folders, folderById]);

  const subtreeDocCounts = useMemo(() => {
    const directCounts = new Map<string, number>();
    for (const d of activeDocs) {
      if (d.folderId && folderById.has(d.folderId)) {
        directCounts.set(d.folderId, (directCounts.get(d.folderId) || 0) + 1);
      }
    }
    const memo = new Map<string, number>();
    const countSubtree = (folderId: string, visiting: Set<string>): number => {
      if (memo.has(folderId)) return memo.get(folderId)!;
      if (visiting.has(folderId)) return 0;
      visiting.add(folderId);
      let total = directCounts.get(folderId) || 0;
      for (const child of childrenByParentId.get(folderId) || []) {
        total += countSubtree(child.id, visiting);
      }
      memo.set(folderId, total);
      return total;
    };
    for (const f of folders) {
      countSubtree(f.id, new Set());
    }
    return memo;
  }, [activeDocs, folders, folderById, childrenByParentId]);

  const hasAnyExpanded = useMemo(
    () =>
      folders.some((f) => Boolean(openFolders[f.id])) ||
      (starredDocs.length > 0 && starredExpanded),
    [folders, openFolders, starredDocs.length, starredExpanded]
  );

  // Auto-expand newly imported/created folders & ancestor folders when activeDocId switches
  useEffect(() => {
    const newlyAddedIds: string[] = [];
    for (const f of folders) {
      if (!knownFolderIdsRef.current.has(f.id)) {
        newlyAddedIds.push(f.id);
      }
    }
    knownFolderIdsRef.current = new Set(folders.map((f) => f.id));

    const ancestorIdsToExpand: string[] = [];
    if (activeDocId !== prevActiveDocIdRef.current || newlyAddedIds.length > 0) {
      prevActiveDocIdRef.current = activeDocId;
      const activeDoc = activeDocs.find((d) => d.id === activeDocId);
      let currFolderId = activeDoc?.folderId;
      const seen = new Set<string>();
      while (currFolderId && !seen.has(currFolderId)) {
        seen.add(currFolderId);
        ancestorIdsToExpand.push(currFolderId);
        currFolderId = folderById.get(currFolderId)?.parentId;
      }
    }

    if (newlyAddedIds.length > 0 || ancestorIdsToExpand.length > 0) {
      setOpenFolders((prev) => {
        const next = { ...prev };
        for (const id of newlyAddedIds) next[id] = true;
        for (const id of ancestorIdsToExpand) next[id] = true;
        return next;
      });
    }
  }, [folders, activeDocId, activeDocs, folderById]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify(openFolders));
    } catch {
      // ignore storage errors
    }
  }, [openFolders]);

  useEffect(() => {
    try {
      localStorage.setItem(STARRED_EXPANDED_KEY, starredExpanded ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [starredExpanded]);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  useEffect(() => {
    if (!searchQuery) {
      setDebouncedSearchQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearchQuery(searchQuery), 120);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const filteredDocs = useMemo(() => {
    const trimmed = debouncedSearchQuery.trim();
    if (!trimmed) return activeDocs;
    return searchIndex.filterDocsByPlainQuery(activeDocs, trimmed);
  }, [activeDocs, debouncedSearchQuery]);

  const unfiledDocs = useMemo(
    () => activeDocs.filter((d) => !d.folderId || !folderById.has(d.folderId)),
    [activeDocs, folderById]
  );

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      setContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const openClampedContextMenu = (next: ContextMenuState) => {
    if (!next) {
      setContextMenu(null);
      return;
    }
    const maxX = typeof window !== 'undefined' ? window.innerWidth - 210 : next.x;
    const maxY = typeof window !== 'undefined' ? window.innerHeight - 280 : next.y;
    setContextMenu({
      ...next,
      x: Math.max(8, Math.min(next.x, maxX)),
      y: Math.max(8, Math.min(next.y, maxY)),
    });
  };

  const startLongPress = (
    e: React.PointerEvent,
    buildMenu: (x: number, y: number) => ContextMenuState
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, form, label')) return;

    clearLongPress();
    suppressNextClickRef.current = false;
    const x = e.clientX;
    const y = e.clientY;
    longPressStartRef.current = { x, y };
    longPressTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = true;
      openClampedContextMenu(buildMenu(x, y));
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 2000);
    }, 420);
  };

  const checkLongPressMove = (e: React.PointerEvent) => {
    if (!longPressStartRef.current) return;
    const dx = Math.abs(e.clientX - longPressStartRef.current.x);
    const dy = Math.abs(e.clientY - longPressStartRef.current.y);
    if (dx > 8 || dy > 8) clearLongPress();
  };

  const toggleFolder = (folderId: string, e?: React.MouseEvent) => {
    if (suppressNextClickRef.current) {
      e?.stopPropagation();
      suppressNextClickRef.current = false;
      return;
    }
    setOpenFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  };

  const handleToggleAllFolders = () => {
    const nextState = !hasAnyExpanded;
    const next: Record<string, boolean> = {};
    for (const f of folders) {
      next[f.id] = nextState;
    }
    setOpenFolders(next);
    if (starredDocs.length > 0) {
      setStarredExpanded(nextState);
    }
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newFolderName.trim()) {
      onCreateFolder(newFolderName.trim());
      setNewFolderName('');
      setIsCreatingFolder(false);
    }
  };

  const handleCreateSubfolderSubmit = (e: React.FormEvent, parentId: string) => {
    e.preventDefault();
    if (newSubfolderName.trim()) {
      onCreateFolder(newSubfolderName.trim(), parentId);
      setNewSubfolderName('');
      setCreatingSubfolderParentId(null);
      setOpenFolders((prev) => ({ ...prev, [parentId]: true }));
    }
  };

  const handleFolderRenameSubmit = (e: React.FormEvent, folderId: string) => {
    e.preventDefault();
    if (editingFolderName.trim()) {
      onRenameFolder(folderId, editingFolderName.trim());
    }
    setEditingFolderId(null);
  };

  const handleCreateSnapshotSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateManualSnapshot(newSnapshotNote.trim() || '手动保存的版本快照');
    setNewSnapshotNote('');
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onImportFiles(e.target.files);
      e.target.value = '';
    }
  };

  // Auto-enter inline rename mode when a new document is created
  useEffect(() => {
    if (!pendingRenameDocId || !isOpen) return;
    const targetDoc = docs.find((d) => d.id === pendingRenameDocId && !d.trashed);
    if (!targetDoc) return;
    setActiveView('files');
    setIsSearchOpen(false);
    setSearchQuery('');
    setDebouncedSearchQuery('');
    if (targetDoc.folderId) {
      const toExpand: string[] = [];
      const seen = new Set<string>();
      let curr: string | undefined = targetDoc.folderId;
      while (curr && !seen.has(curr)) {
        seen.add(curr);
        toExpand.push(curr);
        curr = folderById.get(curr)?.parentId;
      }
      if (toExpand.length > 0) {
        setOpenFolders((prev) => {
          const next = { ...prev };
          for (const fid of toExpand) next[fid] = true;
          return next;
        });
      }
    }
    setEditingDocId(pendingRenameDocId);
    onClearPendingRenameDoc?.();
  }, [pendingRenameDocId, isOpen, docs, folderById, onClearPendingRenameDoc]);

  const isDescendantFolder = (candidateId: string | undefined, ancestorId: string): boolean => {
    if (!candidateId) return false;
    const visited = new Set<string>();
    let curr: string | undefined = candidateId;
    while (curr && !visited.has(curr)) {
      if (curr === ancestorId) return true;
      visited.add(curr);
      curr = folderById.get(curr)?.parentId;
    }
    return false;
  };

  const handleDragStartDoc = (e: React.DragEvent, docId: string) => {
    clearLongPress();
    e.stopPropagation();
    setDraggingFolderId(null);
    e.dataTransfer.setData('text/stackedit-doc-id', docId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragStartFolder = (e: React.DragEvent, folderId: string) => {
    clearLongPress();
    e.stopPropagation();
    setDraggingFolderId(folderId);
    e.dataTransfer.setData('text/stackedit-folder-id', folderId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEndAny = () => {
    setDraggingFolderId(null);
    setDragOverTarget(null);
  };

  const handleDropToFolder = (e: React.DragEvent, targetFolderId?: string) => {
    e.preventDefault();
    e.stopPropagation();
    const droppedFolderId =
      e.dataTransfer.getData('text/stackedit-folder-id') || draggingFolderId;
    setDragOverTarget(null);
    setDraggingFolderId(null);

    const docId = e.dataTransfer.getData('text/stackedit-doc-id');
    if (docId) {
      onDirectMoveDoc(docId, targetFolderId);
      if (targetFolderId) {
        setOpenFolders((prev) => ({ ...prev, [targetFolderId]: true }));
      }
      return;
    }

    if (droppedFolderId && onDirectMoveFolder) {
      if (droppedFolderId === targetFolderId) return;
      if (isDescendantFolder(targetFolderId, droppedFolderId)) return;
      onDirectMoveFolder(droppedFolderId, targetFolderId);
      if (targetFolderId) {
        setOpenFolders((prev) => ({ ...prev, [targetFolderId]: true }));
      }
    }
  };

  const renderFolderBranch = (
    folder: FolderItem,
    depth: number,
    visited: Set<string>
  ): React.ReactNode => {
    if (visited.has(folder.id) || depth > 24) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(folder.id);

    const childFolders = childrenByParentId.get(folder.id) || [];
    const folderDocs = activeDocs.filter((d) => d.folderId === folder.id);
    const totalCount = subtreeDocCounts.get(folder.id) ?? folderDocs.length;
    const isExpanded = Boolean(openFolders[folder.id]);
    const isDragOver = dragOverTarget === folder.id;
    const indentPx = 8 + depth * 14;

    const isDraggingThisFolder = draggingFolderId === folder.id;
    const isInvalidFolderDrop =
      Boolean(draggingFolderId) &&
      (draggingFolderId === folder.id || isDescendantFolder(folder.id, draggingFolderId!));

    return (
      <div
        key={folder.id}
        onDragOver={(e) => {
          e.stopPropagation();
          if (isInvalidFolderDrop) {
            if (dragOverTarget === folder.id) setDragOverTarget(null);
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDragOverTarget(folder.id);
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            if (dragOverTarget === folder.id) setDragOverTarget(null);
          }
        }}
        onDrop={(e) => handleDropToFolder(e, folder.id)}
      >
        <div
          draggable={editingFolderId !== folder.id}
          onDragStart={(e) => handleDragStartFolder(e, folder.id)}
          onDragEnd={handleDragEndAny}
          onClick={(e) => toggleFolder(folder.id, e)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openClampedContextMenu({
              type: 'folder',
              folderId: folder.id,
              x: e.clientX,
              y: e.clientY,
            });
          }}
          onPointerDown={(e) =>
            startLongPress(e, (x, y) => ({
              type: 'folder',
              folderId: folder.id,
              x,
              y,
            }))
          }
          onPointerMove={checkLongPressMove}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          style={{ paddingLeft: `${indentPx}px`, WebkitTouchCallout: 'none' }}
          className={`group flex items-center justify-between pr-2 h-8 cursor-pointer text-[13px] transition-colors ${
            isDraggingThisFolder ? 'opacity-45' : ''
          } ${
            isDragOver && !isInvalidFolderDrop
              ? 'bg-sky-500/15 text-sky-400 theme-light:text-sky-700 ring-1 ring-inset ring-sky-400/60'
              : 'text-slate-300 theme-light:text-slate-700 hover:bg-slate-800/60 theme-light:hover:bg-slate-100'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-slate-500">
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </span>
            {isExpanded ? (
              <FolderOpen className="w-4 h-4 text-slate-400 theme-light:text-slate-500 shrink-0" />
            ) : (
              <Folder className="w-4 h-4 text-slate-500 theme-light:text-slate-400 shrink-0" />
            )}
            {editingFolderId === folder.id ? (
              <form
                onSubmit={(e) => handleFolderRenameSubmit(e, folder.id)}
                onClick={(e) => e.stopPropagation()}
                className="flex-1 min-w-0"
              >
                <input
                  type="text"
                  value={editingFolderName}
                  onChange={(e) => setEditingFolderName(e.target.value)}
                  onBlur={(e) => handleFolderRenameSubmit(e, folder.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingFolderId(null);
                  }}
                  autoFocus
                  className="w-full px-1.5 py-0.5 bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 border border-sky-500 rounded text-xs focus:outline-none"
                />
              </form>
            ) : (
              <span className="truncate font-medium">{folder.name}</span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 ml-1">
            <span className="text-[11px] tabular-nums text-slate-500 group-hover:hidden">
              {totalCount}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCreateDoc(folder.id);
                setOpenFolders((prev) => ({ ...prev, [folder.id]: true }));
              }}
              title="新建文档"
              className="hidden group-hover:flex p-1 rounded text-slate-400 hover:text-sky-400 theme-light:hover:text-sky-600 hover:bg-slate-700/50 theme-light:hover:bg-slate-200"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                openClampedContextMenu({
                  type: 'folder',
                  folderId: folder.id,
                  x: rect.right - 168,
                  y: rect.bottom + 4,
                });
              }}
              title="更多操作"
              className="hidden group-hover:flex p-1 rounded text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-700/50 theme-light:hover:bg-slate-200"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {creatingSubfolderParentId === folder.id && (
          <form
            onSubmit={(e) => handleCreateSubfolderSubmit(e, folder.id)}
            onClick={(e) => e.stopPropagation()}
            style={{ paddingLeft: `${indentPx + 18}px` }}
            className="pr-2 py-1 flex items-center gap-1"
          >
            <input
              type="text"
              placeholder="子目录名称"
              value={newSubfolderName}
              onChange={(e) => setNewSubfolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setCreatingSubfolderParentId(null);
              }}
              autoFocus
              className="flex-1 min-w-0 px-2 py-1 text-xs bg-slate-950 theme-light:bg-white border border-sky-500 rounded text-slate-100 theme-light:text-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              className="px-2 py-1 bg-sky-500 hover:bg-sky-600 text-white rounded text-[11px] font-medium whitespace-nowrap shrink-0"
            >
              创建
            </button>
            <button
              type="button"
              onClick={() => setCreatingSubfolderParentId(null)}
              className="p-1 text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        {isExpanded && (
          <div>
            {childFolders.map((child) => renderFolderBranch(child, depth + 1, nextVisited))}

            {folderDocs.map((doc) => (
              <DocRow
                key={doc.id}
                doc={doc}
                indentPx={indentPx + 18}
                isActive={doc.id === activeDocId}
                isEditing={editingDocId === doc.id}
                onCancelEdit={() => setEditingDocId(null)}
                onSelect={(e) => {
                  if (suppressNextClickRef.current) {
                    e.stopPropagation();
                    suppressNextClickRef.current = false;
                    return;
                  }
                  onSelectDoc(doc.id);
                }}
                onRename={(title) => {
                  onRenameDoc(doc.id, title);
                  setEditingDocId(null);
                }}
                onOpenMenu={(x, y) =>
                  openClampedContextMenu({ type: 'doc', docId: doc.id, x, y })
                }
                onPointerDown={(e) =>
                  startLongPress(e, (x, y) => ({ type: 'doc', docId: doc.id, x, y }))
                }
                onPointerMove={checkLongPressMove}
                onPointerUp={clearLongPress}
                onDragStart={(e) => handleDragStartDoc(e, doc.id)}
              />
            ))}

            {childFolders.length === 0 && folderDocs.length === 0 && (
              <div
                style={{ paddingLeft: `${indentPx + 24}px` }}
                className="h-7 flex items-center text-[11px] text-slate-500"
              >
                空目录
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const contextDoc =
    isOpen && contextMenu?.type === 'doc' ? docs.find((d) => d.id === contextMenu.docId) || null : null;
  const contextFolder =
    isOpen && contextMenu?.type === 'folder'
      ? folders.find((f) => f.id === contextMenu.folderId) || null
      : null;

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="absolute inset-0 bg-black/40 z-20 md:hidden backdrop-blur-[1px]"
          onClick={onClose}
        />
      )}

      <aside
        id="left-sidebar"
        aria-hidden={!isOpen}
        className={`${
          isOpen ? 'flex' : 'hidden'
        } absolute md:relative inset-y-0 left-0 z-20 w-72 md:w-64 bg-slate-950 theme-light:bg-slate-50 border-r border-slate-800/90 theme-light:border-slate-200 flex-col select-none min-h-0 overflow-hidden shrink-0`}
      >
        {/* Multi-Workspace Switcher Bar */}
        {activeWorkspace && (
          <div
            ref={wsMenuRef}
            className="relative px-2 py-1.5 border-b border-slate-800/90 theme-light:border-slate-200 shrink-0"
          >
            <div className="flex items-center gap-1">
              <button
                id="btn-workspace-switcher"
                type="button"
                onClick={() => setWsMenuOpen((v) => !v)}
                className="flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-slate-200 theme-light:text-slate-800 hover:bg-slate-800/80 theme-light:hover:bg-slate-200/70 transition-colors"
                title="切换或管理工作区"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {activeWorkspace.kind === 'collab' ? (
                    <FolderGit2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span className="truncate">{activeWorkspace.name}</span>
                  {(activeWorkspace.encrypted || activeWorkspace.kind === 'vault') && (
                    <span title="已启用云端端到端加密" className="shrink-0 flex items-center">
                      <ShieldCheck className="w-3 h-3 text-emerald-400" />
                    </span>
                  )}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              </button>
              {(activeWorkspace.encrypted || activeWorkspace.kind === 'vault') && onOpenVaultUnlock && (
                <button
                  id="btn-sidebar-vault-lock"
                  type="button"
                  onClick={onOpenVaultUnlock}
                  title={vaultUnlocked ? '云端密钥已解锁（点击锁定或管理）' : '云端密钥已锁定（点击输入口令解锁）'}
                  className={`p-1 rounded-md transition-colors shrink-0 ${
                    vaultUnlocked
                      ? 'text-emerald-400 hover:bg-emerald-500/15'
                      : 'text-amber-400 hover:bg-amber-500/15'
                  }`}
                >
                  {vaultUnlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>

            {wsMenuOpen && (
              <div className="absolute left-2 right-2 top-full mt-1 z-50 rounded-lg border border-slate-700/80 theme-light:border-slate-200 bg-slate-900 theme-light:bg-white shadow-xl overflow-hidden py-1">
                <div className="max-h-56 overflow-y-auto">
                  {workspaces.map((ws) => {
                    const isCurrent = ws.id === activeWorkspace.id;
                    const wsEncrypted = Boolean(ws.encrypted || ws.kind === 'vault');
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        onClick={() => {
                          setWsMenuOpen(false);
                          if (!isCurrent) onSwitchWorkspace?.(ws.id);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                          isCurrent
                            ? 'bg-sky-500/15 text-sky-300 theme-light:bg-sky-50 theme-light:text-sky-700'
                            : 'text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {ws.kind === 'collab' ? (
                            <FolderGit2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          ) : (
                            <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          )}
                          <span className="truncate">{ws.name}</span>
                          {wsEncrypted && (
                            <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                          )}
                        </span>
                        {isCurrent && <Check className="w-3 h-3 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1 pt-1 border-t border-slate-800 theme-light:border-slate-200 flex items-center gap-1 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setWsMenuOpen(false);
                      onOpenWorkspaceModal?.('create');
                    }}
                    className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] text-sky-400 hover:bg-slate-800 theme-light:hover:bg-slate-100 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>新建</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWsMenuOpen(false);
                      onOpenWorkspaceModal?.('list');
                    }}
                    className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] text-slate-400 theme-light:text-slate-600 hover:bg-slate-800 theme-light:hover:bg-slate-100 transition-colors"
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>管理</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Explorer View */}
        {activeView === 'files' && (
          <>
            {/* StackEdit-style slim Explorer Header with direct icon actions */}
            <div className="h-11 px-3 border-b border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-semibold text-slate-200 theme-light:text-slate-800 whitespace-nowrap">
                  文件
                </span>
                <span className="text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                  {activeDocs.length}
                </span>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  id="btn-new-doc"
                  type="button"
                  onClick={() => onCreateDoc()}
                  title="新建文档"
                  className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors"
                >
                  <FilePlus className="w-4 h-4" />
                </button>
                <button
                  id="btn-new-folder"
                  type="button"
                  onClick={() => {
                    setIsCreatingFolder((v) => !v);
                    setNewFolderName('');
                  }}
                  title="新建目录"
                  className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors"
                >
                  <FolderPlus className="w-4 h-4" />
                </button>
                <button
                  id="btn-toggle-search-files"
                  type="button"
                  onClick={() => {
                    setIsSearchOpen((v) => {
                      if (v) setSearchQuery('');
                      return !v;
                    });
                  }}
                  title="搜索文档"
                  className={`p-1.5 rounded transition-colors ${
                    isSearchOpen || searchQuery
                      ? 'text-sky-400 theme-light:text-sky-600 bg-sky-500/10'
                      : 'text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
                {(folders.length > 0 || starredDocs.length > 0) && (
                  <button
                    id="btn-toggle-all-folders"
                    type="button"
                    onClick={handleToggleAllFolders}
                    title={hasAnyExpanded ? '一键全部收起' : '一键全部展开'}
                    className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors"
                  >
                    {hasAnyExpanded ? (
                      <ChevronsDownUp className="w-4 h-4" />
                    ) : (
                      <ChevronsUpDown className="w-4 h-4" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  title="关闭侧边栏"
                  className="p-1.5 rounded text-slate-400 hover:text-slate-100 theme-light:text-slate-500 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors md:hidden"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Expandable slim search input */}
            {(isSearchOpen || searchQuery) && (
              <div className="px-2.5 py-2 border-b border-slate-800/80 theme-light:border-slate-200 shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 absolute left-2 text-slate-500 pointer-events-none" />
                  <input
                    id="input-search-files"
                    ref={searchInputRef}
                    type="text"
                    placeholder="过滤文档标题或正文..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchQuery('');
                        setIsSearchOpen(false);
                      }
                    }}
                    className="w-full pl-7 pr-7 py-1.5 text-xs bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-md text-slate-100 theme-light:text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setIsSearchOpen(false);
                    }}
                    className="absolute right-1.5 p-0.5 text-slate-500 hover:text-slate-200 theme-light:hover:text-slate-800"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Inline New Root Folder Input */}
            {isCreatingFolder && (
              <form
                onSubmit={handleCreateFolderSubmit}
                className="px-2.5 py-2 border-b border-slate-800/80 theme-light:border-slate-200 flex items-center gap-1.5 shrink-0"
              >
                <input
                  type="text"
                  placeholder="新目录名称"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setIsCreatingFolder(false);
                  }}
                  autoFocus
                  className="flex-1 min-w-0 px-2 py-1 text-xs bg-slate-900 theme-light:bg-white border border-sky-500 rounded-md text-slate-100 theme-light:text-slate-900 focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 bg-sky-500 hover:bg-sky-600 text-white rounded-md text-xs font-medium whitespace-nowrap shrink-0"
                >
                  创建
                </button>
              </form>
            )}

            {/* Tree Scroll Area */}
            <div
              ref={filesScrollRef}
              onScroll={(e) => {
                if (!isOpen) return;
                scrollTopByViewRef.current.files = e.currentTarget.scrollTop;
              }}
              className="flex-1 overflow-y-auto py-1.5"
            >
              {searchQuery ? (
                <div>
                  <div className="px-3 py-1 text-[11px] text-slate-500 tabular-nums">
                    匹配 {filteredDocs.length} 篇文档
                  </div>
                  {filteredDocs.map((doc) => (
                    <DocRow
                      key={doc.id}
                      doc={doc}
                      indentPx={12}
                      isActive={doc.id === activeDocId}
                      isEditing={editingDocId === doc.id}
                      onCancelEdit={() => setEditingDocId(null)}
                      onSelect={(e) => {
                        if (suppressNextClickRef.current) {
                          e.stopPropagation();
                          suppressNextClickRef.current = false;
                          return;
                        }
                        onSelectDoc(doc.id);
                      }}
                      onRename={(title) => {
                        onRenameDoc(doc.id, title);
                        setEditingDocId(null);
                      }}
                      onOpenMenu={(x, y) =>
                        openClampedContextMenu({ type: 'doc', docId: doc.id, x, y })
                      }
                      onPointerDown={(e) =>
                        startLongPress(e, (x, y) => ({ type: 'doc', docId: doc.id, x, y }))
                      }
                      onPointerMove={checkLongPressMove}
                      onPointerUp={clearLongPress}
                      onDragStart={(e) => handleDragStartDoc(e, doc.id)}
                    />
                  ))}
                  {filteredDocs.length === 0 && (
                    <div className="px-4 py-10 text-center text-xs text-slate-500">
                      未找到匹配的文档
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Collapsible Starred Section */}
                  {starredDocs.length > 0 && (
                    <div className="mb-1 pb-1 border-b border-slate-800/70 theme-light:border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => setStarredExpanded((v) => !v)}
                        className="w-full h-7 px-2.5 flex items-center justify-between text-[11px] font-medium text-slate-400 theme-light:text-slate-500 hover:text-slate-200 theme-light:hover:text-slate-800 transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          {starredExpanded ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                          <span>星标收藏</span>
                        </span>
                        <span className="tabular-nums text-slate-500">{starredDocs.length}</span>
                      </button>
                      {starredExpanded &&
                        starredDocs.map((doc) => (
                          <DocRow
                            key={`star-${doc.id}`}
                            doc={doc}
                            indentPx={22}
                            isActive={doc.id === activeDocId}
                            isEditing={editingDocId === doc.id}
                            onCancelEdit={() => setEditingDocId(null)}
                            onSelect={(e) => {
                              if (suppressNextClickRef.current) {
                                e.stopPropagation();
                                suppressNextClickRef.current = false;
                                return;
                              }
                              onSelectDoc(doc.id);
                            }}
                            onRename={(title) => {
                              onRenameDoc(doc.id, title);
                              setEditingDocId(null);
                            }}
                            onOpenMenu={(x, y) =>
                              openClampedContextMenu({ type: 'doc', docId: doc.id, x, y })
                            }
                            onPointerDown={(e) =>
                              startLongPress(e, (x, y) => ({ type: 'doc', docId: doc.id, x, y }))
                            }
                            onPointerMove={checkLongPressMove}
                            onPointerUp={clearLongPress}
                            onDragStart={(e) => handleDragStartDoc(e, doc.id)}
                          />
                        ))}
                    </div>
                  )}

                  {/* Recursive Folder Tree */}
                  {rootFolders.map((folder) => renderFolderBranch(folder, 0, new Set()))}

                  {/* Root / Unfiled Documents Drop Zone */}
                  <div
                    className={`mt-0.5 min-h-[64px] transition-colors ${
                      dragOverTarget === 'unfiled'
                        ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-400/50 rounded-md'
                        : ''
                    }`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDragOverTarget('unfiled');
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        if (dragOverTarget === 'unfiled') setDragOverTarget(null);
                      }
                    }}
                    onDrop={(e) => handleDropToFolder(e, undefined)}
                  >
                    {folders.length > 0 && (
                      <div
                        onClick={(e) => {
                          if (suppressNextClickRef.current) {
                            e.stopPropagation();
                            suppressNextClickRef.current = false;
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          openClampedContextMenu({ type: 'root', x: e.clientX, y: e.clientY });
                        }}
                        onPointerDown={(e) =>
                          startLongPress(e, (x, y) => ({ type: 'root', x, y }))
                        }
                        onPointerMove={checkLongPressMove}
                        onPointerUp={clearLongPress}
                        onPointerCancel={clearLongPress}
                        style={{ WebkitTouchCallout: 'none' }}
                        className="group h-7 px-3 flex items-center justify-between text-[11px] font-medium text-slate-500 mt-1"
                      >
                        <span>根目录</span>
                        <div className="flex items-center gap-1">
                          <span className="tabular-nums group-hover:hidden">
                            {unfiledDocs.length}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              openClampedContextMenu({
                                type: 'root',
                                x: rect.right - 168,
                                y: rect.bottom + 4,
                              });
                            }}
                            title="根目录与总目录"
                            className="hidden group-hover:flex p-0.5 rounded hover:text-slate-200 theme-light:hover:text-slate-800"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {unfiledDocs.map((doc) => (
                      <DocRow
                        key={doc.id}
                        doc={doc}
                        indentPx={folders.length > 0 ? 12 : 10}
                        isActive={doc.id === activeDocId}
                        isEditing={editingDocId === doc.id}
                        onCancelEdit={() => setEditingDocId(null)}
                        onSelect={(e) => {
                          if (suppressNextClickRef.current) {
                            e.stopPropagation();
                            suppressNextClickRef.current = false;
                            return;
                          }
                          onSelectDoc(doc.id);
                        }}
                        onRename={(title) => {
                          onRenameDoc(doc.id, title);
                          setEditingDocId(null);
                        }}
                        onOpenMenu={(x, y) =>
                          openClampedContextMenu({ type: 'doc', docId: doc.id, x, y })
                        }
                        onPointerDown={(e) =>
                          startLongPress(e, (x, y) => ({ type: 'doc', docId: doc.id, x, y }))
                        }
                        onPointerMove={checkLongPressMove}
                        onPointerUp={clearLongPress}
                        onDragStart={(e) => handleDragStartDoc(e, doc.id)}
                      />
                    ))}

                    {activeDocs.length === 0 && (
                      <div className="px-4 py-10 text-center space-y-2">
                        <div className="text-xs text-slate-500">工作区暂无文档</div>
                        <button
                          type="button"
                          onClick={() => onCreateDoc()}
                          className="px-3 py-1.5 text-xs font-medium text-sky-400 theme-light:text-sky-600 hover:bg-sky-500/10 rounded-md transition-colors"
                        >
                          新建第一篇文档
                        </button>
                      </div>
                    )}

                    {/* Pinned Trash folder entry inside the tree */}
                    <div className="mt-2 pt-1.5 border-t border-slate-800/60 theme-light:border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmEmptyTrash(false);
                          setActiveView('trash');
                        }}
                        className="w-full h-8 px-3 flex items-center justify-between gap-2 text-xs text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800/50 theme-light:hover:bg-slate-100 transition-colors"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Trash2 className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                          <span className="truncate">回收站</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {trashedPendingRemoteDeleteCount > 0 && (
                            <span
                              className="px-1 py-0.2 rounded bg-rose-500/15 text-rose-400 theme-light:text-rose-700 text-[10px]"
                              title="有已同步文档移入回收站，下次 Commit 将同步从 Git 删除"
                            >
                              待删远程 {trashedPendingRemoteDeleteCount}
                            </span>
                          )}
                          <span className="text-[11px] tabular-nums text-slate-500">
                            {trashedDocs.length}
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Clean StackEdit-style Bottom Explorer Footer */}
            <div className="border-t border-slate-800/90 theme-light:border-slate-200 px-1.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-1 shrink-0 bg-slate-950 theme-light:bg-slate-50">
              <button
                id="tab-snapshots"
                type="button"
                onClick={() => setActiveView('snapshots')}
                className="flex-1 h-8 px-2 rounded-md text-xs text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800/80 theme-light:hover:bg-slate-200/70 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <History className="w-3.5 h-3.5 shrink-0" />
                <span>快照</span>
                {snapshots.length > 0 && (
                  <span className="text-[10px] tabular-nums text-slate-500">
                    {snapshots.length}
                  </span>
                )}
              </button>

              <button
                id="tab-trash"
                type="button"
                onClick={() => setActiveView('trash')}
                className="flex-1 h-8 px-2 rounded-md text-xs text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800/80 theme-light:hover:bg-slate-200/70 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>回收站</span>
                {trashedDocs.length > 0 && (
                  <span className="text-[10px] tabular-nums text-rose-400 theme-light:text-rose-600">
                    {trashedDocs.length}
                  </span>
                )}
              </button>

              <label
                title="导入本地 Markdown / JSON 文件"
                className="h-8 px-2 rounded-md text-xs text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800/80 theme-light:hover:bg-slate-200/70 flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  multiple
                  accept=".md,.markdown,.txt,.json"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
              </label>
            </div>
          </>
        )}

        {/* Snapshots Sub-view */}
        {activeView === 'snapshots' && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="h-11 px-2 border-b border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveView('files')}
                className="flex items-center gap-1 px-1.5 py-1 rounded text-xs text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors whitespace-nowrap"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>返回文件</span>
              </button>
              <span className="text-[12px] font-semibold text-slate-200 theme-light:text-slate-800 whitespace-nowrap">
                版本快照
              </span>
              <span className="text-[11px] tabular-nums text-slate-500 pr-1.5">
                {snapshots.length}
              </span>
            </div>

            <form
              onSubmit={handleCreateSnapshotSubmit}
              className="p-2.5 border-b border-slate-800/80 theme-light:border-slate-200 flex items-center gap-1.5 shrink-0"
            >
              <input
                type="text"
                placeholder="快照备注..."
                value={newSnapshotNote}
                onChange={(e) => setNewSnapshotNote(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-md text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 bg-sky-500 hover:bg-sky-600 text-white font-medium rounded-md text-xs whitespace-nowrap shrink-0 transition-colors"
              >
                保存
              </button>
            </form>

            <div
              ref={snapshotsScrollRef}
              onScroll={(e) => {
                if (!isOpen) return;
                scrollTopByViewRef.current.snapshots = e.currentTarget.scrollTop;
              }}
              className="flex-1 overflow-y-auto pb-[max(0.5rem,env(safe-area-inset-bottom))] divide-y divide-slate-800/70 theme-light:divide-slate-200"
            >
              {snapshots.length === 0 ? (
                <div className="text-center py-12 px-4 text-slate-500 text-xs">
                  当前文档暂无快照记录
                </div>
              ) : (
                snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="px-3 py-2.5 hover:bg-slate-900/60 theme-light:hover:bg-slate-100/80 transition-colors space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-medium text-slate-200 theme-light:text-slate-800 leading-snug break-words flex items-center gap-1.5 flex-wrap">
                        <span>{snap.note || snap.title}</span>
                        {snap.kind === 'auto' && (
                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 theme-light:bg-slate-200 theme-light:text-slate-600">
                            自动
                          </span>
                        )}
                        {snap.kind === 'backup' && (
                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 theme-light:text-amber-700">
                            备份
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteSnapshot(snap.id)}
                        className="text-slate-500 hover:text-rose-400 p-0.5 shrink-0"
                        title="删除快照"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums flex items-center gap-1.5">
                      <span>{new Date(snap.timestamp).toLocaleString()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{snap.content.length} 字符</span>
                    </div>
                    <div className="flex items-center gap-3 pt-0.5">
                      {onInspectSnapshot && (
                        <button
                          type="button"
                          onClick={() => onInspectSnapshot(snap)}
                          className="text-[11px] font-medium text-slate-300 theme-light:text-slate-700 hover:text-sky-400 theme-light:hover:text-sky-600 hover:underline flex items-center gap-1"
                        >
                          <GitCompare className="w-3 h-3" />
                          <span>查看差异</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRestoreSnapshot(snap)}
                        className="text-[11px] font-medium text-sky-400 theme-light:text-sky-600 hover:underline flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>还原此版本</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Trash Sub-view */}
        {activeView === 'trash' && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="h-11 px-2 border-b border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmEmptyTrash(false);
                  setActiveView('files');
                }}
                className="flex items-center gap-1 px-1.5 py-1 rounded text-xs text-slate-300 theme-light:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-200/70 transition-colors whitespace-nowrap"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>返回文件</span>
              </button>
              <span className="text-[12px] font-semibold text-slate-200 theme-light:text-slate-800 whitespace-nowrap">
                回收站 ({trashedDocs.length})
              </span>
              {onEmptyTrash && trashedDocs.length > 0 ? (
                confirmEmptyTrash ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmEmptyTrash(false);
                      onEmptyTrash();
                    }}
                    className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium whitespace-nowrap"
                  >
                    确认清空
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmEmptyTrash(true)}
                    className="px-2 py-1 rounded text-rose-400 theme-light:text-rose-600 hover:bg-rose-500/10 text-[11px] whitespace-nowrap"
                  >
                    清空
                  </button>
                )
              ) : (
                <span className="w-8" />
              )}
            </div>

            {trashedPendingRemoteDeleteCount > 0 && (
              <div className="px-3 py-2 bg-rose-500/10 border-b border-rose-500/25 text-[11px] text-rose-300 theme-light:text-rose-800 leading-relaxed shrink-0">
                有 {trashedPendingRemoteDeleteCount} 篇已同步文档待从 Git 远程删除；执行「Commit 整棵树」后生效，点「恢复」可撤回删除。
              </div>
            )}

            <div
              ref={trashScrollRef}
              onScroll={(e) => {
                if (!isOpen) return;
                scrollTopByViewRef.current.trash = e.currentTarget.scrollTop;
              }}
              className="flex-1 overflow-y-auto pb-[max(0.5rem,env(safe-area-inset-bottom))] divide-y divide-slate-800/70 theme-light:divide-slate-200"
            >
              {trashedDocs.length === 0 ? (
                <div className="text-center py-12 px-4 text-slate-500 text-xs">
                  回收站为空
                </div>
              ) : (
                trashedDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="px-3 py-2.5 hover:bg-slate-900/60 theme-light:hover:bg-slate-100/80 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium text-slate-200 theme-light:text-slate-800 truncate">
                        {doc.title}
                      </div>
                      {doc.githubSync && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-400 theme-light:text-rose-700 text-[10px] shrink-0">
                          待删远程
                        </span>
                      )}
                    </div>
                    {doc.githubSync && (
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {doc.githubSync.path}
                      </div>
                    )}
                    <div className="flex items-center gap-3 text-[11px]">
                      <button
                        type="button"
                        onClick={() => onRestoreDoc(doc.id)}
                        className="font-medium text-sky-400 theme-light:text-sky-600 hover:underline flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onPermanentDeleteDoc(doc.id)}
                        className="font-medium text-rose-400 theme-light:text-rose-600 hover:underline flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>彻底删除</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </aside>

      {/* Fixed-position Context Menu (Right-click / Long-press / More button) */}
      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-48 bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-lg shadow-xl py-1 text-xs text-slate-200 theme-light:text-slate-800"
        >
          {contextMenu.type === 'folder' && contextFolder && (
            <>
              <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 theme-light:text-slate-500 truncate border-b border-slate-800 theme-light:border-slate-100 mb-0.5">
                {contextFolder.name}
              </div>
              <button
                type="button"
                onClick={() => {
                  onOpenMasterToc(contextFolder.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 text-sky-400 theme-light:text-sky-600 flex items-center gap-2 font-medium"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>生成 / 查看总目录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownloadFolderZip(contextFolder.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400 theme-light:text-emerald-600" />
                <span>打包下载目录 (.zip)</span>
              </button>
              {onCommitFolderScope && (
                <button
                  type="button"
                  onClick={() => {
                    onCommitFolderScope(contextFolder.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600" />
                  <span>目录 Add &amp; Commit</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onCreateDoc(contextFolder.id);
                  setOpenFolders((prev) => ({ ...prev, [contextFolder.id]: true }));
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <FilePlus className="w-3.5 h-3.5 text-slate-400" />
                <span>新建文档</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingSubfolderParentId(contextFolder.id);
                  setNewSubfolderName('');
                  setOpenFolders((prev) => ({ ...prev, [contextFolder.id]: true }));
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-400" />
                <span>新建子目录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingFolderId(contextFolder.id);
                  setEditingFolderName(contextFolder.name);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Edit2 className="w-3.5 h-3.5 text-slate-400" />
                <span>重命名</span>
              </button>
              {onRequestMoveFolder && (
                <button
                  type="button"
                  onClick={() => {
                    onRequestMoveFolder(contextFolder.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
                >
                  <FolderInput className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600" />
                  <span>移动到...</span>
                </button>
              )}
              {onRequestCopyFolder && (
                <button
                  type="button"
                  onClick={() => {
                    onRequestCopyFolder(contextFolder.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                  <span>复制到...</span>
                </button>
              )}
              <div className="h-px bg-slate-800 theme-light:bg-slate-100 my-1" />
              <button
                type="button"
                onClick={() => {
                  onDeleteFolder(contextFolder.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-rose-500/15 text-rose-400 theme-light:text-rose-600 flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除目录</span>
              </button>
            </>
          )}

          {contextMenu.type === 'root' && (
            <>
              <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 theme-light:text-slate-500 border-b border-slate-800 theme-light:border-slate-100 mb-0.5">
                工作区
              </div>
              <button
                type="button"
                onClick={() => {
                  onOpenMasterToc('all');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 text-sky-400 theme-light:text-sky-600 flex items-center gap-2 font-medium"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>全工作区总目录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenMasterToc('unfiled');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                <span>根目录总目录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onCreateDoc(undefined);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <FilePlus className="w-3.5 h-3.5 text-slate-400" />
                <span>在根目录新建文档</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownloadFolderZip('all');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400 theme-light:text-emerald-600" />
                <span>打包下载全部 MD (.zip)</span>
              </button>
              {onCommitFolderScope && (
                <button
                  type="button"
                  onClick={() => {
                    onCommitFolderScope('all');
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600" />
                  <span>全工作区 Add &amp; Commit</span>
                </button>
              )}
            </>
          )}

          {contextMenu.type === 'doc' && contextDoc && (
            <>
              <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 theme-light:text-slate-500 truncate border-b border-slate-800 theme-light:border-slate-100 mb-0.5">
                {contextDoc.title}
              </div>
              <button
                type="button"
                onClick={() => {
                  onRequestMoveDoc(contextDoc.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <FolderInput className="w-3.5 h-3.5 text-slate-400" />
                <span>移动到...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onRequestCopyDoc(contextDoc.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Copy className="w-3.5 h-3.5 text-slate-400" />
                <span>复制到...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingDocId(contextDoc.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Edit2 className="w-3.5 h-3.5 text-slate-400" />
                <span>重命名</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleStarDoc(contextDoc.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-800 theme-light:hover:bg-slate-100 flex items-center gap-2"
              >
                <Star className="w-3.5 h-3.5 text-amber-400" />
                <span>{contextDoc.starred ? '取消星标' : '添加星标'}</span>
              </button>
              <div className="h-px bg-slate-800 theme-light:bg-slate-100 my-1" />
              <button
                type="button"
                onClick={() => {
                  onTrashDoc(contextDoc.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-rose-500/15 text-rose-400 theme-light:text-rose-600 flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>移入回收站</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
};

interface DocRowProps {
  doc: DocItem;
  indentPx: number;
  isActive: boolean;
  isEditing: boolean;
  onCancelEdit: () => void;
  onSelect: (e: React.MouseEvent) => void;
  onRename: (newTitle: string) => void;
  onOpenMenu: (x: number, y: number) => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  onDragStart: (e: React.DragEvent) => void;
}

const DocRow: React.FC<DocRowProps> = ({
  doc,
  indentPx,
  isActive,
  isEditing,
  onCancelEdit,
  onSelect,
  onRename,
  onOpenMenu,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onDragStart,
}) => {
  const [editTitle, setEditTitle] = useState(doc.title);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditTitle(doc.title);
    if (!isEditing) return;
    const raf = requestAnimationFrame(() => {
      const el = renameInputRef.current;
      if (el) {
        el.focus();
        el.select();
        el.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [doc.title, isEditing]);

  const handleSaveRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (editTitle.trim() && editTitle !== doc.title) {
      onRename(editTitle.trim());
    } else {
      onCancelEdit();
    }
  };

  return (
    <div
      draggable={!isEditing}
      onDragStart={onDragStart}
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenMenu(e.clientX, e.clientY);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ paddingLeft: `${indentPx}px`, WebkitTouchCallout: 'none' }}
      className={`group flex items-center justify-between pr-2 h-8 text-[13px] cursor-pointer transition-colors ${
        isActive
          ? 'bg-sky-500/15 text-sky-300 theme-light:bg-sky-100/90 theme-light:text-sky-800 font-medium'
          : 'text-slate-300 theme-light:text-slate-700 hover:bg-slate-800/50 theme-light:hover:bg-slate-100'
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <FileText
          className={`w-3.5 h-3.5 shrink-0 ${
            isActive
              ? 'text-sky-400 theme-light:text-sky-600'
              : 'text-slate-500 theme-light:text-slate-400'
          }`}
        />
        {isEditing ? (
          <form
            onSubmit={handleSaveRename}
            className="flex-1 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              ref={renameInputRef}
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onBlur={handleSaveRename}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onCancelEdit();
              }}
              autoFocus
              className="w-full px-1.5 py-0.5 bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 border border-sky-500 rounded text-xs focus:outline-none"
            />
          </form>
        ) : (
          <span className="truncate flex-1">{doc.title}</span>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0 ml-1">
        {doc.githubSync && (
          <span
            title={`已绑定 GitHub: ${doc.githubSync.owner}/${doc.githubSync.repo}/${doc.githubSync.path}`}
            className="group-hover:hidden"
          >
            <Github
              className={`w-3 h-3 ${
                doc.content === doc.githubSync.lastSyncedContent
                  ? 'text-emerald-400 theme-light:text-emerald-600'
                  : 'text-amber-400 theme-light:text-amber-600'
              }`}
            />
          </span>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onOpenMenu(rect.right - 168, rect.bottom + 4);
          }}
          title="更多操作"
          className={`p-1 rounded text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-700/50 theme-light:hover:bg-slate-200 transition-opacity ${
            isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
