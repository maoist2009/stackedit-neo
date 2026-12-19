import {
  DocItem,
  FolderItem,
  GitHubRepo,
  GitHubSyncMeta,
  GitHubTreeFile,
  GitHubUser,
  GitProviderType,
  GitSyncPreferences,
} from '../types';

const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GITHUB_WEB_BASE = 'https://github.com';
const TOKEN_STORAGE_KEY = 'stackedit_github_token_v1';
const AUTH_MODE_KEY = 'stackedit_github_auth_mode_v1';
const PROVIDER_STORAGE_KEY = 'stackedit_git_provider_v1';
const SERVER_URL_STORAGE_KEY = 'stackedit_git_server_url_v1';
const SYNC_PREFS_STORAGE_KEY = 'stackedit_git_sync_prefs_v1';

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

export function getSavedGitProviderConfig(): GitProviderConfig {
  try {
    const rawProvider = localStorage.getItem(PROVIDER_STORAGE_KEY);
    const provider: GitProviderType =
      rawProvider === 'ghe' || rawProvider === 'gitea' ? rawProvider : 'github';
    const serverUrl = localStorage.getItem(SERVER_URL_STORAGE_KEY) || '';
    return resolveGitEndpoints(provider, serverUrl);
  } catch {
    return resolveGitEndpoints('github', '');
  }
}

export function saveGitProviderConfig(provider: GitProviderType, serverUrl: string): GitProviderConfig {
  const resolved = resolveGitEndpoints(provider, serverUrl);
  try {
    localStorage.setItem(PROVIDER_STORAGE_KEY, resolved.provider);
    localStorage.setItem(SERVER_URL_STORAGE_KEY, resolved.serverUrl);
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
  try {
    const raw = localStorage.getItem(SYNC_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SYNC_PREFS };
    const parsed = JSON.parse(raw) as Partial<GitSyncPreferences>;
    return {
      defaultRepoFull: typeof parsed.defaultRepoFull === 'string' ? parsed.defaultRepoFull : '',
      defaultBranch: typeof parsed.defaultBranch === 'string' && parsed.defaultBranch ? parsed.defaultBranch : 'main',
      commitMode: parsed.commitMode === 'interval' ? 'interval' : 'manual',
      autoCommitMinutes:
        typeof parsed.autoCommitMinutes === 'number' && parsed.autoCommitMinutes >= 1
          ? Math.min(240, Math.round(parsed.autoCommitMinutes))
          : 5,
      autoBindTree: parsed.autoBindTree !== false,
      lastAutoCommitAt: typeof parsed.lastAutoCommitAt === 'number' ? parsed.lastAutoCommitAt : undefined,
    };
  } catch {
    return { ...DEFAULT_SYNC_PREFS };
  }
}

export function saveGitSyncPrefs(partial: Partial<GitSyncPreferences>): GitSyncPreferences {
  const merged = { ...getSavedGitSyncPrefs(), ...partial };
  try {
    localStorage.setItem(SYNC_PREFS_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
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
export function deriveDocTreePath(doc: DocItem, folders: FolderItem[]): string {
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
    baseTitle = `${baseTitle}.md`;
  }
  return segments.length > 0 ? `${segments.join('/')}/${baseTitle}` : baseTitle;
}

export interface AuthConfigStatus {
  configured: boolean;
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function getSavedGitHubToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getSavedGitHubAuthMode(): GitHubAuthMode {
  try {
    const mode = localStorage.getItem(AUTH_MODE_KEY);
    return mode === 'pat' ? 'pat' : 'oauth';
  } catch {
    return 'oauth';
  }
}

export function saveGitHubToken(token: string, mode: GitHubAuthMode): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
  localStorage.setItem(AUTH_MODE_KEY, mode);
}

export function clearGitHubToken(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(AUTH_MODE_KEY);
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

async function githubApiFetch(
  token: string,
  path: string,
  init?: RequestInit,
  overrideConfig?: Partial<Pick<GitProviderConfig, 'provider' | 'apiBase'>>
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

  return fetch(`${apiBase}${path}`, {
    cache: 'no-store',
    ...init,
    headers: {
      ...extraHeaders,
      Authorization: authHeader,
      ...(init?.headers || {}),
    },
  });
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

export async function fetchGitHubUser(token: string): Promise<GitHubUser> {
  const cfg = getSavedGitProviderConfig();
  const resp = await githubApiFetch(token, '/user');
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String(data['message'] || 'Token 无效、已过期或服务器地址不可达'));
  }
  const login = String(data['login'] || data['username'] || '');
  return {
    login,
    name: (data['name'] || data['full_name'] || null) as string | null,
    avatar_url: String(data['avatar_url'] || ''),
    html_url: String(data['html_url'] || `${cfg.webBase}/${login}`),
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

export async function createPrivateRepo(
  token: string,
  name: string,
  description?: string
): Promise<GitHubRepo> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('仓库名称不能为空');
  }
  const resp = await githubApiFetch(token, '/user/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cleanName,
      description: description?.trim() || 'Markdown notes workspace',
      private: true,
      auto_init: true,
    }),
  });
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String(data['message'] || '创建私有仓库失败（请确认 Token 拥有建库权限）'));
  }
  return mapRepoItem(data);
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
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { message?: string }).message || '获取分支列表失败');
  }
  return (data as Array<{ name: string }>).map((b) => b.name);
}

