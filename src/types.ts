export type EditorMode = 'wysiwyg' | 'ir' | 'sv';
export type AppTheme = 'dark' | 'light';

export type GitProviderType = 'github' | 'ghe' | 'gitea';

export type GitCommitMode = 'manual' | 'interval';

export interface GitSyncPreferences {
  defaultRepoFull: string;
  defaultBranch: string;
  commitMode: GitCommitMode;
  autoCommitMinutes: number;
  autoBindTree: boolean;
  lastAutoCommitAt?: number;
}

export interface GitHubSyncMeta {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  lastSyncedSha: string;
  lastSyncedContent: string;
  lastSyncedAt: number;
  htmlUrl?: string;
  provider?: GitProviderType;
  apiBase?: string;
  customPath?: boolean;
}

export interface DocItem {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  folderId?: string;
  starred?: boolean;
  trashed?: boolean;
  githubSync?: GitHubSyncMeta;
}

export interface FolderItem {
  id: string;
  name: string;
  parentId?: string;
  createdAt: number;
}

export interface SnapshotItem {
  id: string;
  docId: string;
  title: string;
  content: string;
  timestamp: number;
  note?: string;
  kind?: 'manual' | 'auto' | 'backup';
  storageMode?: 'full' | 'delta';
  storedBytes?: number;
}

export interface EditorSettings {
  mode: EditorMode;
  theme: AppTheme;
  codeTheme: string;
  fontFamily: 'sans' | 'mono' | 'serif';
  fontSize: number;
  lineHeight: number;
  typewriterMode: boolean;
  tabSize: number;
  autoSaveInterval: number; // in seconds
  fullWidth: boolean;
  showLineNumbers: boolean;
  autoSpace?: boolean;
}

export interface DocumentStats {
  chars: number;
  charsNoSpaces: number;
  words: number;
  lines: number;
  paragraphs: number;
  readingTimeMinutes: number;
  headings: number;
}

export interface TOCHeading {
  id: string;
  text: string;
  level: number;
  line?: number;
  wordCount?: number;
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
}

export interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  owner: string;
}

export interface GitHubTreeFile {
  path: string;
  sha: string;
  size: number;
}

export interface PendingRemoteDelete {
  id: string;
  title: string;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  lastSyncedSha: string;
  lastSyncedContent: string;
  provider?: GitProviderType;
  apiBase?: string;
  deletedAt: number;
}

export interface SyncConflictInfo {
  docId: string;
  docTitle: string;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  baseContent: string;
  localContent: string;
  remoteContent: string;
  remoteSha: string;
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
