import React from 'react';
import {
  FolderGit2,
  Globe,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceMeta } from '../types';
import { WorkspaceSharePayload } from '../services/shareLinks';

interface JoinWorkspaceModalProps {
  payload: WorkspaceSharePayload | null;
  existingWorkspace: WorkspaceMeta | null;
  onConfirm: (payload: WorkspaceSharePayload) => void;
  onCancel: () => void;
}

export const JoinWorkspaceModal: React.FC<JoinWorkspaceModalProps> = ({
  payload,
  existingWorkspace,
  onConfirm,
  onCancel,
}) => {
  if (!payload) return null;

  const isCollab = payload.kind === 'collab';

  return (
    <div
      className="fixed inset-0 z-[135] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700/80 theme-light:border-slate-200 bg-slate-900 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 theme-light:border-slate-200 bg-slate-950/60 theme-light:bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              {isCollab ? (
                <UserPlus className="w-4 h-4 text-amber-400" />
              ) : (
                <FolderGit2 className="w-4 h-4 text-sky-400" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold">
                {existingWorkspace
                  ? '打开已绑定的工作区'
                  : isCollab
                    ? '受邀加入协作工作区'
                    : '打开分享的工作区'}
              </h2>
              <div className="text-[11px] text-slate-400">
                {isCollab ? '协作模式 · 共享 Git 仓库' : '个人模式 · 多端打开'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sm truncate">{payload.name}</span>
              <div className="flex items-center gap-1 shrink-0">
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] border flex items-center gap-1 ${
                    isCollab
                      ? 'bg-amber-500/15 text-amber-300 theme-light:text-amber-800 border-amber-500/30'
                      : 'bg-sky-500/15 text-sky-300 theme-light:text-sky-800 border-sky-500/30'
                  }`}
                >
                  {isCollab ? <Users className="w-3 h-3" /> : <Globe className="w-3 h-3" />}
                  <span>{isCollab ? '协作' : '个人'}</span>
                </span>
                {payload.encrypted && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] border bg-emerald-500/15 text-emerald-300 theme-light:text-emerald-800 border-emerald-500/30 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" />
                    <span>云端加密</span>
                  </span>
                )}
              </div>
            </div>

            <div className="font-mono text-[11px] text-slate-300 theme-light:text-slate-700 break-all">
              {payload.owner}/{payload.repo} ({payload.branch})
              {payload.rootPath ? ` / ${payload.rootPath}` : ''}
            </div>

            {payload.serverUrl && (
              <div className="text-[11px] text-slate-400 font-mono truncate">
                服务器：{payload.provider?.toUpperCase()} · {payload.serverUrl}
              </div>
            )}

            {payload.docPath && (
              <div className="text-[11px] text-sky-400 font-mono truncate">
                目标文章：{payload.docPath}
              </div>
            )}
          </div>

          <div className="text-[11px] text-slate-400 leading-relaxed space-y-1">
            {existingWorkspace ? (
              <div>本地已存在绑定到相同仓库/分支/子目录的工作区「{existingWorkspace.name}」，点击将直接切换过去。</div>
            ) : (
              <div>将在本地新建并切换到此工作区，随后打开 Git 同步面板进行首次拉取。</div>
            )}
            {payload.encrypted && (
              <div className="text-emerald-400/90 theme-light:text-emerald-700">
                该工作区启用了云端加密：链接不含口令，加入后需输入团队/个人共用口令解锁。
              </div>
            )}
            {isCollab && (
              <div>如同步时提示无权限，请联系管理员在 Git 仓库中将你的账号添加为协作者。</div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 font-medium"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => onConfirm(payload)}
              className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-600 text-white font-semibold"
            >
              {existingWorkspace ? '切换到该工作区' : '创建并打开工作区'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
