import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  GitCommitHorizontal,
  History,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildInlineDiffMap,
  collapseDiffLines,
  computeLineDiff,
  formatVisibleDiffText,
  InlineDiffSegment,
} from '../services/diffUtils';

export interface HistoryViewerTarget {
  kind: 'git' | 'snapshot';
  title: string;
  subtitle: string;
  shortSha?: string;
  author?: string;
  dateLabel: string;
  htmlUrl?: string;
  content: string;
  /** Optional previous commit content so user can inspect what this commit changed */
  prevContent?: string;
  prevLabel?: string;
  currentContent: string;
  isCurrentSynced?: boolean;
}

interface GitHistoryDiffModalProps {
  target: HistoryViewerTarget | null;
  onClose: () => void;
  onRestoreVersion: (content: string, note: string) => void;
}

export const GitHistoryDiffModal: React.FC<GitHistoryDiffModalProps> = ({
  target,
  onClose,
  onRestoreVersion,
}) => {
  const [viewMode, setViewMode] = useState<'diff' | 'raw'>('diff');
  const [compareBase, setCompareBase] = useState<'current' | 'prev'>('current');
  const [foldContext, setFoldContext] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!target) return;
    setViewMode('diff');
    setCompareBase('current');
    setFoldContext(true);
    setCopied(false);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  const diffData = useMemo(() => {
    if (!target) {
      return {
        lines: [],
        collapsed: [],
        inlineMap: new Map<number, InlineDiffSegment[]>(),
        added: 0,
        removed: 0,
        identical: true,
        leftLabel: '',
        rightLabel: '',
      };
    }
    const usePrev = compareBase === 'prev' && target.prevContent !== undefined;
    // When comparing against current: old = selected history, new = current local draft
    // When comparing against prev commit: old = previous commit, new = selected commit
    const oldText = usePrev ? target.prevContent! : target.content;
    const newText = usePrev ? target.content : target.currentContent;
    const lines = computeLineDiff(oldText, newText);
    const added = lines.filter((l) => l.type === 'add').length;
    const removed = lines.filter((l) => l.type === 'remove').length;
    const identical = added === 0 && removed === 0;
    const inlineMap: Map<number, InlineDiffSegment[]> = identical
      ? new Map()
      : buildInlineDiffMap(lines);
    const collapsed = foldContext ? collapseDiffLines(lines, 3) : [];
    return {
      lines,
      collapsed,
      inlineMap,
      added,
      removed,
      identical,
      leftLabel: usePrev ? target.prevLabel || '上一版本' : '所选历史',
      rightLabel: usePrev ? '本提交' : '当前本地稿',
    };
  }, [target, compareBase, foldContext]);

  if (!target) return null;

  const isDifferentFromCurrent = target.content !== target.currentContent;
  const lineCount = target.content ? target.content.split('\n').length : 0;

  const handleCopyRaw = async () => {
    try {
      await navigator.clipboard.writeText(target.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRestore = () => {
    const label =
      target.kind === 'git' && target.shortSha
        ? `从 Git ${target.shortSha} 安全还原`
        : `从本地快照还原（${target.dateLabel}）`;
    onRestoreVersion(target.content, label);
    onClose();
  };

  const renderDiffLine = (
    line: ReturnType<typeof computeLineDiff>[number],
    lineIndex: number,
    key: string | number
  ) => {
    const inlineSegments = diffData.inlineMap.get(lineIndex);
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
        <span className="w-4 shrink-0 select-none font-semibold text-center">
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
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        id="git-history-diff-modal"
        className="w-full max-w-4xl h-[86vh] bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 theme-light:border-slate-200 flex items-start justify-between gap-4 bg-slate-950/60 theme-light:bg-slate-50 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-sky-500/15 text-sky-400 theme-light:text-sky-600 shrink-0 mt-0.5">
              {target.kind === 'git' ? (
                <GitCommitHorizontal className="w-4 h-4" />
              ) : (
                <History className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-100 theme-light:text-slate-900 truncate">
                {target.title}
              </h3>
              <div className="text-[11px] text-slate-400 theme-light:text-slate-600 mt-0.5 flex items-center gap-2 flex-wrap tabular-nums">
                {target.shortSha && <span className="font-mono text-sky-400 theme-light:text-sky-700">{target.shortSha}</span>}
                {target.author && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{target.author}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{target.dateLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{lineCount} 行</span>
                {target.htmlUrl && (
                  <a
                    href={target.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-sky-400 theme-light:text-sky-700 hover:underline ml-1"
                  >
                    <span>在仓库查看</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 theme-light:hover:text-slate-900 hover:bg-slate-800 theme-light:hover:bg-slate-200 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-5 py-2.5 border-b border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-800/80 theme-light:bg-slate-100">
              <button
                type="button"
                onClick={() => setViewMode('diff')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'diff'
                    ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600'
                }`}
              >
                差异对比
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'raw'
                    ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 theme-light:text-slate-600'
                }`}
              >
                历史原文
              </button>
            </div>

            {viewMode === 'diff' && target.prevContent !== undefined && (
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-800/80 theme-light:bg-slate-100 text-[11px]">
                <button
                  type="button"
                  onClick={() => setCompareBase('current')}
                  className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                    compareBase === 'current'
                      ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 font-medium'
                      : 'text-slate-400 theme-light:text-slate-600'
                  }`}
                >
                  对比当前稿
                </button>
                <button
                  type="button"
                  onClick={() => setCompareBase('prev')}
                  className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                    compareBase === 'prev'
                      ? 'bg-slate-950 theme-light:bg-white text-slate-100 theme-light:text-slate-900 font-medium'
                      : 'text-slate-400 theme-light:text-slate-600'
                  }`}
                >
                  本次提交变动
                </button>
              </div>
            )}

            {viewMode === 'diff' && !diffData.identical && (
              <button
                type="button"
                onClick={() => setFoldContext((v) => !v)}
                className="text-[11px] text-slate-400 hover:text-slate-200 theme-light:text-slate-600 theme-light:hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-800/70 theme-light:hover:bg-slate-100 whitespace-nowrap"
              >
                {foldContext ? '展开全部行' : '折叠相同上下文'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            {viewMode === 'diff' && (
              <>
                <span className="text-slate-500">
                  {diffData.leftLabel} → {diffData.rightLabel}
                </span>
                <span className="text-rose-400 theme-light:text-rose-700">-{diffData.removed}</span>
                <span className="text-emerald-400 theme-light:text-emerald-700">+{diffData.added}</span>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleCopyRaw()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-200 theme-light:text-slate-700 font-sans text-xs whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? '已复制' : '复制原文'}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-slate-950 theme-light:bg-white font-mono text-xs min-h-0">
          {viewMode === 'diff' ? (
            diffData.identical ? (
              <div className="h-full flex items-center justify-center text-slate-400 theme-light:text-slate-500 font-sans text-xs p-8">
                {compareBase === 'prev'
                  ? '该提交相对上一版本没有文本差异'
                  : '该历史版本与当前本地稿内容完全一致'}
              </div>
            ) : foldContext ? (
              <div className="py-1.5">
                {diffData.collapsed.map((entry) =>
                  entry.kind === 'line' ? (
                    renderDiffLine(entry.line, entry.index, entry.index)
                  ) : (
                    <button
                      key={`fold-${entry.startIndex}`}
                      type="button"
                      onClick={() => setFoldContext(false)}
                      className="w-full px-4 py-1.5 my-0.5 text-left text-[11px] font-sans text-slate-500 bg-slate-900/70 theme-light:bg-slate-100/90 hover:text-sky-400 theme-light:hover:text-sky-700 transition-colors border-y border-slate-800/60 theme-light:border-slate-200/80"
                    >
                      ⋯ 省略 {entry.skippedCount} 行相同内容（点击展开全文）
                    </button>
                  )
                )}
              </div>
            ) : (
              <div className="py-1.5">
                {diffData.lines.map((line, idx) => renderDiffLine(line, idx, idx))}
              </div>
            )
          ) : (
            <pre className="p-4 whitespace-pre-wrap break-words leading-relaxed text-slate-200 theme-light:text-slate-800 select-text">
              {target.content || '(空文档)'}
            </pre>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-800 theme-light:border-slate-200 bg-slate-900 theme-light:bg-slate-50 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 theme-light:text-slate-600">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 theme-light:text-emerald-600 shrink-0" />
            <span>
              {target.kind === 'git'
                ? '安全还原：先备份当前本地稿，保留分支最新 SHA，随后按正常 Commit 推送（不强改历史）。'
                : '还原前会自动将当前正文备份为新的本地快照。'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium whitespace-nowrap"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={!isDifferentFromCurrent}
              onClick={handleRestore}
              className="px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isDifferentFromCurrent ? '还原到此版本' : '与当前稿相同'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
