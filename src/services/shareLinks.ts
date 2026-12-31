import { GitProviderType, WorkspaceKind, WorkspaceMeta } from '../types';
import { fetchGitHubRepo, getSavedGitProviderConfig } from './githubSync';
import { normalizeRootPath } from './workspace';

export const WS_JOIN_QUERY_KEY = 'ws_join';
export const DOC_VIEW_QUERY_KEY = 'doc_view';

const SAFE_REPO_SEGMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;

export interface WorkspaceSharePayload {
  v: 1;
  name: string;
  kind: WorkspaceKind;
  encrypted?: boolean;
  owner: string;
  repo: string;
  branch: string;
  rootPath?: string;
  docPath?: string;
  provider?: GitProviderType;
  serverUrl?: string;
}

export interface PublicDocSharePayload {
  v: 1;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  title?: string;
  provider?: GitProviderType;
  serverUrl?: string;
}

export type RepoVisibility = 'public' | 'private' | 'unknown';

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function isSafeRepoSegment(seg: unknown): seg is string {
  return typeof seg === 'string' && SAFE_REPO_SEGMENT_RE.test(seg) && seg !== '.' && seg !== '..';
}

function isSafePath(p: unknown): p is string {
  if (typeof p !== 'string') return false;
  const clean = p.replace(/^\/+/, '').trim();
  if (!clean || clean.length > 500) return false;
  if (/[\u0000-\u001f\\]/.test(clean)) return false;
  const parts = clean.split('/');
  return parts.every((seg) => seg && seg !== '.' && seg !== '..');
}

function isSafeBranch(b: unknown): b is string {
  if (typeof b !== 'string') return false;
  const clean = b.trim();
  if (!clean || clean.length > 150) return false;
  if (clean.startsWith('/') || clean.includes('..') || /[\u0000-\u001f\s\\]/.test(clean)) {
    return false;
  }
  return true;
}

function sanitizeServerUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function getAppBaseUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function buildWorkspaceSharePayload(
  ws: WorkspaceMeta,
  options?: { docPath?: string }
): WorkspaceSharePayload | null {
  const owner = ws.gitBinding?.owner?.trim() || '';
  const repo = ws.gitBinding?.repo?.trim() || '';
  if (!isSafeRepoSegment(owner) || !isSafeRepoSegment(repo)) return null;
  const branch = ws.gitBinding?.branch?.trim() || 'main';
  const rootPath = normalizeRootPath(ws.gitBinding?.rootPath);
  const cfg = getSavedGitProviderConfig();
  const payload: WorkspaceSharePayload = {
    v: 1,
    name: ws.name.trim().slice(0, 60) || repo,
    kind: ws.kind === 'collab' ? 'collab' : 'personal',
    encrypted: Boolean(ws.encrypted) || undefined,
    owner,
    repo,
    branch: isSafeBranch(branch) ? branch : 'main',
    rootPath: rootPath || undefined,
    docPath: options?.docPath && isSafePath(options.docPath) ? options.docPath.replace(/^\/+/, '') : undefined,
    provider: cfg.provider !== 'github' ? cfg.provider : undefined,
    serverUrl: cfg.provider !== 'github' ? sanitizeServerUrl(cfg.serverUrl) : undefined,
  };
  return payload;
}

export function encodeWorkspaceJoinLink(payload: WorkspaceSharePayload): string {
  const encoded = utf8ToBase64Url(JSON.stringify(payload));
  const url = new URL(getAppBaseUrl());
  url.searchParams.set(WS_JOIN_QUERY_KEY, encoded);
  return url.toString();
}

export function parseWorkspaceJoinParam(search: string): WorkspaceSharePayload | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get(WS_JOIN_QUERY_KEY);
    if (!raw || raw.length > 4000) return null;
    const obj = JSON.parse(base64UrlToUtf8(raw)) as Partial<WorkspaceSharePayload>;
    if (!obj || obj.v !== 1) return null;
    if (!isSafeRepoSegment(obj.owner) || !isSafeRepoSegment(obj.repo)) return null;
    if (!isSafeBranch(obj.branch)) return null;
    const rootPath = obj.rootPath ? normalizeRootPath(String(obj.rootPath)) : '';
    if (obj.rootPath && !isSafePath(rootPath)) return null;
    const docPath = obj.docPath ? String(obj.docPath).replace(/^\/+/, '').trim() : '';
    if (obj.docPath && !isSafePath(docPath)) return null;
    const provider: GitProviderType | undefined =
      obj.provider === 'gitea' || obj.provider === 'ghe' || obj.provider === 'github'
        ? obj.provider
        : undefined;
    const serverUrl = sanitizeServerUrl(obj.serverUrl);
    return {
      v: 1,
      name:
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim().slice(0, 60)
          : `${obj.owner}/${obj.repo}`,
      kind: obj.kind === 'collab' ? 'collab' : 'personal',
      encrypted: obj.encrypted === true ? true : undefined,
      owner: obj.owner,
      repo: obj.repo,
      branch: obj.branch.trim(),
      rootPath: rootPath || undefined,
      docPath: docPath || undefined,
      provider,
      serverUrl,
    };
  } catch {
    return null;
  }
}

export function encodePublicDocViewLink(payload: PublicDocSharePayload): string {
  const encoded = utf8ToBase64Url(JSON.stringify(payload));
  const url = new URL(getAppBaseUrl());
  url.searchParams.set(DOC_VIEW_QUERY_KEY, encoded);
  return url.toString();
}

