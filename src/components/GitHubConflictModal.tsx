import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  Copy,
  CopyPlus,
  Edit3,
  GitBranch,
  GitMerge,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  X,
} from 'lucide-react';
import { SyncConflictInfo } from '../types';
import {
  buildInlineDiffMap,
  collapseDiffLines,
  computeLineDiff,
  countConflictMarkers,
  formatVisibleDiffText,
  threeWayMergeMarkdown,
} from '../services/diffUtils';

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
  remote_modified_local_deleted: '本地已删除此文档，但远程仓库已发生更新',
  remote_deleted_local_modified: '远程仓库已删除此文档，但本地仍有未推送修改',
};

function fingerprintText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${text.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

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
  const [manualDirty, setManualDirty] = useState(false);
  const [foldContext, setFoldContext] = useState(true);
  const [copiedManual, setCopiedManual] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lastIdentityRef = useRef<string>('');

  const conflictIdentity = conflict
    ? `${conflict.docId}|${conflict.path}|${conflict.remoteSha}|${fingerprintText(conflict.localContent)}|${fingerprintText(conflict.remoteContent)}`
    : '';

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

  const inlineDiffMap = useMemo(() => buildInlineDiffMap(diffLines), [diffLines]);

  const collapsedDiff = useMemo(
    () => (foldContext ? collapseDiffLines(diffLines, 3) : []),
    [diffLines, foldContext]
  );

  // Reset modal state ONLY when switching to a genuinely different conflict revision
  // (never discard user's manual edits on harmless parent re-renders)
  useEffect(() => {
    if (!conflict || !threeWay) {
      lastIdentityRef.current = '';
      return;
    }
    if (lastIdentityRef.current === conflictIdentity) return;
    lastIdentityRef.current = conflictIdentity;

    setHunkChoices({});
    setEditingHunkId(null);
    setManualText(threeWay.mergedDraft);
    setManualDirty(false);
    setFoldContext(true);
    setCopiedManual(false);
    setConfirmDiscard(false);
    setError(null);
    setViewMode('hunks');
  }, [conflict, conflictIdentity, threeWay]);

  const hasUnsavedWork =
    manualDirty || Object.keys(hunkChoices).length > 0;

  const requestClose = () => {
    if (submitting) return;
    if (hasUnsavedWork && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  useEffect(() => {
    if (!conflict) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (submitting) return;
        if (hasUnsavedWork) {
          setConfirmDiscard(true);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conflict, hasUnsavedWork, submitting, onClose]);

  if (!conflict || !threeWay) return null;

  const conflictHunks = threeWay.hunks.filter((h) => h.type === 'conflict');
  const resolvedCount = conflictHunks.filter((h) => Boolean(hunkChoices[h.id])).length;
  const allHunksResolved = conflictHunks.length === 0 || resolvedCount === conflictHunks.length;

  const assembleHunksText = (): string => {
    if (conflictHunks.length > 0) {
      if (conflictHunks.every((h) => hunkChoices[h.id]?.kind === 'local')) {
        return conflict.localContent;
      }
      if (conflictHunks.every((h) => hunkChoices[h.id]?.kind === 'remote')) {
        return conflict.remoteContent;
      }
    }
    const parts: string[] = [];
    for (const h of threeWay.hunks) {
      if (h.type === 'clean') {
        parts.push(h.text ?? '');
        continue;
      }
      const choice = hunkChoices[h.id];
      if (!choice) {
        parts.push(
          [
            '<<<<<<< 本地设备 (Local)',
            h.localText,
            ...(h.baseText ? ['||||||| 共同祖先 (Base)', h.baseText] : []),
            '=======',
            h.remoteText,
            '>>>>>>> 远程仓库 (Remote)',
          ].join('\n')
        );
        continue;
      }
      let resolved = '';
      if (choice.kind === 'local') resolved = h.localText;
      else if (choice.kind === 'remote') resolved = h.remoteText;
      else if (choice.kind === 'base') resolved = h.baseText ?? '';
      else if (choice.kind === 'both') {
        resolved = [h.localText, h.remoteText].filter((s) => s !== '').join('\n');
      } else {
        resolved = choice.text;
      }
      if (resolved !== '') {
        parts.push(resolved);
      }
    }
    return parts.join('\n');
  };

  const openManualEditor = () => {
    // Only overwrite manual text if user hasn't started editing manually yet
    if (!manualDirty) {
      setManualText(assembleHunksText());
    }
    setViewMode('manual');
  };

  const regenerateManualFromHunks = () => {
    setManualText(assembleHunksText());
    setManualDirty(false);
  };

  const resolveAllWith = (kind: 'local' | 'remote' | 'both') => {
    const next: Record<string, HunkChoice> = {};
    for (const h of conflictHunks) {
      next[h.id] = { kind };
    }
    setHunkChoices(next);
    setEditingHunkId(null);
  };

  const runAction = async (fn: () => Promise<void>) => {
    setSubmitting(true);
    setError(null);
    setConfirmDiscard(false);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : '处理冲突时发生错误');
    } finally {
      setSubmitting(false);
    }
  };

  const markers = countConflictMarkers(manualText);
  const addedCount = diffLines.filter((d) => d.type === 'add').length;
  const removedCount = diffLines.filter((d) => d.type === 'remove').length;
  const manualLines = manualText ? manualText.split('\n').length : 0;

  const handleCopyManual = async () => {
    try {
      await navigator.clipboard.writeText(manualText);
      setCopiedManual(true);
      window.setTimeout(() => setCopiedManual(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleManualKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = manualText.slice(0, start) + '  ' + manualText.slice(end);
      setManualText(next);
      setManualDirty(true);
      window.requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const renderDiffLine = (
    line: ReturnType<typeof computeLineDiff>[number],
    lineIndex: number,
    key: string | number
  ) => {
    const inlineSegments = inlineDiffMap.get(lineIndex);
    return (
      <div
        key={key}
        className={`flex px-3 py-0.5 whitespace-pre-wrap break-words leading-relaxed ${
          line.type === 'add'
            ? 'bg-emerald-500/14 text-emerald-300 theme-light:bg-emerald-50 theme-light:text-emerald-900'
            : line.type === 'remove'
              ? 'bg-rose-500/14 text-rose-300 theme-light:bg-rose-50 theme-light:text-rose-900'
              : 'text-slate-400 theme-light:text-slate-600'
        }`}
      >
        <span className="w-9 shrink-0 select-none opacity-55 text-right pr-2 tabular-nums">
          {line.oldLine ?? ''}
        </span>
        <span className="w-9 shrink-0 select-none opacity-55 text-right pr-2 tabular-nums">
          {line.newLine ?? ''}
        </span>
        <span className="w-4 shrink-0 select-none font-bold text-center">
          {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
        </span>
        <span className="flex-1 min-w-0">
          {inlineSegments
            ? inlineSegments.map((seg, sIdx) =>
                seg.type === 'add' ? (
                  <mark
                    key={sIdx}
                    className="bg-emerald-400/35 theme-light:bg-emerald-300/75 text-inherit rounded-[2px] px-[1px]"
                  >
                    {formatVisibleDiffText(seg.text)}
                  </mark>
                ) : seg.type === 'remove' ? (
                  <mark
                    key={sIdx}
                    className="bg-rose-400/35 theme-light:bg-rose-300/75 text-inherit rounded-[2px] px-[1px]"
                  >
                    {formatVisibleDiffText(seg.text)}
                  </mark>
                ) : (
                  <React.Fragment key={sIdx}>{formatVisibleDiffText(seg.text)}</React.Fragment>
                )
              )
            : formatVisibleDiffText(line.text) || ' '}
        </span>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={requestClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-slate-900 theme-light:bg-white border border-amber-500/45 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-amber-500/10 border-b border-slate-800 theme-light:border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 theme-light:text-amber-700 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-100 theme-light:text-slate-900 truncate">
                编辑冲突裁决 · {conflict.docTitle}
              </h3>
              <div className="text-[11px] text-slate-400 theme-light:text-slate-600 mt-1 flex items-center gap-2 flex-wrap tabular-nums">
                <code className="text-sky-400 theme-light:text-sky-700 font-mono">
                  {conflict.owner}/{conflict.repo}:{conflict.path}
                </code>
                {conflict.oldPath && (
                  <span className="text-indigo-400 theme-light:text-indigo-700 font-mono">
                    （原路径 {conflict.oldPath}）
                  </span>
                )}
                {conflict.reason && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{REASON_LABELS[conflict.reason]}</span>
                  </>
                )}
                {queueTotal > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300 theme-light:text-amber-700 font-medium">
                      队列剩余 {queueTotal} 篇
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unsaved discard guard strip */}
        {confirmDiscard && (
          <div className="px-5 py-2 bg-rose-500/15 border-b border-rose-500/35 flex items-center justify-between gap-3 text-xs shrink-0">
            <span className="text-rose-200 theme-light:text-rose-800">
              当前有未提交的冲突裁决或手动合并编辑，确定关闭并放弃吗？
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="px-2.5 py-1 rounded-md bg-slate-800 theme-light:bg-white text-slate-200 theme-light:text-slate-800 border border-slate-700 theme-light:border-slate-300 text-xs"
              >
                继续编辑
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscard(false);
                  onClose();
                }}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium"
              >
                放弃并关闭
              </button>
            </div>
          </div>
        )}

        {/* Mode Tabs & Diff Summary */}
        <div className="px-5 py-2.5 bg-slate-950/60 theme-light:bg-slate-50 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between flex-wrap gap-2 shrink-0">
          <div className="flex items-center gap-1 bg-slate-900 theme-light:bg-slate-200/70 p-0.5 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('hunks')}
              className={`px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap tabular-nums ${
                viewMode === 'hunks'
                  ? 'bg-slate-800 theme-light:bg-white text-emerald-400 theme-light:text-emerald-700 shadow-xs'
                  : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
              }`}
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>
                逐块裁决 ({conflictHunks.length === 0 ? '无冲突' : `${resolvedCount}/${conflictHunks.length}`})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('diff')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'diff'
                  ? 'bg-slate-800 theme-light:bg-white text-sky-400 theme-light:text-sky-700 shadow-xs'
                  : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
              }`}
            >
              差异对比
            </button>
            <button
              type="button"
              onClick={openManualEditor}
              className={`px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'manual'
                  ? 'bg-slate-800 theme-light:bg-white text-indigo-400 theme-light:text-indigo-700 shadow-xs'
                  : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>全文手改{manualDirty ? ' *' : ''}</span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            <span className="text-rose-400 theme-light:text-rose-700">- 本地 {removedCount}</span>
            <span className="text-emerald-400 theme-light:text-emerald-700">+ 远程 {addedCount}</span>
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
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400 theme-light:text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>三方自动合并无冲突，两侧修改位于不同位置</span>
                  </div>
                  <pre className="max-h-72 overflow-y-auto p-3 rounded-lg bg-slate-950 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 text-xs font-mono text-slate-300 theme-light:text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                    {assembleHunksText()}
                  </pre>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2 px-1 text-xs">
                    <span className="text-slate-300 theme-light:text-slate-700 tabular-nums">
                      共 <strong className="text-amber-400 theme-light:text-amber-700">{conflictHunks.length}</strong> 处冲突块，请选择保留方式或手动改写：
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => resolveAllWith('local')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-amber-300 theme-light:text-amber-800"
                      >
                        全部选本地
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveAllWith('remote')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-emerald-300 theme-light:text-emerald-800"
                      >
                        全部选远程
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveAllWith('both')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-sky-300 theme-light:text-sky-800"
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
                          ? `${lines.slice(0, 2).join('\n')}\n⋯ 省略 ${lines.length - 4} 行无冲突内容 ⋯\n${lines.slice(-2).join('\n')}`
                          : hunk.text ?? '';
                      return (
                        <div
                          key={hunk.id}
                          className="px-3 py-2 rounded-xl border border-slate-800/80 theme-light:border-slate-200 bg-slate-900/50 theme-light:bg-white/70 font-mono text-[11px] text-slate-400 theme-light:text-slate-500 whitespace-pre-wrap break-words"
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
                          <div className="flex items-center gap-2 text-xs tabular-nums">
                            <span
                              className={`font-semibold ${
                                choice
                                  ? 'text-emerald-400 theme-light:text-emerald-700'
                                  : 'text-amber-400 theme-light:text-amber-700'
                              }`}
                            >
                              冲突块 #{conflictIndex}
                            </span>
                            <span aria-hidden="true" className="text-slate-600">
                              ·
                            </span>
                            <span className="text-[11px] text-slate-400 theme-light:text-slate-600">
                              {!choice
                                ? '待裁决'
                                : choice.kind === 'local'
                                  ? '已选本地'
                                  : choice.kind === 'remote'
                                    ? '已选远程'
                                    : choice.kind === 'both'
                                      ? '先本地后远程'
                                      : choice.kind === 'base'
                                        ? '已回退基准'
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
                                  : 'bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-amber-300 theme-light:text-amber-800'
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
                                  : 'bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-emerald-300 theme-light:text-emerald-800'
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
                                  : 'bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-sky-300 theme-light:text-sky-800'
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
                                    : 'bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700'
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
                                  : 'bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-indigo-300 theme-light:text-indigo-800'
                              }`}
                            >
                              改写此块
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800 theme-light:divide-slate-200 font-mono text-xs">
                          <div className="p-2.5 bg-amber-500/5 theme-light:bg-amber-50/60">
                            <div className="text-[10px] font-semibold text-amber-400 theme-light:text-amber-700 mb-1">
                              本地设备 (Local)
                            </div>
                            <pre className="whitespace-pre-wrap break-words leading-relaxed text-slate-200 theme-light:text-slate-800 select-text">
                              {hunk.localText || '(空 / 已删除)'}
                            </pre>
                          </div>
                          <div className="p-2.5 bg-emerald-500/5 theme-light:bg-emerald-50/60">
                            <div className="text-[10px] font-semibold text-emerald-400 theme-light:text-emerald-700 mb-1">
                              远程仓库 (Remote)
                            </div>
                            <pre className="whitespace-pre-wrap break-words leading-relaxed text-slate-200 theme-light:text-slate-800 select-text">
                              {hunk.remoteText || '(空 / 已删除)'}
                            </pre>
                          </div>
                        </div>

                        {isEditingThis && choice?.kind === 'custom' && (
                          <div className="p-3 border-t border-slate-800 theme-light:border-slate-200 bg-slate-950/80 theme-light:bg-slate-50 space-y-1.5">
                            <div className="text-[11px] text-indigo-400 theme-light:text-indigo-700 font-medium">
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
                              spellCheck={false}
                              rows={5}
                              className="w-full p-2.5 rounded-lg bg-slate-900 theme-light:bg-white border border-indigo-500/50 text-xs font-mono leading-relaxed text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-indigo-400"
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
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] px-1">
                <span className="text-slate-400 theme-light:text-slate-600">
                  只读逐行对比（- 本地 · + 远程）
                </span>
                {addedCount + removedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFoldContext((v) => !v)}
                    className="text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900"
                  >
                    {foldContext ? '展开全部行' : '折叠相同上下文'}
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 theme-light:border-slate-200 overflow-hidden bg-slate-950 theme-light:bg-white font-mono text-xs py-1">
                {foldContext && collapsedDiff.length > 0
                  ? collapsedDiff.map((entry) =>
                      entry.kind === 'line' ? (
                        renderDiffLine(entry.line, entry.index, entry.index)
                      ) : (
                        <button
                          key={`fold-${entry.startIndex}`}
                          type="button"
                          onClick={() => setFoldContext(false)}
                          className="w-full px-4 py-1.5 my-0.5 text-left text-[11px] font-sans text-slate-500 bg-slate-900/70 theme-light:bg-slate-100 hover:text-sky-400 theme-light:hover:text-sky-700 border-y border-slate-800/60 theme-light:border-slate-200"
                        >
                          ⋯ 省略 {entry.skippedCount} 行相同内容（点击展开）
                        </button>
                      )
                    )
                  : diffLines.map((line, idx) => renderDiffLine(line, idx, idx))}
              </div>
            </div>
          )}

          {viewMode === 'manual' && (
            <div className="flex flex-col h-full gap-2 min-h-[340px]">
              <div className="text-xs text-slate-400 theme-light:text-slate-600 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>
                    纯文本原生编辑（支持 Tab 缩进与 Ctrl/Cmd+Z 撤销）
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {manualLines} 行 · {manualText.length.toLocaleString()} 字
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={regenerateManualFromHunks}
                    title="按当前「逐块裁决」的选择重新生成全文"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-[11px]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>同步逐块结果</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyManual()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-700 text-[11px]"
                  >
                    {copiedManual ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedManual ? '已复制' : '复制'}</span>
                  </button>
                </div>
              </div>

              {markers.total > 0 ? (
                <div className="px-3 py-1.5 rounded-lg bg-amber-500/12 border border-amber-500/35 text-[11px] text-amber-300 theme-light:text-amber-800 tabular-nums">
                  尚余 {markers.total} 处冲突标记（&lt;&lt;&lt;&lt;&lt;&lt;&lt; {markers.startCount} / ======= {markers.sepCount} / &gt;&gt;&gt;&gt;&gt;&gt;&gt; {markers.endCount}），请清理后再提交。
                </div>
              ) : (
                <div className="text-[11px] text-emerald-400 theme-light:text-emerald-700 px-0.5">
                  未检测到冲突标记，可安全提交。
                </div>
              )}

              <textarea
                value={manualText}
                onChange={(e) => {
                  setManualText(e.target.value);
                  setManualDirty(true);
                }}
                onKeyDown={handleManualKeyDown}
                spellCheck={false}
                wrap="soft"
                className="w-full flex-1 min-h-[300px] p-3.5 rounded-xl bg-slate-950 theme-light:bg-white border border-slate-800 theme-light:border-slate-300 text-xs font-mono leading-relaxed text-slate-100 theme-light:text-slate-900 focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>
          )}
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-500/15 border-t border-rose-500/30 text-xs text-rose-400 theme-light:text-rose-700 shrink-0">
            {error}
          </div>
        )}

        {/* Footer Resolution Actions */}
        <div className="px-5 py-3.5 bg-slate-900 theme-light:bg-white border-t border-slate-800 theme-light:border-slate-200 flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 theme-light:text-emerald-700">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>覆盖或合并前都会自动把当前本地版本存为「本地快照」，可随时对比找回。</span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {onSkip && (
              <button
                type="button"
                disabled={submitting}
                onClick={onSkip}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-300 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>跳过此篇</span>
              </button>
            )}

            {conflict.reason === 'remote_modified_local_deleted' ? (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onAcceptRemoteKeepLocalSnapshot)}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>保留远程并恢复文档</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onKeepLocalOverwriteRemote)}
                  className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  <span>确认删除远程文件</span>
                </button>
              </>
            ) : conflict.reason === 'remote_deleted_local_modified' ? (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onAcceptRemoteKeepLocalSnapshot)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-rose-400 theme-light:text-rose-700 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  <span>接受远程删除（移入回收站）</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onKeepLocalOverwriteRemote)}
                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  <span>保留本地并重建远程文件</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onKeepBothAsCopy)}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <CopyPlus className="w-3.5 h-3.5 text-sky-400 theme-light:text-sky-600" />
                  <span>另存副本保留双方</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onAcceptRemoteKeepLocalSnapshot)}
                  className="px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 theme-light:text-emerald-700 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  <span>采用远程版</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runAction(onKeepLocalOverwriteRemote)}
                  className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 theme-light:text-amber-800 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  <span>用本地覆盖远程</span>
                </button>

                {viewMode === 'manual' ? (
                  <button
                    type="button"
                    disabled={submitting || markers.total > 0}
                    onClick={() => void runAction(() => onApplyManualMerge(manualText))}
                    title={markers.total > 0 ? '请先清理所有冲突标记再提交' : undefined}
                    className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-45"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>
                      {markers.total > 0 ? `请先清理 ${markers.total} 处标记` : '应用手改并 Commit'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting || !allHunksResolved}
                    onClick={() => void runAction(() => onApplyManualMerge(assembleHunksText()))}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-45"
                  >
                    <GitMerge className="w-3.5 h-3.5" />
                    <span>
                      {conflictHunks.length === 0
                        ? '应用自动合并并 Commit'
                        : allHunksResolved
                          ? '应用逐块合并并 Commit'
                          : `待裁决 (${resolvedCount}/${conflictHunks.length})`}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
