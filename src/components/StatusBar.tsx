import React, { useEffect, useMemo, useState } from 'react';
import {
  Wifi,
  WifiOff,
  CheckCircle2,
  HardDrive,
  Keyboard,
  Layers,
  FileText,
} from 'lucide-react';
import { DocumentStats, EditorMode } from '../types';
import { StorageService } from '../services/storage';

interface StatusBarProps {
  stats: DocumentStats;
  mode: EditorMode;
  isSaving: boolean;
  onOpenShortcuts: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  stats,
  mode,
  isSaving,
  onOpenShortcuts,
}) => {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [storageTick, setStorageTick] = useState(0);
  const storageUsage = useMemo(
    () => StorageService.getStorageUsage(),
    [isSaving, stats.chars, storageTick]
  );

  useEffect(() => {
    const unsubSnaps = StorageService.subscribeSnapshots(() => {
      setStorageTick((t) => t + 1);
    });
    const unsubDocs = StorageService.subscribeDocs(() => {
      setStorageTick((t) => t + 1);
    });
    return () => {
      unsubSnaps();
      unsubDocs();
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const modeLabels = {
    ir: '即时渲染 (IR)',
    wysiwyg: '所见即所得 (WYSIWYG)',
    sv: '分屏预览 (SV)',
  };

  return (
    <footer
      id="app-statusbar"
      className="h-7 bg-slate-950 theme-light:bg-slate-100 border-t border-slate-800 theme-light:border-slate-300 px-3 flex items-center justify-between text-[11px] text-slate-400 theme-light:text-slate-600 select-none z-10 transition-colors"
    >
      {/* Left side: Stats */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5" title="字数 / 字符数">
          <FileText className="w-3 h-3 text-sky-400" />
          <span>{stats.words} 词</span>
          <span className="text-slate-600">/</span>
          <span>{stats.chars} 字符</span>
        </div>

        <div className="h-3 w-px bg-slate-800 theme-light:bg-slate-300 hidden sm:block" />

        <div className="hidden sm:flex items-center gap-1 text-slate-400">
          <span>{stats.lines} 行</span>
          <span className="text-slate-600">·</span>
          <span>{stats.headings} 标题</span>
          <span className="text-slate-600">·</span>
          <span>~{stats.readingTimeMinutes} 分钟阅读</span>
        </div>
      </div>

      {/* Right side: Mode, Sync & Online */}
      <div className="flex items-center gap-3">
        {/* Editor mode badge */}
        <span
          className="px-1.5 py-0.5 rounded bg-slate-800 theme-light:bg-slate-200 text-slate-300 theme-light:text-slate-800 font-mono text-[10px] hidden md:inline-block"
        >
          {modeLabels[mode]}
        </span>

        {/* Local Storage Indicator */}
        <div
          className="hidden lg:flex items-center gap-1 text-slate-400 hover:text-slate-200 cursor-pointer"
          title={`IndexedDB：文档 ${storageUsage.docsKb} KB · 快照 ${storageUsage.snapshotsKb} KB ｜ localStorage：${storageUsage.usedKb} KB / 5 MB`}
        >
          <HardDrive className="w-3 h-3 text-slate-500" />
          <span>
            {storageUsage.docsInIdb
              ? `${Math.round((storageUsage.docsKb + storageUsage.snapshotsKb) * 10) / 10} KB`
              : `${storageUsage.usedKb} KB`}
          </span>
        </div>

        {/* Shortcuts trigger */}
        <button
          onClick={onOpenShortcuts}
          title="查看快捷键 (Ctrl+/)"
          className="hidden sm:flex items-center gap-1 hover:text-sky-400 transition-colors"
        >
          <Keyboard className="w-3 h-3" />
          <span>快捷键</span>
        </button>

        {/* Online / Offline badge for PWA */}
        <div
          className="flex items-center gap-1"
          title={isOnline ? '网络在线 (PWA 离线支持已就绪)' : '当前处于离线模式，本地数据完全可用'}
        >
          {isOnline ? (
            <Wifi className="w-3 h-3 text-emerald-400" />
          ) : (
            <span className="flex items-center gap-1 text-amber-400 font-medium">
              <WifiOff className="w-3 h-3" />
              <span>离线模式</span>
            </span>
          )}
        </div>
      </div>
    </footer>
  );
};
