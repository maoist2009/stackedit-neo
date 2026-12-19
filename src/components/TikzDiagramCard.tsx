import React, { useEffect, useState } from 'react';
import {
  Download,
  Copy,
  Check,
  Maximize2,
  X,
  RefreshCw,
  AlertTriangle,
  Sun,
  Moon,
} from 'lucide-react';
import type { TikzFenceMeta } from '../lib/tikzjax/preamble.js';
import { enqueueTikzTask, exportPortableSvg } from '../lib/tikzjax/renderer.js';
import { initTikzEngine } from '../services/tikzParser';

interface TikzDiagramCardProps {
  code: string;
  meta?: TikzFenceMeta;
  theme?: 'dark' | 'light';
  compact?: boolean;
}

export const TikzDiagramCard: React.FC<TikzDiagramCardProps> = ({
  code,
  meta,
  theme = 'dark',
  compact = false,
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logText, setLogText] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [paperLight, setPaperLight] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    initTikzEngine();
    setLoading(true);
    setError(null);
    setLogText('正在编译 TikZ WASM...');

    const handle = enqueueTikzTask({
      code,
      meta,
      priority: 'high',
      onLog: (msg) => setLogText(msg),
    });

    let cancelled = false;
    handle.promise
      .then((renderedSvg) => {
        if (!cancelled) {
          setSvg(renderedSvg);
          setLoading(false);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled && err !== 'Cancelled') {
          setError(typeof err === 'string' ? err : err?.message || 'TikZ 渲染失败');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [code, JSON.stringify(meta || {}), reloadSeq]);

  const handleCopySvg = async () => {
    if (!svg) return;
    const portable = await exportPortableSvg(svg);
    await navigator.clipboard.writeText(portable);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadSvg = async () => {
    if (!svg) return;
    const portable = await exportPortableSvg(svg);
    const blob = new Blob([portable], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(meta?.caption || 'tikz-diagram').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div
        className={`relative rounded-xl border overflow-hidden transition-colors ${
          theme === 'light' || paperLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-slate-800 border-slate-700 text-slate-100'
        }`}
      >
        {/* Top floating controls */}
        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/5 border-b border-slate-200/60 dark:border-slate-800/60 text-[11px]">
          <span className="font-mono text-slate-500 truncate">
            {meta?.caption || 'TikZ / PGFPlots WASM'}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPaperLight((p) => !p)}
              title={paperLight ? '切换暗色反相画布' : '切换白纸画布'}
              className="p-1 rounded hover:bg-slate-500/15 text-slate-500 hover:text-sky-500 transition-colors"
            >
              {paperLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setReloadSeq((n) => n + 1)}
              title="重新编译"
              className="p-1 rounded hover:bg-slate-500/15 text-slate-500 hover:text-sky-500 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {svg && (
              <>
                <button
                  type="button"
                  onClick={handleCopySvg}
                  title="复制便携式 SVG (含字体)"
                  className="p-1 rounded hover:bg-slate-500/15 text-slate-500 hover:text-sky-500 transition-colors"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  title="下载 SVG 矢量图"
                  className="p-1 rounded hover:bg-slate-500/15 text-slate-500 hover:text-sky-500 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen(true)}
                  title="全屏查看"
                  className="p-1 rounded hover:bg-slate-500/15 text-slate-500 hover:text-sky-500 transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Diagram Body */}
        <div
          className={`flex items-center justify-center overflow-auto ${
            compact ? 'p-3 min-h-[140px] max-h-[300px]' : 'p-5 min-h-[180px]'
          }`}
        >
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-xs text-slate-500 py-4">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span>{logText || 'TikZJax WASM 正在渲染矢量图...'}</span>
            </div>
          ) : error ? (
            <div className="w-full p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                {error}
              </pre>
            </div>
          ) : svg ? (
            <div
              className={`tikz-svg-stage flex items-center justify-center max-w-full text-black ${
                theme === 'dark' && !paperLight ? 'tikz-svg-dark-invert' : ''
              }`}
              // TikZJax generates sanitized vector SVG from local WASM TeX compilation
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : null}
        </div>
      </div>

      {/* Fullscreen Lightbox */}
      {fullscreen && svg && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setFullscreen(false)}
        >
          <div
            className={`relative max-w-[92vw] max-h-[90vh] rounded-2xl p-6 overflow-auto shadow-2xl ${
              theme === 'light' || paperLight
                ? 'bg-white text-slate-900'
                : 'bg-slate-900 text-slate-100 border border-slate-700'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className={`absolute top-3 right-3 p-1.5 rounded-lg ${
                theme === 'light' || paperLight
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
            <div
              className={`flex items-center justify-center min-w-[300px] min-h-[200px] text-black ${
                theme === 'dark' && !paperLight ? 'tikz-svg-dark-invert' : ''
              }`}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            {meta?.caption && (
              <div
                className={`mt-3 text-center text-xs font-medium ${
                  theme === 'light' || paperLight ? 'text-slate-600' : 'text-slate-300'
                }`}
              >
                {meta.caption}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
