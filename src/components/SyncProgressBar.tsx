import React from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { SyncProgressState } from '../types';

interface SyncProgressBarProps {
  progress: SyncProgressState | null;
  className?: string;
  compact?: boolean;
}

export const SyncProgressBar: React.FC<SyncProgressBarProps> = ({
  progress,
  className = '',
  compact = false,
}) => {
  if (!progress) return null;

  const isError = progress.phase === 'error';
  const isDone = progress.phase === 'done';
  const isRetrying = progress.phase === 'retrying';
  const isDeterminate = progress.total > 0;
  const clampedDone = Math.min(progress.done, progress.total);
  const percent = isDeterminate
    ? Math.max(0, Math.min(100, Math.round((clampedDone / progress.total) * 100)))
    : 0;

  const containerCls = isError
    ? 'bg-rose-500/10 border-rose-500/35 text-rose-200 theme-light:text-rose-800'
    : isRetrying
      ? 'bg-amber-500/10 border-amber-500/35 text-amber-200 theme-light:text-amber-800'
      : isDone
        ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200 theme-light:text-emerald-800'
        : 'bg-sky-500/10 border-sky-500/30 text-sky-200 theme-light:text-sky-900';

  const trackCls = isError
    ? 'bg-rose-950/60 theme-light:bg-rose-100'
    : isRetrying
      ? 'bg-amber-950/60 theme-light:bg-amber-100'
      : 'bg-slate-800/80 theme-light:bg-slate-200';

  const fillCls = isError
    ? 'bg-rose-500'
    : isRetrying
      ? 'bg-amber-400'
      : isDone
        ? 'bg-emerald-500'
        : 'bg-sky-500';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border ${compact ? 'px-2.5 py-2 space-y-1.5' : 'px-3 py-2.5 space-y-2'} ${containerCls} ${className}`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0 font-medium">
          {isError ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
          ) : isDone ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
          ) : (
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 animate-spin ${
                isRetrying ? 'text-amber-400' : 'text-sky-400'
              }`}
            />
          )}
          <span className="truncate">{progress.label}</span>
        </div>

        <div className="font-mono text-[10.5px] opacity-90 shrink-0 tabular-nums">
          {isDeterminate ? `${clampedDone}/${progress.total} (${percent}%)` : isDone ? '100%' : '处理中...'}
        </div>
      </div>

      <div className={`w-full h-1.5 rounded-full overflow-hidden ${trackCls}`}>
        {isDeterminate ? (
          <div
            className={`h-full rounded-full transition-all duration-200 ease-out ${fillCls}`}
            style={{ width: `${percent}%` }}
          />
        ) : (
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isDone ? `${fillCls} w-full` : `${fillCls} w-2/5 animate-pulse`
            }`}
          />
        )}
      </div>

      {(progress.currentPath || progress.detail) && (
        <div className="flex items-center justify-between gap-2 text-[10.5px] opacity-80">
          {progress.currentPath ? (
            <span className="font-mono truncate">{progress.currentPath}</span>
          ) : (
            <span />
          )}
          {progress.detail && <span className="shrink-0">{progress.detail}</span>}
        </div>
      )}
    </div>
  );
};
