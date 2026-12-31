import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FolderGit2,
  Globe,
  Lock,
  RefreshCw,
  Share2,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { DocItem, WorkspaceMeta } from '../types';
import { getSavedGitProviderConfig } from '../services/githubSync';
import {
  RepoVisibility,
  buildGitCollaboratorsUrl,
  buildGitFileWebUrl,
  buildWorkspaceSharePayload,
  checkRepoVisibility,
  encodePublicDocViewLink,
  encodeWorkspaceJoinLink,
} from '../services/shareLinks';

interface ShareModalProps {
  isOpen: boolean;
  initialTab?: 'doc' | 'workspace';
  onClose: () => void;
  workspace: WorkspaceMeta;
  currentDoc: DocItem | null;
  token: string | null;
  onOpenGitHubSync?: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  initialTab = 'doc',
  onClose,
  workspace,
  currentDoc,
  token,
  onOpenGitHubSync,
}) => {
  const [tab, setTab] = useState<'doc' | 'workspace'>(initialTab);
  const [includeDocPath, setIncludeDocPath] = useState(true);
  const [visibility, setVisibility] = useState<RepoVisibility>('unknown');
  const [checkingVis, setCheckingVis] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isCollab = workspace.kind === 'collab';
  const isEncrypted = Boolean(workspace.encrypted);
  const cfg = getSavedGitProviderConfig();

  const boundOwner = workspace.gitBinding?.owner || currentDoc?.githubSync?.owner || '';
  const boundRepo = workspace.gitBinding?.repo || currentDoc?.githubSync?.repo || '';
  const boundBranch = workspace.gitBinding?.branch || currentDoc?.githubSync?.branch || 'main';
  const hasRepoBinding = Boolean(boundOwner && boundRepo);

  const docSynced = Boolean(
    currentDoc?.githubSync &&
      currentDoc.githubSync.owner &&
      currentDoc.githubSync.repo &&
      currentDoc.githubSync.path
  );

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setCopiedKey(null);
    setIncludeDocPath(Boolean(docSynced && !isEncrypted));
  }, [isOpen, initialTab, docSynced, isEncrypted]);

  const runVisibilityCheck = () => {
    if (!boundOwner || !boundRepo) {
      setVisibility('unknown');
      return;
    }
    setCheckingVis(true);
    checkRepoVisibility(token, boundOwner, boundRepo)
      .then((res) => setVisibility(res))
      .finally(() => setCheckingVis(false));
  };

  useEffect(() => {
    if (!isOpen) return;
    runVisibilityCheck();
  }, [isOpen, token, boundOwner, boundRepo]);

  const workspaceJoinUrl = useMemo(() => {
    const payload = buildWorkspaceSharePayload(workspace, {
      docPath:
        includeDocPath && docSynced && !isEncrypted ? currentDoc?.githubSync?.path : undefined,
    });
    return payload ? encodeWorkspaceJoinLink(payload) : '';
  }, [workspace, includeDocPath, docSynced, isEncrypted, currentDoc?.githubSync?.path]);

  const publicDocViewUrl = useMemo(() => {
    if (!currentDoc?.githubSync || isEncrypted) return '';
    return encodePublicDocViewLink({
      v: 1,
      owner: currentDoc.githubSync.owner,
      repo: currentDoc.githubSync.repo,
      branch: currentDoc.githubSync.branch,
      path: currentDoc.githubSync.path,
      title: currentDoc.title,
      provider: cfg.provider !== 'github' ? cfg.provider : undefined,
      serverUrl: cfg.provider !== 'github' ? cfg.serverUrl : undefined,
    });
  }, [currentDoc, isEncrypted, cfg.provider, cfg.serverUrl]);

  const gitFileUrl = useMemo(() => {
    if (!currentDoc?.githubSync || isEncrypted) return '';
    if (currentDoc.githubSync.htmlUrl) return currentDoc.githubSync.htmlUrl;
    return buildGitFileWebUrl({
      owner: currentDoc.githubSync.owner,
      repo: currentDoc.githubSync.repo,
      branch: currentDoc.githubSync.branch,
      path: currentDoc.githubSync.path,
      provider: currentDoc.githubSync.provider || cfg.provider,
      serverUrl: cfg.serverUrl,
    });
  }, [currentDoc, isEncrypted, cfg.provider, cfg.serverUrl]);

  const collaboratorsUrl = useMemo(() => {
    if (!boundOwner || !boundRepo) return null;
    return buildGitCollaboratorsUrl({
      owner: boundOwner,
      repo: boundRepo,
      provider: cfg.provider,
      serverUrl: cfg.serverUrl,
    });
  }, [boundOwner, boundRepo, cfg.provider, cfg.serverUrl]);

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-700/80 theme-light:border-slate-200 bg-slate-900 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 theme-light:border-slate-200 bg-slate-950/60 theme-light:bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate">
                {tab === 'workspace'
                  ? isCollab
                    ? '分享协作工作区（邀请加入）'
                    : '分享工作区（多端打开）'
                  : isCollab
                    ? '分享文章协作链接'
                    : '分享文章查看链接'}
              </h2>
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5 truncate">
                {isCollab ? (
                  <Users className="w-3 h-3 text-amber-400 shrink-0" />
                ) : (
                  <Globe className="w-3 h-3 text-sky-400 shrink-0" />
                )}
                <span className="truncate">{workspace.name}</span>
                {isEncrypted && (
                  <span className="text-emerald-400 inline-flex items-center gap-0.5 shrink-0">
                    <ShieldCheck className="w-3 h-3" />
                    云端加密
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 theme-light:hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="px-5 pt-3.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('doc')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'doc'
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/80 theme-light:bg-slate-100 text-slate-300 theme-light:text-slate-600 hover:bg-slate-700/80'
            }`}
          >
            分享当前文章
          </button>
          <button
            type="button"
            onClick={() => setTab('workspace')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'workspace'
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/80 theme-light:bg-slate-100 text-slate-300 theme-light:text-slate-600 hover:bg-slate-700/80'
            }`}
          >
            {isCollab ? '邀请加入工作区' : '分享工作区'}
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {!hasRepoBinding ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 theme-light:text-amber-900 space-y-2.5">
              <div className="flex items-start gap-2">
                <FolderGit2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">当前工作区尚未绑定 Git 仓库</div>
                  <div className="text-[11px] opacity-85 mt-0.5">
                    分享链接基于 Git 仓库地址生成（不在链接里携带本地隐私或口令），请先连接并同步仓库。
                  </div>
                </div>
              </div>
              {onOpenGitHubSync && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenGitHubSync();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold"
                >
                  去连接 Git 仓库
                </button>
              )}
            </div>
          ) : tab === 'doc' ? (
            <>
              {/* Repo & Visibility summary */}
              <div className="px-3 py-2 rounded-lg bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-slate-300 theme-light:text-slate-700 truncate">
                  {boundOwner}/{boundRepo} ({boundBranch})
                  {workspace.gitBinding?.rootPath ? ` / ${workspace.gitBinding.rootPath}` : ''}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {checkingVis ? (
                    <span className="text-slate-400 flex items-center gap-1">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      检测中
                    </span>
                  ) : visibility === 'private' ? (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 theme-light:text-amber-800 border border-amber-500/30 flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      Private 私有
                    </span>
                  ) : visibility === 'public' ? (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 theme-light:text-emerald-800 border border-emerald-500/30 flex items-center gap-1">
                      <Globe className="w-3 h-3" />
                      Public 公开
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={runVisibilityCheck}
                      className="text-slate-400 hover:text-sky-400 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      重测可见性
                    </button>
                  )}
                </div>
              </div>

              {!currentDoc ? (
                <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 text-slate-400">
                  当前没有打开的文章。
                </div>
              ) : isEncrypted ? (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 theme-light:text-emerald-900 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>云端加密文章不生成公开查看链接</span>
                  </div>
                  <p className="text-[11px] opacity-85 leading-relaxed">
                    Git 仓库中仅存储加密密文（objects/*.enc），外部无法直接阅读。请切换到「{isCollab ? '邀请加入工作区' : '分享工作区'}」发送工作区链接，并通过其他安全渠道把共用口令发给对方。
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('workspace')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                  >
                    切换至工作区分享
                  </button>
                </div>
              ) : !docSynced ? (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 theme-light:text-amber-900 space-y-2">
                  <div className="font-semibold">当前文章尚未同步到 Git 仓库</div>
                  <p className="text-[11px] opacity-85">
                    请先将「{currentDoc.title}」Commit &amp; Push 到仓库后再生成分享链接。
                  </p>
                  {onOpenGitHubSync && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenGitHubSync();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold"
                    >
                      打开 Git 同步提交
                    </button>
                  )}
                </div>
              ) : isCollab ? (
                <div className="space-y-3">
                  {/* Collab: GitHub link + workspace invite */}
                  <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                        <span>协作者直达链接（邀请加入工作区）</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      协作者打开此链接即可将同一仓库、分支与子目录加入本地工作区，并定位到当前文章「{currentDoc.title}」。
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={workspaceJoinUrl}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[11px] font-mono text-slate-300 theme-light:text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopy('collab-join', workspaceJoinUrl)}
                        className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white font-medium flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'collab-join' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'collab-join' ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Git 仓库文章链接</span>
                      {collaboratorsUrl && (
                        <a
                          href={collaboratorsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-sky-400 hover:underline flex items-center gap-1"
                        >
                          <Users className="w-3 h-3" />
                          <span>管理协作者</span>
                        </a>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={gitFileUrl}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[11px] font-mono text-slate-300 theme-light:text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopy('collab-gh', gitFileUrl)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-200 theme-light:text-slate-800 flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'collab-gh' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'collab-gh' ? '已复制' : '复制'}</span>
                      </button>
                      <a
                        href={gitFileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-200 theme-light:text-slate-800 shrink-0"
                        title="在新标签打开 Git 页面"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>
              ) : visibility === 'private' ? (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 theme-light:text-amber-900 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Lock className="w-4 h-4 text-amber-400" />
                    <span>私有仓库（Private）不生成公开查看链接</span>
                  </div>
                  <p className="text-[11px] opacity-85 leading-relaxed">
                    当前个人工作区绑定的是私有仓库，外部访客无法免登录查看文章。如需在自己的其他设备上打开，请切换至「分享工作区」复制工作区绑定链接。
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('workspace')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-white theme-light:border theme-light:border-amber-400 text-xs font-medium"
                  >
                    查看工作区链接
                  </button>
                </div>
              ) : visibility === 'unknown' ? (
                <div className="p-4 rounded-xl bg-slate-950/60 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2 text-slate-300 theme-light:text-slate-700">
                  <div className="font-semibold">暂无法确认仓库是否为 Public 公开仓库</div>
                  <p className="text-[11px] text-slate-400">
                    为防止误把私有文章发给外部访客，未确认公开前不显示公开查看链接。
                  </p>
                  <button
                    type="button"
                    onClick={runVisibilityCheck}
                    disabled={checkingVis}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingVis ? 'animate-spin' : ''}`} />
                    <span>重新检测仓库可见性</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Personal + Public repo -> shareable read-only viewer link + GitHub link */}
                  <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-emerald-500/30 space-y-2">
                    <div className="font-semibold flex items-center gap-1.5 text-emerald-300 theme-light:text-emerald-800">
                      <Globe className="w-3.5 h-3.5" />
                      <span>公开文章查看链接（免登录只读）</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      任何人打开此链接即可直接阅读公开仓库中的「{currentDoc.title}」，也可自行导入副本编辑。
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={publicDocViewUrl}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[11px] font-mono text-slate-300 theme-light:text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopy('pub-view', publicDocViewUrl)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'pub-view' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'pub-view' ? '已复制' : '复制'}</span>
                      </button>
                      <a
                        href={publicDocViewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-200 theme-light:text-slate-800 shrink-0"
                        title="在新标签预览阅读页面"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
                    <div className="font-semibold">Git 仓库原文链接</div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={gitFileUrl}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[11px] font-mono text-slate-300 theme-light:text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopy('pub-gh', gitFileUrl)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-200 theme-light:text-slate-800 flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'pub-gh' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'pub-gh' ? '已复制' : '复制'}</span>
                      </button>
                      <a
                        href={gitFileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 text-slate-200 theme-light:text-slate-800 shrink-0"
                        title="在新标签打开 Git 页面"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Workspace Share Tab */
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-slate-950/70 theme-light:bg-slate-50 border border-slate-800 theme-light:border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    {isCollab ? (
                      <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      <FolderGit2 className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    <span>{isCollab ? '工作区邀请链接' : '工作区快速打开链接'}</span>
                  </span>
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700 font-mono">
                    {isCollab ? 'collab' : 'personal'}
                    {isEncrypted ? ' · E2EE' : ''}
                  </span>
                </div>

                <div className="text-[11px] font-mono text-slate-400 break-all">
                  {boundOwner}/{boundRepo} ({boundBranch})
                  {workspace.gitBinding?.rootPath ? ` / ${workspace.gitBinding.rootPath}` : ''}
                </div>

                {docSynced && !isEncrypted && (
                  <label className="flex items-center gap-2 text-[11px] text-slate-300 theme-light:text-slate-700 cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={includeDocPath}
                      onChange={(e) => setIncludeDocPath(e.target.checked)}
                      className="accent-sky-500"
                    />
                    <span className="truncate">同时定位到当前文章：{currentDoc?.title}</span>
                  </label>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={workspaceJoinUrl}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 text-[11px] font-mono text-slate-300 theme-light:text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy('ws-join', workspaceJoinUrl)}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white font-medium flex items-center gap-1 shrink-0"
                  >
                    {copiedKey === 'ws-join' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'ws-join' ? '已复制' : '复制'}</span>
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/50 theme-light:bg-slate-50 border border-slate-800/80 theme-light:border-slate-200 text-[11px] text-slate-400 space-y-1.5 leading-relaxed">
                <div>• 链接仅包含仓库路径、分支、子目录及工作区类型，<strong>不包含</strong>你的 Git Token 或加密口令。</div>
                {isEncrypted && (
                  <div className="text-emerald-400/90 theme-light:text-emerald-700">
                    • 当前工作区已开启云端加密：对方打开链接加入后，需另外输入共用口令才能解密拉取。
                  </div>
                )}
                {isCollab && collaboratorsUrl && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span>• 私有/协作仓库需确保对方已被加入仓库协作者：</span>
                    <a
                      href={collaboratorsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:underline flex items-center gap-1 shrink-0 font-medium"
                    >
                      <span>去 GitHub 邀请</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
