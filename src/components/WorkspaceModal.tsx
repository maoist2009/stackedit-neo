import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  FolderGit2,
  KeyRound,
  Lock,
  Plus,
  Share2,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
  Edit2,
  Users,
} from 'lucide-react';
import { AppTheme, WorkspaceMeta } from '../types';
import {
  createWorkspace,
  DEFAULT_WORKSPACE_ID,
  deleteWorkspace,
  getWorkspaces,
  isVaultWorkspace,
  normalizeRootPath,
  updateWorkspace,
  wipeAllLocalData,
} from '../services/workspace';
import { createVaultMeta, vaultSession } from '../services/vaultCrypto';
import { getWorkspaceGitAuthSummary } from '../services/githubSync';
import { StorageService } from '../services/storage';
import { searchIndex } from '../services/searchIndex';

interface WorkspaceModalProps {
  isOpen: boolean;
  initialTab?: 'list' | 'create';
  activeWorkspaceId: string;
  theme: AppTheme;
  onClose: () => void;
  onSwitchWorkspace: (workspaceId: string) => void;
  onWorkspacesChanged: () => void;
  onOpenVaultModal: (workspace: WorkspaceMeta, mode: 'setup' | 'unlock' | 'change') => void;
  onShareWorkspace?: (workspace: WorkspaceMeta) => void;
}

const KIND_META: Record<
  'personal' | 'collab',
  { label: string; desc: string; badge: string; icon: React.ReactNode }
> = {
  personal: {
    label: '个人知识库',
    desc: '适合个人多端写作与归档；与协作模式共用同一套 Git 同步，可独立开启云端加密。',
    badge: '个人',
    icon: <BookOpen size={16} className="text-blue-400" />,
  },
  collab: {
    label: '协作文档',
    desc: '面向团队共享仓库或子目录，显示协作者提交动态与冲突裁决；同样可独立开启云端加密。',
    badge: '协作',
    icon: <Users size={16} className="text-amber-400" />,
  },
};

