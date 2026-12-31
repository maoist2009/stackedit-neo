import React, { useEffect, useRef, useState } from 'react';
import Vditor from 'vditor';
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  FilePlus2,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { AppTheme } from '../types';
import {
  PublicDocSharePayload,
  buildGitFileWebUrl,
  fetchPublicDocContent,
} from '../services/shareLinks';

interface PublicDocViewerProps {
  payload: PublicDocSharePayload;
  theme: AppTheme;
  onImportCopy: (title: string, content: string) => void;
  onClose: () => void;
}

export const PublicDocViewer: React.FC<PublicDocViewerProps> = ({
  payload,
  theme,
  onImportCopy,
  onClose,
}) => {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  const fallbackTitle =
    payload.title ||
    (payload.path.split('/').pop() || payload.path).replace(/\.(md|markdown|txt)$/i, '');
  const gitWebUrl = buildGitFileWebUrl({
    owner: payload.owner,
    repo: payload.repo,
    branch: payload.branch,
    path: payload.path,
    provider: payload.provider,
    serverUrl: payload.serverUrl,
  });

  const loadContent = () => {
    setLoading(true);
    setError(null);
    fetchPublicDocContent(payload)
      .then((text) => setContent(text))
      .catch((err) => setError(err instanceof Error ? err.message : '加载公开文档失败'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadContent();
  }, [payload.owner, payload.repo, payload.branch, payload.path]);

  useEffect(() => {
    if (content === null || !previewRef.current) return;
    Vditor.preview(previewRef.current, content, {
      mode: theme === 'dark' ? 'dark' : 'light',
      cdn: `${window.location.origin}/vditor`,
      markdown: {
        sanitize: true,
        toc: true,
        mark: true,
      },
      hljs: {
        style: theme === 'dark' ? 'native' : 'github',
      },
    });
  }, [content, theme]);

  return (
    <div className="fixed inset-0 z-[130] flex flex-col bg-slate-950 theme-light:bg-slate-50 text-slate-100 theme-light:text-slate-900">
      <header className="h-14 px-4 sm:px-6 border-b border-slate-800 theme-light:border-slate-200 bg-slate-900/95 theme-light:bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-xs font-medium flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">进入编辑器</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold truncate">
              <FileText className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="truncate">{fallbackTitle}</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 truncate">
              {payload.owner}/{payload.repo} ({payload.branch}) / {payload.path}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={gitWebUrl}
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-1.5 rounded-lg border border-slate-700 theme-light:border-slate-300 hover:bg-slate-800 theme-light:hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">查看原文</span>
          </a>
          {content !== null && (
            <button
              type="button"
              onClick={() => onImportCopy(fallbackTitle, content)}
              className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>导入副本</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-400" />
              <span>正在读取公开分享文档...</span>
            </div>
          ) : error ? (
            <div className="mt-10 p-5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 theme-light:text-rose-800 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <div className="space-y-1">
                  <div className="font-semibold">无法打开该公开分享链接</div>
                  <div className="opacity-90">{error}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadContent}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-white theme-light:border theme-light:border-slate-300 text-xs font-medium"
                >
                  重试
                </button>
                <a
                  href={gitWebUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium"
                >
                  前往 Git 仓库查看
                </a>
              </div>
            </div>
          ) : (
            <article className="rounded-2xl bg-slate-900/60 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 px-6 sm:px-10 py-8 shadow-sm">
              <div ref={previewRef} className="vditor-reset" />
            </article>
          )}
        </div>
      </main>
    </div>
  );
};
