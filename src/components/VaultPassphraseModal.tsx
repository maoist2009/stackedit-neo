import React, { useState, useEffect, useRef } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldAlert, ShieldCheck, X, Loader2 } from 'lucide-react';
import { AppTheme, VaultMetaEnvelope, WorkspaceMeta } from '../types';
import {
  createVaultMeta,
  rewrapVaultMeta,
  unlockVaultMeta,
  vaultSession,
} from '../services/vaultCrypto';
import {
  fetchRemoteVaultMeta,
  getSavedGitHubToken,
  pushRemoteVaultMeta,
} from '../services/githubSync';
import { updateWorkspace } from '../services/workspace';

export type VaultModalMode = 'setup' | 'unlock' | 'change';

interface VaultPassphraseModalProps {
  isOpen: boolean;
  mode: VaultModalMode;
  workspace: WorkspaceMeta;
  theme: AppTheme;
  onClose: () => void;
  onSuccess?: (result: { meta: VaultMetaEnvelope; dek: CryptoKey }) => void;
}

export const VaultPassphraseModal: React.FC<VaultPassphraseModalProps> = ({
  isOpen,
  mode,
  workspace,
  theme,
  onClose,
  onSuccess,
}) => {
  const isDark = theme === 'dark';
  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [currentPass, setCurrentPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isAlreadyUnlocked = vaultSession.isUnlocked(workspace.id);

  useEffect(() => {
    if (!isOpen) return;
    setPassphrase('');
    setConfirmPass('');
    setCurrentPass('');
    setShowPass(false);
    setBusy(false);
    setStatusText('');
    setError(null);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, mode, workspace.id]);

  if (!isOpen) return null;

  const title =
    mode === 'setup'
      ? '设置云端加密口令'
      : mode === 'change'
        ? '修改云端加密口令'
        : '解锁加密空间';

  const subtitle =
    mode === 'setup'
      ? '将通过 PBKDF2-SHA256 从您的口令派生密钥，仅用于云端（GitHub/Gitea）端到端加密。'
      : mode === 'change'
        ? '仅使用新口令重新包裹数据密钥（DEK），无需重加密云端已有文档。'
        : `输入口令以解锁「${workspace.name}」的云端同步密钥（派生密钥保存在本机浏览器，刷新标签页无需重输）。`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    try {
      setBusy(true);
      const token = getSavedGitHubToken();
      const binding = workspace.gitBinding;

      if (mode === 'setup') {
        if (passphrase.length < 4) {
          setError('加密口令至少需要 4 个字符');
          return;
        }
        if (passphrase !== confirmPass) {
          setError('两次输入的口令不一致');
          return;
        }
        setStatusText('正在派生密钥（PBKDF2-SHA256）...');
        const { meta, dek } = await createVaultMeta(passphrase);
        updateWorkspace(workspace.id, { encrypted: true, vaultMeta: meta });
        await vaultSession.setDekPersisted(workspace.id, dek);

        // Upload vault-meta.json immediately if repository binding & token exist
        if (token && binding?.owner && binding?.repo) {
          try {
            setStatusText('正在同步 vault-meta.json 到远端...');
            const remote = await fetchRemoteVaultMeta({
              token,
              owner: binding.owner,
              repo: binding.repo,
              branch: binding.branch || 'main',
              rootPath: binding.rootPath,
            });
            await pushRemoteVaultMeta({
              token,
              owner: binding.owner,
              repo: binding.repo,
              branch: binding.branch || 'main',
              rootPath: binding.rootPath,
              meta,
              sha: remote.sha,
            });
          } catch {
            // Will be uploaded automatically on first encrypted push
          }
        }

        setPassphrase('');
        setConfirmPass('');
        onSuccess?.({ meta, dek });
        onClose();
        return;
      }

      if (mode === 'unlock') {
        if (!passphrase) {
          setError('请输入加密口令');
          return;
        }
        let meta = workspace.vaultMeta || null;
        if (!meta && token && binding?.owner && binding?.repo) {
          setStatusText('正在拉取远端 vault-meta.json...');
          const remote = await fetchRemoteVaultMeta({
            token,
            owner: binding.owner,
            repo: binding.repo,
            branch: binding.branch || 'main',
            rootPath: binding.rootPath,
          });
          if (remote.exists && remote.meta) {
            meta = remote.meta;
            updateWorkspace(workspace.id, { vaultMeta: meta });
          }
        }
        if (!meta) {
          setError('未找到云端密钥信封（vault-meta.json），请先在创建设备设置或初始化口令');
          return;
        }
        setStatusText('正在验证口令并解开密钥...');
        const dek = await unlockVaultMeta(meta, passphrase);
        await vaultSession.setDekPersisted(workspace.id, dek);
        setPassphrase('');
        onSuccess?.({ meta, dek });
        onClose();
        return;
      }

      // mode === 'change'
      if (!workspace.vaultMeta) {
        setError('当前工作区尚未初始化云端加密口令');
        return;
      }
      if (passphrase.length < 4) {
        setError('新口令至少需要 4 个字符');
        return;
      }
      if (passphrase !== confirmPass) {
        setError('两次输入的新口令不一致');
        return;
      }
      let dek = vaultSession.getDek(workspace.id) || (await vaultSession.hydrateDek(workspace.id));
      if (!dek) {
        if (!currentPass) {
          setError('当前处于锁定状态，请先输入原口令');
          return;
        }
        setStatusText('正在验证原口令...');
        dek = await unlockVaultMeta(workspace.vaultMeta, currentPass);
      }
      setStatusText('正在使用新口令重新包裹密钥...');
      const nextMeta = await rewrapVaultMeta(workspace.vaultMeta, dek, passphrase);
      updateWorkspace(workspace.id, { vaultMeta: nextMeta });
      await vaultSession.setDekPersisted(workspace.id, dek);

      if (token && binding?.owner && binding?.repo) {
        setStatusText('正在更新远端 vault-meta.json...');
        const remote = await fetchRemoteVaultMeta({
          token,
          owner: binding.owner,
          repo: binding.repo,
          branch: binding.branch || 'main',
          rootPath: binding.rootPath,
        });
        await pushRemoteVaultMeta({
          token,
          owner: binding.owner,
          repo: binding.repo,
          branch: binding.branch || 'main',
          rootPath: binding.rootPath,
          meta: nextMeta,
          sha: remote.sha,
        });
      }

      setCurrentPass('');
      setPassphrase('');
      setConfirmPass('');
      onSuccess?.({ meta: nextMeta, dek });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setBusy(false);
      setStatusText('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className={`w-full max-w-md rounded-xl border shadow-2xl overflow-hidden ${
          isDark
            ? 'bg-[#1e1e1e] border-[#333] text-[#e0e0e0]'
            : 'bg-white border-gray-200 text-gray-800'
        }`}
      >
        <div
          className={`flex items-center justify-between px-5 py-3.5 border-b ${
            isDark ? 'border-[#333] bg-[#252526]' : 'border-gray-200 bg-gray-50'
          }`}
        >
          <div className="flex items-center gap-2">
            {mode === 'unlock' ? (
              <Lock size={16} className="text-amber-400" />
            ) : (
              <KeyRound size={16} className="text-emerald-400" />
            )}
            <h2 className="text-sm font-semibold">{title}</h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className={`p-1 rounded-md transition-colors ${
              isDark ? 'hover:bg-[#333] text-gray-400' : 'hover:bg-gray-200 text-gray-500'
            }`}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className={`text-xs leading-relaxed ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
            {subtitle}
          </p>

          <div
            className={`flex items-start gap-2.5 p-3 rounded-lg text-xs leading-relaxed border ${
              isDark
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <ShieldCheck size={15} className="shrink-0 mt-0.5 text-emerald-400" />
            <span>
              <strong>云端零知识：</strong>GitHub/Gitea 仅保存 AES-256-GCM 密文与混淆路径（
              <code className="font-mono text-[11px]">objects/*.enc</code>
              ），标题、目录与提交消息均不可见。口令原文不落盘，仅将派生密钥保存在本机浏览器避免刷新重输；离开公共设备前可清除本机密钥，或在「工作区管理」一键彻底清空本机数据。
            </span>
          </div>

          {mode === 'setup' && (
            <div
              className={`flex items-start gap-2.5 p-2.5 rounded-lg text-[11px] leading-relaxed border ${
                isDark
                  ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <ShieldAlert size={14} className="shrink-0 mt-0.5 text-amber-400" />
              <span>请妥善保管口令：若遗忘口令，云端已加密的文档将无法恢复。</span>
            </div>
          )}

          {mode === 'change' && !isAlreadyUnlocked && (
            <div>
              <label className="block text-xs font-medium mb-1">原加密口令</label>
              <input
                type={showPass ? 'text' : 'password'}
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                disabled={busy}
                autoComplete="current-password"
                placeholder="输入当前口令"
                className={`w-full px-3 py-2 rounded-lg border text-sm outline-none transition-colors ${
                  isDark
                    ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                    : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                }`}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">
              {mode === 'unlock' ? '加密口令' : mode === 'change' ? '新加密口令' : '设置加密口令'}
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                type={showPass ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                disabled={busy}
                autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
                placeholder={mode === 'unlock' ? '输入口令以派生密钥' : '至少 4 个字符，建议长短语'}
                className={`w-full pl-3 pr-9 py-2 rounded-lg border text-sm outline-none transition-colors ${
                  isDark
                    ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                    : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                }`}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPass((v) => !v)}
                className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${
                  isDark ? 'text-gray-400 hover:text-gray-200' : 'text-gray-500 hover:text-gray-700'
                }`}
                aria-label={showPass ? '隐藏口令' : '显示口令'}
              >
                {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {(mode === 'setup' || mode === 'change') && (
            <div>
              <label className="block text-xs font-medium mb-1">
                {mode === 'change' ? '确认新口令' : '确认加密口令'}
              </label>
              <input
                type={showPass ? 'text' : 'password'}
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                disabled={busy}
                autoComplete="new-password"
                placeholder="再次输入口令"
                className={`w-full px-3 py-2 rounded-lg border text-sm outline-none transition-colors ${
                  isDark
                    ? 'bg-[#141414] border-[#3c3c3c] text-white focus:border-blue-500'
                    : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                }`}
              />
            </div>
          )}

          {error && (
            <div
              className={`text-xs px-3 py-2 rounded-lg border ${
                isDark
                  ? 'bg-red-500/10 border-red-500/30 text-red-300'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {error}
            </div>
          )}

          {statusText && (
            <div className="flex items-center gap-2 text-xs text-blue-400">
              <Loader2 size={14} className="animate-spin" />
              <span>{statusText}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div>
              {mode === 'change' && isAlreadyUnlocked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    vaultSession.clearDek(workspace.id);
                    onClose();
                  }}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    isDark
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200'
                  }`}
                >
                  <Lock size={12} />
                  <span>锁定并清除本机密钥</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  isDark
                    ? 'bg-[#2a2d2e] hover:bg-[#373a3c] text-gray-300'
                    : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                }`}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors"
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                <span>
                  {mode === 'setup' ? '生成密钥并启用' : mode === 'change' ? '更新口令' : '解锁空间'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