export async function fetchGitHubTree(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<GitHubTreeFile[]> {
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeGitHubPath(branch)}?recursive=1`
  );
  const data = (await resp.json()) as {
    tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
    message?: string;
  };
  if (!resp.ok) {
    throw new Error(data.message || '获取仓库目录树失败');
  }
  return (data.tree || [])
    .filter((item) => item.type === 'blob' && /\.(md|markdown|txt)$/i.test(item.path))
    .map((item) => ({
      path: item.path,
      sha: item.sha,
      size: item.size ?? 0,
    }));
}

export async function fetchGitHubFile(
  token: string,
  owner: string,
  repo: string,
  filePath: string,
  ref?: string
): Promise<{ path: string; sha: string; content: string; html_url?: string } | null> {
  const encoded = encodeGitHubPath(filePath);
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}${query}`
  );
  if (resp.status === 404) return null;
  const data = (await resp.json()) as {
    sha?: string;
    content?: string;
    encoding?: string;
    html_url?: string;
    path?: string;
    message?: string;
  };
  if (!resp.ok || !data.sha) {
    throw new Error(data.message || '读取 GitHub 文件失败');
  }
  const decoded =
    data.encoding === 'base64' && data.content
      ? base64ToUtf8(data.content)
      : data.content || '';
  return {
    path: data.path || filePath,
    sha: data.sha,
    content: decoded,
    html_url: data.html_url,
  };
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
}): Promise<PushGitHubResult> {
  const cfg = getSavedGitProviderConfig();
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
  const method = cfg.provider === 'gitea' && !params.sha ? 'POST' : 'PUT';

  const resp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encoded}`,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    }
  );

  const data = (await resp.json()) as {
    content?: { sha?: string; path?: string; html_url?: string };
    message?: string;
  };

  if (resp.status === 409 || resp.status === 422 || (cfg.provider === 'gitea' && resp.status === 400)) {
    const latest = await fetchGitHubFile(
      params.token,
      params.owner,
      params.repo,
      params.path,
      params.branch
    );
    if (latest) {
      return {
        status: 'conflict',
        remoteSha: latest.sha,
        remoteContent: latest.content,
        html_url: latest.html_url,
      };
    }
  }

  if (!resp.ok || !data.content?.sha) {
    throw new Error(data.message || '推送到远程仓库失败');
  }

  return {
    status: 'pushed',
    sha: data.content.sha,
    path: data.content.path || params.path,
    html_url: data.content.html_url,
  };
}

export type SyncActionResult =
  | { status: 'up-to-date' }
  | { status: 'pulled'; content: string; sha: string; htmlUrl?: string }
  | { status: 'pushed'; sha: string; htmlUrl?: string }
  | {
      status: 'conflict';
      remoteSha: string;
      remoteContent: string;
      htmlUrl?: string;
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

  const remote = await fetchGitHubFile(token, meta.owner, meta.repo, meta.path, meta.branch);
  const localDirty = doc.content !== meta.lastSyncedContent;

  if (!remote) {
    const pushed = await pushGitHubFile({
      token,
      owner: meta.owner,
      repo: meta.repo,
      branch: meta.branch,
      path: meta.path,
      content: doc.content,
      message: `Sync ${meta.path} from StackEdit MD Editor`,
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
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodedBranch}`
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
    }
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
    const errData = (await patchRefResp.json()) as { message?: string };
    throw new Error(errData.message || '分支已发生并发更新，已安全中止操作以避免覆盖');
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

