import {
  DocItem,
  FolderItem,
  GitHubRepo,
  GitHubSyncMeta,
  GitHubTreeFile,
  GitHubUser,
  GitProviderType,
  GitSyncPreferences,
  PendingRemoteDelete,
  SyncProgressState,
  VaultMetaEnvelope,
} from '../types';
import {
  getActiveWorkspace,
  getWorkspaceStorageKey,
  isVaultWorkspace,
  normalizeRootPath,
  updateWorkspace,
} from './workspace';
import {
  buildOpaqueObjectPath,
  buildVaultMetaPath,
  computeOpaqueObjectId,
  decryptVaultObject,
  encryptVaultObject,
  extractObjectIdFromPath,
  isVaultEnvelope,
  parseVaultMetaJson,
  vaultSession,
} from './vaultCrypto';

const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GITHUB_WEB_BASE = 'https://github.com';
const TOKEN_BASE_KEY = 'stackedit_github_token_v1';
const AUTH_MODE_BASE_KEY = 'stackedit_github_auth_mode_v1';
const PROVIDER_BASE_KEY = 'stackedit_git_provider_v1';
const SERVER_URL_BASE_KEY = 'stackedit_git_server_url_v1';
const SYNC_PREFS_STORAGE_KEY = getWorkspaceStorageKey('stackedit_git_sync_prefs_v1');
const PENDING_DELETES_STORAGE_KEY = getWorkspaceStorageKey('stackedit_git_pending_deletes_v1');

export const VAULT_LOCKED_PREFIX = 'VAULT_LOCKED:';

export function isVaultLockedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.startsWith(VAULT_LOCKED_PREFIX);
}

export function deriveVaultFolderPath(doc: DocItem, folders: FolderItem[]): string {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const segments: string[] = [];
  const seen = new Set<string>();
  let currId = doc.folderId;
  while (currId && !seen.has(currId)) {
    seen.add(currId);
    const f = folderById.get(currId);
    if (!f) break;
    segments.unshift(f.name.trim() || 'folder');
    currId = f.parentId;
  }
  return segments.join('/');
}

function buildVaultPayloadSig(title: string, folderPath: string): string {
  return JSON.stringify([title, folderPath]);
}

export function getPendingRemoteDeletes(): PendingRemoteDelete[] {
  try {
    const raw = localStorage.getItem(PENDING_DELETES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingRemoteDelete[]) : [];
  } catch {
    return [];
  }
}

export function savePendingRemoteDeletes(list: PendingRemoteDelete[]): void {
  try {
    localStorage.setItem(PENDING_DELETES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function addPendingRemoteDelete(item: Omit<PendingRemoteDelete, 'id' | 'deletedAt'>): PendingRemoteDelete[] {
  const list = getPendingRemoteDeletes();
  const key = `${item.owner}/${item.repo}::${item.branch}::${item.path}`.toLowerCase();
  const filtered = list.filter(
    (x) => `${x.owner}/${x.repo}::${x.branch}::${x.path}`.toLowerCase() !== key
  );
  const next: PendingRemoteDelete[] = [
    {
      ...item,
      id: 'del-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      deletedAt: Date.now(),
    },
    ...filtered,
  ];
  savePendingRemoteDeletes(next);
  return next;
}

export function removePendingRemoteDelete(id: string): PendingRemoteDelete[] {
  const next = getPendingRemoteDeletes().filter((x) => x.id !== id);
  savePendingRemoteDeletes(next);
  return next;
}

export function removePendingRemoteDeletesForRepo(
  owner: string,
  repo: string,
  branch: string
): PendingRemoteDelete[] {
  const ownerLower = owner.toLowerCase();
  const repoLower = repo.toLowerCase();
  const next = getPendingRemoteDeletes().filter(
    (x) =>
      !(
        x.owner.toLowerCase() === ownerLower &&
        x.repo.toLowerCase() === repoLower &&
        x.branch === branch
      )
  );
  savePendingRemoteDeletes(next);
  return next;
}

export type GitHubAuthMode = 'oauth' | 'pat';

export interface GitProviderConfig {
  provider: GitProviderType;
  serverUrl: string;
  apiBase: string;
  webBase: string;
}

export function resolveGitEndpoints(
  provider: GitProviderType,
  rawServerUrl: string
): GitProviderConfig {
  const cleaned = rawServerUrl.trim().replace(/\/+$/, '');
  if (provider === 'github' || !cleaned) {
    return {
      provider: provider === 'github' ? 'github' : provider,
      serverUrl: cleaned,
      apiBase: DEFAULT_GITHUB_API_BASE,
      webBase: DEFAULT_GITHUB_WEB_BASE,
    };
  }

  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;

  if (provider === 'ghe') {
    const webBase = withProto.replace(/\/api\/v3$/i, '').replace(/\/+$/, '');
    return {
      provider: 'ghe',
      serverUrl: webBase,
      apiBase: `${webBase}/api/v3`,
      webBase,
    };
  }

  // gitea / forgejo
  const webBase = withProto.replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
  return {
    provider: 'gitea',
    serverUrl: webBase,
    apiBase: `${webBase}/api/v1`,
    webBase,
  };
}

export function getSavedGitProviderConfig(wsId?: string): GitProviderConfig {
  try {
    const rawProvider = localStorage.getItem(getWorkspaceStorageKey(PROVIDER_BASE_KEY, wsId));
    const provider: GitProviderType =
      rawProvider === 'ghe' || rawProvider === 'gitea' ? rawProvider : 'github';
    const serverUrl = localStorage.getItem(getWorkspaceStorageKey(SERVER_URL_BASE_KEY, wsId)) || '';
    return resolveGitEndpoints(provider, serverUrl);
  } catch {
    return resolveGitEndpoints('github', '');
  }
}

export function saveGitProviderConfig(
  provider: GitProviderType,
  serverUrl: string,
  wsId?: string
): GitProviderConfig {
  const resolved = resolveGitEndpoints(provider, serverUrl);
  try {
    localStorage.setItem(getWorkspaceStorageKey(PROVIDER_BASE_KEY, wsId), resolved.provider);
    localStorage.setItem(getWorkspaceStorageKey(SERVER_URL_BASE_KEY, wsId), resolved.serverUrl);
  } catch {
    // ignore storage errors
  }
  return resolved;
}

const DEFAULT_SYNC_PREFS: GitSyncPreferences = {
  defaultRepoFull: '',
  defaultBranch: 'main',
  commitMode: 'manual',
  autoCommitMinutes: 5,
  autoBindTree: true,
};

export function getSavedGitSyncPrefs(): GitSyncPreferences {
  const ws = getActiveWorkspace();
  const bindingRepo = ws.gitBinding?.owner && ws.gitBinding?.repo
    ? `${ws.gitBinding.owner}/${ws.gitBinding.repo}`
    : '';
  const bindingBranch = ws.gitBinding?.branch || '';
  try {
    const raw = localStorage.getItem(SYNC_PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SYNC_PREFS,
        defaultRepoFull: bindingRepo,
        defaultBranch: bindingBranch || 'main',
      };
    }
    const parsed = JSON.parse(raw) as Partial<GitSyncPreferences>;
    const savedRepo = typeof parsed.defaultRepoFull === 'string' ? parsed.defaultRepoFull : '';
    const savedBranch = typeof parsed.defaultBranch === 'string' && parsed.defaultBranch ? parsed.defaultBranch : '';
    // Workspace gitBinding is the single source of truth when bound
    return {
      defaultRepoFull: bindingRepo || savedRepo,
      defaultBranch: (bindingRepo ? bindingBranch : savedBranch) || bindingBranch || 'main',
      commitMode: parsed.commitMode === 'interval' ? 'interval' : 'manual',
      autoCommitMinutes:
        typeof parsed.autoCommitMinutes === 'number' && parsed.autoCommitMinutes >= 1
          ? Math.min(240, Math.round(parsed.autoCommitMinutes))
          : 5,
      autoBindTree: parsed.autoBindTree !== false,
      lastAutoCommitAt: typeof parsed.lastAutoCommitAt === 'number' ? parsed.lastAutoCommitAt : undefined,
    };
  } catch {
    return {
      ...DEFAULT_SYNC_PREFS,
      defaultRepoFull: bindingRepo,
      defaultBranch: bindingBranch || 'main',
    };
  }
}

export function saveGitSyncPrefs(partial: Partial<GitSyncPreferences>): GitSyncPreferences {
  const merged = { ...getSavedGitSyncPrefs(), ...partial };
  try {
    localStorage.setItem(SYNC_PREFS_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
  if ('defaultRepoFull' in partial || 'defaultBranch' in partial) {
    const ws = getActiveWorkspace();
    const nextRepoFull = (merged.defaultRepoFull || '').trim();
    const nextBranch = (merged.defaultBranch || 'main').trim() || 'main';
    if (nextRepoFull) {
      const [owner, repo] = nextRepoFull.split('/');
      if (owner && repo) {
        const hadNoRepo = !ws.gitBinding?.owner || !ws.gitBinding?.repo;
        const sameRepo =
          hadNoRepo ||
          (ws.gitBinding?.owner?.toLowerCase() === owner.toLowerCase() &&
            ws.gitBinding?.repo?.toLowerCase() === repo.toLowerCase());
        updateWorkspace(ws.id, {
          gitBinding: {
            owner,
            repo,
            branch: nextBranch,
            // Preserve rootPath on same-repo branch change; clear when switching to another repo
            rootPath: sameRepo ? ws.gitBinding?.rootPath : undefined,
          },
        });
      }
    } else if ('defaultRepoFull' in partial) {
      updateWorkspace(ws.id, { gitBinding: undefined });
    }
  }
  return merged;
}

function sanitizeGitSegment(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || fallback;
}

/**
 * Derives the canonical workspace tree path (e.g. "Folder/Subfolder/Title.md")
 * matching the folder hierarchy instead of a flat hardcoded prefix.
 */
export function deriveDocTreePath(doc: DocItem, folders: FolderItem[], rootPath?: string): string {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const segments: string[] = [];
  const seen = new Set<string>();
  let currId = doc.folderId;
  while (currId && !seen.has(currId)) {
    seen.add(currId);
    const f = folderById.get(currId);
    if (!f) break;
    segments.unshift(sanitizeGitSegment(f.name, 'folder'));
    currId = f.parentId;
  }

  let baseTitle = sanitizeGitSegment(doc.title, 'untitled');
  if (!/\.(md|markdown|txt)$/i.test(baseTitle)) {
    const existingExtMatch = doc.githubSync?.path?.match(/\.(md|markdown|txt)$/i);
    const ext = existingExtMatch ? existingExtMatch[0] : '.md';
    baseTitle = `${baseTitle}${ext}`;
  }
  const relPath = segments.length > 0 ? `${segments.join('/')}/${baseTitle}` : baseTitle;
  const prefix = normalizeRootPath(rootPath);
  return prefix ? `${prefix}/${relPath}` : relPath;
}

export interface AuthConfigStatus {
  configured: boolean;
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function getSavedGitHubToken(wsId?: string): string | null {
  try {
    return localStorage.getItem(getWorkspaceStorageKey(TOKEN_BASE_KEY, wsId));
  } catch {
    return null;
  }
}

export function getSavedGitHubAuthMode(wsId?: string): GitHubAuthMode {
  try {
    const mode = localStorage.getItem(getWorkspaceStorageKey(AUTH_MODE_BASE_KEY, wsId));
    return mode === 'pat' ? 'pat' : 'oauth';
  } catch {
    return 'oauth';
  }
}

export function saveGitHubToken(token: string, mode: GitHubAuthMode, wsId?: string): void {
  try {
    localStorage.setItem(getWorkspaceStorageKey(TOKEN_BASE_KEY, wsId), token.trim());
    localStorage.setItem(getWorkspaceStorageKey(AUTH_MODE_BASE_KEY, wsId), mode);
  } catch {
    // ignore storage errors
  }
}

export function clearGitHubToken(wsId?: string): void {
  try {
    localStorage.removeItem(getWorkspaceStorageKey(TOKEN_BASE_KEY, wsId));
    localStorage.removeItem(getWorkspaceStorageKey(AUTH_MODE_BASE_KEY, wsId));
  } catch {
    // ignore storage errors
  }
}

export interface WorkspaceGitAuthSummary {
  connected: boolean;
  provider: GitProviderType;
  serverUrl: string;
  authMode: GitHubAuthMode;
}

export function getWorkspaceGitAuthSummary(wsId: string): WorkspaceGitAuthSummary {
  const cfg = getSavedGitProviderConfig(wsId);
  const token = getSavedGitHubToken(wsId);
  return {
    connected: Boolean(token),
    provider: cfg.provider,
    serverUrl: cfg.serverUrl,
    authMode: getSavedGitHubAuthMode(wsId),
  };
}

export function copyWorkspaceGitAuth(
  fromWsId: string,
  toWsId?: string
): { providerConfig: GitProviderConfig; authMode: GitHubAuthMode; token: string } | null {
  const token = getSavedGitHubToken(fromWsId);
  if (!token) return null;
  const srcCfg = getSavedGitProviderConfig(fromWsId);
  const authMode = getSavedGitHubAuthMode(fromWsId);
  const savedCfg = saveGitProviderConfig(srcCfg.provider, srcCfg.serverUrl, toWsId);
  saveGitHubToken(token, authMode, toWsId);
  return { providerConfig: savedCfg, authMode, token };
}

export async function fetchOAuthConfiguredStatus(): Promise<AuthConfigStatus> {
  try {
    const resp = await fetch('/api/auth/status', { cache: 'no-store' });
    if (!resp.ok) return { configured: false };
    return (await resp.json()) as AuthConfigStatus;
  } catch {
    return { configured: false };
  }
}

export async function fetchOAuthUrl(): Promise<string> {
  const resp = await fetch('/api/auth/url', { credentials: 'include', cache: 'no-store' });
  const data = (await resp.json()) as { url?: string; error?: string };
  if (!resp.ok || !data.url) {
    throw new Error(data.error || '无法获取 GitHub OAuth 授权地址');
  }
  return data.url;
}

function normalizeRepoFilePath(filePath: string): string {
  return filePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function encodeGitHubPath(filePath: string): string {
  return normalizeRepoFilePath(filePath)
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function parseJsonSafe<T = Record<string, unknown>>(resp: Response): Promise<T | null> {
  try {
    const text = await resp.text();
    if (!text || !text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

const GITHUB_FETCH_TIMEOUT_MS = 30_000;
const GITHUB_MAX_RETRIES = 2;
const RETRYABLE_HTTP_STATUS = new Set([429, 502, 503, 504]);

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TypeError') return true;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('connection reset')
  );
}

function getRetryDelayMs(attempt: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const asSeconds = Number(retryAfterHeader);
    if (Number.isFinite(asSeconds) && asSeconds > 0) {
      return Math.min(5000, Math.round(asSeconds * 1000));
    }
  }
  const base = 600 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(4500, base + jitter);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

async function githubApiFetch(
  token: string,
  path: string,
  init?: RequestInit,
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>> & {
    idempotentRetry?: boolean;
  }
): Promise<Response> {
  const saved = getSavedGitProviderConfig();
  const provider = overrideConfig?.provider || saved.provider;
  const apiBase = (overrideConfig?.apiBase || saved.apiBase).replace(/\/+$/, '');
  const authHeader = provider === 'gitea' ? `token ${token}` : `Bearer ${token}`;

  const extraHeaders: Record<string, string> =
    provider === 'gitea'
      ? { Accept: 'application/json' }
      : {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        };

  const method = (init?.method || 'GET').toUpperCase();
  const canRetry =
    method === 'GET' || method === 'HEAD' || overrideConfig?.idempotentRetry === true;
  const maxAttempts = canRetry ? GITHUB_MAX_RETRIES + 1 : 1;
  const callerSignal = init?.signal;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    try {
      const resp = await fetch(`${apiBase}${path}`, {
        cache: 'no-store',
        ...init,
        signal: controller.signal,
        headers: {
          ...extraHeaders,
          Authorization: authHeader,
          ...(init?.headers || {}),
        },
      });
      if (canRetry && RETRYABLE_HTTP_STATUS.has(resp.status) && attempt < maxAttempts - 1) {
        const delay = getRetryDelayMs(attempt, resp.headers.get('Retry-After'));
        await sleepMs(delay);
        continue;
      }
      return resp;
    } catch (err) {
      if (callerSignal?.aborted) {
        throw err;
      }
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      const isNet = isTransientNetworkError(err);
      if (canRetry && (isTimeout || isNet) && attempt < maxAttempts - 1) {
        await sleepMs(getRetryDelayMs(attempt));
        continue;
      }
      if (isTimeout) {
        throw new Error(
          canRetry
            ? 'Git API 请求超时（已自动重试仍未成功），请检查网络或代理后重试'
            : 'Git API 请求超时（30秒），请检查网络或代理后重试'
        );
      }
      if (isNet) {
        throw new Error(
          canRetry
            ? '网络连接中断（Failed to fetch，已自动重试仍未成功），请检查网络、代理或 Git 接口后重试'
            : '网络连接中断（Failed to fetch），请检查网络、代理或 Git 接口后重试'
        );
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }
  throw new Error('Git API 请求失败，请稍后重试');
}

function mapRepoItem(r: Record<string, unknown>): GitHubRepo {
  const ownerObj = r['owner'] as Record<string, unknown> | undefined;
  return {
    id: Number(r['id']),
    name: String(r['name']),
    full_name: String(r['full_name']),
    private: Boolean(r['private']),
    default_branch: String(r['default_branch'] || 'main'),
    owner: String(ownerObj?.['login'] || ownerObj?.['username'] || ''),
  };
}

export class GitAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GitAuthError';
    this.status = status;
  }
}

export async function fetchGitHubUser(token: string): Promise<GitHubUser> {
  const cfg = getSavedGitProviderConfig();
  const resp = await githubApiFetch(token, '/user');
  const data = await parseJsonSafe<Record<string, unknown>>(resp);
  if (!resp.ok) {
    const msg = String(data?.['message'] || 'Token 无效、已过期或服务器地址不可达');
    if (resp.status === 401 || resp.status === 403) {
      throw new GitAuthError(msg, resp.status);
    }
    throw new Error(msg);
  }
  const login = String(data?.['login'] || data?.['username'] || '');
  return {
    login,
    name: (data?.['name'] || data?.['full_name'] || null) as string | null,
    avatar_url: String(data?.['avatar_url'] || ''),
    html_url: String(data?.['html_url'] || `${cfg.webBase}/${login}`),
  };
}

export async function fetchGitHubRepos(token: string): Promise<GitHubRepo[]> {
  const cfg = getSavedGitProviderConfig();
  const queryPath =
    cfg.provider === 'gitea'
      ? '/user/repos?limit=100'
      : '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member';
  const resp = await githubApiFetch(token, queryPath);
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { message?: string }).message || '获取仓库列表失败');
  }
  return (data as Array<Record<string, unknown>>).map(mapRepoItem);
}

export async function fetchGitHubRepo(
  token: string,
  owner: string,
  repo: string
): Promise<GitHubRepo> {
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  );
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String(data['message'] || `找不到仓库 ${owner}/${repo} 或无访问权限`));
  }
  return mapRepoItem(data);
}

export async function createGitHubRepo(params: {
  token: string;
  name: string;
  owner?: string;
  currentUserLogin?: string;
  description?: string;
  isPrivate?: boolean;
  autoInit?: boolean;
}): Promise<GitHubRepo> {
  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error('仓库名称不能为空');
  }
  const cleanOwner = params.owner?.trim();
  const isOrgTarget = Boolean(
    cleanOwner &&
      params.currentUserLogin &&
      cleanOwner.toLowerCase() !== params.currentUserLogin.toLowerCase()
  );
  const endpoint = isOrgTarget ? `/orgs/${encodeURIComponent(cleanOwner!)}/repos` : '/user/repos';
  const resp = await githubApiFetch(params.token, endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cleanName,
      description: params.description?.trim() || 'Markdown notes workspace',
      private: params.isPrivate ?? true,
      auto_init: params.autoInit ?? true,
    }),
  });
  const data = (await parseJsonSafe<Record<string, unknown>>(resp)) || {};
  if (!resp.ok) {
    throw new Error(String(data['message'] || '创建仓库失败（请确认 Token 拥有建库权限）'));
  }
  return mapRepoItem(data);
}