function parseOwnerRepo(raw: string): { owner: string; repo: string } | null {
  const cleaned = raw.trim().replace(/^https?:\/\/[^/]+\//i, '').replace(/\.git$/i, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  return { owner: parts[0], repo: parts[1] };
}

export const WorkspaceModal: React.FC<WorkspaceModalProps> = ({
  isOpen,
  initialTab = 'list',
  activeWorkspaceId,
  theme,
  onClose,
  onSwitchWorkspace,
  onWorkspacesChanged,
  onOpenVaultModal,
  onShareWorkspace,
}) => {
  const isDark = theme === 'dark';
  const [tab, setTab] = useState<'list' | 'create'>(initialTab);
  const [workspaces, setWorkspaces] = useState<WorkspaceMeta[]>(() => getWorkspaces());

  // Create form state
  const [newKind, setNewKind] = useState<'personal' | 'collab'>('personal');
  const [newEncrypted, setNewEncrypted] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRepo, setNewRepo] = useState('');
  const [newBranch, setNewBranch] = useState('main');
  const [newRootPath, setNewRootPath] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [newConfirmPass, setNewConfirmPass] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Edit / delete state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<'personal' | 'collab'>('personal');
  const [editName, setEditName] = useState('');
  const [editRepo, setEditRepo] = useState('');
  const [editBranch, setEditBranch] = useState('main');
  const [editRootPath, setEditRootPath] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDisableEncryptId, setConfirmDisableEncryptId] = useState<string | null>(null);
  const [confirmWipeAll, setConfirmWipeAll] = useState(false);
  const [wipingAll, setWipingAll] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setWorkspaces(getWorkspaces());
    setCreateError(null);
    setEditingId(null);
    setConfirmDeleteId(null);
    setConfirmDisableEncryptId(null);
    setConfirmWipeAll(false);
    setWipingAll(false);
    setNewEncrypted(false);
    setNewPassphrase('');
    setNewConfirmPass('');
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const refresh = () => {
    setWorkspaces(getWorkspaces());
    onWorkspacesChanged();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreateError(null);

    const parsedRepo = newRepo.trim() ? parseOwnerRepo(newRepo) : null;
    if (newRepo.trim() && !parsedRepo) {
      setCreateError('仓库格式应为 owner/repo，例如 alice/notes');
      return;
    }

    try {
      setCreating(true);
      let vaultMeta = undefined;
      let initialDek: CryptoKey | null = null;

      if (newEncrypted) {
        if (newPassphrase.length < 4) {
          setCreateError('加密口令至少需要 4 个字符');
          return;
        }
        if (newPassphrase !== newConfirmPass) {
          setCreateError('两次输入的口令不一致');
          return;
        }
        const created = await createVaultMeta(newPassphrase);
        vaultMeta = created.meta;
        initialDek = created.dek;
      }

      const ws = createWorkspace({
        name:
          newName.trim() ||
          (newKind === 'collab'
            ? newEncrypted
              ? '加密协作文档'
              : '协作文档'
            : newEncrypted
              ? '加密知识库'
              : '新知识库'),
        kind: newKind,
        encrypted: newEncrypted,
        gitBinding: parsedRepo
          ? {
              owner: parsedRepo.owner,
              repo: parsedRepo.repo,
              branch: newBranch.trim() || 'main',
              rootPath: normalizeRootPath(newRootPath) || undefined,
            }
          : newRootPath.trim()
            ? {
                owner: '',
                repo: '',
                branch: newBranch.trim() || 'main',
                rootPath: normalizeRootPath(newRootPath) || undefined,
              }
            : undefined,
        vaultMeta,
      });

      if (initialDek) {
        await vaultSession.setDekPersisted(ws.id, initialDek);
      }

      setNewName('');
      setNewRepo('');
      setNewRootPath('');
      setNewEncrypted(false);
      setNewPassphrase('');
      setNewConfirmPass('');
      refresh();
      onSwitchWorkspace(ws.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : '创建工作区失败');
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (ws: WorkspaceMeta) => {
    setEditingId(ws.id);
    setEditKind(ws.kind === 'collab' ? 'collab' : 'personal');
    setEditName(ws.name);
    setEditRepo(ws.gitBinding?.owner && ws.gitBinding?.repo ? `${ws.gitBinding.owner}/${ws.gitBinding.repo}` : '');
    setEditBranch(ws.gitBinding?.branch || 'main');
    setEditRootPath(ws.gitBinding?.rootPath || '');
    setConfirmDeleteId(null);
    setConfirmDisableEncryptId(null);
  };

  const saveEdit = (ws: WorkspaceMeta) => {
    const parsedRepo = editRepo.trim() ? parseOwnerRepo(editRepo) : null;
    const cleanRoot = normalizeRootPath(editRootPath) || undefined;
    updateWorkspace(ws.id, {
      name: editName.trim() || ws.name,
      kind: editKind,
      gitBinding: parsedRepo
        ? {
            owner: parsedRepo.owner,
            repo: parsedRepo.repo,
            branch: editBranch.trim() || 'main',
            rootPath: cleanRoot,
          }
        : cleanRoot
          ? {
              owner: '',
              repo: '',
              branch: editBranch.trim() || 'main',
              rootPath: cleanRoot,
            }
          : undefined,
    });
    setEditingId(null);
    refresh();
  };

  const handleDisableEncryption = (ws: WorkspaceMeta) => {
    vaultSession.clearDek(ws.id);
    updateWorkspace(ws.id, { encrypted: false, vaultMeta: undefined });
    setConfirmDisableEncryptId(null);
    refresh();
  };

  const handleDelete = async (ws: WorkspaceMeta) => {
    const res = await deleteWorkspace(ws.id);
    setConfirmDeleteId(null);
    refresh();
    if (res.deleted && ws.id === activeWorkspaceId) {
      onSwitchWorkspace(res.nextActiveId);
    }
  };

  const handleWipeAllLocalData = async () => {
    if (wipingAll) return;
    setWipingAll(true);
    await wipeAllLocalData(async () => {
      await Promise.all([StorageService.closeConnection(), searchIndex.closeConnection()]);
    });
    window.location.replace(`${window.location.origin}${window.location.pathname}`);
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-xl max-h-[85vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden ${
          isDark
            ? 'bg-[#1e1e1e] border-[#333] text-[#e0e0e0]'
            : 'bg-white border-gray-200 text-gray-800'
        }`}
      >
        <div
          className={`flex items-center justify-between px-5 py-3.5 border-b shrink-0 ${
            isDark ? 'border-[#333] bg-[#252526]' : 'border-gray-200 bg-gray-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">工作区管理</h2>
            <div className="flex items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => setTab('list')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  tab === 'list'
                    ? isDark
                      ? 'bg-[#37373d] text-white'
                      : 'bg-white text-gray-900 shadow-sm border border-gray-200'
                    : isDark
                      ? 'text-gray-400 hover:text-gray-200'
                      : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                全部 ({workspaces.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('create')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  tab === 'create'
                    ? 'bg-blue-600 text-white'
                    : isDark
                      ? 'text-gray-400 hover:text-gray-200'
                      : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                <Plus size={12} />
                <span>新建</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1 rounded-md transition-colors ${
              isDark ? 'hover:bg-[#333] text-gray-400' : 'hover:bg-gray-200 text-gray-500'
            }`}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">
          {tab === 'list' ? (
            <div className="space-y-3">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const displayKind: 'personal' | 'collab' = ws.kind === 'collab' ? 'collab' : 'personal';
                const info = KIND_META[displayKind];
                const isVault = isVaultWorkspace(ws);
                const unlocked = isVault && vaultSession.isUnlocked(ws.id);
                const authSummary = getWorkspaceGitAuthSummary(ws.id);
                const authProviderLabel =
                  authSummary.provider === 'github'
                    ? 'GitHub'
                    : authSummary.provider === 'gitea'
                      ? 'Gitea'
                      : 'GHE';
                const isEditing = editingId === ws.id;

                return (
                  <div
                    key={ws.id}
                    className={`rounded-xl border p-3.5 transition-colors ${
                      isActive
                        ? isDark
                          ? 'border-blue-500/50 bg-blue-500/10'
                          : 'border-blue-300 bg-blue-50/70'
                        : isDark
                          ? 'border-[#333] bg-[#252526]'
                          : 'border-gray-200 bg-gray-50/60'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="工作区名称"
                            className={`sm:col-span-2 px-2.5 py-1.5 rounded-md border text-xs outline-none ${
                              isDark
                                ? 'bg-[#141414] border-[#3c3c3c] text-white'
                                : 'bg-white border-gray-300 text-gray-900'
                            }`}
                          />
                          <select
                            value={editKind}
                            onChange={(e) => setEditKind(e.target.value === 'collab' ? 'collab' : 'personal')}
                            className={`px-2.5 py-1.5 rounded-md border text-xs outline-none ${
                              isDark
                                ? 'bg-[#141414] border-[#3c3c3c] text-white'
                                : 'bg-white border-gray-300 text-gray-900'
                            }`}
                          >
                            <option value="personal">个人知识库</option>
                            <option value="collab">协作文档</option>
                          </select>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editRepo}
                            onChange={(e) => setEditRepo(e.target.value)}
                            placeholder="仓库 owner/repo（可选）"
                            className={`sm:col-span-2 px-2.5 py-1.5 rounded-md border text-xs font-mono outline-none ${
                              isDark
                                ? 'bg-[#141414] border-[#3c3c3c] text-white'
                                : 'bg-white border-gray-300 text-gray-900'
                            }`}
                          />
                          <input
                            type="text"
                            value={editBranch}
                            onChange={(e) => setEditBranch(e.target.value)}
                            placeholder="分支 main"
                            className={`px-2.5 py-1.5 rounded-md border text-xs font-mono outline-none ${
                              isDark
                                ? 'bg-[#141414] border-[#3c3c3c] text-white'
                                : 'bg-white border-gray-300 text-gray-900'
                            }`}
                          />
                        </div>
                        <input
                          type="text"
                          value={editRootPath}
                          onChange={(e) => setEditRootPath(e.target.value)}
                          placeholder={isVault ? '绑定子目录前缀（可选，如 vault-a，留空用根目录）' : '绑定子目录前缀（可选，如 docs 或 notes/sub）'}
                          className={`w-full px-2.5 py-1.5 rounded-md border text-xs font-mono outline-none ${
                            isDark
                              ? 'bg-[#141414] border-[#3c3c3c] text-white'
                              : 'bg-white border-gray-300 text-gray-900'
                          }`}
                        />

                        {/* Independent Cloud E2EE Management */}
                        <div
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-[11px] ${
                            isVault
                              ? isDark
                                ? 'bg-emerald-500/10 border-emerald-500/25'
                                : 'bg-emerald-50 border-emerald-200'
                              : isDark
                                ? 'bg-[#1a1a1a] border-[#333]'
                                : 'bg-gray-50 border-gray-200'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ShieldCheck
                              size={13}
                              className={isVault ? 'text-emerald-400 shrink-0' : 'text-gray-400 shrink-0'}
                            />
                            <span className="truncate">
                              {isVault ? '已启用云端端到端加密（E2EE）' : '未启用云端加密（Git 端明文）'}
                            </span>
                          </div>
                          {isVault ? (
                            confirmDisableEncryptId === ws.id ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleDisableEncryption(ws)}
                                  className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white"
                                >
                                  确认关闭
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDisableEncryptId(null)}
                                  className={`px-2 py-0.5 rounded ${
                                    isDark ? 'bg-[#333] text-gray-300' : 'bg-gray-200 text-gray-700'
                                  }`}
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenVaultModal(
                                      ws,
                                      ws.vaultMeta ? (unlocked ? 'change' : 'unlock') : 'setup'
                                    )
                                  }
                                  className="px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30"
                                >
                                  {ws.vaultMeta ? (unlocked ? '改口令' : '解锁') : '设口令'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDisableEncryptId(ws.id)}
                                  className="px-2 py-0.5 rounded text-gray-400 hover:text-red-400 hover:bg-red-500/10"
                                >
                                  关闭
                                </button>
                              </div>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenVaultModal(ws, 'setup')}
                              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
                            >
                              启用加密
                            </button>
                          )}
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className={`px-2.5 py-1 rounded text-xs ${
                              isDark ? 'bg-[#333] text-gray-300' : 'bg-gray-200 text-gray-700'
                            }`}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEdit(ws)}
                            className="px-3 py-1 rounded text-xs bg-blue-600 hover:bg-blue-500 text-white"
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {info.icon}
                            <span className="text-sm font-medium truncate">{ws.name}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                displayKind === 'collab'
                                  ? 'bg-amber-500/20 text-amber-400'
                                  : isDark
                                    ? 'bg-blue-500/20 text-blue-300'
                                    : 'bg-blue-100 text-blue-700'
                              }`}
                            >
                              {info.badge}
                            </span>
                            {isVault && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-emerald-500/20 text-emerald-400 flex items-center gap-0.5">
                                <ShieldCheck size={10} />
                                <span>云端加密</span>
                              </span>
                            )}
                            {isActive && (
                              <span className="text-[10px] flex items-center gap-0.5 text-blue-400">
                                <Check size={11} /> 当前
                              </span>
                            )}
                          </div>
                          <div
                            className={`mt-1 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-0.5 ${
                              isDark ? 'text-gray-400' : 'text-gray-500'
                            }`}
                          >
                            {ws.gitBinding?.owner && ws.gitBinding?.repo ? (
                              <span className="font-mono">
                                {ws.gitBinding.owner}/{ws.gitBinding.repo}@{ws.gitBinding.branch || 'main'}
                                {ws.gitBinding.rootPath ? `/${ws.gitBinding.rootPath}` : ''}
                              </span>
                            ) : ws.gitBinding?.rootPath ? (
                              <span className="font-mono">子目录：{ws.gitBinding.rootPath}</span>
                            ) : (
                              <span>未预设 Git 仓库</span>
                            )}
                            <span
                              className={
                                authSummary.connected
                                  ? isDark
                                    ? 'text-sky-400'
                                    : 'text-sky-600'
                                  : isDark
                                    ? 'text-gray-500'
                                    : 'text-gray-400'
                              }
                            >
                              {authSummary.connected
                                ? `${authProviderLabel} · ${authSummary.authMode === 'pat' ? 'Token' : 'OAuth'}`
                                : 'Git 未授权'}
                            </span>
                            {isVault && (
                              <span className={unlocked ? 'text-emerald-400' : 'text-amber-400'}>
                                {ws.vaultMeta ? (unlocked ? '云端密钥已解锁' : '云端密钥已锁定') : '待初始化口令'}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isVault && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenVaultModal(
                                  ws,
                                  ws.vaultMeta ? (unlocked ? 'change' : 'unlock') : 'setup'
                                )
                              }
                              title={ws.vaultMeta ? (unlocked ? '修改口令' : '解锁云端密钥') : '初始化口令'}
                              className={`p-1.5 rounded-md transition-colors ${
                                isDark ? 'hover:bg-[#37373d] text-gray-300' : 'hover:bg-gray-200 text-gray-600'
                              }`}
                            >
                              {ws.vaultMeta ? (
                                unlocked ? (
                                  <KeyRound size={14} className="text-emerald-400" />
                                ) : (
                                  <Unlock size={14} className="text-amber-400" />
                                )
                              ) : (
                                <Lock size={14} className="text-amber-400" />
                              )}
                            </button>
                          )}
                          {onShareWorkspace && ws.gitBinding?.owner && ws.gitBinding?.repo && (
                            <button
                              type="button"
                              onClick={() => onShareWorkspace(ws)}
                              title={ws.kind === 'collab' ? '分享工作区邀请链接' : '分享工作区链接'}
                              className={`p-1.5 rounded-md transition-colors ${
                                isDark ? 'hover:bg-[#37373d] text-emerald-400' : 'hover:bg-gray-200 text-emerald-600'
                              }`}
                            >
                              <Share2 size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(ws)}
                            title="编辑配置"
                            className={`p-1.5 rounded-md transition-colors ${
                              isDark ? 'hover:bg-[#37373d] text-gray-400' : 'hover:bg-gray-200 text-gray-600'
                            }`}
                          >
                            <Edit2 size={14} />
                          </button>
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => onSwitchWorkspace(ws.id)}
                              className="px-2.5 py-1 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                            >
                              切换
                            </button>
                          )}
                          {ws.id !== DEFAULT_WORKSPACE_ID && (
                            confirmDeleteId === ws.id ? (
                              <div className="flex items-center gap-1 ml-1">
                                <button
                                  type="button"
                                  onClick={() => handleDelete(ws)}
                                  className="px-2 py-1 rounded text-[11px] bg-red-600 hover:bg-red-500 text-white"
                                >
                                  确认删除
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className={`px-2 py-1 rounded text-[11px] ${
                                    isDark ? 'bg-[#333] text-gray-300' : 'bg-gray-200 text-gray-700'
                                  }`}
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(ws.id)}
                                title="删除本地工作区"
                                className={`p-1.5 rounded-md transition-colors ${
                                  isDark
                                    ? 'hover:bg-red-500/20 text-gray-400 hover:text-red-400'
                                    : 'hover:bg-red-50 text-gray-500 hover:text-red-600'
                                }`}
                              >
                                <Trash2 size={14} />
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <p className={`text-[11px] pt-1 ${isDark ? 'text-gray-500' : 'text-gray-500'}`}>
                每个工作区拥有独立的 IndexedDB 文档库与搜索索引；切换时会自动保存并刷新页面以彻底释放内存。删除工作区仅清除本地数据与密钥，不会删除 Git 远端仓库。
              </p>
              <div
                className={`mt-2 pt-3 border-t flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                  isDark ? 'border-[#333]' : 'border-gray-200'
                }`}
              >
                <span className={`text-[11px] ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
                  在公共设备上用完离开？一键彻底清除本机文档、索引、Token 与所有加密密钥。
                </span>
                {confirmWipeAll ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={wipingAll}
                      onClick={() => void handleWipeAllLocalData()}
                      className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white"
                    >
                      {wipingAll ? '正在清除...' : '确认彻底清空'}
                    </button>
                    <button
                      type="button"
                      disabled={wipingAll}
                      onClick={() => setConfirmWipeAll(false)}
                      className={`px-2 py-1 rounded-md text-[11px] ${
                        isDark ? 'bg-[#333] text-gray-300' : 'bg-gray-200 text-gray-700'
                      }`}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmWipeAll(true)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                      isDark
                        ? 'bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/30'
                        : 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                    }`}
                  >
                    <Trash2 size={12} />
                    <span>彻底清空本机数据</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(['personal', 'collab'] as const).map((kind) => {
                  const info = KIND_META[kind];
                  const selected = newKind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setNewKind(kind)}
                      className={`text-left p-3 rounded-xl border transition-all ${
                        selected
                          ? kind === 'collab'
                            ? 'border-amber-500 bg-amber-500/10'
                            : 'border-blue-500 bg-blue-500/10'
                          : isDark
                            ? 'border-[#333] bg-[#252526] hover:border-[#444]'
                            : 'border-gray-200 bg-gray-50 hover:border-gray-300'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-medium text-xs mb-1">
                        {info.icon}
                        <span>{info.label}</span>
                      </div>
                      <p className={`text-[10.5px] leading-snug ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                        {info.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">工作区名称</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={
                    newKind === 'collab'
                      ? newEncrypted
                        ? '例如：内部协作加密文档'
                        : '例如：开源项目文档'
                      : newEncrypted
                        ? '例如：私人加密日记'
                        : '例如：读书笔记'
                  }
                  className={`w-full px-3 py-2 rounded-lg border text-sm outline-none ${
                    isDark
                      ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                  }`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">Git 仓库（可选）</label>
                  <input
                    type="text"
                    value={newRepo}
                    onChange={(e) => setNewRepo(e.target.value)}
                    placeholder="owner/repo"
                    className={`w-full px-3 py-2 rounded-lg border text-xs font-mono outline-none ${
                      isDark
                        ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                        : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">分支</label>
                  <input
                    type="text"
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                    placeholder="main"
                    className={`w-full px-3 py-2 rounded-lg border text-xs font-mono outline-none ${
                      isDark
                        ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                        : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  绑定子目录前缀（可选）
                </label>
                <input
                  type="text"
                  value={newRootPath}
                  onChange={(e) => setNewRootPath(e.target.value)}
                  placeholder={newEncrypted ? '留空则存于仓库根目录 objects/，如 vault-a' : '例如：docs 或 content/posts（留空表示整个仓库）'}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-mono outline-none ${
                    isDark
                      ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                  }`}
                />
                <p className={`text-[10.5px] mt-1 ${isDark ? 'text-gray-500' : 'text-gray-500'}`}>
                  绑定后仅同步该仓库下的此子目录，创建工作区后也可在 Git 同步弹窗中直接浏览选择已有子目录。
                </p>
              </div>

              {/* Independent Cloud E2EE Toggle (applies equally to personal & collab) */}
              <div
                className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                  newEncrypted
                    ? isDark
                      ? 'bg-emerald-500/8 border-emerald-500/35'
                      : 'bg-emerald-50/70 border-emerald-200'
                    : isDark
                      ? 'bg-[#252526] border-[#333]'
                      : 'bg-gray-50 border-gray-200'
                }`}
              >
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newEncrypted}
                    onChange={(e) => setNewEncrypted(e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className={`flex items-center gap-1.5 text-xs font-medium ${newEncrypted ? 'text-emerald-400' : ''}`}>
                      <ShieldCheck size={14} className={newEncrypted ? 'text-emerald-400' : 'text-gray-400'} />
                      <span>启用云端端到端加密（E2EE）</span>
                    </div>
                    <p className={`text-[11px] leading-relaxed mt-0.5 ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
                      独立选项，个人与协作工作区均可开启。仅保护上传到 Git 的内容、标题、目录和提交消息；本地保持明文以便极速检索。
                    </p>
                  </div>
                </label>

                {newEncrypted && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <input
                      type="password"
                      value={newPassphrase}
                      onChange={(e) => setNewPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="设置加密口令（≥4位）"
                      className={`w-full px-3 py-2 rounded-lg border text-xs outline-none ${
                        isDark
                          ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-emerald-500'
                          : 'bg-white border-gray-300 text-gray-900 focus:border-emerald-500'
                      }`}
                    />
                    <input
                      type="password"
                      value={newConfirmPass}
                      onChange={(e) => setNewConfirmPass(e.target.value)}
                      autoComplete="new-password"
                      placeholder="确认加密口令"
                      className={`w-full px-3 py-2 rounded-lg border text-xs outline-none ${
                        isDark
                          ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-emerald-500'
                          : 'bg-white border-gray-300 text-gray-900 focus:border-emerald-500'
                      }`}
                    />
                    <p className={`sm:col-span-2 text-[10.5px] ${isDark ? 'text-amber-300/80' : 'text-amber-700'}`}>
                      通过 PBKDF2-SHA256 派生密钥，口令不落盘，遗忘后云端密文无法恢复。
                    </p>
                  </div>
                )}
              </div>

              {createError && (
                <div
                  className={`text-xs px-3 py-2 rounded-lg border ${
                    isDark
                      ? 'bg-red-500/10 border-red-500/30 text-red-300'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTab('list')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs ${
                    isDark ? 'bg-[#2a2d2e] text-gray-300' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  返回
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white"
                >
                  {creating ? '正在创建...' : '创建并切换'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
