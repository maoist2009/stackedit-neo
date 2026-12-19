import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Folder,
  FolderInput,
  Github,
  ShieldCheck,
  X,
} from 'lucide-react';
import { DocItem, FolderItem } from '../types';

export type MoveCopyMode = 'move' | 'copy';

interface MoveCopyDocModalProps {
  isOpen: boolean;
  mode: MoveCopyMode;
  doc: DocItem | null;
  folders: FolderItem[];
  githubConnected: boolean;
  onClose: () => void;
  onConfirmMove: (params: {
    docId: string;
    targetFolderId?: string;
    syncGitHubMove: boolean;
    newGitHubPath?: string;
  }) => Promise<void>;
  onConfirmCopy: (params: {
    docId: string;
    targetFolderId?: string;
    newTitle: string;
    syncGitHubCopy: boolean;
    newGitHubPath?: string;
  }) => Promise<void>;
}

function deriveSiblingGitHubPath(oldPath: string, suffix: string): string {
  const parts = oldPath.split('/');
  const filename = parts.pop() || 'note.md';
  const dotIdx = filename.lastIndexOf('.');
  const base = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const ext = dotIdx > 0 ? filename.slice(dotIdx) : '.md';
  const dir = parts.join('/');
  return dir ? `${dir}/${base}${suffix}${ext}` : `${base}${suffix}${ext}`;
}

function deriveMovedGitHubPath(
  oldPath: string,
  targetFolderPathSegments?: string[]
): string {
  const filename = oldPath.split('/').pop() || 'note.md';
  if (!targetFolderPathSegments || targetFolderPathSegments.length === 0) {
    return filename;
  }
  const cleanSegments = targetFolderPathSegments
    .map((seg) =>
      seg
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
        .replace(/\.+$/g, '')
        .trim()
    )
    .filter(Boolean);
  return cleanSegments.length > 0 ? `${cleanSegments.join('/')}/${filename}` : filename;
}