/**
 * Computes all active documents that have uncommitted local changes,
 * moved/renamed tree paths (when autoBindTree is enabled & not customPath),
 * or unbound docs mapped into the configured default repo tree.
 */
export function getPendingCommitDocs(
  docs: DocItem[],
  folders: FolderItem[],
  prefs: GitSyncPreferences,
  currentApiBase?: string
): PendingCommitDocItem[] {
  const cfg = getSavedGitProviderConfig();
  const activeApiBase = currentApiBase || cfg.apiBase;
  const activeDocs = docs.filter((d) => !d.trashed);

  const [defOwner, defRepo] = prefs.defaultRepoFull ? prefs.defaultRepoFull.split('/') : ['', ''];
  const hasDefaultRepo = Boolean(defOwner && defRepo && prefs.defaultBranch);

  const boundActive = activeDocs.filter(
    (d) => d.githubSync && (!d.githubSync.apiBase || d.githubSync.apiBase === activeApiBase)
  );

  // Determine which bound docs stay at their current synced path vs follow a new tree path
  const usedPaths = new Set<string>();
  const movingBoundDocs: Array<{ doc: DocItem; desiredPath: string }> = [];
  const fixedPending: PendingCommitDocItem[] = [];

  for (const doc of boundActive) {
    const sync = doc.githubSync!;
    const currentPath = normalizeRepoFilePath(sync.path);
    const matchesDefaultRepo =
      !hasDefaultRepo ||
      `${sync.owner}/${sync.repo}`.toLowerCase() === prefs.defaultRepoFull.toLowerCase();
    const shouldFollowTree = prefs.autoBindTree && !sync.customPath && matchesDefaultRepo;
    const canonicalTreePath = shouldFollowTree
      ? normalizeRepoFilePath(deriveDocTreePath(doc, folders))
      : currentPath;

    if (shouldFollowTree && canonicalTreePath && canonicalTreePath !== currentPath) {
      movingBoundDocs.push({ doc, desiredPath: canonicalTreePath });
    } else {
      usedPaths.add(currentPath.toLowerCase());
      if (doc.content !== sync.lastSyncedContent) {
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
  if (prefs.autoBindTree && hasDefaultRepo) {
    for (const doc of activeDocs) {
      if (doc.githubSync) continue;
      const finalPath = deduplicateTreePath(deriveDocTreePath(doc, folders), usedPaths);
      unboundPending.push({
        doc,
        owner: defOwner,
        repo: defRepo,
        branch: prefs.defaultBranch,
        path: finalPath,
        isUnbound: true,
        isPathMoved: false,
      });
    }
  }

  return [...fixedPending, ...movedPending, ...unboundPending];
}

export interface WorkspaceTreeCommitResult {
  committed: Array<{ docId: string; githubSync: GitHubSyncMeta }>;
  conflicts: Array<{
    doc: DocItem;
    owner: string;
    repo: string;
    branch: string;
    path: string;
    remoteSha: string;
    remoteContent: string;
    htmlUrl?: string;
  }>;
  upToDateCount: number;
}

/**
 * Commits & pushes all pending workspace tree changes.
 * - Handles new files, modified files, AND atomic path moves/renames across folders.
 * - On GitHub / GHE: groups changes per (owner/repo/branch) into a single atomic Git Commit.
 * - On Gitea / Forgejo: pushes safely per file via Contents API with SHA checks.
 * - Never overwrites diverged remote files silently; returns conflicts for explicit resolution.
 */
export async function commitWorkspaceTreeChanges(params: {
  token: string;
  docs: DocItem[];
  folders: FolderItem[];
  prefs: GitSyncPreferences;
  message?: string;
  onlyDocIds?: string[];
}): Promise<WorkspaceTreeCommitResult> {
  const cfg = getSavedGitProviderConfig();
  let pending = getPendingCommitDocs(params.docs, params.folders, params.prefs, cfg.apiBase);
  if (params.onlyDocIds) {
    const idSet = new Set(params.onlyDocIds);
    pending = pending.filter((p) => idSet.has(p.doc.id));
  }

  const result: WorkspaceTreeCommitResult = {
    committed: [],
    conflicts: [],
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
          : `Commit ${items[0].path}`
        : `Commit ${items.length} changes from workspace tree`);

    if (cfg.provider === 'gitea') {
      for (const item of items) {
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
            oldRemote.sha !== item.doc.githubSync.lastSyncedSha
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
            });
            continue;
          }
          const destRemote = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
          if (destRemote) {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: destRemote.sha,
              remoteContent: destRemote.content,
              htmlUrl: destRemote.html_url,
            });
            continue;
          }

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
            });
            continue;
          }

          if (oldRemote) {
            await githubApiFetch(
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
            );
          }

          result.committed.push({
            docId: item.doc.id,
            githubSync: {
              owner,
              repo,
              branch,
              path: pushedNew.path,
              lastSyncedSha: pushedNew.sha,
              lastSyncedContent: item.doc.content,
              lastSyncedAt: Date.now(),
              htmlUrl: pushedNew.html_url,
              provider: cfg.provider,
              apiBase: cfg.apiBase,
              customPath: item.doc.githubSync?.customPath,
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
            });
            continue;
          }
          if (item.doc.githubSync && remote.sha !== item.doc.githubSync.lastSyncedSha) {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: remote.sha,
              remoteContent: remote.content,
              htmlUrl: remote.html_url,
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
      }
      continue;
    }

    // GitHub / GHE: try atomic single-commit via Git Data API
    let branchReady = true;
    let headCommitSha = '';
    let baseTreeSha = '';
    let treeEntries: GitTreeEntry[] = [];
    try {
      const branchState = await getBranchHeadAndTree(params.token, owner, repo, branch);
      headCommitSha = branchState.headCommitSha;
      baseTreeSha = branchState.baseTreeSha;
      treeEntries = branchState.treeEntries;
    } catch {
      branchReady = false;
    }

    if (!branchReady) {
      // Empty repo / uninitialized branch fallback: push sequentially via Contents API
      for (const item of items) {
        const pushed = await pushGitHubFile({
          token: params.token,
          owner,
          repo,
          branch,
          path: item.path,
          content: item.doc.content,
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
      }
      continue;
    }

    const entryByPath = new Map(
      treeEntries.filter((e) => e.type === 'blob' && e.sha).map((e) => [e.path, e])
    );

    const movedOutPaths = new Set(
      items
        .filter((it) => it.isPathMoved && it.oldPath)
        .map((it) => it.oldPath as string)
    );

    const treeUpdates: GitTreeEntry[] = [];
    const preparedCommits: Array<{
      docId: string;
      path: string;
      sha: string;
      content: string;
      customPath?: boolean;
    }> = [];

    for (const item of items) {
      if (item.isPathMoved && item.oldPath) {
        const oldEntry = entryByPath.get(item.oldPath);
        if (
          oldEntry?.sha &&
          item.doc.githubSync &&
          oldEntry.sha !== item.doc.githubSync.lastSyncedSha
        ) {
          const remoteOld = await fetchGitHubFile(params.token, owner, repo, item.oldPath, branch);
          if (remoteOld) {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.oldPath,
              remoteSha: remoteOld.sha,
              remoteContent: remoteOld.content,
              htmlUrl: remoteOld.html_url,
            });
            continue;
          }
        }

        const destEntry = entryByPath.get(item.path);
        if (destEntry?.sha && !movedOutPaths.has(item.path)) {
          const remoteDest = await fetchGitHubFile(params.token, owner, repo, item.path, branch);
          if (remoteDest) {
            result.conflicts.push({
              doc: item.doc,
              owner,
              repo,
              branch,
              path: item.path,
              remoteSha: remoteDest.sha,
              remoteContent: remoteDest.content,
              htmlUrl: remoteDest.html_url,
            });
            continue;
          }
        }

        // Remove old path from tree only if it exists in current branch tree
        if (oldEntry) {
          treeUpdates.push({
            path: item.oldPath,
            mode: oldEntry.mode || '100644',
            type: 'blob',
            sha: null,
          });
        }

        const contentChanged =
          !item.doc.githubSync || item.doc.content !== item.doc.githubSync.lastSyncedContent;
        const blobSha =
          !contentChanged && oldEntry?.sha
            ? oldEntry.sha
            : await createGitBlob(params.token, owner, repo, item.doc.content);

        treeUpdates.push({
          path: item.path,
          mode: oldEntry?.mode || '100644',
          type: 'blob',
          sha: blobSha,
        });
        preparedCommits.push({
          docId: item.doc.id,
          path: item.path,
          sha: blobSha,
          content: item.doc.content,
          customPath: item.doc.githubSync?.customPath,
        });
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
          result.conflicts.push({
            doc: item.doc,
            owner,
            repo,
            branch,
            path: item.path,
            remoteSha: remoteFile.sha,
            remoteContent: remoteFile.content,
            htmlUrl: remoteFile.html_url,
          });
          continue;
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
        customPath: item.doc.githubSync?.customPath,
      });
    }

    if (treeUpdates.length > 0) {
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
            customPath: pc.customPath,
          },
        });
      }
    }
  }

  return result;
}