export async function createPrivateRepo(
  token: string,
  name: string,
  description?: string
): Promise<GitHubRepo> {
  return createGitHubRepo({
    token,
    name,
    description,
    isPrivate: true,
    autoInit: true,
  });
}

export async function createGitHubBranch(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  fromBranch?: string;
}): Promise<{ branch: string; fromBranch: string }> {
  const targetBranch = params.branch.trim().replace(/^refs\/heads\//, '').replace(/^\/+|\/+$/g, '');
  if (!targetBranch) {
    throw new Error('分支名称不能为空');
  }
  const cfg = getSavedGitProviderConfig();
  const existingBranches = await fetchGitHubBranches(params.token, params.owner, params.repo);
  if (existingBranches.length === 0) {
    throw new Error(
      `EMPTY_REPO: 仓库 ${params.owner}/${params.repo} 当前为空，尚无提交历史；请直接提交首个文件来创建分支 ${targetBranch}`
    );
  }
  if (existingBranches.includes(targetBranch)) {
    return { branch: targetBranch, fromBranch: targetBranch };
  }

  let baseBranch = params.fromBranch?.trim() || '';
  if (!baseBranch || !existingBranches.includes(baseBranch)) {
    const repoInfo = await fetchGitHubRepo(params.token, params.owner, params.repo).catch(() => null);
    if (repoInfo?.default_branch && existingBranches.includes(repoInfo.default_branch)) {
      baseBranch = repoInfo.default_branch;
    } else {
      baseBranch = existingBranches[0];
    }
  }

  if (cfg.provider === 'gitea') {
    const resp = await githubApiFetch(
      params.token,
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/branches`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          new_branch_name: targetBranch,
          old_branch_name: baseBranch,
        }),
      }
    );
    const data = await parseJsonSafe<{ message?: string }>(resp);
    if (!resp.ok) {
      throw new Error(data?.message || `创建分支 ${targetBranch} 失败 (HTTP ${resp.status})`);
    }
    return { branch: targetBranch, fromBranch: baseBranch };
  }

  const refResp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/ref/heads/${encodeGitHubPath(baseBranch)}`
  );
  const refData = await parseJsonSafe<{ object?: { sha?: string }; message?: string }>(refResp);
  if (!refResp.ok || !refData?.object?.sha) {
    throw new Error(refData?.message || `无法读取基准分支 ${baseBranch} 的 HEAD 提交`);
  }

  const createResp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/refs`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: `refs/heads/${targetBranch}`,
        sha: refData.object.sha,
      }),
    }
  );
  const createData = await parseJsonSafe<{ message?: string }>(createResp);
  if (!createResp.ok) {
    throw new Error(createData?.message || `创建分支 ${targetBranch} 失败 (HTTP ${createResp.status})`);
  }
  return { branch: targetBranch, fromBranch: baseBranch };
}

async function classifyNotFoundTreeError(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<Error | null> {
  try {
    const branches = await fetchGitHubBranches(token, owner, repo);
    if (branches.length === 0) {
      return new Error('EMPTY_REPO: 该仓库当前为空，尚无提交历史');
    }
    if (!branches.includes(branch)) {
      return new Error(
        `MISSING_BRANCH: 分支 "${branch}" 不存在（现有分支：${branches.join(', ')}）`
      );
    }
    return null;
  } catch {
    const repoOk = await fetchGitHubRepo(token, owner, repo)
      .then(() => true)
      .catch(() => false);
    if (!repoOk) {
      return new Error(`REPO_NOT_FOUND: 仓库 ${owner}/${repo} 不存在或无访问权限`);
    }
    return null;
  }
}

function isEmptyRepoResponse(status: number, message?: string): boolean {
  return status === 409 && /empty/i.test(message || '');
}

function isEmptyRepoError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('EMPTY_REPO:');
}

function createEmptyPullResult(): WorkspaceTreePullResult {
  return {
    updatedDocs: [],
    importedDocs: [],
    deletedDocs: [],
    conflicts: [],
    upToDateCount: 0,
  };
}

export async function fetchGitHubBranches(
  token: string,
  owner: string,
  repo: string
): Promise<string[]> {
  const cfg = getSavedGitProviderConfig();
  const path =
    cfg.provider === 'gitea'
      ? `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?limit=100`
      : `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`;
  const resp = await githubApiFetch(token, path);
  const data = await parseJsonSafe<Array<{ name: string }> | { message?: string }>(resp);
  if (resp.status === 409 && isEmptyRepoResponse(resp.status, (data as { message?: string } | null)?.message)) {
    return [];
  }
  if (!resp.ok || !Array.isArray(data)) {
    throw new Error((data as { message?: string } | null)?.message || '获取分支列表失败');
  }
  return data.map((b) => b.name);
}

export async function fetchGitHubTreeWithDirs(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<{ files: GitHubTreeFile[]; vaultFiles: GitHubTreeFile[]; dirs: string[] }> {
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1&t=${Date.now()}`
  );
  const data = await parseJsonSafe<{
    tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
    truncated?: boolean;
    message?: string;
  }>(resp);
  if (isEmptyRepoResponse(resp.status, data?.message)) {
    throw new Error('EMPTY_REPO: 该仓库当前为空，尚无提交历史');
  }
  if (resp.status === 404) {
    const classified = await classifyNotFoundTreeError(token, owner, repo, branch);
    if (classified) throw classified;
  }
  if (!resp.ok || !data) {
    throw new Error(data?.message || `获取仓库目录树失败 (HTTP ${resp.status})`);
  }
  if (data.truncated) {
    throw new Error('仓库文件树过大且已被 API 截断，为防止同步遗漏或误判，已中止目录树拉取');
  }
  const dirSet = new Set<string>();
  const files: GitHubTreeFile[] = [];
  const vaultFiles: GitHubTreeFile[] = [];
  for (const item of data.tree || []) {
    const cleanPath = normalizeRepoFilePath(item.path);
    if (!cleanPath) continue;
    if (item.type === 'tree') {
      if (!/(^|\/)objects(\/|$)/.test(cleanPath)) {
        dirSet.add(cleanPath);
      }
      continue;
    }
    if (item.type === 'blob') {
      if (/(^|\/)objects\/[^/]+\.enc$/i.test(cleanPath)) {
        vaultFiles.push({
          path: cleanPath,
          sha: item.sha,
          size: item.size ?? 0,
        });
        const objIdx = cleanPath.lastIndexOf('/objects/');
        if (objIdx > 0) {
          const baseDir = cleanPath.slice(0, objIdx);
          const baseParts = baseDir.split('/');
          for (let i = 1; i <= baseParts.length; i++) {
            dirSet.add(baseParts.slice(0, i).join('/'));
          }
        }
        continue;
      }
      const parts = cleanPath.split('/');
      for (let i = 1; i < parts.length; i++) {
        dirSet.add(parts.slice(0, i).join('/'));
      }
      if (/\.(md|markdown|txt)$/i.test(cleanPath)) {
        files.push({
          path: cleanPath,
          sha: item.sha,
          size: item.size ?? 0,
        });
      }
    }
  }
  const dirs = Array.from(dirSet).sort((a, b) => a.localeCompare(b));
  return { files, vaultFiles, dirs };
}

export async function fetchGitHubTree(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<GitHubTreeFile[]> {
  const res = await fetchGitHubTreeWithDirs(token, owner, repo, branch);
  return res.files;
}

export async function fetchGitVaultTree(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  rootPath?: string
): Promise<GitHubTreeFile[]> {
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1&t=${Date.now()}`
  );
  const data = await parseJsonSafe<{
    tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
    truncated?: boolean;
    message?: string;
  }>(resp);
  if (isEmptyRepoResponse(resp.status, data?.message)) {
    throw new Error('EMPTY_REPO: 该仓库当前为空，尚无提交历史');
  }
  if (resp.status === 404) {
    const classified = await classifyNotFoundTreeError(token, owner, repo, branch);
    if (classified) throw classified;
  }
  if (!resp.ok || !data) {
    throw new Error(data?.message || `获取加密仓库目录树失败 (HTTP ${resp.status})`);
  }
  if (data.truncated) {
    throw new Error('仓库文件树过大且已被 API 截断，已中止拉取以防止遗漏');
  }
  const prefix = normalizeRootPath(rootPath);
  const objectsPrefix = prefix ? `${prefix}/objects/` : 'objects/';
  return (data.tree || [])
    .filter(
      (item) =>
        item.type === 'blob' &&
        item.path.startsWith(objectsPrefix) &&
        /\.enc$/i.test(item.path)
    )
    .map((item) => ({
      path: item.path,
      sha: item.sha,
      size: item.size ?? 0,
    }));
}

export async function fetchRemoteVaultMeta(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  rootPath?: string;
}): Promise<{ exists: boolean; meta: VaultMetaEnvelope | null; sha?: string; path: string }> {
  const metaPath = buildVaultMetaPath(params.rootPath);
  const file = await fetchGitHubFile(
    params.token,
    params.owner,
    params.repo,
    metaPath,
    params.branch
  );
  if (!file) {
    return { exists: false, meta: null, path: metaPath };
  }
  const meta = parseVaultMetaJson(file.content);
  return { exists: true, meta, sha: file.sha, path: metaPath };
}

export async function pushRemoteVaultMeta(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  rootPath?: string;
  meta: VaultMetaEnvelope;
  sha?: string;
}): Promise<{ sha: string; path: string }> {
  const metaPath = buildVaultMetaPath(params.rootPath);
  const pushed = await pushGitHubFile({
    token: params.token,
    owner: params.owner,
    repo: params.repo,
    branch: params.branch,
    path: metaPath,
    content: JSON.stringify(params.meta, null, 2),
    sha: params.sha,
    message: 'vault meta update',
  });
  if (pushed.status === 'conflict') {
    throw new Error('远端 vault-meta.json 已被修改，请先拉取同步后再重试');
  }
  return { sha: pushed.sha, path: pushed.path };
}

export async function fetchGitHubFile(
  token: string,
  owner: string,
  repo: string,
  filePath: string,
  ref?: string,
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>
): Promise<{ path: string; sha: string; content: string; html_url?: string } | null> {
  const encoded = encodeGitHubPath(filePath);
  const queryParams = new URLSearchParams();
  if (ref) queryParams.set('ref', ref);
  queryParams.set('t', String(Date.now()));
  const query = `?${queryParams.toString()}`;
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}${query}`,
    undefined,
    overrideConfig
  );
  if (resp.status === 404) return null;
  const data = await parseJsonSafe<{
    sha?: string;
    size?: number;
    content?: string;
    encoding?: string;
    html_url?: string;
    path?: string;
    message?: string;
  }>(resp);
  if (isEmptyRepoResponse(resp.status, data?.message)) {
    return null;
  }
  if (!resp.ok || !data?.sha) {
    throw new Error(data?.message || '读取远程仓库文件失败');
  }
  let decoded = '';
  if (data.encoding === 'base64' && data.content) {
    decoded = base64ToUtf8(data.content);
  } else if (!data.content && (data.size ?? 0) > 0 && data.sha) {
    // GitHub Contents API omits content for files > 1MB (encoding: "none")
    const blobResp = await githubApiFetch(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${data.sha}`,
      undefined,
      overrideConfig
    );
    const blobData = await parseJsonSafe<{
      content?: string;
      encoding?: string;
      message?: string;
    }>(blobResp);
    if (!blobResp.ok || !blobData) {
      throw new Error(blobData?.message || '远程文件较大，读取 Git Blob 内容失败');
    }
    decoded =
      blobData.encoding === 'base64' && blobData.content
        ? base64ToUtf8(blobData.content)
        : blobData.content || '';
  } else {
    decoded = data.content || '';
  }
  return {
    path: data.path || filePath,
    sha: data.sha,
    content: decoded,
    html_url: data.html_url,
  };
}

export interface GitFileCommitItem {
  sha: string;
  shortSha: string;
  message: string;
  authorName: string;
  authorEmail?: string;
  date: string;
  htmlUrl?: string;
}

const MAX_HIST_CACHE_ENTRIES = 24;
const MAX_HIST_CACHE_CHARS = 2 * 1024 * 1024; // ~4 MB UTF-16 cap
const historicalFileCache = new Map<
  string,
  { path: string; sha: string; content: string; html_url?: string }
>();
let historicalFileCacheChars = 0;

/**
 * Fetches commit history for a specific file path on a branch (works for GitHub & Gitea).
 */
export async function fetchGitFileCommits(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  perPage?: number;
  page?: number;
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>;
}): Promise<GitFileCommitItem[]> {
  const saved = getSavedGitProviderConfig();
  const provider = params.overrideConfig?.provider || saved.provider;
  const perPage = params.perPage ?? 30;
  const page = params.page ?? 1;
  const qs = new URLSearchParams();
  qs.set('path', params.path);
  qs.set('sha', params.branch);
  qs.set('page', String(page));
  if (provider === 'gitea') {
    qs.set('limit', String(perPage));
  } else {
    qs.set('per_page', String(perPage));
  }

  const resp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/commits?${qs.toString()}`,
    undefined,
    params.overrideConfig
  );
  if (resp.status === 404 || resp.status === 409) {
    // 409 on GitHub indicates an empty repository
    return [];
  }
  const data = await parseJsonSafe<unknown>(resp);
  if (!resp.ok) {
    const msg =
      data && typeof data === 'object' && 'message' in data
        ? String((data as { message?: unknown }).message || '')
        : '';
    throw new Error(msg || `获取提交历史失败 (HTTP ${resp.status})`);
  }
  if (!Array.isArray(data)) return [];

  return data
    .map((entry): GitFileCommitItem | null => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const sha = String(obj['sha'] || '');
      if (!sha) return null;
      const commitObj = (obj['commit'] as Record<string, unknown> | undefined) || {};
      const authorObj =
        (commitObj['author'] as Record<string, unknown> | undefined) ||
        (obj['author'] as Record<string, unknown> | undefined) ||
        {};
      const message = String(commitObj['message'] || obj['message'] || '(无提交说明)').trim();
      const authorName = String(
        authorObj['name'] || authorObj['login'] || authorObj['username'] || '未知作者'
      );
      const authorEmail = authorObj['email'] ? String(authorObj['email']) : undefined;
      const date = String(authorObj['date'] || obj['created'] || '');
      const htmlUrl = obj['html_url'] ? String(obj['html_url']) : undefined;
      return {
        sha,
        shortSha: sha.slice(0, 7),
        message,
        authorName,
        authorEmail,
        date,
        htmlUrl,
      };
    })
    .filter((item): item is GitFileCommitItem => item !== null);
}

/**
 * Fetches recent commit activity for a repository branch (optionally scoped to a subdirectory path).
 */
export async function fetchGitRepoCommits(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  rootPath?: string;
  perPage?: number;
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>;
}): Promise<GitFileCommitItem[]> {
  const saved = getSavedGitProviderConfig();
  const provider = params.overrideConfig?.provider || saved.provider;
  const perPage = params.perPage ?? 6;
  const qs = new URLSearchParams();
  const cleanRoot = normalizeRootPath(params.rootPath);
  if (cleanRoot) qs.set('path', cleanRoot);
  qs.set('sha', params.branch);
  if (provider === 'gitea') {
    qs.set('limit', String(perPage));
  } else {
    qs.set('per_page', String(perPage));
  }

  const resp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/commits?${qs.toString()}`,
    undefined,
    params.overrideConfig
  );
  if (resp.status === 404 || resp.status === 409) return [];
  const data = await parseJsonSafe<unknown>(resp);
  if (!resp.ok || !Array.isArray(data)) return [];

  return data
    .map((entry): GitFileCommitItem | null => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const sha = String(obj['sha'] || '');
      if (!sha) return null;
      const commitObj = (obj['commit'] as Record<string, unknown> | undefined) || {};
      const authorObj =
        (commitObj['author'] as Record<string, unknown> | undefined) ||
        (obj['author'] as Record<string, unknown> | undefined) ||
        {};
      const message = String(commitObj['message'] || obj['message'] || '(无提交说明)').trim();
      const authorName = String(
        authorObj['name'] || authorObj['login'] || authorObj['username'] || '未知作者'
      );
      const authorEmail = authorObj['email'] ? String(authorObj['email']) : undefined;
      const date = String(authorObj['date'] || obj['created'] || '');
      const htmlUrl = obj['html_url'] ? String(obj['html_url']) : undefined;
      return {
        sha,
        shortSha: sha.slice(0, 7),
        message,
        authorName,
        authorEmail,
        date,
        htmlUrl,
      };
    })
    .filter((item): item is GitFileCommitItem => item !== null);
}

/**
 * Fetches immutable file content at a specific commit SHA with in-memory caching.
 */
export async function fetchGitFileAtCommit(params: {
  token: string;
  owner: string;
  repo: string;
  path: string;
  commitSha: string;
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>;
}): Promise<{ path: string; sha: string; content: string; html_url?: string } | null> {
  const saved = getSavedGitProviderConfig();
  const provider = params.overrideConfig?.provider || saved.provider;
  const apiBase = (params.overrideConfig?.apiBase || saved.apiBase).replace(/\/+$/, '');
  const cacheKey = `${provider}:${apiBase}:${params.owner}/${params.repo}@${params.commitSha}:${params.path}`;
  const cached = historicalFileCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    historicalFileCache.delete(cacheKey);
    historicalFileCache.set(cacheKey, cached);
    return cached;
  }

  const file = await fetchGitHubFile(
    params.token,
    params.owner,
    params.repo,
    params.path,
    params.commitSha,
    params.overrideConfig
  );
  if (file) {
    let resolvedFile = file;
    const ws = getActiveWorkspace();
    if (isVaultWorkspace(ws) && isVaultEnvelope(file.content)) {
      const dek = vaultSession.getDek(ws.id) || (await vaultSession.hydrateDek(ws.id));
      if (dek) {
        try {
          const payload = await decryptVaultObject(
            dek,
            extractObjectIdFromPath(params.path),
            file.content
          );
          resolvedFile = { ...file, content: payload.content };
        } catch {
          // leave raw envelope if decryption fails for a historical commit
        }
      }
    }
    const fileChars = resolvedFile.content.length;
    if (fileChars <= MAX_HIST_CACHE_CHARS) {
      while (
        historicalFileCache.size >= MAX_HIST_CACHE_ENTRIES ||
        (historicalFileCacheChars + fileChars > MAX_HIST_CACHE_CHARS &&
          historicalFileCache.size > 0)
      ) {
        const oldestKey = historicalFileCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldest = historicalFileCache.get(oldestKey);
        if (oldest) historicalFileCacheChars -= oldest.content.length;
        historicalFileCache.delete(oldestKey);
      }
      historicalFileCache.set(cacheKey, resolvedFile);
      historicalFileCacheChars += fileChars;
    }
    return resolvedFile;
  }
  return file;
}

export type PushGitHubResult =
  | {
      status: 'pushed';
      sha: string;
      path: string;
      html_url?: string;
    }
  | {
      status: 'conflict';
      remoteSha: string;
      remoteContent: string;
      html_url?: string;
    };

export async function pushGitHubFile(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  content: string;
  message?: string;
  sha?: string;
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>;
}): Promise<PushGitHubResult> {
  const savedCfg = getSavedGitProviderConfig();
  const provider = params.overrideConfig?.provider || savedCfg.provider;
  const encoded = encodeGitHubPath(params.path);
  const bodyPayload: Record<string, string> = {
    message: params.message || `Update ${params.path} via StackEdit MD Editor`,
    content: utf8ToBase64(params.content),
    branch: params.branch,
  };
  if (params.sha) {
    bodyPayload['sha'] = params.sha;
  }

  // Gitea/Forgejo uses POST to create new files and PUT to update existing files
  const method = provider === 'gitea' && !params.sha ? 'POST' : 'PUT';

  const resp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encoded}`,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    },
    params.overrideConfig
  );

  const data = await parseJsonSafe<{
    content?: { sha?: string; path?: string; html_url?: string };
    message?: string;
  }>(resp);

  if (resp.status === 409 || resp.status === 422 || (provider === 'gitea' && resp.status === 400)) {
    const latest = await fetchGitHubFile(
      params.token,
      params.owner,
      params.repo,
      params.path,
      params.branch,
      params.overrideConfig
    ).catch(() => null);
    if (latest) {
      if (latest.content === params.content) {
        return {
          status: 'pushed',
          sha: latest.sha,
          path: latest.path || params.path,
          html_url: latest.html_url,
        };
      }
      return {
        status: 'conflict',
        remoteSha: latest.sha,
        remoteContent: latest.content,
        html_url: latest.html_url,
      };
    }
  }

  if (!resp.ok) {
    const rawMsg = data?.message || '';
    if (resp.status === 404) {
      throw new Error(
        `仓库 ${params.owner}/${params.repo} 或分支 "${params.branch}" 不存在，请先创建仓库/分支后再推送`
      );
    }
    throw new Error(rawMsg || `推送到远程仓库失败 (HTTP ${resp.status})`);
  }

  // Some Gitea/proxy setups return 200/201 with an omitted content.sha even though the commit succeeded.
  // Always verify BOTH that remote SHA exists AND that remote content actually equals what we pushed,
  // so a cached/proxy 200 response can never be mistaken for a successful remote write.
  let resolvedSha = data?.content?.sha;
  let resolvedPath = data?.content?.path || params.path;
  let resolvedUrl = data?.content?.html_url;
  if (!resolvedSha) {
    const verified = await fetchGitHubFile(
      params.token,
      params.owner,
      params.repo,
      params.path,
      params.branch,
      params.overrideConfig
    ).catch(() => null);
    if (verified?.sha && verified.content === params.content) {
      resolvedSha = verified.sha;
      resolvedPath = verified.path || resolvedPath;
      resolvedUrl = resolvedUrl || verified.html_url;
    } else if (verified) {
      throw new Error('远程文件校验未通过：推送后远程内容与提交内容不一致，请重新同步确认');
    } else {
      throw new Error(data?.message || '推送完成但未能确认远程文件 SHA');
    }
  }

  return {
    status: 'pushed',
    sha: resolvedSha,
    path: resolvedPath,
    html_url: resolvedUrl,
  };
}