export const MoveCopyDocModal: React.FC<MoveCopyDocModalProps> = ({
  isOpen,
  mode,
  doc,
  folders,
  githubConnected,
  onClose,
  onConfirmMove,
  onConfirmCopy,
}) => {
  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [newTitle, setNewTitle] = useState<string>('');
  const [syncGitHub, setSyncGitHub] = useState<boolean>(false);
  const [gitHubPath, setGitHubPath] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !doc) return;
    setError(null);
    setSubmitting(false);
    setTargetFolderId(doc.folderId || '');
    setNewTitle(mode === 'copy' ? `${doc.title} (副本)` : doc.title);

    if (doc.githubSync) {
      setSyncGitHub(Boolean(githubConnected));
      setGitHubPath(
        mode === 'copy'
          ? deriveSiblingGitHubPath(doc.githubSync.path, '-copy')
          : doc.githubSync.path
      );
    } else {
      setSyncGitHub(false);
      setGitHubPath('');
    }
  }, [isOpen, doc, mode, githubConnected]);

  const orderedTreeFolders = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const children = new Map<string, FolderItem[]>();
    const roots: FolderItem[] = [];

    for (const f of folders) {
      if (f.parentId && f.parentId !== f.id && byId.has(f.parentId)) {
        const list = children.get(f.parentId) || [];
        list.push(f);
        children.set(f.parentId, list);
      } else {
        roots.push(f);
      }
    }

    const result: Array<{ folder: FolderItem; depth: number; pathSegments: string[] }> = [];
    const visited = new Set<string>();
    const walk = (f: FolderItem, depth: number, segments: string[]) => {
      if (visited.has(f.id) || depth > 24) return;
      visited.add(f.id);
      const nextSegs = [...segments, f.name];
      result.push({ folder: f, depth, pathSegments: nextSegs });
      for (const child of children.get(f.id) || []) {
        walk(child, depth + 1, nextSegs);
      }
    };
    for (const r of roots) walk(r, 0, []);
    // Include any cyclic leftovers safely at root
    for (const f of folders) {
      if (!visited.has(f.id)) walk(f, 0, []);
    }
    return result;
  }, [folders]);

  if (!isOpen || !doc) return null;

  const isMove = mode === 'move';
  const hasGitHub = Boolean(doc.githubSync && githubConnected);

  const handleFolderSelect = (folderId: string) => {
    setTargetFolderId(folderId);
    if (mode === 'copy') {
      const sameFolder = (doc.folderId || '') === folderId;
      setNewTitle(sameFolder ? `${doc.title} (副本)` : doc.title);
    }
    if (doc.githubSync && mode === 'move') {
      if (folderId === (doc.folderId || '')) {
        setGitHubPath(doc.githubSync.path);
      } else {
        const targetEntry = orderedTreeFolders.find((item) => item.folder.id === folderId);
        setGitHubPath(deriveMovedGitHubPath(doc.githubSync.path, targetEntry?.pathSegments));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const normalizedFolderId = targetFolderId || undefined;

    if (isMove && normalizedFolderId === doc.folderId && !syncGitHub) {
      onClose();
      return;
    }

    if (syncGitHub && !gitHubPath.trim()) {
      setError('请输入目标 GitHub 仓库路径');
      return;
    }

    setSubmitting(true);
    try {
      if (isMove) {
        const normalizedTargetGitPath = gitHubPath.trim().replace(/^\/+/, '');
        const shouldMoveGit =
          hasGitHub &&
          syncGitHub &&
          Boolean(normalizedTargetGitPath) &&
          normalizedTargetGitPath !== doc.githubSync?.path;
        await onConfirmMove({
          docId: doc.id,
          targetFolderId: normalizedFolderId,
          syncGitHubMove: shouldMoveGit,
          newGitHubPath: normalizedTargetGitPath,
        });
      } else {
        await onConfirmCopy({
          docId: doc.id,
          targetFolderId: normalizedFolderId,
          newTitle: newTitle.trim() || `${doc.title} (副本)`,
          syncGitHubCopy: hasGitHub && syncGitHub,
          newGitHubPath: gitHubPath.trim(),
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between bg-slate-950/60 theme-light:bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400">
              {isMove ? (
                <FolderInput className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-100 theme-light:text-slate-900">
                {isMove ? '移动文档到目录' : '复制文档到目录'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate max-w-64">{doc.title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!isMove && (
            <div>
              <label className="block text-xs font-medium text-slate-300 theme-light:text-slate-700 mb-1.5">
                新文档标题
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 theme-light:text-slate-700 mb-1.5">
              选择目标笔记本 / 目录
            </label>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => handleFolderSelect('')}
                className={`w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between border transition-colors ${
                  targetFolderId === ''
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 theme-light:text-sky-700 font-semibold'
                    : 'bg-slate-950/60 theme-light:bg-slate-50 border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Folder className="w-3.5 h-3.5 text-slate-400" />
                  <span>未归档根目录</span>
                </span>
                {doc.folderId === undefined && (
                  <span className="text-[10px] text-slate-400">当前位置</span>
                )}
              </button>

              {orderedTreeFolders.map(({ folder, depth }) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => handleFolderSelect(folder.id)}
                  style={{ paddingLeft: `${12 + depth * 16}px` }}
                  className={`w-full pr-3 py-2 rounded-xl text-left text-xs flex items-center justify-between border transition-colors ${
                    targetFolderId === folder.id
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 theme-light:text-sky-700 font-semibold'
                      : 'bg-slate-950/60 theme-light:bg-slate-50 border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {depth > 0 && <span className="text-slate-500 shrink-0">└</span>}
                    <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="truncate">{folder.name}</span>
                  </span>
                  {doc.folderId === folder.id && (
                    <span className="text-[10px] text-slate-400 shrink-0">当前位置</span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Local safety guarantee note */}
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-slate-300 theme-light:text-slate-700 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              {isMove
                ? '原地移动仅更新所属目录，保留文档 ID、版本快照与同步记录（不会先删后建）。'
                : '本地复制会生成独立新文档并剥离旧 GitHub SHA 绑定，防止误覆盖原文档。'}
            </span>
          </div>

          {/* Optional Atomic GitHub Move / Copy */}
          {doc.githubSync && (
            <div className="p-3 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
              <label className="flex items-start gap-2 text-xs text-slate-200 theme-light:text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncGitHub}
                  disabled={!githubConnected}
                  onChange={(e) => setSyncGitHub(e.target.checked)}
                  className="mt-0.5 accent-sky-500"
                />
                <span>
                  <span className="font-medium flex items-center gap-1.5">
                    <Github className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      {isMove
                        ? '同步在 GitHub 原子重命名/移动文件（单 Commit Tree 操作）'
                        : '同步在 GitHub 仓库创建新文件副本'}
                    </span>
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    {githubConnected
                      ? `当前仓库：${doc.githubSync.owner}/${doc.githubSync.repo} (${doc.githubSync.branch})`
                      : '当前未登录 GitHub，仅执行本地操作'}
                  </span>
                </span>
              </label>

              {hasGitHub && syncGitHub && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {isMove ? '原路径：' : '源路径：'}
                    <span className="font-mono text-slate-300 theme-light:text-slate-700">
                      {doc.githubSync.path}
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitHubPath}
                    onChange={(e) => setGitHubPath(e.target.value)}
                    placeholder="folder/filename.md"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-xs font-mono text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs text-rose-400">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 theme-light:border-slate-200 flex justify-end gap-2 bg-slate-950/40 theme-light:bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-xs font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? '处理中...' : isMove ? '确认移动' : '确认复制'}
          </button>
        </div>
      </form>
    </div>
  );
};
