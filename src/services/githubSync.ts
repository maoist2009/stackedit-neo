import { DocItem, GitHubRepo, GitHubTreeFile, GitHubUser } from '../types';

const GITHUB_API_BASE = 'https://api.github.com';
const TOKEN_STORAGE_KEY = 'stackedit_github_token_v1';
const AUTH_MODE_KEY = 'stackedit_github_auth_mode_v1';

export type GitHubAuthMode = 'oauth' | 'pat';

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

function encodeGitHubPath(filePath: string): string {
  return filePath
    .replace(/^\/+/, '')
    .split('/')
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
  init?: RequestInit
): Promise<Response> {
  return fetch(`${GITHUB_API_BASE}${path}`, {
    cache: 'no-store',
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.headers || {}),
    },
  });
}

export async function fetchGitHubUser(token: string): Promise<GitHubUser> {
  const resp = await githubApiFetch(token, '/user');
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.message || 'GitHub Token 无效或已过期');
  }
  return {
    login: data.login,
    name: data.name,
    avatar_url: data.avatar_url,
    html_url: data.html_url,
  };
}

export async function fetchGitHubRepos(token: string): Promise<GitHubRepo[]> {
  const resp = await githubApiFetch(
    token,
    '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.message || '获取仓库列表失败');
  }
  return (data as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r['id']),
    name: String(r['name']),
    full_name: String(r['full_name']),
    private: Boolean(r['private']),
    default_branch: String(r['default_branch'] || 'main'),
    owner: String((r['owner'] as Record<string, unknown>)?.['login'] || ''),
  }));
}

export async function fetchGitHubBranches(
  token: string,
  owner: string,
  repo: string
): Promise<string[]> {
  const resp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.message || '获取分支列表失败');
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
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`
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
  const encoded = encodeGitHubPath(params.path);
  const bodyPayload: Record<string, string> = {
    message: params.message || `Update ${params.path} via StackEdit MD Editor`,
    content: utf8ToBase64(params.content),
    branch: params.branch,
  };
  if (params.sha) {
    bodyPayload['sha'] = params.sha;
  }

  const resp = await githubApiFetch(
    params.token,
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encoded}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    }
  );

  const data = (await resp.json()) as {
    content?: { sha?: string; path?: string; html_url?: string };
    message?: string;
  };

  if (resp.status === 409 || resp.status === 422) {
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
    throw new Error(data.message || '推送到 GitHub 失败');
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
    throw new Error('该文档尚未绑定 GitHub 仓库路径');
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
  const refResp = await githubApiFetch(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`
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
    `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/git/refs/heads/${encodeURIComponent(params.branch)}`,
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
  const cleanOld = params.oldPath.replace(/^\/+/, '').trim();
  const cleanNew = params.newPath.replace(/^\/+/, '').trim();
  if (!cleanOld || !cleanNew) {
    throw new Error('源路径与目标路径不能为空');
  }
  if (cleanOld === cleanNew) {
    throw new Error('目标路径与原路径相同');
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
    htmlUrl: `https://github.com/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/blob/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanNew)}`,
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
  const cleanDest = params.destPath.replace(/^\/+/, '').trim();
  const cleanSource = params.sourcePath?.replace(/^\/+/, '').trim();
  if (!cleanDest) {
    throw new Error('目标文件路径不能为空');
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
    htmlUrl: `https://github.com/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/blob/${encodeURIComponent(params.branch)}/${encodeGitHubPath(cleanDest)}`,
  };
}

