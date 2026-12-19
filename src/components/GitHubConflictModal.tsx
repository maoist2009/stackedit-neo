import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  ArrowUpFromLine,
  ArrowDownToLine,
  CopyPlus,
  Edit3,
  X,
  ShieldCheck,
  GitMerge,
  CheckCircle2,
  SkipForward,
} from 'lucide-react';
import { SyncConflictInfo } from '../types';
import { computeLineDiff, threeWayMergeMarkdown } from '../services/diffUtils';

interface GitHubConflictModalProps {
  conflict: SyncConflictInfo | null;
  queueTotal?: number;
  onClose: () => void;
  onSkip?: () => void;
  onKeepLocalOverwriteRemote: () => Promise<void>;
  onAcceptRemoteKeepLocalSnapshot: () => Promise<void>;
  onKeepBothAsCopy: () => Promise<void>;
  onApplyManualMerge: (mergedContent: string) => Promise<void>;
}

type HunkChoice =
  | { kind: 'local' }
  | { kind: 'remote' }
  | { kind: 'both' }
  | { kind: 'base' }
  | { kind: 'custom'; text: string };

const REASON_LABELS: Record<NonNullable<SyncConflictInfo['reason']>, string> = {
  diverged: '本地与远程均已修改同一文档',
  new_file_collision: '新建文档路径在远程仓库中已存在且内容不同',
  move_source_changed: '移动前的远程源文件已被其他端修改',
  move_dest_collision: '移动目标路径在远程仓库中已存在不同文件',
};

