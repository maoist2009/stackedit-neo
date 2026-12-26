import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Folder, FolderInput, ShieldCheck, X } from 'lucide-react';
import { DocItem, FolderItem } from '../types';
import { MoveCopyMode } from './MoveCopyDocModal';

interface MoveCopyFolderModalProps {
  isOpen: boolean;
  mode: MoveCopyMode;
  folder: FolderItem | null;
  folders: FolderItem[];
  docs: DocItem[];
  onClose: () => void;
  onConfirmMove: (params: { folderId: string; targetParentId?: string }) => void;
  onConfirmCopy: (params: { folderId: string; targetParentId?: string; newName: string }) => void;
}

export const MoveCopyFolderModal: React.FC<MoveCopyFolderModalProps> = ({
  isOpen,
  mode,
  folder,
  folders,
  docs,
  onClose,
  onConfirmMove,
  onConfirmCopy,
}) => {
  const [targetParentId, setTargetParentId] = useState<string>('');
  const [newName, setNewName] = useState<string>('');

  useEffect(() => {
    if (!isOpen || !folder) return;
    setTargetParentId(folder.parentId || '');
    setNewName(mode === 'copy' ? `${folder.name} (副本)` : folder.name);
  }, [isOpen, folder, mode]);

  const { orderedTreeFolders, invalidTargetIds, subFolderCount, subDocCount } = useMemo(() => {
    const byId = new Map<string, FolderItem>(folders.map((f) => [f.id, f]));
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

    const ordered: Array<{ folder: FolderItem; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (f: FolderItem, depth: number) => {
      if (visited.has(f.id) || depth > 24) return;
      visited.add(f.id);
      ordered.push({ folder: f, depth });
      for (const child of children.get(f.id) || []) {
        walk(child, depth + 1);
      }
    };
    for (const r of roots) walk(r, 0);
    for (const f of folders) {
      if (!visited.has(f.id)) walk(f, 0);
    }

    // Collect folder itself + all descendants so we never allow cyclic moves/copies
    const invalid = new Set<string>();
    const subtreeIds = new Set<string>();
    if (folder) {
      const stack = [folder.id];
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (invalid.has(id)) continue;
        invalid.add(id);
        subtreeIds.add(id);
        for (const child of children.get(id) || []) {
          stack.push(child.id);
        }
      }
    }

    const docCount = docs.filter((d) => !d.trashed && d.folderId && subtreeIds.has(d.folderId)).length;
    return {
      orderedTreeFolders: ordered,
      invalidTargetIds: invalid,
      subFolderCount: Math.max(0, subtreeIds.size - 1),
      subDocCount: docCount,
    };
  }, [folders, docs, folder]);

  if (!isOpen || !folder) return null;

  const isMove = mode === 'move';

  const handleSelectParent = (parentId: string) => {
    if (parentId && invalidTargetIds.has(parentId)) return;
    setTargetParentId(parentId);
    if (!isMove) {
      const sameParent = (folder.parentId || '') === parentId;
      setNewName(sameParent ? `${folder.name} (副本)` : folder.name);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedParentId = targetParentId || undefined;
    if (normalizedParentId && invalidTargetIds.has(normalizedParentId)) return;

    if (isMove) {
      if ((normalizedParentId || undefined) !== (folder.parentId || undefined)) {
        onConfirmMove({ folderId: folder.id, targetParentId: normalizedParentId });
      }
    } else {
      onConfirmCopy({
        folderId: folder.id,
        targetParentId: normalizedParentId,
        newName: newName.trim() || `${folder.name} (副本)`,
      });
    }
    onClose();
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
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
              {isMove ? <FolderInput className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-100 theme-light:text-slate-900">
                {isMove ? '移动目录到...' : '复制目录到...'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate max-w-64">
                {folder.name}
                <span className="ml-1.5 opacity-80">
                  （{subFolderCount > 0 ? `${subFolderCount} 个子目录 · ` : ''}
                  {subDocCount} 篇文档）
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 theme-light:hover:bg-slate-200 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!isMove && (
            <div>
              <label className="block text-xs font-medium text-slate-300 theme-light:text-slate-700 mb-1.5">
                新目录名称
              </label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                autoFocus
                className="w-full px-3 py-2 rounded-xl bg-slate-950 theme-light:bg-slate-50 border border-slate-700 theme-light:border-slate-300 text-xs text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 theme-light:text-slate-700 mb-1.5">
              选择目标父级目录
            </label>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => handleSelectParent('')}
                className={`w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between border transition-colors ${
                  targetParentId === ''
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 theme-light:text-sky-700 font-semibold'
                    : 'bg-slate-950/60 theme-light:bg-slate-50 border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Folder className="w-3.5 h-3.5 text-slate-400" />
                  <span>根目录（顶层）</span>
                </span>
                {!folder.parentId && (
                  <span className="text-[10px] text-slate-400">当前位置</span>
                )}
              </button>

              {orderedTreeFolders.map(({ folder: item, depth }) => {
                const isSelf = item.id === folder.id;
                const isDisabled = invalidTargetIds.has(item.id);
                const isCurrentParent = folder.parentId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleSelectParent(item.id)}
                    style={{ paddingLeft: `${12 + depth * 16}px` }}
                    className={`w-full pr-3 py-2 rounded-xl text-left text-xs flex items-center justify-between border transition-colors ${
                      isDisabled
                        ? 'opacity-40 cursor-not-allowed bg-slate-950/30 theme-light:bg-slate-100 border-slate-800/60 theme-light:border-slate-200 text-slate-500'
                        : targetParentId === item.id
                          ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 theme-light:text-sky-700 font-semibold'
                          : 'bg-slate-950/60 theme-light:bg-slate-50 border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:border-slate-600'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {depth > 0 && <span className="text-slate-500 shrink-0">└</span>}
                      <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0 ml-2">
                      {isSelf ? '当前目录' : isDisabled ? '子目录' : isCurrentParent ? '当前位置' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-slate-300 theme-light:text-slate-700 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              {isMove
                ? '原地移动仅修改父级目录，完整保留所有子目录、文档 ID、版本快照与同步记录（不会先删后建）。'
                : '将递归复制该目录下所有子目录与未删除文档，生成独立新 ID 并剥离旧 Git 绑定，防止误覆盖原文件。'}
            </span>
          </div>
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
            className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold"
          >
            {isMove ? '确认移动' : '确认复制'}
          </button>
        </div>
      </form>
    </div>
  );
};