export async function deleteGitHubFileSafe(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  sha?: string;
  message?: string;
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>;
}): Promise<boolean> {
  try {
    const remote = await fetchGitHubFile(
      params.token,
      params.owner,
      params.repo,
      params.path,
      params.branch,
      params.overrideConfig
    );
    if (!remote) return false;
    if (params.sha && remote.sha !== params.sha) return false;
    const resp = await githubApiFetch(
      params.token,
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodeGitHubPath(params.path)}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: params.message || `Remove superseded path ${params.path}`,
          sha: remote.sha,
          branch: params.branch,
        }),
      },
      params.overrideConfig
    );
    return resp.ok;
  } catch {
    return false;
  }
}

export type SyncActionResult =
  | { status: 'up-to-date' }
  | { status: 'pulled'; content: string; sha: string; htmlUrl?: string }
  | { status: 'pushed'; sha: string; htmlUrl?: string }
  | { status: 'remote_deleted' }
  | {
      status: 'conflict';
      remoteSha: string;
      remoteContent: string;
      htmlUrl?: string;
      reason?: 'diverged' | 'remote_deleted_local_modified';
    };

/**
 * Deterministic 3-state SHA-based sync running directly against https://api.github.com
 * - NEVER silently merges local & remote divergent edits!
 */
export async function syncLinkedDocWithGitHub(
  token: string,
  doc: DocItem
): Promise<SyncActionResult> {
  const meta = doc.githubSync;
  if (!meta) {
    throw new Error('该文档尚未绑定 Git 仓库路径');
  }
  const cfg = getSavedGitProviderConfig();
  if (meta.apiBase && meta.apiBase !== cfg.apiBase) {
    throw new Error(`该文档绑定于 ${meta.apiBase}，请先切换回对应 Git 服务器后再同步`);
  }
  if (isVaultWorkspace()) {
    throw new Error('加密空间禁止明文单文件同步，请使用工作区同步（自动云端加密）');
  }

  const remote = await fetchGitHubFile(token, meta.owner, meta.repo, meta.path, meta.branch);
  const localDirty = doc.content !== meta.lastSyncedContent;

  if (!remote) {
    // Unified with workspace tree pull: never silently resurrect remotely deleted files
    if (!localDirty) {
      return { status: 'remote_deleted' };
    }
    return {
      status: 'conflict',
      remoteSha: '',
      remoteContent: '',
      reason: 'remote_deleted_local_modified',
    };
  }

  const remoteDirty = remote.sha !== meta.lastSyncedSha;

  if (!localDirty && !remoteDirty) {
    return { status: 'up-to-date' };
  }

  if (!localDirty && remoteDirty) {
    return {
      status: 'pulled',
      content: remote.content,
      sha: remote.sha,
      htmlUrl: remote.html_url,
    };
  }

  if (localDirty && !remoteDirty) {
    const pushed = await pushGitHubFile({
      token,
      owner: meta.owner,
      repo: meta.repo,
      branch: meta.branch,
      path: meta.path,
      content: doc.content,
      sha: meta.lastSyncedSha,
      message: `Update ${meta.path} via StackEdit MD Editor`,
    });
    if (pushed.status === 'conflict') {
      return {
        status: 'conflict',
        remoteSha: pushed.remoteSha,
        remoteContent: pushed.remoteContent,
        htmlUrl: pushed.html_url,
      };
    }
    return { status: 'pushed', sha: pushed.sha, htmlUrl: pushed.html_url };
  }

  if (doc.content === remote.content) {
    return {
      status: 'pulled',
      content: remote.content,
      sha: remote.sha,
      htmlUrl: remote.html_url,
    };
  }

  return {
    status: 'conflict',
    remoteSha: remote.sha,
    remoteContent: remote.content,
    htmlUrl: remote.html_url,
  };
}

interface GitTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string | null;
}