export function parsePublicDocViewParam(search: string): PublicDocSharePayload | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get(DOC_VIEW_QUERY_KEY);
    if (!raw || raw.length > 4000) return null;
    const obj = JSON.parse(base64UrlToUtf8(raw)) as Partial<PublicDocSharePayload>;
    if (!obj || obj.v !== 1) return null;
    if (!isSafeRepoSegment(obj.owner) || !isSafeRepoSegment(obj.repo)) return null;
    if (!isSafeBranch(obj.branch) || !isSafePath(obj.path)) return null;
    const provider: GitProviderType | undefined =
      obj.provider === 'gitea' || obj.provider === 'ghe' || obj.provider === 'github'
        ? obj.provider
        : undefined;
    return {
      v: 1,
      owner: obj.owner,
      repo: obj.repo,
      branch: obj.branch.trim(),
      path: obj.path.replace(/^\/+/, '').trim(),
      title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : undefined,
      provider,
      serverUrl: sanitizeServerUrl(obj.serverUrl),
    };
  } catch {
    return null;
  }
}

function encodePathSegments(p: string): string {
  return p
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

export function buildGitFileWebUrl(params: {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  provider?: GitProviderType;
  serverUrl?: string;
}): string {
  const base =
    params.provider && params.provider !== 'github' && params.serverUrl
      ? sanitizeServerUrl(params.serverUrl) || 'https://github.com'
      : 'https://github.com';
  const seg = params.provider === 'gitea' ? 'src/branch' : 'blob';
  return `${base}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/${seg}/${encodePathSegments(params.branch)}/${encodePathSegments(params.path)}`;
}

export function buildGitCollaboratorsUrl(params: {
  owner: string;
  repo: string;
  provider?: GitProviderType;
  serverUrl?: string;
}): string | null {
  if (!params.provider || params.provider === 'github') {
    return `https://github.com/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/settings/access`;
  }
  const base = sanitizeServerUrl(params.serverUrl);
  if (!base) return null;
  if (params.provider === 'gitea') {
    return `${base}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/settings/collaboration`;
  }
  return `${base}/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/settings/access`;
}

export async function checkRepoVisibility(
  token: string | null,
  owner: string,
  repo: string
): Promise<RepoVisibility> {
  if (!owner || !repo) return 'unknown';
  try {
    if (token) {
      const info = await fetchGitHubRepo(token, owner, repo);
      return info.private ? 'private' : 'public';
    }
    const cfg = getSavedGitProviderConfig();
    if (cfg.provider === 'github') {
      const resp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        { headers: { Accept: 'application/vnd.github+json' } }
      );
      if (resp.status === 404) return 'private';
      if (!resp.ok) return 'unknown';
      const data = (await resp.json()) as { private?: boolean };
      return data.private ? 'private' : 'public';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function fetchPublicDocContent(payload: PublicDocSharePayload): Promise<string> {
  const safePath = encodePathSegments(payload.path);
  const safeBranch = encodePathSegments(payload.branch);
  const safeOwner = encodeURIComponent(payload.owner);
  const safeRepo = encodeURIComponent(payload.repo);

  if (payload.provider === 'gitea' && payload.serverUrl) {
    const rawUrl = `${payload.serverUrl}/${safeOwner}/${safeRepo}/raw/branch/${safeBranch}/${safePath}`;
    const resp = await fetch(rawUrl, { cache: 'no-store' });
    if (resp.status === 404 || resp.status === 403 || resp.status === 401) {
      throw new Error('该文档不存在或所在仓库为私有仓库，无法公开查看');
    }
    if (!resp.ok) {
      throw new Error(`加载公开文档失败（HTTP ${resp.status}）`);
    }
    return resp.text();
  }

  if (payload.provider === 'ghe' && payload.serverUrl) {
    const apiUrl = `${payload.serverUrl}/api/v3/repos/${safeOwner}/${safeRepo}/contents/${safePath}?ref=${encodeURIComponent(payload.branch)}`;
    const resp = await fetch(apiUrl, { cache: 'no-store' });
    if (!resp.ok) {
      throw new Error('该企业仓库文档无法免登录公开查看，请通过工作区邀请链接登录访问');
    }
    const data = (await resp.json()) as { content?: string };
    if (typeof data.content !== 'string') {
      throw new Error('未能读取到 Markdown 正文');
    }
    return base64UrlToUtf8(data.content.replace(/\s+/g, ''));
  }

  // Standard public GitHub.com raw content
  const rawUrl = `https://raw.githubusercontent.com/${safeOwner}/${safeRepo}/${safeBranch}/${safePath}`;
  const resp = await fetch(rawUrl, { cache: 'no-store' });
  if (resp.status === 404 || resp.status === 403) {
    throw new Error('该文档不存在，或所在仓库已设为私有（Private），无法公开查看');
  }
  if (!resp.ok) {
    throw new Error(`读取公开文档失败（HTTP ${resp.status}）`);
  }
  return resp.text();
}

export function stripShareQueryParams(): void {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has(WS_JOIN_QUERY_KEY)) {
      url.searchParams.delete(WS_JOIN_QUERY_KEY);
      changed = true;
    }
    if (url.searchParams.has(DOC_VIEW_QUERY_KEY)) {
      url.searchParams.delete(DOC_VIEW_QUERY_KEY);
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, document.title, url.toString());
    }
  } catch {
    // ignore history errors
  }
}
