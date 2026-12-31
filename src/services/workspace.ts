import { WorkspaceGitBinding, WorkspaceKind, WorkspaceMeta, VaultMetaEnvelope } from '../types';
import { vaultSession } from './vaultCrypto';

export const DEFAULT_WORKSPACE_ID = 'default';
const WORKSPACES_KEY = 'stackedit_workspaces_v1';
const ACTIVE_WORKSPACE_KEY = 'stackedit_active_workspace_id_v1';

const DEFAULT_DOCS_DB_NAME = 'stackedit-md-storage';
const DEFAULT_SEARCH_DB_NAME = 'stackedit-search-index';

function createDefaultWorkspace(): WorkspaceMeta {
  const now = Date.now();
  return {
    id: DEFAULT_WORKSPACE_ID,
    name: '个人知识库',
    kind: 'personal',
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeWorkspaceMeta(raw: WorkspaceMeta): WorkspaceMeta {
  if (raw.kind === 'vault') {
    return {
      ...raw,
      kind: 'personal',
      encrypted: true,
    };
  }
  return raw;
}

function readRawWorkspaces(): WorkspaceMeta[] {
  try {
    const raw = localStorage.getItem(WORKSPACES_KEY);
    if (!raw) return [createDefaultWorkspace()];
    const parsed = JSON.parse(raw) as WorkspaceMeta[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createDefaultWorkspace()];
    }
    const normalized = parsed.filter(Boolean).map(normalizeWorkspaceMeta);
    const hasDefault = normalized.some((w) => w && w.id === DEFAULT_WORKSPACE_ID);
    return hasDefault ? normalized : [createDefaultWorkspace(), ...normalized];
  } catch {
    return [createDefaultWorkspace()];
  }
}

function writeRawWorkspaces(list: WorkspaceMeta[]): void {
  try {
    localStorage.setItem(WORKSPACES_KEY, JSON.stringify(list));
  } catch (e) {
    console.error('Failed to persist workspaces metadata', e);
  }
}

// Resolve active workspace ID once per page load so all storage/index/sidebar modules stay
// 100% consistent with zero cross-workspace leakage. Switching triggers flush + reload.
let resolvedActiveWorkspaceId: string | null = null;

export function getActiveWorkspaceId(): string {
  if (resolvedActiveWorkspaceId) return resolvedActiveWorkspaceId;
  try {
    const list = readRawWorkspaces();
    const rawId = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    if (rawId && list.some((w) => w.id === rawId)) {
      resolvedActiveWorkspaceId = rawId;
      return rawId;
    }
  } catch {
    // ignore
  }
  resolvedActiveWorkspaceId = DEFAULT_WORKSPACE_ID;
  return DEFAULT_WORKSPACE_ID;
}

export function getWorkspaces(): WorkspaceMeta[] {
  return readRawWorkspaces();
}

export function getActiveWorkspace(): WorkspaceMeta {
  const id = getActiveWorkspaceId();
  const list = readRawWorkspaces();
  return list.find((w) => w.id === id) || list[0] || createDefaultWorkspace();
}

export function isVaultWorkspace(ws?: WorkspaceMeta): boolean {
  const target = ws ?? getActiveWorkspace();
  return Boolean(target.encrypted || target.kind === 'vault');
}

export function isCollabWorkspace(ws?: WorkspaceMeta): boolean {
  return (ws ?? getActiveWorkspace()).kind === 'collab';
}

/**
 * Return workspace-namespaced localStorage key.
 * Default workspace keeps legacy exact key names for zero-migration backwards compatibility.
 */
export function getWorkspaceStorageKey(baseKey: string, wsId: string = getActiveWorkspaceId()): string {
  if (wsId === DEFAULT_WORKSPACE_ID) return baseKey;
  return `stackedit_ws_${wsId}_${baseKey}`;
}

/**
 * Return physically isolated IndexedDB database name for documents & snapshots.
 * Default workspace keeps `stackedit-md-storage` (zero migration risk).
 */
export function getWorkspaceDocsDbName(wsId: string = getActiveWorkspaceId()): string {
  if (wsId === DEFAULT_WORKSPACE_ID) return DEFAULT_DOCS_DB_NAME;
  return `stackedit-ws-${wsId}`;
}

/**
 * Return physically isolated IndexedDB database name for the n-gram search index.
 * Default workspace keeps `stackedit-search-index`.
 */
export function getWorkspaceSearchDbName(wsId: string = getActiveWorkspaceId()): string {
  if (wsId === DEFAULT_WORKSPACE_ID) return DEFAULT_SEARCH_DB_NAME;
  return `stackedit-search-${wsId}`;
}

export function normalizeRootPath(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
}

export function createWorkspace(input: {
  name: string;
  kind: WorkspaceKind;
  encrypted?: boolean;
  gitBinding?: WorkspaceGitBinding;
  vaultMeta?: VaultMetaEnvelope;
}): WorkspaceMeta {
  const list = readRawWorkspaces();
  const now = Date.now();
  const id = `ws_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanedBinding = input.gitBinding
    ? {
        ...input.gitBinding,
        rootPath: normalizeRootPath(input.gitBinding.rootPath) || undefined,
      }
    : undefined;
  const isLegacyVault = input.kind === 'vault';
  const resolvedKind: WorkspaceKind = isLegacyVault ? 'personal' : input.kind;
  const resolvedEncrypted = Boolean(input.encrypted ?? isLegacyVault);
  const meta: WorkspaceMeta = {
    id,
    name:
      input.name.trim() ||
      (resolvedKind === 'collab'
        ? resolvedEncrypted
          ? '加密协作文档'
          : '协作文档'
        : resolvedEncrypted
          ? '加密知识库'
          : '新知识库'),
    kind: resolvedKind,
    encrypted: resolvedEncrypted || undefined,
    createdAt: now,
    updatedAt: now,
    gitBinding: cleanedBinding,
    vaultMeta: resolvedEncrypted ? input.vaultMeta : undefined,
  };
  writeRawWorkspaces([...list, meta]);
  return meta;
}

export function updateWorkspace(
  id: string,
  patch: Partial<Omit<WorkspaceMeta, 'id' | 'createdAt'>>
): WorkspaceMeta | null {
  const list = readRawWorkspaces();
  let updated: WorkspaceMeta | null = null;
  const next = list.map((w) => {
    if (w.id !== id) return w;
    const mergedBinding =
      patch.gitBinding !== undefined
        ? patch.gitBinding
          ? {
              ...patch.gitBinding,
              rootPath: normalizeRootPath(patch.gitBinding.rootPath) || undefined,
            }
          : undefined
        : w.gitBinding;
    updated = {
      ...w,
      ...patch,
      gitBinding: mergedBinding,
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (updated) writeRawWorkspaces(next);
  return updated;
}

function deleteIndexedDb(name: string): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

function clearWorkspaceLocalStorage(wsId: string): void {
  if (wsId === DEFAULT_WORKSPACE_ID) return;
  const prefix = `stackedit_ws_${wsId}_`;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) toRemove.push(key);
    }
    for (const key of toRemove) localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

let localWipeInProgress = false;

export function isLocalWipeInProgress(): boolean {
  return localWipeInProgress;
}

function deleteIndexedDbWithTimeout(name: string, timeoutMs = 1500): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    deleteIndexedDb(name).finally(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

export async function deleteWorkspace(id: string): Promise<{ deleted: boolean; nextActiveId: string }> {
  if (id === DEFAULT_WORKSPACE_ID) {
    return { deleted: false, nextActiveId: getActiveWorkspaceId() };
  }
  const list = readRawWorkspaces();
  const next = list.filter((w) => w.id !== id);
  writeRawWorkspaces(next);
  vaultSession.clearDek(id);
  clearWorkspaceLocalStorage(id);
  await Promise.all([
    deleteIndexedDb(getWorkspaceDocsDbName(id)),
    deleteIndexedDb(getWorkspaceSearchDbName(id)),
  ]);
  const activeId = getActiveWorkspaceId();
  if (activeId === id) {
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    return { deleted: true, nextActiveId: DEFAULT_WORKSPACE_ID };
  }
  return { deleted: true, nextActiveId: activeId };
}

/**
 * Thoroughly erase all local browser data created by this app (tokens, DEKs, workspaces,
 * docs, snapshots, search indexes, caches, and session storage) before leaving a public device.
 */
export async function wipeAllLocalData(closeOpenConnections?: () => Promise<void>): Promise<void> {
  localWipeInProgress = true;
  const workspaces = readRawWorkspaces();
  const dbNames = new Set<string>([
    DEFAULT_DOCS_DB_NAME,
    DEFAULT_SEARCH_DB_NAME,
    'vitepress-tikzjax-cache',
  ]);
  for (const ws of workspaces) {
    dbNames.add(getWorkspaceDocsDbName(ws.id));
    dbNames.add(getWorkspaceSearchDbName(ws.id));
  }

  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const existing = await indexedDB.databases();
      for (const info of existing) {
        if (
          info.name &&
          (info.name.startsWith('stackedit') || info.name.startsWith('vitepress-tikzjax'))
        ) {
          dbNames.add(info.name);
        }
      }
    } catch {
      // ignore unsupported or restricted browsers
    }
  }

  try {
    await closeOpenConnections?.();
  } catch {
    // ignore
  }

  vaultSession.clearAll();

  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('stackedit_')) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }

  try {
    sessionStorage.clear();
  } catch {
    // ignore
  }

  await Promise.all(Array.from(dbNames).map((name) => deleteIndexedDbWithTimeout(name)));
}

export function setActiveWorkspaceId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_WORKSPACE_KEY, id);
  } catch {
    // ignore
  }
}