export interface WorkspaceTreePullResult {
  updatedDocs: Array<{ docId: string; content: string; githubSync: GitHubSyncMeta }>;
  importedDocs: Array<{
    title: string;
    content: string;
    owner: string;
    repo: string;
    branch: string;
    path: string;
    sha: string;
    htmlUrl?: string;
    provider: GitProviderType;
    apiBase: string;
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
  }>;
  upToDateCount: number;
}

/**
 * Pulls the full remote Markdown tree for a repo/branch into the workspace:
 * - Updates existing bound docs if remote advanced & local has no unsynced edits
 * - Surfaces conflicts if both remote and local changed
 * - Imports remote-only files with their folder paths preserved
 */
export async function pullWorkspaceTreeFromGitHub(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  docs: DocItem[];
}): Promise<WorkspaceTreePullResult> {
  const cfg = getSavedGitProviderConfig();
  const remoteFiles = await fetchGitHubTree(
    params.token,
    params.owner,
    params.repo,
    params.branch
  );

  const boundByPath = new Map<string, DocItem>();
  for (const d of params.docs) {
    if (d.trashed || !d.githubSync) continue;
    if (
      d.githubSync.owner.toLowerCase() === params.owner.toLowerCase() &&
      d.githubSync.repo.toLowerCase() === params.repo.toLowerCase() &&
      d.githubSync.branch === params.branch
    ) {
      boundByPath.set(normalizeRepoFilePath(d.githubSync.path).toLowerCase(), d);
    }
  }

  const out: WorkspaceTreePullResult = {
    updatedDocs: [],
    importedDocs: [],
    conflicts: [],
    upToDateCount: 0,
  };

  for (const rf of remoteFiles) {
    const cleanPath = normalizeRepoFilePath(rf.path);
    const localDoc = boundByPath.get(cleanPath.toLowerCase());

    if (localDoc && localDoc.githubSync) {
      if (rf.sha === localDoc.githubSync.lastSyncedSha) {
        out.upToDateCount++;
        continue;
      }

      const fetched = await fetchGitHubFile(
        params.token,
        params.owner,
        params.repo,
        cleanPath,
        params.branch
      );
      if (!fetched) continue;

      const localDirty = localDoc.content !== localDoc.githubSync.lastSyncedContent;
      if (localDirty && localDoc.content !== fetched.content) {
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
      continue;
    }

    const fetched = await fetchGitHubFile(
      params.token,
      params.owner,
      params.repo,
      cleanPath,
      params.branch
    );
    if (!fetched) continue;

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
  }

  return out;
}