export const GitHubConflictModal: React.FC<GitHubConflictModalProps> = ({
  conflict,
  queueTotal = 1,
  onClose,
  onSkip,
  onKeepLocalOverwriteRemote,
  onAcceptRemoteKeepLocalSnapshot,
  onKeepBothAsCopy,
  onApplyManualMerge,
}) => {
  const [viewMode, setViewMode] = useState<'hunks' | 'diff' | 'manual'>('hunks');
  const [hunkChoices, setHunkChoices] = useState<Record<string, HunkChoice>>({});
  const [editingHunkId, setEditingHunkId] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const threeWay = useMemo(() => {
    if (!conflict) return null;
    return threeWayMergeMarkdown(
      conflict.baseContent || '',
      conflict.localContent,
      conflict.remoteContent
    );
  }, [conflict]);

  const diffLines = useMemo(() => {
    if (!conflict) return [];
    return computeLineDiff(conflict.localContent, conflict.remoteContent);
  }, [conflict]);

  useEffect(() => {
    if (!conflict || !threeWay) return;
    setHunkChoices({});
    setEditingHunkId(null);
    setManualText(threeWay.mergedDraft);
    setError(null);
    setViewMode('hunks');
  }, [conflict, threeWay]);

  if (!conflict || !threeWay) return null;

  const conflictHunks = threeWay.hunks.filter((h) => h.type === 'conflict');
  const resolvedCount = conflictHunks.filter((h) => Boolean(hunkChoices[h.id])).length;
  const allHunksResolved = conflictHunks.length === 0 || resolvedCount === conflictHunks.length;

  const assembleHunksText = (): string => {
    return threeWay.hunks
      .map((h) => {
        if (h.type === 'clean') return h.text ?? '';
        const choice = hunkChoices[h.id];
        if (!choice) {
          return [
            '<<<<<<< 本地设备 (Local)',
            h.localText,
            '=======',
            h.remoteText,
            '>>>>>>> 远程仓库 (Remote)',
          ].join('\n');
        }
        if (choice.kind === 'local') return h.localText;
        if (choice.kind === 'remote') return h.remoteText;
        if (choice.kind === 'base') return h.baseText ?? '';
        if (choice.kind === 'both') {
          return [h.localText, h.remoteText].filter((s) => s !== '').join('\n');
        }
        return choice.text;
      })
      .join('\n');
  };

  const openManualEditor = () => {
    setManualText(assembleHunksText());
    setViewMode('manual');
  };

  const resolveAllWith = (kind: 'local' | 'remote' | 'both') => {
    const next: Record<string, HunkChoice> = {};
    for (const h of conflictHunks) {
      next[h.id] = { kind };
    }
    setHunkChoices(next);
  };

  const runAction = async (fn: () => Promise<void>) => {
    setSubmitting(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : '处理冲突时发生错误');
    } finally {
      setSubmitting(false);
    }
  };

  const markerCount = (manualText.match(/^<{7}\s/gm) || []).length;
  const addedCount = diffLines.filter((d) => d.type === 'add').length;
  const removedCount = diffLines.filter((d) => d.type === 'remove').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-slate-900 theme-light:bg-white border border-amber-500/40 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-amber-500/10 border-b border-slate-800 theme-light:border-slate-200 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-100 theme-light:text-slate-900">
                  编辑冲突裁决 — {conflict.docTitle}
                </h3>
                {queueTotal > 1 && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 theme-light:text-amber-700 text-[10px] font-semibold">
                    待处理队列：还有 {queueTotal} 篇冲突
                  </span>
                )}
                {conflict.reason && (
                  <span className="px-2 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700 text-[10px]">
                    {REASON_LABELS[conflict.reason]}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 theme-light:text-slate-600 mt-1">
                目标仓库路径：
                <code className="text-sky-400 font-mono">
                  {conflict.owner}/{conflict.repo}:{conflict.path}
                </code>
                {conflict.oldPath && (
                  <span className="ml-2 text-indigo-400 font-mono">
                    (原路径 {conflict.oldPath})
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs & Diff Summary */}
        <div className="px-5 py-2.5 bg-slate-950/60 theme-light:bg-slate-50 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setViewMode('hunks')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === 'hunks'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>
                三方逐块裁决 ({conflictHunks.length === 0 ? '可自动合并' : `${resolvedCount}/${conflictHunks.length} 块`})
              </span>
            </button>
            <button
              onClick={() => setViewMode('diff')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'diff'
                  ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              逐行差异对比
            </button>
            <button
              onClick={openManualEditor}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === 'manual'
                  ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>全文手动编辑器</span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="text-rose-400">- 本地独有/已删: {removedCount} 行</span>
            <span className="text-emerald-400">+ 远程新增/变更: {addedCount} 行</span>
            <span className="text-slate-500 flex items-center gap-1">
              <GitBranch className="w-3 h-3" />
              {conflict.branch}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 bg-slate-950/40 theme-light:bg-slate-50 min-h-[280px] space-y-3">
          {viewMode === 'hunks' && (
            <>
              {conflictHunks.length === 0 ? (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>三方自动合并无冲突！两侧修改位于不同位置，已为您安全合并</span>
                  </div>
                  <pre className="max-h-64 overflow-y-auto p-3 rounded-lg bg-slate-950 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-xs font-mono text-slate-300 theme-light:text-slate-800 whitespace-pre-wrap">
                    {assembleHunksText()}
                  </pre>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2 px-1 text-xs">
                    <span className="text-slate-300 theme-light:text-slate-700">
                      共检测到 <strong className="text-amber-400">{conflictHunks.length}</strong> 处无法自动合并的冲突块，请逐块选择保留方式或手动改写：
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => resolveAllWith('local')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300"
                      >
                        全部选本地
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveAllWith('remote')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300"
                      >
                        全部选远程
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveAllWith('both')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300"
                      >
                        全部保留双方
                      </button>
                    </div>
                  </div>

                  {threeWay.hunks.map((hunk) => {
                    if (hunk.type === 'clean') {
                      const lines = (hunk.text ?? '').split('\n');
                      const preview =
                        lines.length > 6
                          ? `${lines.slice(0, 2).join('\n')}\n... (中间省略 ${lines.length - 4} 行无冲突一致内容) ...\n${lines.slice(-2).join('\n')}`
                          : hunk.text ?? '';
                      return (
                        <div
                          key={hunk.id}
                          className="px-3 py-2 rounded-xl border border-slate-800/80 theme-light:border-slate-200 bg-slate-900/50 theme-light:bg-white/70 font-mono text-[11px] text-slate-400 theme-light:text-slate-500 whitespace-pre-wrap"
                        >
                          {preview}
                        </div>
                      );
                    }

                    const choice = hunkChoices[hunk.id];
                    const isEditingThis = editingHunkId === hunk.id;
                    const conflictIndex = conflictHunks.findIndex((c) => c.id === hunk.id) + 1;

                    return (
                      <div
                        key={hunk.id}
                        className={`rounded-xl border overflow-hidden ${
                          choice
                            ? 'border-emerald-500/40 bg-slate-900 theme-light:bg-white'
                            : 'border-amber-500/50 bg-slate-900 theme-light:bg-white'
                        }`}
                      >
                        <div className="px-3 py-2 bg-slate-950/70 theme-light:bg-slate-100 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold">
                            <span
                              className={
                                choice
                                  ? 'text-emerald-400'
                                  : 'text-amber-400'
                              }
                            >
                              冲突块 #{conflictIndex}
                            </span>
                            <span className="text-[11px] font-normal px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-700">
                              {!choice
                                ? '待裁决'
                                : choice.kind === 'local'
                                  ? '已选：本地'
                                  : choice.kind === 'remote'
                                    ? '已选：远程'
                                    : choice.kind === 'both'
                                      ? '已选：先本地后远程'
                                      : choice.kind === 'base'
                                        ? '已选：共同基准'
                                        : '已手动编辑'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                setHunkChoices((p) => ({ ...p, [hunk.id]: { kind: 'local' } }));
                                setEditingHunkId(null);
                              }}
                              className={`px-2 py-1 rounded transition-colors ${
                                choice?.kind === 'local'
                                  ? 'bg-amber-500 text-slate-950 font-semibold'
                                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300'
                              }`}
                            >
                              采用本地
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setHunkChoices((p) => ({ ...p, [hunk.id]: { kind: 'remote' } }));
                                setEditingHunkId(null);
                              }}
                              className={`px-2 py-1 rounded transition-colors ${
                                choice?.kind === 'remote'
                                  ? 'bg-emerald-500 text-slate-950 font-semibold'
                                  : 'bg-slate-800 hover:bg-slate-700 text-emerald-300'
                              }`}
                            >
                              采用远程
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setHunkChoices((p) => ({ ...p, [hunk.id]: { kind: 'both' } }));
                                setEditingHunkId(null);
                              }}
                              className={`px-2 py-1 rounded transition-colors ${
                                choice?.kind === 'both'
                                  ? 'bg-sky-500 text-white font-semibold'
                                  : 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                              }`}
                            >
                              保留双方
                            </button>
                            {hunk.baseText && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHunkChoices((p) => ({ ...p, [hunk.id]: { kind: 'base' } }));
                                  setEditingHunkId(null);
                                }}
                                className={`px-2 py-1 rounded transition-colors ${
                                  choice?.kind === 'base'
                                    ? 'bg-slate-500 text-white font-semibold'
                                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                }`}
                              >
                                回退基准
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditingThis) {
                                  setEditingHunkId(null);
                                } else {
                                  if (choice?.kind !== 'custom') {
                                    setHunkChoices((p) => ({
                                      ...p,
                                      [hunk.id]: {
                                        kind: 'custom',
                                        text: [hunk.localText, hunk.remoteText]
                                          .filter(Boolean)
                                          .join('\n'),
                                      },
                                    }));
                                  }
                                  setEditingHunkId(hunk.id);
                                }
                              }}
                              className={`px-2 py-1 rounded transition-colors ${
                                isEditingThis || choice?.kind === 'custom'
                                  ? 'bg-indigo-500 text-white font-semibold'
                                  : 'bg-slate-800 hover:bg-slate-700 text-indigo-300'
                              }`}
                            >
                              手动改写此块
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800 theme-light:divide-slate-200 font-mono text-xs">
                          <div className="p-2.5 bg-amber-500/5">
                            <div className="text-[10px] font-semibold text-amber-400 mb-1">
                              本地设备 (Local)
                            </div>
                            <pre className="whitespace-pre-wrap break-words text-slate-200 theme-light:text-slate-800">
                              {hunk.localText || '(空 / 已删除此段落)'}
                            </pre>
                          </div>
                          <div className="p-2.5 bg-emerald-500/5">
                            <div className="text-[10px] font-semibold text-emerald-400 mb-1">
                              远程仓库 (Remote)
                            </div>
                            <pre className="whitespace-pre-wrap break-words text-slate-200 theme-light:text-slate-800">
                              {hunk.remoteText || '(空 / 已删除此段落)'}
                            </pre>
                          </div>
                        </div>

                        {isEditingThis && choice?.kind === 'custom' && (
                          <div className="p-3 border-t border-slate-800 theme-light:border-slate-200 bg-slate-950/80 theme-light:bg-slate-50 space-y-1.5">
                            <div className="text-[11px] text-indigo-400 font-medium">
                              自定义该冲突块的最终文本：
                            </div>
                            <textarea
                              value={choice.text}
                              onChange={(e) =>
                                setHunkChoices((p) => ({
                                  ...p,
                                  [hunk.id]: { kind: 'custom', text: e.target.value },
                                }))
                              }
                              rows={4}
                              className="w-full p-2 rounded-lg bg-slate-900 theme-light:bg-white border border-indigo-500/50 text-xs font-mono text-slate-100 theme-light:text-slate-900 focus:outline-none"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </>
          )}

          {viewMode === 'diff' && (
            <div className="rounded-xl border border-slate-800 theme-light:border-slate-200 overflow-hidden bg-slate-950 theme-light:bg-white font-mono text-xs">
              {diffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex px-3 py-0.5 whitespace-pre-wrap break-all leading-relaxed ${
                    line.type === 'add'
                      ? 'bg-emerald-500/15 text-emerald-300 theme-light:text-emerald-800'
                      : line.type === 'remove'
                        ? 'bg-rose-500/15 text-rose-300 theme-light:text-rose-800'
                        : 'text-slate-400 theme-light:text-slate-600'
                  }`}
                >
                  <span className="w-8 shrink-0 select-none opacity-60 text-right pr-2">
                    {line.oldLine ?? ''}
                  </span>
                  <span className="w-8 shrink-0 select-none opacity-60 text-right pr-2">
                    {line.newLine ?? ''}
                  </span>
                  <span className="w-4 shrink-0 select-none font-bold">
                    {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                  </span>
                  <span className="flex-1">{line.text || ' '}</span>
                </div>
              ))}
            </div>
          )}

          {viewMode === 'manual' && (
            <div className="flex flex-col h-full gap-2">
              <div className="text-xs text-slate-400 flex items-center justify-between flex-wrap gap-2">
                <span>
                  在下方自由编辑最终合并全文，清理 <code className="text-amber-400">&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>{' '}
                  / <code className="text-amber-400">&gt;&gt;&gt;&gt;&gt;&gt;&gt;</code> 冲突块后提交：
                </span>
                {markerCount > 0 ? (
                  <span className="text-amber-400 font-medium">
                    尚余 {markerCount} 处冲突标记未清理
                  </span>
                ) : (
                  <span className="text-emerald-400 font-medium">已无冲突标记，可安全提交</span>
                )}
              </div>
              <textarea
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                className="w-full flex-1 min-h-[300px] p-3 rounded-xl bg-slate-950 theme-light:bg-white border border-slate-800 theme-light:border-slate-300 text-xs font-mono text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>
          )}
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-500/15 border-t border-rose-500/30 text-xs text-rose-400">
            {error}
          </div>
        )}

        {/* Footer Resolution Actions */}
        <div className="px-5 py-3.5 bg-slate-900 theme-light:bg-white border-t border-slate-800 theme-light:border-slate-200 flex flex-col gap-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>安全保护：任何覆盖操作前都会自动把被覆盖版本保存为本地「历史快照」。</span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {onSkip && (
              <button
                type="button"
                disabled={submitting}
                onClick={onSkip}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>暂不处理 (跳过)</span>
              </button>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => runAction(onKeepBothAsCopy)}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <CopyPlus className="w-3.5 h-3.5 text-sky-400" />
              <span>保留双方 (另存副本)</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => runAction(onAcceptRemoteKeepLocalSnapshot)}
              className="px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>采用远程版</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => runAction(onKeepLocalOverwriteRemote)}
              className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>强制用本地覆盖远程</span>
            </button>

            {viewMode === 'hunks' && (
              <button
                type="button"
                disabled={submitting || !allHunksResolved}
                onClick={() => runAction(() => onApplyManualMerge(assembleHunksText()))}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-45"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>
                  {conflictHunks.length === 0
                    ? '应用三方自动合并并 Commit'
                    : allHunksResolved
                      ? '应用逐块合并并 Commit'
                      : `请先裁决所有冲突块 (${resolvedCount}/${conflictHunks.length})`}
                </span>
              </button>
            )}

            {viewMode === 'manual' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => runAction(() => onApplyManualMerge(manualText))}
                className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>应用手动合并并 Commit</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