async function getBranchHeadAndTree(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<{ headCommitSha: string; baseTreeSha: string; treeEntries: GitTreeEntry[] }> {
  const encodedBranch = encodeGitHubPath(branch);
  const refResp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodedBranch}?t=${Date.now()}`
  );
  const refData = (await refResp.json()) as { object?: { sha?: string }; message?: string };
  if (!refResp.ok || !refData.object?.sha) {
    throw new Error(refData.message || `无法读取分支 ${branch} 的 HEAD 引用`);
  }
  const headCommitSha = refData.object.sha;

  const commitResp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${headCommitSha}`
  );
  const commitData = (await commitResp.json()) as { tree?: { sha?: string }; message?: string };
  if (!commitResp.ok || !commitData.tree?.sha) {
    throw new Error(commitData.message || '无法读取当前提交的 Git Tree');
  }
  const baseTreeSha = commitData.tree.sha;

  const treeResp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${baseTreeSha}?recursive=1`
  );
  const treeData = (await treeResp.json()) as {
    tree?: GitTreeEntry[];
    truncated?: boolean;
    message?: string;
  };
  if (!treeResp.ok || !Array.isArray(treeData.tree)) {
    throw new Error(treeData.message || '无法读取仓库目录树');
  }
  if (treeData.truncated) {
    throw new Error('仓库文件树过大且被截断，为避免遗漏碰撞检测，已中止此次 Tree 提交');
  }

  return { headCommitSha, baseTreeSha, treeEntries: treeData.tree };
}

async function createGitBlob(
  token: string,
  owner: string,
  repo: string,
  content: string
): Promise<string> {
  const blobResp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, encoding: 'utf-8' }),
    },
    { idempotentRetry: true }
  );
  const blobData = (await blobResp.json()) as { sha?: string; message?: string };
  if (!blobResp.ok || !blobData.sha) {
    throw new Error(blobData.message || '创建 Git Blob 失败');
  }
  return blobData.sha;
}

async function commitTreeAndFastForward(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  headCommitSha: string;
  baseTreeSha: string;
  treeUpdates: GitTreeEntry[];
  message: string;
}): Promise<void> {
  const newTreeResp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/trees`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base_tree: params.baseTreeSha,
        tree: params.treeUpdates,
      }),
    }
  );
  const newTreeData = (await newTreeResp.json()) as { sha?: string; message?: string };
  if (!newTreeResp.ok || !newTreeData.sha) {
    throw new Error(newTreeData.message || '构建新 Git Tree 失败');
  }

  const newCommitResp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/commits`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: params.message,
        tree: newTreeData.sha,
        parents: [params.headCommitSha],
      }),
    }
  );
  const newCommitData = (await newCommitResp.json()) as { sha?: string; message?: string };
  if (!newCommitResp.ok || !newCommitData.sha) {
    throw new Error(newCommitData.message || '创建 Git Commit 失败');
  }

  // Non-forced ref update ensures optimistic concurrency control
  const patchRefResp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/refs/heads/${encodeGitHubPath(params.branch)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sha: newCommitData.sha,
        force: false,
      }),
    }
  );
  if (!patchRefResp.ok) {
    const errData = await parseJsonSafe<{ message?: string }>(patchRefResp);
    throw new Error(errData?.message || '分支已发生并发更新，已安全中止操作以避免覆盖');
  }
  const patchData = await parseJsonSafe<{ object?: { sha?: string } }>(patchRefResp);
  if (patchData?.object?.sha && patchData.object.sha !== newCommitData.sha) {
    throw new Error('远程分支 HEAD 未指向本次 Commit，已判定提交未生效');
  }
}

/**
 * Atomic single-commit Move / Rename on GitHub via Git Data API:
 * - Never executes separate DELETE + PUT calls (which break git rename history and risk partial loss)
 * - Verifies expectedSourceSha before moving and checks destination path collisions
 */
export async function moveOrRenameGitHubFileAtomic(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  oldPath: string;
  newPath: string;
  expectedSourceSha?: string;
  contentOverride?: string;
  message?: string;
}): Promise<{ path: string; sha: string; htmlUrl: string }> {
  const cfg = getSavedGitProviderConfig();
  const cleanOld = normalizeRepoFilePath(params.oldPath);
  const cleanNew = normalizeRepoFilePath(params.newPath);
  if (!cleanOld || !cleanNew) {
    throw new Error('源路径与目标路径不能为空');
  }
  if (cleanOld === cleanNew) {
    throw new Error('目标路径与原路径相同');
  }

  // Gitea/Forgejo fallback via contents API (create destination first, then remove old only on success)
  if (cfg.provider === 'gitea') {
    const sourceFile = await fetchGitHubFile(params.token, params.owner, params.repo, cleanOld, params.branch);
    if (!sourceFile) {
      throw new Error(`远程仓库中找不到源文件：${cleanOld}`);
    }
    if (params.expectedSourceSha && sourceFile.sha !== params.expectedSourceSha) {
      throw new Error('远程仓库中的源文件已被其他端修改，请先同步确认后再移动');
    }
    const existingDest = await fetchGitHubFile(params.token, params.owner, params.repo, cleanNew, params.branch);
    if (existingDest) {
      throw new Error(`目标路径已存在文件：${cleanNew}，已中止移动以防误覆盖`);
    }
    const pushed = await pushGitHubFile({
      token: params.token,
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      path: cleanNew,
      content: params.contentOverride ?? sourceFile.content,
      message: params.message || `Rename/Move ${cleanOld} -> ${cleanNew}`,
    });
    if (pushed.status !== 'pushed') {
      throw new Error('写入目标文件失败');
    }
    const delResp = await githubApiFetch(
      params.token,
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodeGitHubPath(cleanOld)}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: params.message || `Remove old path ${cleanOld}`,
          sha: sourceFile.sha,
          branch: params.branch,
        }),
      }
    );
    if (!delResp.ok) {
      throw new Error('新文件已创建，但删除旧文件失败，请检查仓库权限');
    }
    return {
      path: cleanNew,
      sha: pushed.sha,
      htmlUrl:
        pushed.html_url ||
        `${cfg.webBase}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/src/branch/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanNew)}`,
    };
  }

  const { headCommitSha, baseTreeSha, treeEntries } = await getBranchHeadAndTree(
    params.token,
    params.owner,
    params.repo,
    params.branch
  );

  const sourceEntry = treeEntries.find((e) => e.path === cleanOld && e.type === 'blob');
  if (!sourceEntry || !sourceEntry.sha) {
    throw new Error(`远程仓库中找不到源文件：${cleanOld}`);
  }

  if (params.expectedSourceSha && sourceEntry.sha !== params.expectedSourceSha) {
    throw new Error('远程仓库中的源文件已被其他端修改，请先同步确认后再移动');
  }

  const collision = treeEntries.find((e) => e.path === cleanNew);
  if (collision) {
    throw new Error(`目标路径已存在文件：${cleanNew}，已中止移动以防误覆盖`);
  }

  const targetBlobSha =
    params.contentOverride !== undefined
      ? await createGitBlob(params.token, params.owner, params.repo, params.contentOverride)
      : sourceEntry.sha;

  await commitTreeAndFastForward({
    token: params.token,
    owner: params.owner,
    repo: params.repo,
    branch: params.branch,
    headCommitSha,
    baseTreeSha,
    treeUpdates: [
      {
        path: cleanOld,
        mode: sourceEntry.mode || '100644',
        type: 'blob',
        sha: null,
      },
      {
        path: cleanNew,
        mode: sourceEntry.mode || '100644',
        type: 'blob',
        sha: targetBlobSha,
      },
    ],
    message: params.message || `Rename/Move ${cleanOld} -> ${cleanNew}`,
  });

  return {
    path: cleanNew,
    sha: targetBlobSha,
    htmlUrl: `${cfg.webBase}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/blob/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanNew)}`,
  };
}

/**
 * Atomic single-commit Copy on GitHub via Git Data API:
 * - Preserves the original source file untouched and writes destPath in one commit
 */
export async function copyGitHubFileAtomic(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  sourcePath?: string;
  destPath: string;
  content?: string;
  message?: string;
}): Promise<{ path: string; sha: string; htmlUrl: string }> {
  const cfg = getSavedGitProviderConfig();
  const cleanDest = normalizeRepoFilePath(params.destPath);
  const cleanSource = params.sourcePath ? normalizeRepoFilePath(params.sourcePath) : undefined;
  if (!cleanDest) {
    throw new Error('目标文件路径不能为空');
  }

  if (cfg.provider === 'gitea') {
    const existingDest = await fetchGitHubFile(params.token, params.owner, params.repo, cleanDest, params.branch);
    if (existingDest) {
      throw new Error(`目标路径已存在文件：${cleanDest}，请更换副本路径`);
    }
    let contentToWrite = params.content;
    if (contentToWrite === undefined && cleanSource) {
      const srcFile = await fetchGitHubFile(params.token, params.owner, params.repo, cleanSource, params.branch);
      if (!srcFile) throw new Error(`远程仓库中找不到源文件：${cleanSource}`);
      contentToWrite = srcFile.content;
    }
    if (contentToWrite === undefined) {
      throw new Error('必须提供源路径或文件内容才能复制');
    }
    const pushed = await pushGitHubFile({
      token: params.token,
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      path: cleanDest,
      content: contentToWrite,
      message: params.message || `Copy ${cleanSource || 'document'} -> ${cleanDest}`,
    });
    if (pushed.status !== 'pushed') {
      throw new Error('复制到目标路径失败');
    }
    return {
      path: cleanDest,
      sha: pushed.sha,
      htmlUrl:
        pushed.html_url ||
        `${cfg.webBase}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/src/branch/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanDest)}`,
    };
  }

  const { headCommitSha, baseTreeSha, treeEntries } = await getBranchHeadAndTree(
    params.token,
    params.owner,
    params.repo,
    params.branch
  );

  const collision = treeEntries.find((e) => e.path === cleanDest);
  if (collision) {
    throw new Error(`目标路径已存在文件：${cleanDest}，请更换副本路径`);
  }

  let targetBlobSha: string;
  let mode = '100644';
  if (params.content !== undefined) {
    targetBlobSha = await createGitBlob(params.token, params.owner, params.repo, params.content);
  } else if (cleanSource) {
    const src = treeEntries.find((e) => e.path === cleanSource && e.type === 'blob');
    if (!src || !src.sha) {
      throw new Error(`远程仓库中找不到源文件：${cleanSource}`);
    }
    targetBlobSha = src.sha;
    mode = src.mode || '100644';
  } else {
    throw new Error('必须提供源路径或文件内容才能复制');
  }

  await commitTreeAndFastForward({
    token: params.token,
    owner: params.owner,
    repo: params.repo,
    branch: params.branch,
    headCommitSha,
    baseTreeSha,
    treeUpdates: [
      {
        path: cleanDest,
        mode,
        type: 'blob',
        sha: targetBlobSha,
      },
    ],
    message: params.message || `Copy ${cleanSource || 'document'} -> ${cleanDest}`,
  });

  return {
    path: cleanDest,
    sha: targetBlobSha,
    htmlUrl: `${cfg.webBase}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/blob/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanDest)}`,
  };
}

export interface PendingCommitDocItem {
  doc: DocItem;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  oldPath?: string;
  isUnbound: boolean;
  isPathMoved: boolean;
  isDeleted?: boolean;
  tombstoneId?: string;
}

function deduplicateTreePath(candidate: string, usedLower: Set<string>): string {
  const clean = normalizeRepoFilePath(candidate) || 'untitled.md';
  if (!usedLower.has(clean.toLowerCase())) {
    usedLower.add(clean.toLowerCase());
    return clean;
  }
  const dotIdx = clean.lastIndexOf('.');
  const stem = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  const ext = dotIdx > 0 ? clean.slice(dotIdx) : '.md';
  let n = 2;
  while (usedLower.has(`${stem} (${n})${ext}`.toLowerCase())) {
    n++;
  }
  const unique = `${stem} (${n})${ext}`;
  usedLower.add(unique.toLowerCase());
  return unique;
}

export function collectScopeDocIds(
  scopeId: string,
  docs: DocItem[],
  folders: FolderItem[]
): string[] {
  const activeDocs = docs.filter((d) => !d.trashed);
  if (scopeId === 'all') {
    return activeDocs.map((d) => d.id);
  }
  const folderIds = new Set(folders.map((f) => f.id));
  if (scopeId === 'unfiled') {
    return activeDocs
      .filter((d) => !d.folderId || !folderIds.has(d.folderId))
      .map((d) => d.id);
  }

  const childrenMap = new Map<string, FolderItem[]>();
  for (const f of folders) {
    if (f.parentId && f.parentId !== f.id && folderIds.has(f.parentId)) {
      const list = childrenMap.get(f.parentId) || [];
      list.push(f);
      childrenMap.set(f.parentId, list);
    }
  }

  const targetFolderIds = new Set<string>();
  const walk = (id: string) => {
    if (targetFolderIds.has(id)) return;
    targetFolderIds.add(id);
    for (const child of childrenMap.get(id) || []) {
      walk(child.id);
    }
  };
  if (folderIds.has(scopeId)) {
    walk(scopeId);
  }

  return activeDocs.filter((d) => d.folderId && targetFolderIds.has(d.folderId)).map((d) => d.id);
}

/**
 * Computes all active documents that have uncommitted local changes,
 * moved/renamed tree paths (when autoBindTree is enabled & not customPath),
 * or unbound docs mapped into the configured default repo tree.
 */
export function getPendingCommitDocs(
  docs: DocItem[],
  folders: FolderItem[],
  prefs: GitSyncPreferences,
  currentApiBase?: string,
  options?: {
    includeUnboundEvenIfDisabled?: boolean;
    targetRepoFull?: string;
    targetBranch?: string;
    customPathByDocId?: Record<string, string>;
    forceDocIds?: string[];
  }
): PendingCommitDocItem[] {
  const cfg = getSavedGitProviderConfig();
  const activeApiBase = currentApiBase || cfg.apiBase;
  const activeDocs = docs.filter((d) => !d.trashed);
  const forceSet = options?.forceDocIds ? new Set(options.forceDocIds) : null;

  const effectiveRepoFull = options?.targetRepoFull || prefs.defaultRepoFull;
  const effectiveBranch = options?.targetBranch || prefs.defaultBranch || 'main';
  const [defOwner, defRepo] = effectiveRepoFull ? effectiveRepoFull.split('/') : ['', ''];
  const hasDefaultRepo = Boolean(defOwner && defRepo && effectiveBranch);

  const boundActive = activeDocs.filter(
    (d) => d.githubSync && (!d.githubSync.apiBase || d.githubSync.apiBase === activeApiBase)
  );

  // Determine which bound docs stay at their current synced path vs follow a new tree path
  const usedPaths = new Set<string>();
  const movingBoundDocs: Array<{ doc: DocItem; desiredPath: string }> = [];
  const fixedPending: PendingCommitDocItem[] = [];

  const ws = getActiveWorkspace();
  const isVault = isVaultWorkspace(ws);
  const wsRootPath = normalizeRootPath(ws.gitBinding?.rootPath);

  if (isVault) {
    const boundPending: PendingCommitDocItem[] = [];
    for (const doc of boundActive) {
      const sync = doc.githubSync!;
      const folderPath = deriveVaultFolderPath(doc, folders);
      const sig = buildVaultPayloadSig(doc.title, folderPath);
      const metaChanged = sync.vaultPayloadSig !== undefined && sync.vaultPayloadSig !== sig;
      if (doc.content !== sync.lastSyncedContent || metaChanged || forceSet?.has(doc.id)) {
        boundPending.push({
          doc,
          owner: sync.owner,
          repo: sync.repo,
          branch: sync.branch,
          path: normalizeRepoFilePath(sync.path),
          isUnbound: false,
          isPathMoved: false,
        });
      }
    }
    const unboundVaultPending: PendingCommitDocItem[] = [];
    if ((prefs.autoBindTree || options?.includeUnboundEvenIfDisabled) && hasDefaultRepo) {
      for (const doc of activeDocs) {
        if (doc.githubSync) continue;
        unboundVaultPending.push({
          doc,
          owner: defOwner,
          repo: defRepo,
          branch: effectiveBranch,
          path: buildOpaqueObjectPath('pending', wsRootPath),
          isUnbound: true,
          isPathMoved: false,
        });
      }
    }
    const deletedVaultPending: PendingCommitDocItem[] = [];
    const seenDelKeys = new Set<string>();
    for (const doc of docs) {
      if (
        !doc.trashed ||
        !doc.githubSync ||
        (doc.githubSync.apiBase && doc.githubSync.apiBase !== activeApiBase)
      ) {
        continue;
      }
      const sync = doc.githubSync;
      const cleanPath = normalizeRepoFilePath(sync.path);
      const delKey = `${sync.owner}/${sync.repo}::${sync.branch}::${cleanPath}`.toLowerCase();
      if (seenDelKeys.has(delKey)) continue;
      seenDelKeys.add(delKey);
      deletedVaultPending.push({
        doc,
        owner: sync.owner,
        repo: sync.repo,
        branch: sync.branch,
        path: cleanPath,
        isUnbound: false,
        isPathMoved: false,
        isDeleted: true,
      });
    }
    const vaultTombstones = getPendingRemoteDeletes().filter(
      (t) => !t.apiBase || t.apiBase === activeApiBase
    );
    for (const t of vaultTombstones) {
      const cleanPath = normalizeRepoFilePath(t.path);
      const delKey = `${t.owner}/${t.repo}::${t.branch}::${cleanPath}`.toLowerCase();
      if (seenDelKeys.has(delKey)) continue;
      seenDelKeys.add(delKey);
      deletedVaultPending.push({
        doc: {
          id: t.id,
          title: t.title,
          content: '',
          createdAt: t.deletedAt,
          updatedAt: t.deletedAt,
          trashed: true,
          githubSync: {
            owner: t.owner,
            repo: t.repo,
            branch: t.branch,
            path: cleanPath,
            lastSyncedSha: t.lastSyncedSha,
            lastSyncedContent: '',
            lastSyncedAt: t.deletedAt,
            provider: t.provider,
            apiBase: t.apiBase,
          },
        },
        owner: t.owner,
        repo: t.repo,
        branch: t.branch,
        path: cleanPath,
        isUnbound: false,
        isPathMoved: false,
        isDeleted: true,
        tombstoneId: t.id,
      });
    }
    return [...boundPending, ...unboundVaultPending, ...deletedVaultPending];
  }

  for (const doc of boundActive) {
    const sync = doc.githubSync!;
    const currentPath = normalizeRepoFilePath(sync.path);
    const explicitOverride = options?.customPathByDocId?.[doc.id]
      ? normalizeRepoFilePath(options.customPathByDocId[doc.id])
      : '';
    const matchesDefaultRepo =
      !hasDefaultRepo ||
      (`${sync.owner}/${sync.repo}`.toLowerCase() === effectiveRepoFull.toLowerCase() &&
        sync.branch === effectiveBranch);
    const shouldFollowTree =
      !explicitOverride && prefs.autoBindTree && !sync.customPath && matchesDefaultRepo;
    const canonicalTreePath = explicitOverride
      ? explicitOverride
      : shouldFollowTree
        ? normalizeRepoFilePath(deriveDocTreePath(doc, folders, wsRootPath))
        : currentPath;

    if ((explicitOverride || shouldFollowTree) && canonicalTreePath && canonicalTreePath !== currentPath) {
      movingBoundDocs.push({ doc, desiredPath: canonicalTreePath });
    } else {
      if (matchesDefaultRepo) {
        usedPaths.add(currentPath.toLowerCase());
      }
      if (doc.content !== sync.lastSyncedContent || forceSet?.has(doc.id)) {
        fixedPending.push({
          doc,
          owner: sync.owner,
          repo: sync.repo,
          branch: sync.branch,
          path: currentPath,
          isUnbound: false,
          isPathMoved: false,
        });
      }
    }
  }

  const movedPending: PendingCommitDocItem[] = [];
  for (const { doc, desiredPath } of movingBoundDocs) {
    const sync = doc.githubSync!;
    const oldPath = normalizeRepoFilePath(sync.path);
    const finalPath = deduplicateTreePath(desiredPath, usedPaths);
    const isActuallyMoved = finalPath !== oldPath;
    if (isActuallyMoved || doc.content !== sync.lastSyncedContent) {
      movedPending.push({
        doc,
        owner: sync.owner,
        repo: sync.repo,
        branch: sync.branch,
        path: finalPath,
        oldPath: isActuallyMoved ? oldPath : undefined,
        isUnbound: false,
        isPathMoved: isActuallyMoved,
      });
    }
  }

  const unboundPending: PendingCommitDocItem[] = [];
  if ((prefs.autoBindTree || options?.includeUnboundEvenIfDisabled) && hasDefaultRepo) {
    for (const doc of activeDocs) {
      if (doc.githubSync) continue;
      const explicitOverride = options?.customPathByDocId?.[doc.id]
        ? normalizeRepoFilePath(options.customPathByDocId[doc.id])
        : '';
      const rawCandidate = explicitOverride || deriveDocTreePath(doc, folders, wsRootPath);
      const finalPath = explicitOverride
        ? rawCandidate
        : deduplicateTreePath(rawCandidate, usedPaths);
      if (explicitOverride) usedPaths.add(finalPath.toLowerCase());
      unboundPending.push({
        doc,
        owner: defOwner,
        repo: defRepo,
        branch: effectiveBranch,
        path: finalPath,
        isUnbound: true,
        isPathMoved: false,
      });
    }
  }

  // Pending remote deletions: trashed synced docs + permanent-delete tombstones
  const deletedPending: PendingCommitDocItem[] = [];
  const seenDeleteKeys = new Set<string>();

  const trashedSyncedDocs = docs.filter(
    (d) =>
      d.trashed &&
      d.githubSync &&
      (!d.githubSync.apiBase || d.githubSync.apiBase === activeApiBase)
  );
  for (const doc of trashedSyncedDocs) {
    const sync = doc.githubSync!;
    const cleanPath = normalizeRepoFilePath(sync.path);
    const delKey = `${sync.owner}/${sync.repo}::${sync.branch}::${cleanPath}`.toLowerCase();
    // Skip if an active doc already occupies this exact path in the same repo/branch
    const occupiedByActive = boundActive.some(
      (a) =>
        a.githubSync!.owner.toLowerCase() === sync.owner.toLowerCase() &&
        a.githubSync!.repo.toLowerCase() === sync.repo.toLowerCase() &&
        a.githubSync!.branch === sync.branch &&
        normalizeRepoFilePath(a.githubSync!.path).toLowerCase() === cleanPath.toLowerCase()
    );
    if (occupiedByActive || seenDeleteKeys.has(delKey)) continue;
    seenDeleteKeys.add(delKey);
    deletedPending.push({
      doc,
      owner: sync.owner,
      repo: sync.repo,
      branch: sync.branch,
      path: cleanPath,
      isUnbound: false,
      isPathMoved: false,
      isDeleted: true,
    });
  }

  const tombstones = getPendingRemoteDeletes().filter(
    (t) => !t.apiBase || t.apiBase === activeApiBase
  );
  for (const t of tombstones) {
    const cleanPath = normalizeRepoFilePath(t.path);
    const delKey = `${t.owner}/${t.repo}::${t.branch}::${cleanPath}`.toLowerCase();
    const occupiedByActive = boundActive.some(
      (a) =>
        a.githubSync!.owner.toLowerCase() === t.owner.toLowerCase() &&
        a.githubSync!.repo.toLowerCase() === t.repo.toLowerCase() &&
        a.githubSync!.branch === t.branch &&
        normalizeRepoFilePath(a.githubSync!.path).toLowerCase() === cleanPath.toLowerCase()
    );
    if (occupiedByActive || seenDeleteKeys.has(delKey)) continue;
    seenDeleteKeys.add(delKey);
    deletedPending.push({
      doc: {
        id: `tombstone:${t.id}`,
        title: t.title,
        content: t.lastSyncedContent,
        createdAt: t.deletedAt,
        updatedAt: t.deletedAt,
        trashed: true,
        githubSync: {
          owner: t.owner,
          repo: t.repo,
          branch: t.branch,
          path: cleanPath,
          lastSyncedSha: t.lastSyncedSha,
          lastSyncedContent: t.lastSyncedContent,
          lastSyncedAt: t.deletedAt,
          provider: t.provider,
          apiBase: t.apiBase,
        },
      },
      owner: t.owner,
      repo: t.repo,
      branch: t.branch,
      path: cleanPath,
      isUnbound: false,
      isPathMoved: false,
      isDeleted: true,
      tombstoneId: t.id,
    });
  }

  return [...fixedPending, ...movedPending, ...unboundPending, ...deletedPending];
}

export interface WorkspaceTreeCommitConflict {
  doc: DocItem;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  remoteSha: string;
  remoteContent: string;
  htmlUrl?: string;
  reason?:
    | 'diverged'
    | 'new_file_collision'
    | 'move_source_changed'
    | 'move_dest_collision'
    | 'remote_modified_local_deleted'
    | 'remote_deleted_local_modified';
  oldPath?: string;
  oldSha?: string;
  tombstoneId?: string;
}

export interface WorkspaceTreeCommitResult {
  committed: Array<{ docId: string; githubSync: GitHubSyncMeta }>;
  deleted: Array<{
    docId?: string;
    tombstoneId?: string;
    owner: string;
    repo: string;
    branch: string;
    path: string;
  }>;
  conflicts: WorkspaceTreeCommitConflict[];
  errors: Array<{ docId?: string; docTitle?: string; path?: string; message: string }>;
  upToDateCount: number;
}

/**
 * Commits & pushes pending workspace tree changes (full tree, scoped folder, or single doc).
 * - Handles new files (Add), modified files, AND atomic path moves/renames across folders.
 * - On GitHub / GHE: groups changes per (owner/repo/branch) into a single atomic Git Commit.
 * - On Gitea / Forgejo: pushes safely per file via Contents API with SHA checks.
 * - Always records partial successes cleanly and never silently overwrites diverged remote files.
 */
export async function commitVaultWorkspaceChanges(params: {
  token: string;
  docs: DocItem[];
  folders: FolderItem[];
  prefs: GitSyncPreferences;
  onlyDocIds?: string[];
  includeUnboundEvenIfDisabled?: boolean;
  targetRepoFull?: string;
  targetBranch?: string;
  forceDocIds?: string[];
  onProgress?: (info: SyncProgressState) => void;
}): Promise<WorkspaceTreeCommitResult> {
  const ws = getActiveWorkspace();
  const dek = vaultSession.getDek(ws.id) || (await vaultSession.hydrateDek(ws.id));
  if (!dek) {
    throw new Error(`${VAULT_LOCKED_PREFIX} 请先输入加密口令解锁加密空间`);
  }
  const cfg = getSavedGitProviderConfig();
  const wsRootPath = normalizeRootPath(ws.gitBinding?.rootPath);

  let pending = getPendingCommitDocs(params.docs, params.folders, params.prefs, cfg.apiBase, {
    includeUnboundEvenIfDisabled: params.includeUnboundEvenIfDisabled,
    targetRepoFull: params.targetRepoFull,
    targetBranch: params.targetBranch,
    forceDocIds: params.forceDocIds,
  });
  if (params.onlyDocIds) {
    const idSet = new Set(params.onlyDocIds);
    pending = pending.filter((p) => idSet.has(p.doc.id));
  }

  const result: WorkspaceTreeCommitResult = {
    committed: [],
    deleted: [],
    conflicts: [],
    errors: [],
    upToDateCount: 0,
  };
  if (pending.length === 0) return result;

  const groups = new Map<string, PendingCommitDocItem[]>();
  for (const item of pending) {
    const key = `${item.owner}/${item.repo}::${item.branch}`;
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
  }

  for (const [, items] of groups.entries()) {
    const { owner, repo, branch } = items[0];
    // Neutral commit message — never leaks titles, paths, or folder names
    const commitMsg = `vault sync (${items.length} file${items.length > 1 ? 's' : ''})`;

    // Ensure vault-meta.json exists on remote before pushing ciphertext objects
    if (ws.vaultMeta) {
      try {
        const remoteMeta = await fetchRemoteVaultMeta({
          token: params.token,
          owner,
          repo,
          branch,
          rootPath: wsRootPath,
        });
        if (!remoteMeta.exists) {
          await pushRemoteVaultMeta({
            token: params.token,
            owner,
            repo,
            branch,
            rootPath: wsRootPath,
            meta: ws.vaultMeta,
          });
        }
      } catch (err) {
        result.errors.push({
          path: buildVaultMetaPath(wsRootPath),
          message: err instanceof Error ? err.message : '同步 vault-meta.json 失败',
        });
        continue;
      }
    }

    const useAtomicGitData = cfg.provider !== 'gitea';
    let branchReady = false;
    let headCommitSha = '';
    let baseTreeSha = '';
    let entryByPath = new Map<string, GitTreeEntry>();

    if (useAtomicGitData) {
      try {
        const branchState = await getBranchHeadAndTree(params.token, owner, repo, branch);
        headCommitSha = branchState.headCommitSha;
        baseTreeSha = branchState.baseTreeSha;
        entryByPath = new Map(
          branchState.treeEntries.filter((e) => e.type === 'blob' && e.sha).map((e) => [e.path, e])
        );
        branchReady = true;
      } catch {
        branchReady = false;
      }
    }

    const treeUpdates: GitTreeEntry[] = [];
    const preparedCommits: Array<{
      docId: string;
      path: string;
      sha: string;
      content: string;
      vaultPayloadSig: string;
    }> = [];
    const preparedDeletes: Array<{ docId?: string; tombstoneId?: string; path: string }> = [];

    let vaultItemIdx = 0;
    for (const item of items) {
      vaultItemIdx++;
      params.onProgress?.({
        phase: item.isDeleted ? 'uploading' : 'encrypting',
        label: item.isDeleted ? '正在检查待删除对象...' : '正在加密并上传对象...',
        done: vaultItemIdx - 1,
        total: items.length,
        currentPath: item.path,
      });
      try {
        if (item.isDeleted) {
          const cleanPath = normalizeRepoFilePath(item.path);
          if (branchReady) {
            const remoteEntry = entryByPath.get(cleanPath);
            if (!remoteEntry?.sha) {
              result.deleted.push({
                docId: item.tombstoneId ? undefined : item.doc.id,
                tombstoneId: item.tombstoneId,
                owner,
                repo,
                branch,
                path: cleanPath,
              });
              continue;
            }
            if (item.doc.githubSync && remoteEntry.sha !== item.doc.githubSync.lastSyncedSha) {
              const remoteFile = await fetchGitHubFile(params.token, owner, repo, cleanPath, branch);
              let remotePlain = remoteFile?.content || '';
              if (remoteFile && isVaultEnvelope(remoteFile.content)) {
                try {
                  const decoded = await decryptVaultObject(
                    dek,
                    extractObjectIdFromPath(cleanPath),
                    remoteFile.content
                  );
                  remotePlain = decoded.content;
                } catch {
                  // leave raw envelope if decrypt fails
                }
              }
              if (remoteFile && remotePlain !== item.doc.githubSync.lastSyncedContent) {
                result.conflicts.push({
                  doc: item.doc,
                  owner,
                  repo,
                  branch,
                  path: cleanPath,
                  remoteSha: remoteFile.sha,
                  remoteContent: remotePlain,
                  htmlUrl: remoteFile.html_url,
                  reason: 'remote_modified_local_deleted',
                  tombstoneId: item.tombstoneId,
                });
                continue;
              }
            }
            treeUpdates.push({
              path: cleanPath,
              mode: remoteEntry.mode || '100644',
              type: 'blob',
              sha: null,
            });
            preparedDeletes.push({
              docId: item.tombstoneId ? undefined : item.doc.id,
              tombstoneId: item.tombstoneId,
              path: cleanPath,
            });
          } else {
            const remoteDel = await fetchGitHubFile(params.token, owner, repo, cleanPath, branch);
            if (!remoteDel) {
              result.deleted.push({
                docId: item.tombstoneId ? undefined : item.doc.id,
                tombstoneId: item.tombstoneId,
                owner,
                repo,
                branch,
                path: cleanPath,
              });
              continue;
            }
            const delResp = await githubApiFetch(
              params.token,
              `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeGitHubPath(cleanPath)}`,
              {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  message: commitMsg,
                  sha: remoteDel.sha,
                  branch,
                }),
              }
            );
            if (!delResp.ok) {
              throw new Error(`删除云端密文失败 (HTTP ${delResp.status})`);
            }
            result.deleted.push({
              docId: item.tombstoneId ? undefined : item.doc.id,
              tombstoneId: item.tombstoneId,
              owner,
              repo,
              branch,
              path: cleanPath,
            });
          }
          continue;
        }

        const isExistingBound = Boolean(item.doc.githubSync && !item.isUnbound);
        const objectId = isExistingBound
          ? extractObjectIdFromPath(item.doc.githubSync!.path)
          : await computeOpaqueObjectId(item.doc.id);
        const targetPath = isExistingBound
          ? normalizeRepoFilePath(item.doc.githubSync!.path)
          : buildOpaqueObjectPath(objectId, wsRootPath);

        // Conflict check against remote `.enc` SHA before encrypting & uploading
        let existingRemoteSha: string | undefined;
        if (branchReady) {
          const remoteEntry = entryByPath.get(targetPath);
          existingRemoteSha = remoteEntry?.sha;
          if (
            isExistingBound &&
            remoteEntry?.sha &&
            remoteEntry.sha !== item.doc.githubSync!.lastSyncedSha
          ) {
            const remoteFile = await fetchGitHubFile(params.token, owner, repo, targetPath, branch);
            if (remoteFile && isVaultEnvelope(remoteFile.content)) {
              const decoded = await decryptVaultObject(dek, objectId, remoteFile.content);
              if (
                decoded.content !== item.doc.content &&
                decoded.content !== item.doc.githubSync!.lastSyncedContent
              ) {
                result.conflicts.push({
                  doc: item.doc,
                  owner,
                  repo,
                  branch,
                  path: targetPath,
                  remoteSha: remoteFile.sha,
                  remoteContent: decoded.content,
                  htmlUrl: remoteFile.html_url,
                  reason: 'diverged',
                });
                continue;
              }
            }
          }
        } else {
          const remoteFile = await fetchGitHubFile(params.token, owner, repo, targetPath, branch);
          existingRemoteSha = remoteFile?.sha;
          if (
            isExistingBound &&
            remoteFile &&
            remoteFile.sha !== item.doc.githubSync!.lastSyncedSha &&
            isVaultEnvelope(remoteFile.content)
          ) {
            const decoded = await decryptVaultObject(dek, objectId, remoteFile.content);
            if (
              decoded.content !== item.doc.content &&
              decoded.content !== item.doc.githubSync!.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: targetPath,
                remoteSha: remoteFile.sha,
                remoteContent: decoded.content,
                htmlUrl: remoteFile.html_url,
                reason: 'diverged',
              });
              continue;
            }
          }
        }

        const folderPath = deriveVaultFolderPath(item.doc, params.folders);
        const payloadSig = buildVaultPayloadSig(item.doc.title, folderPath);
        const envelopeJson = await encryptVaultObject(dek, objectId, {
          path: targetPath,
          title: item.doc.title,
          folderPath,
          content: item.doc.content,
          updatedAt: item.doc.updatedAt,
        });

        if (branchReady) {
          const blobSha = await createGitBlob(params.token, owner, repo, envelopeJson);
          treeUpdates.push({
            path: targetPath,
            mode: '100644',
            type: 'blob',
            sha: blobSha,
          });
          preparedCommits.push({
            docId: item.doc.id,
            path: targetPath,
            sha: blobSha,
            content: item.doc.content,
            vaultPayloadSig: payloadSig,
          });
        } else {
          const pushed = await pushGitHubFile({
            token: params.token,
            owner,
            repo,
            branch,
            path: targetPath,
            content: envelopeJson,
            sha: existingRemoteSha,
            message: commitMsg,
          });
          if (pushed.status === 'conflict') {
            let remotePlain = pushed.remoteContent;
            if (isVaultEnvelope(pushed.remoteContent)) {
              try {
                const decoded = await decryptVaultObject(dek, objectId, pushed.remoteContent);
                remotePlain = decoded.content;
              } catch {
                // ignore
              }
            }
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: targetPath,
              remoteSha: pushed.remoteSha,
              remoteContent: remotePlain,
              htmlUrl: pushed.html_url,
              reason: isExistingBound ? 'diverged' : 'new_file_collision',
            });
          } else {
            result.committed.push({
              docId: item.doc.id,
              githubSync: {
                owner,
                repo,
                branch,
                path: pushed.path,
                lastSyncedSha: pushed.sha,
                lastSyncedContent: item.doc.content,
                lastSyncedAt: Date.now(),
                htmlUrl: pushed.html_url,
                provider: cfg.provider,
                apiBase: cfg.apiBase,
                vaultPayloadSig: payloadSig,
              },
            });
          }
        }
      } catch (err) {
        result.errors.push({
          docId: item.doc.id,
          docTitle: item.doc.title,
          path: item.path,
          message: err instanceof Error ? err.message : '加密上传失败',
        });
      }
    }

    if (branchReady && treeUpdates.length > 0) {
      params.onProgress?.({
        phase: 'committing',
        label: '正在创建远程 Commit 并更新分支...',
        done: items.length,
        total: items.length,
        detail: `${treeUpdates.length} 个变更`,
      });
      try {
        await commitTreeAndFastForward({
          token: params.token,
          owner,
          repo,
          branch,
          headCommitSha,
          baseTreeSha,
          treeUpdates,
          message: commitMsg,
        });
        const now = Date.now();
        for (const pc of preparedCommits) {
          result.committed.push({
            docId: pc.docId,
            githubSync: {
              owner,
              repo,
              branch,
              path: pc.path,
              lastSyncedSha: pc.sha,
              lastSyncedContent: pc.content,
              lastSyncedAt: now,
              htmlUrl: `${cfg.webBase}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeGitHubPath(branch)}/${encodeGitHubPath(pc.path)}`,
              provider: cfg.provider,
              apiBase: cfg.apiBase,
              vaultPayloadSig: pc.vaultPayloadSig,
            },
          });
        }
        for (const pd of preparedDeletes) {
          result.deleted.push({
            docId: pd.docId,
            tombstoneId: pd.tombstoneId,
            owner,
            repo,
            branch,
            path: pd.path,
          });
        }
      } catch (err) {
        result.errors.push({
          path: `${owner}/${repo}@${branch}`,
          message: err instanceof Error ? err.message : '加密空间提交失败',
        });
      }
    }
  }

  return result;
}

export async function commitWorkspaceTreeChanges(params: {
  token: string;
  docs: DocItem[];
  folders: FolderItem[];
  prefs: GitSyncPreferences;
  message?: string;
  onlyDocIds?: string[];
  includeUnboundEvenIfDisabled?: boolean;
  targetRepoFull?: string;
  targetBranch?: string;
  customPathByDocId?: Record<string, string>;
  forceDocIds?: string[];
  onProgress?: (info: SyncProgressState) => void;
}): Promise<WorkspaceTreeCommitResult> {
  if (isVaultWorkspace()) {
    return commitVaultWorkspaceChanges(params);
  }
  const cfg = getSavedGitProviderConfig();
  let pending = getPendingCommitDocs(params.docs, params.folders, params.prefs, cfg.apiBase, {
    includeUnboundEvenIfDisabled: params.includeUnboundEvenIfDisabled,
    targetRepoFull: params.targetRepoFull,
    targetBranch: params.targetBranch,
    customPathByDocId: params.customPathByDocId,
    forceDocIds: params.forceDocIds,
  });
  if (params.onlyDocIds) {
    const idSet = new Set(params.onlyDocIds);
    pending = pending.filter((p) => idSet.has(p.doc.id));
  }

  const result: WorkspaceTreeCommitResult = {
    committed: [],
    deleted: [],
    conflicts: [],
    errors: [],
    upToDateCount: 0,
  };

  if (pending.length === 0) return result;

  // Group by owner/repo/branch
  const groups = new Map<string, PendingCommitDocItem[]>();
  for (const item of pending) {
    const key = `${item.owner}/${item.repo}::${item.branch}`;
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
  }

  for (const [, items] of groups.entries()) {
    const { owner, repo, branch } = items[0];
    const commitMsg =
      params.message?.trim() ||
      (items.length === 1
        ? items[0].isPathMoved && items[0].oldPath
          ? `Move ${items[0].oldPath} -> ${items[0].path}`
          : `${items[0].isUnbound ? 'Add' : 'Commit'} ${items[0].path}`
        : `Commit ${items.length} changes from workspace tree`);

    if (cfg.provider === 'gitea') {
      for (const item of items) {
        try {
          if (item.isDeleted) {
            const remoteDel = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
            if (!remoteDel) {
              result.deleted.push({
                docId: item.tombstoneId ? undefined : item.doc.id,
                tombstoneId: item.tombstoneId,
                owner,
                repo,
                branch,
                path: item.path,
              });
              continue;
            }
            if (
              item.doc.githubSync &&
              remoteDel.sha !== item.doc.githubSync.lastSyncedSha &&
              remoteDel.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: remoteDel.sha,
                remoteContent: remoteDel.content,
                htmlUrl: remoteDel.html_url,
                reason: 'remote_modified_local_deleted',
                tombstoneId: item.tombstoneId,
              });
              continue;
            }
            const delResp = await githubApiFetch(
              params.token,
              `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeGitHubPath(item.path)}`,
              {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  message: commitMsg,
                  sha: remoteDel.sha,
                  branch,
                }),
              }
            );
            if (!delResp.ok) {
              const errData = await parseJsonSafe<{ message?: string }>(delResp);
              throw new Error(errData?.message || `删除远程文件 ${item.path} 失败`);
            }
            result.deleted.push({
              docId: item.tombstoneId ? undefined : item.doc.id,
              tombstoneId: item.tombstoneId,
              owner,
              repo,
              branch,
              path: item.path,
            });
            continue;
          }

          if (item.isPathMoved && item.oldPath) {
            const oldRemote = await fetchGitHubFile(
              params.token,
              owner,
              repo,
              item.oldPath,
              branch
            );
            if (
              oldRemote &&
              item.doc.githubSync &&
              oldRemote.sha !== item.doc.githubSync.lastSyncedSha &&
              oldRemote.content !== item.doc.content &&
              oldRemote.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.oldPath,
                remoteSha: oldRemote.sha,
                remoteContent: oldRemote.content,
                htmlUrl: oldRemote.html_url,
                reason: 'move_source_changed',
              });
              continue;
            }
            const destRemote = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
            if (destRemote && destRemote.content !== item.doc.content) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: destRemote.sha,
                remoteContent: destRemote.content,
                htmlUrl: destRemote.html_url,
                reason: 'move_dest_collision',
                oldPath: item.oldPath,
                oldSha: oldRemote?.sha,
              });
              continue;
            }

            let pushedPath = destRemote?.path || item.path;
            let pushedSha = destRemote?.sha || '';
            let pushedUrl = destRemote?.html_url;
            if (!destRemote) {
              const pushedNew = await pushGitHubFile({
                token: params.token,
                owner,
                repo,
                branch,
                path: item.path,
                content: item.doc.content,
                message: commitMsg,
              });
              if (pushedNew.status === 'conflict') {
                result.conflicts.push({
                  doc: item.doc,
                  owner,
                  repo,
                  branch,
                  path: item.path,
                  remoteSha: pushedNew.remoteSha,
                  remoteContent: pushedNew.remoteContent,
                  htmlUrl: pushedNew.html_url,
                  reason: 'move_dest_collision',
                  oldPath: item.oldPath,
                  oldSha: oldRemote?.sha,
                });
                continue;
              }
              pushedPath = pushedNew.path;
              pushedSha = pushedNew.sha;
              pushedUrl = pushedNew.html_url;
            }

            if (oldRemote) {
              const delResp = await githubApiFetch(
                params.token,
                `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeGitHubPath(item.oldPath)}`,
                {
                  method: 'DELETE',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    message: `Remove moved source ${item.oldPath}`,
                    sha: oldRemote.sha,
                    branch,
                  }),
                }
              ).catch(() => null);
              if (!delResp || !delResp.ok) {
                result.errors.push({
                  docId: item.doc.id,
                  docTitle: item.doc.title,
                  path: item.oldPath,
                  message: `新路径 ${pushedPath} 已写入，但删除旧路径 ${item.oldPath} 失败，请检查仓库权限后手动清理`,
                });
              }
            }

            result.committed.push({
              docId: item.doc.id,
              githubSync: {
                owner,
                repo,
                branch,
                path: pushedPath,
                lastSyncedSha: pushedSha,
                lastSyncedContent: item.doc.content,
                lastSyncedAt: Date.now(),
                htmlUrl: pushedUrl,
                provider: cfg.provider,
                apiBase: cfg.apiBase,
                customPath:
                  Boolean(params.customPathByDocId?.[item.doc.id]) || item.doc.githubSync?.customPath,
              },
            });
            continue;
          }

          const remote = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
          if (remote) {
            if (item.isUnbound) {
              if (remote.content === item.doc.content) {
                result.committed.push({
                  docId: item.doc.id,
                  githubSync: {
                    owner,
                    repo,
                    branch,
                    path: item.path,
                    lastSyncedSha: remote.sha,
                    lastSyncedContent: item.doc.content,
                    lastSyncedAt: Date.now(),
                    htmlUrl: remote.html_url,
                    provider: cfg.provider,
                    apiBase: cfg.apiBase,
                  },
                });
                result.upToDateCount++;
                continue;
              }
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: remote.sha,
                remoteContent: remote.content,
                htmlUrl: remote.html_url,
                reason: 'new_file_collision',
              });
              continue;
            }
            if (
              item.doc.githubSync &&
              remote.sha !== item.doc.githubSync.lastSyncedSha &&
              remote.content !== item.doc.content &&
              remote.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: remote.sha,
                remoteContent: remote.content,
                htmlUrl: remote.html_url,
                reason: 'diverged',
              });
              continue;
            }
          }

          const pushed = await pushGitHubFile({
            token: params.token,
            owner,
            repo,
            branch,
            path: item.path,
            content: item.doc.content,
            sha: remote?.sha,
            message: commitMsg,
          });
          if (pushed.status === 'conflict') {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: pushed.remoteSha,
              remoteContent: pushed.remoteContent,
              htmlUrl: pushed.html_url,
              reason: item.isUnbound ? 'new_file_collision' : 'diverged',
            });
          } else {
            result.committed.push({
              docId: item.doc.id,
              githubSync: {
                owner,
                repo,
                branch,
                path: pushed.path,
                lastSyncedSha: pushed.sha,
                lastSyncedContent: item.doc.content,
                lastSyncedAt: Date.now(),
                htmlUrl: pushed.html_url,
                provider: cfg.provider,
                apiBase: cfg.apiBase,
                customPath: item.doc.githubSync?.customPath,
              },
            });
          }
        } catch (err) {
          result.errors.push({
            docId: item.doc.id,
            docTitle: item.doc.title,
            path: item.path,
            message: err instanceof Error ? err.message : '推送失败',
          });
        }
      }
      continue;
    }

    // GitHub / GHE: try atomic single-commit via Git Data API
    let branchReady = true;
    let headCommitSha = '';
    let baseTreeSha = '';
    let treeEntries: GitTreeEntry[] = [];
    let branchInitError: string | null = null;
    try {
      const branchState = await getBranchHeadAndTree(params.token, owner, repo, branch);
      headCommitSha = branchState.headCommitSha;
      baseTreeSha = branchState.baseTreeSha;
      treeEntries = branchState.treeEntries;
    } catch (err) {
      branchReady = false;
      branchInitError = err instanceof Error ? err.message : '';
    }

    if (!branchReady) {
      const looksUninitialized =
        /empty|not found|无法读取分支|404|409/i.test(branchInitError || '');
      if (!looksUninitialized) {
        result.errors.push({
          path: `${owner}/${repo}@${branch}`,
          message: branchInitError || '无法读取远程分支状态，已安全中止提交',
        });
        continue;
      }

      const classified = await classifyNotFoundTreeError(params.token, owner, repo, branch);
      if (classified && !isEmptyRepoError(classified)) {
        result.errors.push({
          path: `${owner}/${repo}@${branch}`,
          message: classified.message.replace(/^(MISSING_BRANCH|REPO_NOT_FOUND):\s*/, ''),
        });
        continue;
      }

      // Empty repo / uninitialized branch fallback: push sequentially via Contents API with full collision checks
      let uninitIdx = 0;
      for (const item of items) {
        uninitIdx++;
        params.onProgress?.({
          phase: 'uploading',
          label: item.isDeleted ? '正在检查待删除文件...' : '正在初始化分支并上传文件...',
          done: uninitIdx - 1,
          total: items.length,
          currentPath: item.path,
        });
        try {
          if (item.isDeleted) {
            result.deleted.push({
              docId: item.tombstoneId ? undefined : item.doc.id,
              tombstoneId: item.tombstoneId,
              owner,
              repo,
              branch,
              path: item.path,
            });
            continue;
          }
          if (item.isPathMoved && item.oldPath) {
            result.errors.push({
              docId: item.doc.id,
              docTitle: item.doc.title,
              path: item.path,
              message: `远程分支 ${branch} 尚未初始化，无法移动旧路径 ${item.oldPath}`,
            });
            continue;
          }

          // Let real network/auth/5xx errors propagate instead of pretending the file doesn't exist
          const existing = await fetchGitHubFile(
            params.token,
            owner,
            repo,
            item.path,
            branch
          );

          if (existing) {
            if (item.isUnbound) {
              if (existing.content === item.doc.content) {
                result.committed.push({
                  docId: item.doc.id,
                  githubSync: {
                    owner,
                    repo,
                    branch,
                    path: item.path,
                    lastSyncedSha: existing.sha,
                    lastSyncedContent: item.doc.content,
                    lastSyncedAt: Date.now(),
                    htmlUrl: existing.html_url,
                    provider: cfg.provider,
                    apiBase: cfg.apiBase,
                    customPath: Boolean(params.customPathByDocId?.[item.doc.id]),
                  },
                });
                result.upToDateCount++;
                continue;
              }
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: existing.sha,
                remoteContent: existing.content,
                htmlUrl: existing.html_url,
                reason: 'new_file_collision',
              });
              continue;
            }
            if (
              item.doc.githubSync &&
              existing.sha !== item.doc.githubSync.lastSyncedSha &&
              existing.content !== item.doc.content &&
              existing.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: existing.sha,
                remoteContent: existing.content,
                htmlUrl: existing.html_url,
                reason: 'diverged',
              });
              continue;
            }
          }

          const pushed = await pushGitHubFile({
            token: params.token,
            owner,
            repo,
            branch,
            path: item.path,
            content: item.doc.content,
            sha: existing?.sha,
            message: commitMsg,
          });
          if (pushed.status === 'conflict') {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: pushed.remoteSha,
              remoteContent: pushed.remoteContent,
              htmlUrl: pushed.html_url,
              reason: item.isUnbound ? 'new_file_collision' : 'diverged',
            });
          } else {
            result.committed.push({
              docId: item.doc.id,
              githubSync: {
                owner,
                repo,
                branch,
                path: pushed.path,
                lastSyncedSha: pushed.sha,
                lastSyncedContent: item.doc.content,
                lastSyncedAt: Date.now(),
                htmlUrl: pushed.html_url,
                provider: cfg.provider,
                apiBase: cfg.apiBase,
                customPath:
                  Boolean(params.customPathByDocId?.[item.doc.id]) || item.doc.githubSync?.customPath,
              },
            });
          }
        } catch (err) {
          result.errors.push({
            docId: item.doc.id,
            docTitle: item.doc.title,
            path: item.path,
            message: err instanceof Error ? err.message : '推送失败',
          });
        }
      }
      continue;
    }

    const entryByPath = new Map(
      treeEntries.filter((e) => e.type === 'blob' && e.sha).map((e) => [e.path, e])
    );

    const treeUpdates: GitTreeEntry[] = [];
    const preparedCommits: Array<{
      docId: string;
      path: string;
      sha: string;
      content: string;
      customPath?: boolean;
    }> = [];
    const preparedDeletes: Array<{
      docId?: string;
      tombstoneId?: string;
      path: string;
    }> = [];
    // Track which paths are genuinely moving out AND passed source checks so chain moves
    // can never silently overwrite a destination whose outgoing move was blocked by a conflict.
    const confirmedMoves: Array<{
      item: PendingCommitDocItem;
      oldEntry?: GitTreeEntry;
      isCustom: boolean;
    }> = [];
    const actuallyVacatedOldPaths = new Set<string>();

    let itemIdx = 0;
    for (const item of items) {
      itemIdx++;
      params.onProgress?.({
        phase: 'uploading',
        label: '正在检查并上传变更文件...',
        done: itemIdx - 1,
        total: items.length,
        currentPath: item.path,
      });
      try {
        if (item.isDeleted) {
          const remoteEntry = entryByPath.get(item.path);
          if (!remoteEntry?.sha) {
            // Already deleted on remote -> cleanly clear pending state
            result.deleted.push({
              docId: item.tombstoneId ? undefined : item.doc.id,
              tombstoneId: item.tombstoneId,
              owner,
              repo,
              branch,
              path: item.path,
            });
            continue;
          }
          if (
            item.doc.githubSync &&
            remoteEntry.sha !== item.doc.githubSync.lastSyncedSha
          ) {
            const remoteFile = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
            if (
              remoteFile &&
              remoteFile.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: remoteFile.sha,
                remoteContent: remoteFile.content,
                htmlUrl: remoteFile.html_url,
                reason: 'remote_modified_local_deleted',
                tombstoneId: item.tombstoneId,
              });
              continue;
            }
          }
          treeUpdates.push({
            path: item.path,
            mode: remoteEntry.mode || '100644',
            type: 'blob',
            sha: null,
          });
          preparedDeletes.push({
            docId: item.tombstoneId ? undefined : item.doc.id,
            tombstoneId: item.tombstoneId,
            path: item.path,
          });
          continue;
        }

        const isCustom =
          Boolean(params.customPathByDocId?.[item.doc.id]) || Boolean(item.doc.githubSync?.customPath);
        if (item.isPathMoved && item.oldPath) {
          const oldEntry = entryByPath.get(item.oldPath);
          if (
            oldEntry?.sha &&
            item.doc.githubSync &&
            oldEntry.sha !== item.doc.githubSync.lastSyncedSha
          ) {
            const remoteOld = await fetchGitHubFile(params.token, owner, repo, item.oldPath, branch);
            if (
              remoteOld &&
              remoteOld.content !== item.doc.content &&
              remoteOld.content !== item.doc.githubSync.lastSyncedContent
            ) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.oldPath,
                remoteSha: remoteOld.sha,
                remoteContent: remoteOld.content,
                htmlUrl: remoteOld.html_url,
                reason: 'move_source_changed',
              });
              continue;
            }
          }
          confirmedMoves.push({ item, oldEntry, isCustom });
          actuallyVacatedOldPaths.add(item.oldPath);
          continue;
        }

        const remoteEntry = entryByPath.get(item.path);
        if (item.isUnbound && remoteEntry?.sha) {
          const remoteFile = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
          if (remoteFile && remoteFile.content === item.doc.content) {
            result.committed.push({
              docId: item.doc.id,
              githubSync: {
                owner,
                repo,
                branch,
                path: item.path,
                lastSyncedSha: remoteFile.sha,
                lastSyncedContent: item.doc.content,
                lastSyncedAt: Date.now(),
                htmlUrl: remoteFile.html_url,
                provider: cfg.provider,
                apiBase: cfg.apiBase,
                customPath: Boolean(params.customPathByDocId?.[item.doc.id]) || undefined,
              },
            });
            result.upToDateCount++;
            continue;
          }
          if (remoteFile) {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: remoteFile.sha,
              remoteContent: remoteFile.content,
              htmlUrl: remoteFile.html_url,
              reason: 'new_file_collision',
            });
            continue;
          }
        }

        if (
          !item.isUnbound &&
          item.doc.githubSync &&
          remoteEntry?.sha &&
          remoteEntry.sha !== item.doc.githubSync.lastSyncedSha
        ) {
          const remoteFile = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
          if (remoteFile) {
            if (remoteFile.content === item.doc.content) {
              result.committed.push({
                docId: item.doc.id,
                githubSync: {
                  owner,
                  repo,
                  branch,
                  path: item.path,
                  lastSyncedSha: remoteFile.sha,
                  lastSyncedContent: item.doc.content,
                  lastSyncedAt: Date.now(),
                  htmlUrl: remoteFile.html_url,
                  provider: cfg.provider,
                  apiBase: cfg.apiBase,
                  customPath: item.doc.githubSync.customPath,
                },
              });
              result.upToDateCount++;
              continue;
            }
            if (remoteFile.content !== item.doc.githubSync.lastSyncedContent) {
              result.conflicts.push({
                doc: item.doc,
                owner,
                repo,
                branch,
                path: item.path,
                remoteSha: remoteFile.sha,
                remoteContent: remoteFile.content,
                htmlUrl: remoteFile.html_url,
                reason: 'diverged',
              });
              continue;
            }
          }
        }

        const blobSha = await createGitBlob(params.token, owner, repo, item.doc.content);
        treeUpdates.push({
          path: item.path,
          mode: remoteEntry?.mode || '100644',
          type: 'blob',
          sha: blobSha,
        });
        preparedCommits.push({
          docId: item.doc.id,
          path: item.path,
          sha: blobSha,
          content: item.doc.content,
          customPath: isCustom || undefined,
        });
      } catch (err) {
        result.errors.push({
          docId: item.doc.id,
          docTitle: item.doc.title,
          path: item.path,
          message: err instanceof Error ? err.message : '准备提交数据失败',
        });
      }
    }

    // Second pass for moves: check destination collisions with fixed-point pruning so a blocked move
    // never frees its oldPath for another move to overwrite!
    let activeMoves = confirmedMoves;
    const blockedDestSet = new Set<string>();
    for (const cm of activeMoves) {
      try {
        const destEntry = entryByPath.get(cm.item.path);
        if (destEntry?.sha && !actuallyVacatedOldPaths.has(cm.item.path)) {
          const remoteDest = await fetchGitHubFile(params.token, owner, repo, cm.item.path, branch);
          if (remoteDest && remoteDest.content !== cm.item.doc.content) {
            result.conflicts.push({
              doc: cm.item.doc,
              owner,
              repo,
              branch,
              path: cm.item.path,
              remoteSha: remoteDest.sha,
              remoteContent: remoteDest.content,
              htmlUrl: remoteDest.html_url,
              reason: 'move_dest_collision',
              oldPath: cm.item.oldPath,
              oldSha: cm.oldEntry?.sha,
            });
            blockedDestSet.add(cm.item.doc.id);
            if (cm.item.oldPath) actuallyVacatedOldPaths.delete(cm.item.oldPath);
          }
        }
      } catch (err) {
        result.errors.push({
          docId: cm.item.doc.id,
          docTitle: cm.item.doc.title,
          path: cm.item.path,
          message: err instanceof Error ? err.message : '检查移动目标路径失败',
        });
        blockedDestSet.add(cm.item.doc.id);
        if (cm.item.oldPath) actuallyVacatedOldPaths.delete(cm.item.oldPath);
      }
    }

    // Propagate blocked moves backward along any chain (A->B blocked => B staying => any C->B blocked)
    let pruned = true;
    while (pruned) {
      pruned = false;
      for (const cm of activeMoves) {
        if (blockedDestSet.has(cm.item.doc.id)) continue;
        const destEntry = entryByPath.get(cm.item.path);
        if (destEntry?.sha && !actuallyVacatedOldPaths.has(cm.item.path)) {
          try {
            const remoteDest = await fetchGitHubFile(
              params.token,
              owner,
              repo,
              cm.item.path,
              branch
            );
            result.conflicts.push({
              doc: cm.item.doc,
              owner,
              repo,
              branch,
              path: cm.item.path,
              remoteSha: remoteDest?.sha || destEntry.sha,
              remoteContent: remoteDest?.content ?? '',
              htmlUrl: remoteDest?.html_url,
              reason: 'move_dest_collision',
              oldPath: cm.item.oldPath,
              oldSha: cm.oldEntry?.sha,
            });
          } catch (err) {
            result.errors.push({
              docId: cm.item.doc.id,
              docTitle: cm.item.doc.title,
              path: cm.item.path,
              message: err instanceof Error ? err.message : '读取链式移动目标冲突文件失败',
            });
          }
          blockedDestSet.add(cm.item.doc.id);
          if (cm.item.oldPath) actuallyVacatedOldPaths.delete(cm.item.oldPath);
          pruned = true;
        }
      }
    }
    activeMoves = activeMoves.filter((cm) => !blockedDestSet.has(cm.item.doc.id));

    for (const cm of activeMoves) {
      try {
        if (cm.oldEntry && cm.item.oldPath) {
          treeUpdates.push({
            path: cm.item.oldPath,
            mode: cm.oldEntry.mode || '100644',
            type: 'blob',
            sha: null,
          });
        }
        const contentChanged =
          !cm.item.doc.githubSync ||
          cm.item.doc.content !== cm.item.doc.githubSync.lastSyncedContent;
        const blobSha =
          !contentChanged && cm.oldEntry?.sha
            ? cm.oldEntry.sha
            : await createGitBlob(params.token, owner, repo, cm.item.doc.content);

        treeUpdates.push({
          path: cm.item.path,
          mode: cm.oldEntry?.mode || '100644',
          type: 'blob',
          sha: blobSha,
        });
        preparedCommits.push({
          docId: cm.item.doc.id,
          path: cm.item.path,
          sha: blobSha,
          content: cm.item.doc.content,
          customPath: cm.isCustom || undefined,
        });
      } catch (err) {
        result.errors.push({
          docId: cm.item.doc.id,
          docTitle: cm.item.doc.title,
          path: cm.item.path,
          message: err instanceof Error ? err.message : '准备移动提交数据失败',
        });
      }
    }

    // Deduplicate treeUpdates by path: a write (sha !== null) MUST always win over a delete (sha: null)
    // so chain moves / swaps (a.md->b.md, b.md->c.md) can never accidentally delete a newly written path.
    const dedupUpdatesMap = new Map<string, GitTreeEntry>();
    for (const entry of treeUpdates) {
      const existing = dedupUpdatesMap.get(entry.path);
      if (!existing) {
        dedupUpdatesMap.set(entry.path, entry);
      } else if (entry.sha !== null) {
        dedupUpdatesMap.set(entry.path, entry);
      }
    }
    const finalTreeUpdates = Array.from(dedupUpdatesMap.values());

    if (finalTreeUpdates.length > 0) {
      params.onProgress?.({
        phase: 'committing',
        label: '正在创建远程 Commit 并更新分支...',
        done: items.length,
        total: items.length,
        detail: `${finalTreeUpdates.length} 个变更`,
      });
      try {
        await commitTreeAndFastForward({
          token: params.token,
          owner,
          repo,
          branch,
          headCommitSha,
          baseTreeSha,
          treeUpdates: finalTreeUpdates,
          message: commitMsg,
        });

        const now = Date.now();
        for (const pc of preparedCommits) {
          result.committed.push({
            docId: pc.docId,
            githubSync: {
              owner,
              repo,
              branch,
              path: pc.path,
              lastSyncedSha: pc.sha,
              lastSyncedContent: pc.content,
              lastSyncedAt: now,
              htmlUrl: `${cfg.webBase}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeGitHubPath(branch)}/${encodeGitHubPath(pc.path)}`,
              provider: cfg.provider,
              apiBase: cfg.apiBase,
              customPath: pc.customPath,
            },
          });
        }
        for (const pd of preparedDeletes) {
          result.deleted.push({
            docId: pd.docId,
            tombstoneId: pd.tombstoneId,
            owner,
            repo,
            branch,
            path: pd.path,
          });
        }
      } catch (err) {
        result.errors.push({
          path: `${owner}/${repo}@${branch}`,
          message: err instanceof Error ? err.message : 'Git Tree 提交失败',
        });
      }
    }
  }

  return result;
}

export interface WorkspaceTreePullResult {
  updatedDocs: Array<{
    docId: string;
    content: string;
    title?: string;
    folderPath?: string;
    githubSync: GitHubSyncMeta;
  }>;
  importedDocs: Array<{
    title: string;
    folderPath?: string;
    content: string;
    owner: string;
    repo: string;
    branch: string;
    path: string;
    sha: string;
    htmlUrl?: string;
    provider: GitProviderType;
    apiBase: string;
    vaultPayloadSig?: string;
  }>;
  deletedDocs: Array<{
    docId: string;
    title: string;
    path: string;
  }>;
  conflicts: Array<{
    doc: DocItem;
    owner: string;
    repo: string;
    branch: string;
    path: string;
    remoteSha: string;
    remoteContent: string;
    htmlUrl?: string;
    reason?: 'diverged' | 'remote_deleted_local_modified';
  }>;
  upToDateCount: number;
  failedCount?: number;
  failedPaths?: string[];
}

export type WorkspacePullStrategy = 'merge' | 'overwrite_local';

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

export async function pullVaultWorkspaceFromGitHub(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  docs: DocItem[];
  strategy?: WorkspacePullStrategy;
  rootPath?: string;
  onProgress?: (info: SyncProgressState) => void;
}): Promise<WorkspaceTreePullResult> {
  const ws = getActiveWorkspace();
  const rootPath = normalizeRootPath(params.rootPath ?? ws.gitBinding?.rootPath);
  const strategy: WorkspacePullStrategy = params.strategy || 'merge';
  const cfg = getSavedGitProviderConfig();

  // Check remote vault-meta.json first so a new device can unlock with the same passphrase
  const remoteMeta = await fetchRemoteVaultMeta({
    token: params.token,
    owner: params.owner,
    repo: params.repo,
    branch: params.branch,
    rootPath,
  });
  if (remoteMeta.exists && remoteMeta.meta) {
    updateWorkspace(ws.id, { vaultMeta: remoteMeta.meta });
  }

  const dek = vaultSession.getDek(ws.id) || (await vaultSession.hydrateDek(ws.id));
  if (!dek) {
    throw new Error(`${VAULT_LOCKED_PREFIX} 请先输入加密口令解锁加密空间`);
  }

  params.onProgress?.({
    phase: 'preparing',
    label: '正在读取远程加密目录树...',
    done: 0,
    total: 0,
  });

  let remoteFiles: GitHubTreeFile[];
  try {
    remoteFiles = await fetchGitVaultTree(
      params.token,
      params.owner,
      params.repo,
      params.branch,
      rootPath
    );
  } catch (err) {
    if (isEmptyRepoError(err)) {
      return createEmptyPullResult();
    }
    throw err;
  }

  const boundByPath = new Map<string, DocItem>();
  const matchedLocalDocIds = new Set<string>();
  const wsRootLowerPrefix = rootPath ? `${rootPath.toLowerCase()}/` : '';
  for (const d of params.docs) {
    if (d.trashed || !d.githubSync) continue;
    if (d.githubSync.apiBase && d.githubSync.apiBase !== cfg.apiBase) continue;
    if (
      d.githubSync.owner.toLowerCase() === params.owner.toLowerCase() &&
      d.githubSync.repo.toLowerCase() === params.repo.toLowerCase() &&
      d.githubSync.branch === params.branch
    ) {
      const normalizedPath = normalizeRepoFilePath(d.githubSync.path).toLowerCase();
      if (wsRootLowerPrefix && !normalizedPath.startsWith(wsRootLowerPrefix)) continue;
      boundByPath.set(normalizedPath, d);
    }
  }

  const out: WorkspaceTreePullResult = {
    updatedDocs: [],
    importedDocs: [],
    deletedDocs: [],
    conflicts: [],
    upToDateCount: 0,
  };

  const remotePathSet = new Set(remoteFiles.map((rf) => normalizeRepoFilePath(rf.path).toLowerCase()));

  for (const [lowerPath, localDoc] of boundByPath.entries()) {
    if (remotePathSet.has(lowerPath)) continue;
    const sync = localDoc.githubSync!;
    const localDirty = localDoc.content !== sync.lastSyncedContent;
    if (strategy === 'overwrite_local' || !localDirty) {
      out.deletedDocs.push({
        docId: localDoc.id,
        title: localDoc.title,
        path: normalizeRepoFilePath(sync.path),
      });
    } else {
      out.conflicts.push({
        doc: localDoc,
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        path: normalizeRepoFilePath(sync.path),
        remoteSha: '',
        remoteContent: '',
        reason: 'remote_deleted_local_modified',
      });
    }
  }

  const toFetch: Array<{ rf: GitHubTreeFile; cleanPath: string; localDoc?: DocItem }> = [];
  for (const rf of remoteFiles) {
    const cleanPath = normalizeRepoFilePath(rf.path);
    const localDoc = boundByPath.get(cleanPath.toLowerCase());
    if (localDoc && localDoc.githubSync) {
      matchedLocalDocIds.add(localDoc.id);
      const localDirty = localDoc.content !== localDoc.githubSync.lastSyncedContent;
      if (rf.sha === localDoc.githubSync.lastSyncedSha && !(strategy === 'overwrite_local' && localDirty)) {
        out.upToDateCount++;
        continue;
      }
      toFetch.push({ rf, cleanPath, localDoc });
    } else {
      toFetch.push({ rf, cleanPath });
    }
  }

  let doneCount = 0;
  const totalCount = toFetch.length;
  const failedPaths: string[] = [];
  params.onProgress?.({
    phase: 'pulling',
    label: '正在拉取并解密云端文档...',
    done: 0,
    total: totalCount,
  });

  await runWithConcurrency(toFetch, 3, async ({ cleanPath, localDoc }) => {
    const objectId = extractObjectIdFromPath(cleanPath);
    let fetched: Awaited<ReturnType<typeof fetchGitHubFile>> = null;
    try {
      fetched = await fetchGitHubFile(
        params.token,
        params.owner,
        params.repo,
        cleanPath,
        params.branch
      );
    } catch {
      failedPaths.push(cleanPath);
      doneCount++;
      params.onProgress?.({
        phase: 'retrying',
        label: '部分文件拉取失败，继续拉取其余文件...',
        done: doneCount,
        total: totalCount,
        currentPath: cleanPath,
        detail: `已失败 ${failedPaths.length}`,
      });
      return;
    }
    doneCount++;
    params.onProgress?.({
      phase: 'decrypting',
      label: '正在拉取并解密云端文档...',
      done: doneCount,
      total: totalCount,
      currentPath: cleanPath,
      detail: failedPaths.length > 0 ? `已失败 ${failedPaths.length}` : undefined,
    });
    if (!fetched) return;
    let decoded: Awaited<ReturnType<typeof decryptVaultObject>>;
    try {
      decoded = await decryptVaultObject(dek, objectId, fetched.content);
    } catch {
      failedPaths.push(cleanPath);
      return;
    }

    if (localDoc && localDoc.githubSync) {
      const localDirty = localDoc.content !== localDoc.githubSync.lastSyncedContent;
      const payloadSig = buildVaultPayloadSig(decoded.title || localDoc.title, decoded.folderPath || '');
      if (strategy === 'merge' && localDirty && localDoc.content !== decoded.content) {
        out.conflicts.push({
          doc: localDoc,
          owner: params.owner,
          repo: params.repo,
          branch: params.branch,
          path: cleanPath,
          remoteSha: fetched.sha,
          remoteContent: decoded.content,
          htmlUrl: fetched.html_url,
        });
      } else {
        out.updatedDocs.push({
          docId: localDoc.id,
          content: decoded.content,
          title: decoded.title || localDoc.title,
          folderPath: decoded.folderPath,
          githubSync: {
            ...localDoc.githubSync,
            lastSyncedSha: fetched.sha,
            lastSyncedContent: decoded.content,
            lastSyncedAt: Date.now(),
            htmlUrl: fetched.html_url ?? localDoc.githubSync.htmlUrl,
            vaultPayloadSig: payloadSig,
          },
        });
      }
      return;
    }

    const decodedTitle = decoded.title || objectId;
    const decodedFolderPath = decoded.folderPath || '';
    out.importedDocs.push({
      title: decodedTitle,
      folderPath: decodedFolderPath,
      content: decoded.content,
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      path: cleanPath,
      sha: fetched.sha,
      htmlUrl: fetched.html_url,
      provider: cfg.provider,
      apiBase: cfg.apiBase,
      vaultPayloadSig: buildVaultPayloadSig(decodedTitle, decodedFolderPath),
    });
  });

  if (failedPaths.length > 0) {
    out.failedCount = failedPaths.length;
    out.failedPaths = failedPaths;
  }

  // Never blindly trash local docs in overwrite_local mode when some remote files failed to download
  if (strategy === 'overwrite_local' && failedPaths.length === 0) {
    const alreadyQueued = new Set(out.deletedDocs.map((d) => d.docId));
    for (const d of params.docs) {
      if (d.trashed || matchedLocalDocIds.has(d.id) || alreadyQueued.has(d.id)) continue;
      out.deletedDocs.push({
        docId: d.id,
        title: d.title,
        path: d.githubSync?.path || d.title,
      });
    }
  }

  return out;
}

/**
 * Pulls the full remote Markdown tree for a repo/branch into the workspace:
 * - strategy = 'merge' (default): keeps local-only docs, updates clean bound docs, raises conflicts if both modified
 * - strategy = 'overwrite_local': treats remote as source of truth, overwrites matching bound docs, moves unmatched local docs to Trash
 */
export async function pullWorkspaceTreeFromGitHub(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  docs: DocItem[];
  strategy?: WorkspacePullStrategy;
  rootPath?: string;
  onProgress?: (info: SyncProgressState) => void;
}): Promise<WorkspaceTreePullResult> {
  if (isVaultWorkspace()) {
    return pullVaultWorkspaceFromGitHub(params);
  }
  const strategy: WorkspacePullStrategy = params.strategy || 'merge';
  const cfg = getSavedGitProviderConfig();
  const wsRootPath = normalizeRootPath(params.rootPath ?? getActiveWorkspace().gitBinding?.rootPath);
  params.onProgress?.({
    phase: 'preparing',
    label: '正在读取远程目录树...',
    done: 0,
    total: 0,
  });
  let allRemoteFiles: GitHubTreeFile[];
  try {
    allRemoteFiles = await fetchGitHubTree(
      params.token,
      params.owner,
      params.repo,
      params.branch
    );
  } catch (err) {
    if (isEmptyRepoError(err)) {
      return createEmptyPullResult();
    }
    throw err;
  }
  const remoteFiles = wsRootPath
    ? allRemoteFiles.filter((rf) => normalizeRepoFilePath(rf.path).startsWith(`${wsRootPath}/`))
    : allRemoteFiles;

  const boundByPath = new Map<string, DocItem>();
  const matchedLocalDocIds = new Set<string>();
  const wsRootLowerPrefix = wsRootPath ? `${wsRootPath.toLowerCase()}/` : '';
  for (const d of params.docs) {
    if (d.trashed || !d.githubSync) continue;
    if (d.githubSync.apiBase && d.githubSync.apiBase !== cfg.apiBase) continue;
    if (
      d.githubSync.owner.toLowerCase() === params.owner.toLowerCase() &&
      d.githubSync.repo.toLowerCase() === params.repo.toLowerCase() &&
      d.githubSync.branch === params.branch
    ) {
      const normalizedPath = normalizeRepoFilePath(d.githubSync.path).toLowerCase();
      // Ignore linked docs outside the bound subdirectory so they are never falsely marked deleted
      if (wsRootLowerPrefix && !normalizedPath.startsWith(wsRootLowerPrefix)) continue;
      boundByPath.set(normalizedPath, d);
    }
  }

  const out: WorkspaceTreePullResult = {
    updatedDocs: [],
    importedDocs: [],
    deletedDocs: [],
    conflicts: [],
    upToDateCount: 0,
  };

  const remotePathSet = new Set(remoteFiles.map((rf) => normalizeRepoFilePath(rf.path).toLowerCase()));

  // Detect files that were deleted remotely while still linked locally
  for (const [lowerPath, localDoc] of boundByPath.entries()) {
    if (remotePathSet.has(lowerPath)) continue;
    const sync = localDoc.githubSync!;
    const localDirty = localDoc.content !== sync.lastSyncedContent;
    if (strategy === 'overwrite_local' || !localDirty) {
      out.deletedDocs.push({
        docId: localDoc.id,
        title: localDoc.title,
        path: normalizeRepoFilePath(sync.path),
      });
    } else {
      out.conflicts.push({
        doc: localDoc,
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        path: normalizeRepoFilePath(sync.path),
        remoteSha: '',
        remoteContent: '',
        reason: 'remote_deleted_local_modified',
      });
    }
  }

  const toFetch: Array<{ rf: GitHubTreeFile; cleanPath: string; localDoc?: DocItem }> = [];
  for (const rf of remoteFiles) {
    const cleanPath = normalizeRepoFilePath(rf.path);
    const localDoc = boundByPath.get(cleanPath.toLowerCase());
    if (localDoc && localDoc.githubSync) {
      matchedLocalDocIds.add(localDoc.id);
      const localDirty = localDoc.content !== localDoc.githubSync.lastSyncedContent;
      if (rf.sha === localDoc.githubSync.lastSyncedSha && !(strategy === 'overwrite_local' && localDirty)) {
        out.upToDateCount++;
        continue;
      }
      toFetch.push({ rf, cleanPath, localDoc });
    } else {
      toFetch.push({ rf, cleanPath });
    }
  }

  let doneCount = 0;
  const totalCount = toFetch.length;
  const failedPaths: string[] = [];
  params.onProgress?.({
    phase: 'pulling',
    label: '正在拉取远程 Markdown 文档...',
    done: 0,
    total: totalCount,
  });

  await runWithConcurrency(toFetch, 3, async ({ cleanPath, localDoc }) => {
    let fetched: Awaited<ReturnType<typeof fetchGitHubFile>> = null;
    try {
      fetched = await fetchGitHubFile(
        params.token,
        params.owner,
        params.repo,
        cleanPath,
        params.branch
      );
    } catch {
      failedPaths.push(cleanPath);
      doneCount++;
      params.onProgress?.({
        phase: 'retrying',
        label: '部分文件拉取失败，继续拉取其余文件...',
        done: doneCount,
        total: totalCount,
        currentPath: cleanPath,
        detail: `已失败 ${failedPaths.length}`,
      });
      return;
    }
    doneCount++;
    params.onProgress?.({
      phase: 'pulling',
      label: '正在拉取远程 Markdown 文档...',
      done: doneCount,
      total: totalCount,
      currentPath: cleanPath,
      detail: failedPaths.length > 0 ? `已失败 ${failedPaths.length}` : undefined,
    });
    if (!fetched) return;

    if (localDoc && localDoc.githubSync) {
      const localDirty = localDoc.content !== localDoc.githubSync.lastSyncedContent;
      if (strategy === 'merge' && localDirty && localDoc.content !== fetched.content) {
        out.conflicts.push({
          doc: localDoc,
          owner: params.owner,
          repo: params.repo,
          branch: params.branch,
          path: cleanPath,
          remoteSha: fetched.sha,
          remoteContent: fetched.content,
          htmlUrl: fetched.html_url,
        });
      } else {
        out.updatedDocs.push({
          docId: localDoc.id,
          content: fetched.content,
          githubSync: {
            ...localDoc.githubSync,
            lastSyncedSha: fetched.sha,
            lastSyncedContent: fetched.content,
            lastSyncedAt: Date.now(),
            htmlUrl: fetched.html_url ?? localDoc.githubSync.htmlUrl,
          },
        });
      }
      return;
    }

    const fileName = cleanPath.split('/').pop() || cleanPath;
    const title = fileName.replace(/\.(md|markdown|txt)$/i, '') || 'untitled';
    out.importedDocs.push({
      title,
      content: fetched.content,
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      path: cleanPath,
      sha: fetched.sha,
      htmlUrl: fetched.html_url,
      provider: cfg.provider,
      apiBase: cfg.apiBase,
    });
  });

  if (failedPaths.length > 0) {
    out.failedCount = failedPaths.length;
    out.failedPaths = failedPaths;
  }

  // In overwrite_local mode, only trash unmatched local-only active docs when all remote downloads succeeded
  if (strategy === 'overwrite_local' && failedPaths.length === 0) {
    const alreadyQueued = new Set(out.deletedDocs.map((d) => d.docId));
    for (const d of params.docs) {
      if (d.trashed || matchedLocalDocIds.has(d.id) || alreadyQueued.has(d.id)) continue;
      out.deletedDocs.push({
        docId: d.id,
        title: d.title,
        path: d.githubSync?.path || d.title,
      });
    }
  }

  return out;
}



