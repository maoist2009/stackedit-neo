import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  ArrowUpFromLine,
  ArrowDownToLine,
  CopyPlus,
  Edit3,
  X,
  ShieldCheck,
} from 'lucide-react';
import { SyncConflictInfo } from '../types';
import { buildConflictMarkerDraft, computeLineDiff } from '../services/diffUtils';

interface GitHubConflictModalProps {
  conflict: SyncConflictInfo | null;
  onClose: () => void;
  onKeepLocalOverwriteRemote: () => Promise<void>;
  onAcceptRemoteKeepLocalSnapshot: () => Promise<void>;
  onKeepBothAsCopy: () => Promise<void>;
  onApplyManualMerge: (mergedContent: string) => Promise<void>;
}

export const GitHubConflictModal: React.FC<GitHubConflictModalProps> = ({
  conflict,
  onClose,
  onKeepLocalOverwriteRemote,
  onAcceptRemoteKeepLocalSnapshot,
  onKeepBothAsCopy,
  onApplyManualMerge,
}) => {
  const [viewMode, setViewMode] = useState<'diff' | 'manual'>('diff');
  const [manualText, setManualText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const diffLines = useMemo(() => {
    if (!conflict) return [];
    return computeLineDiff(conflict.localContent, conflict.remoteContent);
  }, [conflict]);

  if (!conflict) return null;

  const openManualEditor = () => {
    setManualText(buildConflictMarkerDraft(conflict.localContent, conflict.remoteContent));
    setViewMode('manual');
  };

  const runAction = async (fn: () => Promise<void>) => {
    setSubmitting(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '处理冲突时发生错误');
    } finally {
      setSubmitting(false);
    }
  };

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
              <h3 className="text-sm font-bold text-slate-100 theme-light:text-slate-900 flex items-center gap-2">
                <span>检测到多端编辑冲突 — 已安全拦截自动合并</span>
              </h3>
              <p className="text-xs text-slate-400 theme-light:text-slate-600 mt-0.5">
                本地设备与 GitHub 仓库{' '}
                <code className="text-sky-400 font-mono">
                  {conflict.owner}/{conflict.repo}:{conflict.path}
                </code>{' '}
                均在上次同步后发生了修改。为避免盲目自动合并导致新旧内容错乱，请选择明确的处理策略：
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
          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewMode('diff')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'diff'
                  ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              逐行差异对比 (Local vs Remote)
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
              <span>手动合并编辑器</span>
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
        <div className="flex-1 overflow-y-auto p-4 bg-slate-950/40 theme-light:bg-slate-50 min-h-[280px]">
          {viewMode === 'diff' ? (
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
          ) : (
            <div className="flex flex-col h-full gap-2">
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>
                  在下方编辑最终合并文本（已标记 <code className="text-amber-400">&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>{' '}
                  冲突块），确认无误后点击底部「应用手动合并并推送」：
                </span>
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
            <span>安全保护：覆盖前会自动将另一端版本保存为本地「历史快照」，绝不会丢失任何编辑内容。</span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              disabled={submitting}
              onClick={() => runAction(onKeepBothAsCopy)}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <CopyPlus className="w-3.5 h-3.5 text-sky-400" />
              <span>保留双方 (本地另存副本)</span>
            </button>

            <button
              disabled={submitting}
              onClick={() => runAction(onAcceptRemoteKeepLocalSnapshot)}
              className="px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>采用 GitHub 远程版</span>
            </button>

            <button
              disabled={submitting}
              onClick={() => runAction(onKeepLocalOverwriteRemote)}
              className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>保留本地并强制推送</span>
            </button>

            {viewMode === 'manual' && (
              <button
                disabled={submitting}
                onClick={() => runAction(() => onApplyManualMerge(manualText))}
                className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>应用手动合并并推送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
