import React, {
  useEffect,
  useRef,
  useImperativeHandle,
  forwardRef,
  useState,
  useCallback,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eye,
  GripVertical,
  PenLine,
} from 'lucide-react';
import Vditor from 'vditor';
import { EditorMode, EditorSettings, TOCHeading } from '../types';
import {
  enrichHtmlWithCachedTikz,
  installGlobalLutePatchHook,
  patchVditorHintAndBehavior,
  renderTikzCustom,
} from '../services/vditorCodeMetaPatch';

export interface VditorEditorRef {
  getValue: () => string;
  setValue: (val: string) => void;
  getHtml: () => string;
  focus: () => void;
  scrollToHeading: (heading: TOCHeading) => void;
}

interface VditorEditorProps {
  initialValue: string;
  docId: string;
  mode: EditorMode;
  settings: EditorSettings;
  theme: 'dark' | 'light';
  onChange: (value: string) => void;
  onHeadingsChange: (headings: TOCHeading[]) => void;
  onCursorChange?: (line: number, col: number) => void;
}

export const VditorEditor = forwardRef<VditorEditorRef, VditorEditorProps>(
  (
    {
      initialValue,
      docId,
      mode,
      settings,
      theme,
      onChange,
      onHeadingsChange,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const vditorRef = useRef<Vditor | null>(null);
    const isReadyRef = useRef(false);
    const isUpdatingFromPropRef = useRef(false);
    const lastEmittedValueRef = useRef(initialValue);

    const [initError, setInitError] = useState<string | null>(null);

    // Split-View (SV) layout state (persisted in localStorage; mobile defaults to left-only editor)
    const [activeMode, setActiveMode] = useState<EditorMode>(mode);
    const [svLayout, setSvLayout] = useState<'both' | 'editor' | 'preview'>(() => {
      try {
        const saved = localStorage.getItem('stackedit_sv_layout');
        if (saved === 'both' || saved === 'editor' || saved === 'preview') return saved;
      } catch {
        // ignore storage errors
      }
      return typeof window !== 'undefined' && window.innerWidth < 768 ? 'editor' : 'both';
    });
    const [svRatio, setSvRatio] = useState<number>(() => {
      try {
        const saved = Number(localStorage.getItem('stackedit_sv_ratio'));
        if (Number.isFinite(saved) && saved >= 20 && saved <= 80) return saved;
      } catch {
        // ignore storage errors
      }
      return 50;
    });
    const [isResizingSv, setIsResizingSv] = useState(false);
    const [svBarTop, setSvBarTop] = useState(40);

    useEffect(() => {
      setActiveMode(mode);
    }, [mode]);

    const updateSvLayout = useCallback((next: 'both' | 'editor' | 'preview') => {
      setSvLayout(next);
      try {
        localStorage.setItem('stackedit_sv_layout', next);
      } catch {
        // ignore storage errors
      }
    }, []);

    const updateSvRatio = useCallback((next: number) => {
      const clamped = Math.min(80, Math.max(20, Math.round(next * 10) / 10));
      setSvRatio(clamped);
      try {
        localStorage.setItem('stackedit_sv_ratio', String(clamped));
      } catch {
        // ignore storage errors
      }
    }, []);

    const measureRef = useRef<() => void>(() => {});
    const attachObserversRef = useRef<() => void>(() => {});

    // Sync activeMode from Vditor's internal currentMode (safely) and measure toolbar offset
    useEffect(() => {
      const stageEl = stageRef.current;
      const containerEl = containerRef.current;
      if (!stageEl || !containerEl) return;

      let modeObserver: MutationObserver | null = null;
      let toolbarRo: ResizeObserver | null = null;

      const measure = () => {
        const current = vditorRef.current as
          | { vditor?: { currentMode?: string } }
          | null;
        const vMode = current?.vditor?.currentMode;
        if (vMode === 'sv' || vMode === 'ir' || vMode === 'wysiwyg') {
          setActiveMode((prev) => (prev === vMode ? prev : vMode));
        }

        const contentEl = containerEl.querySelector('.vditor-content') as HTMLElement | null;
        if (contentEl) {
          const stageRect = stageEl.getBoundingClientRect();
          const contentRect = contentEl.getBoundingClientRect();
          const top = Math.max(0, Math.round(contentRect.top - stageRect.top));
          setSvBarTop((prev) => (prev === top ? prev : top));
        }
      };

      const attachObservers = () => {
        modeObserver?.disconnect();
        toolbarRo?.disconnect();

        const svEl = containerEl.querySelector('.vditor-sv') as HTMLElement | null;
        const irWrap = containerEl.querySelector('.vditor-ir') as HTMLElement | null;
        const wyWrap = containerEl.querySelector('.vditor-wysiwyg') as HTMLElement | null;
        if (svEl || irWrap || wyWrap) {
          modeObserver = new MutationObserver(measure);
          if (svEl) modeObserver.observe(svEl, { attributes: true, attributeFilter: ['style'] });
          if (irWrap) modeObserver.observe(irWrap, { attributes: true, attributeFilter: ['style'] });
          if (wyWrap) modeObserver.observe(wyWrap, { attributes: true, attributeFilter: ['style'] });
        }

        const toolbarEl = containerEl.querySelector('.vditor-toolbar') as HTMLElement | null;
        if (toolbarEl) {
          toolbarRo = new ResizeObserver(measure);
          toolbarRo.observe(toolbarEl);
        }
      };

      measureRef.current = measure;
      attachObserversRef.current = attachObservers;

      const handleContainerClick = () => {
        window.setTimeout(measure, 40);
        window.setTimeout(measure, 180);
      };

      containerEl.addEventListener('click', handleContainerClick, true);
      const stageRo = new ResizeObserver(measure);
      stageRo.observe(stageEl);
      window.addEventListener('resize', measure);

      const t1 = window.setTimeout(() => {
        attachObservers();
        measure();
      }, 150);

      return () => {
        window.clearTimeout(t1);
        containerEl.removeEventListener('click', handleContainerClick, true);
        modeObserver?.disconnect();
        toolbarRo?.disconnect();
        stageRo.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [docId, mode, theme, settings.codeTheme]);

    const handleDividerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
      if (svLayout !== 'both') return;
      const stageEl = stageRef.current;
      if (!stageEl) return;
      e.preventDefault();
      e.stopPropagation();

      const target = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // ignore if unsupported
      }
      setIsResizingSv(true);

      const moveHandler = (ev: PointerEvent) => {
        const rect = stageEl.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        updateSvRatio(pct);
      };

      const endHandler = () => {
        setIsResizingSv(false);
        try {
          target.releasePointerCapture(pointerId);
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', moveHandler);
        window.removeEventListener('pointerup', endHandler);
        window.removeEventListener('pointercancel', endHandler);
      };

      window.addEventListener('pointermove', moveHandler);
      window.addEventListener('pointerup', endHandler);
      window.addEventListener('pointercancel', endHandler);
    };

    // Parse headings from markdown content for the Outline / TOC
    const parseHeadings = (markdownText: string): TOCHeading[] => {
      const lines = markdownText.split('\n');
      const results: TOCHeading[] = [];
      let inCodeBlock = false;
      lines.forEach((line, lineIndex) => {
        if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
          inCodeBlock = !inCodeBlock;
          return;
        }
        if (inCodeBlock) return;
        const match = line.match(/^(#{1,6})\s+(.+)$/);
        if (match) {
          const level = match[1].length;
          const text = match[2].trim().replace(/[*_~`]/g, '');
          const id = `heading-${lineIndex}-${text.toLowerCase().replace(/\s+/g, '-')}`;
          results.push({
            id,
            text,
            level,
            line: lineIndex,
          });
        }
      });
      return results;
    };

    useImperativeHandle(ref, () => ({
      getValue: () => {
        return vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
      },
      setValue: (val: string) => {
        if (vditorRef.current && isReadyRef.current) {
          isUpdatingFromPropRef.current = true;
          vditorRef.current.setValue(val);
          lastEmittedValueRef.current = val;
          onHeadingsChange(parseHeadings(val));
          setTimeout(() => {
            isUpdatingFromPropRef.current = false;
          }, 100);
        }
      },
      getHtml: () => {
        if (!vditorRef.current || !isReadyRef.current) return '';
        const rawHtml = vditorRef.current.getHTML() || '';
        return enrichHtmlWithCachedTikz(rawHtml, containerRef.current);
      },
      focus: () => {
        if (vditorRef.current && isReadyRef.current) {
          vditorRef.current.focus();
        }
      },
      scrollToHeading: (heading: TOCHeading) => {
        if (!containerRef.current) return;
        const headingElements = containerRef.current.querySelectorAll(
          `h${heading.level}`
        );
        for (let i = 0; i < headingElements.length; i++) {
          const el = headingElements[i] as HTMLElement;
          if (
            el.innerText.trim().toLowerCase().includes(heading.text.toLowerCase()) ||
            heading.text.toLowerCase().includes(el.innerText.trim().toLowerCase())
          ) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            break;
          }
        }
      },
    }));

    // Initialize or re-create Vditor safely under React StrictMode using an isolated mount node per instance
    useEffect(() => {
      const targetEl = containerRef.current;
      if (!targetEl) return;

      let disposed = false;
      isReadyRef.current = false;
      setInitError(null);
      targetEl.innerHTML = '';

      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      targetEl.appendChild(mountEl);

      // Ensure Lute preserves spaces & metadata in fenced code block info before initUI()
      installGlobalLutePatchHook();

      let vditorInstance: Vditor | null = null;
      try {
        vditorInstance = new Vditor(mountEl, {
          value: initialValue,
          mode: mode,
          theme: theme === 'dark' ? 'dark' : 'classic',
          height: '100%',
          width: '100%',
          minHeight: 300,
          placeholder: '开始输入 Markdown 内容...',
          cdn: window.location.origin + '/vditor',
          typewriterMode: settings.typewriterMode,
          tab: ' '.repeat(settings.tabSize || 2),
          customRenders: [
            {
              language: 'tikz',
              render: (element: HTMLElement) => {
                renderTikzCustom(element);
              },
            },
          ],
          toolbar: [
            'headings',
            'bold',
            'italic',
            'strike',
            '|',
            'line',
            'quote',
            'list',
            'ordered-list',
            'check',
            'outdent',
            'indent',
            '|',
            'code',
            'inline-code',
            {
              name: 'math-formula',
              tip: '插入 LaTeX 数学公式 ($...$ / $$...$$)',
              icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h6v2H6.5l3.5 7L7 20H4v-2h2.5l2.5-5-2.5-5H4V4z"/><path d="M14 9l4 6"/><path d="M18 9l-4 6"/></svg>',
              click: () => {
                if (vditorRef.current && isReadyRef.current) {
                  vditorRef.current.insertMD(
                    '\n$$\n\\int_{-\\infty}^{+\\infty} e^{-x^2} dx = \\sqrt{\\pi}\n$$\n'
                  );
                }
              },
            },
            {
              name: 'tikz-diagram',
              tip: '插入 TikZ / PGFPlots 矢量绘图块',
              icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/><line x1="12" y1="22" x2="12" y2="15.5"/><polyline points="22 8.5 12 15.5 2 8.5"/></svg>',
              click: () => {
                if (vditorRef.current && isReadyRef.current) {
                  vditorRef.current.insertMD(
                    '\n```tikz caption="TikZ 矢量示意图"\n\\begin{tikzpicture}[scale=1.2]\n  \\draw[->, thick] (-1.5,0) -- (1.8,0) node[right] {$x$};\n  \\draw[->, thick] (0,-1.5) -- (0,1.8) node[above] {$y$};\n  \\draw[blue, thick] (0,0) circle (1);\n  \\fill[red] (0.707,0.707) circle (2pt) node[above right] {$P$};\n\\end{tikzpicture}\n```\n'
                  );
                  // insertMD uses insertHTML which skips processCodeRender on new .vditor-ir__preview[data-render="2"]
                  setTimeout(() => {
                    const container = containerRef.current;
                    if (!container) return;
                    container
                      .querySelectorAll('.vditor-ir__preview[data-render="2"], .vditor-wysiwyg__preview[data-render="2"]')
                      .forEach((panel) => {
                        if (panel.querySelector('code.language-tikz')) {
                          panel.setAttribute('data-render', '1');
                          renderTikzCustom(panel as HTMLElement);
                        }
                      });
                  }, 20);
                }
              },
            },
            'insert-before',
            'insert-after',
            '|',
            'table',
            'link',
            'upload',
            '|',
            'undo',
            'redo',
            '|',
            'fullscreen',
            'edit-mode',
            'preview',
            'outline',
          ],
          toolbarConfig: {
            pin: true,
          },
          preview: {
            mode: 'both',
            hljs: {
              enable: true,
              style: settings.codeTheme || 'github',
              lineNumber: settings.showLineNumbers,
            },
            math: {
              engine: 'KaTeX',
              inlineDigit: true,
              macros: {},
            },
            markdown: {
              toc: true,
              mark: true,
              footnotes: true,
              autoSpace: true,
            },
            theme: {
              current: theme === 'dark' ? 'dark' : 'light',
              path: window.location.origin + '/vditor/dist/css/content-theme',
            },
          },
          counter: {
            enable: false,
          },
          cache: {
            enable: false,
          },
          upload: {
            accept: 'image/*',
            handler(files) {
              if (!files || files.length === 0) return '';
              Array.from(files).forEach((file) => {
                const reader = new FileReader();
                reader.onload = (e) => {
                  const base64Url = e.target?.result as string;
                  if (base64Url && vditorRef.current && isReadyRef.current) {
                    vditorRef.current.insertValue(`\n![${file.name}](${base64Url})\n`);
                  }
                };
                reader.readAsDataURL(file);
              });
              return '';
            },
          },
          input(value) {
            if (!disposed && !isUpdatingFromPropRef.current) {
              lastEmittedValueRef.current = value;
              onChange(value);
              onHeadingsChange(parseHeadings(value));
            }
          },
          after() {
            if (disposed || !mountEl.isConnected) {
              try {
                if (vditorInstance) {
                  (vditorInstance as unknown as { isDestroyed?: boolean }).isDestroyed = true;
                  const internal = (
                    vditorInstance as unknown as {
                      vditor?: { wysiwyg?: { unbindListener?: () => void } };
                    }
                  ).vditor;
                  internal?.wysiwyg?.unbindListener?.();
                }
              } catch {
                // ignore
              }
              mountEl.remove();
              return;
            }
            const internalLute = (
              vditorInstance as unknown as {
                vditor?: { lute?: { __vditorCodeMetaPatched?: boolean }; currentMode?: string };
              }
            )?.vditor?.lute;
            const wasAlreadyPatched = Boolean(internalLute?.__vditorCodeMetaPatched);

            patchVditorHintAndBehavior(vditorInstance);

            // If Lute loaded before hook attached, re-render once with patched Lute
            if (!wasAlreadyPatched && vditorInstance) {
              isUpdatingFromPropRef.current = true;
              vditorInstance.setValue(initialValue, true);
              setTimeout(() => {
                isUpdatingFromPropRef.current = false;
              }, 60);
            }

            isReadyRef.current = true;
            vditorRef.current = vditorInstance;
            const currentVMode = (
              vditorInstance as unknown as { vditor?: { currentMode?: string } }
            )?.vditor?.currentMode;
            if (currentVMode === 'sv' || currentVMode === 'ir' || currentVMode === 'wysiwyg') {
              setActiveMode(currentVMode);
            }
            attachObserversRef.current();
            measureRef.current();
            onHeadingsChange(parseHeadings(initialValue));
          },
        });
        vditorRef.current = vditorInstance;
      } catch (err) {
        setInitError(err instanceof Error ? err.message : '编辑器初始化失败');
      }

      return () => {
        disposed = true;
        isReadyRef.current = false;
        if (vditorInstance) {
          (vditorInstance as unknown as { isDestroyed?: boolean }).isDestroyed = true;
          try {
            const internal = (
              vditorInstance as unknown as {
                vditor?: {
                  wysiwyg?: { unbindListener?: () => void };
                  options?: { after?: unknown };
                };
              }
            ).vditor;
            if (internal) {
              internal.wysiwyg?.unbindListener?.();
              if (internal.options) {
                internal.options.after = undefined;
              }
            }
          } catch {
            // Vditor may not have finished async lute init yet
          }
        }
        if (vditorRef.current === vditorInstance) {
          vditorRef.current = null;
        }
        mountEl.remove();
      };
    }, [docId, mode, theme, settings.codeTheme]);

    const fontClass =
      settings.fontFamily === 'mono'
        ? 'font-mono'
        : settings.fontFamily === 'serif'
        ? 'font-serif'
        : 'font-sans';

    return (
      <div
        id="vditor-wrapper"
        data-sv-active={activeMode === 'sv' ? 'true' : 'false'}
        data-sv-layout={svLayout}
        className={`w-full h-full flex flex-col bg-slate-900 theme-light:bg-white overflow-hidden ${fontClass} ${
          isResizingSv ? 'sv-resizing' : ''
        }`}
        style={
          {
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            '--sv-left-ratio': `${svRatio}%`,
          } as React.CSSProperties
        }
      >
        {/* Explicit relative container guarantees non-zero height for Vditor inside flex */}
        <div
          ref={stageRef}
          className={`flex-1 min-h-0 relative w-full ${
            settings.fullWidth ? 'max-w-none' : 'max-w-4xl mx-auto'
          }`}
        >
          {initError && (
            <div className="p-6 text-sm text-rose-400">
              编辑器加载出错：{initError}（请尝试刷新页面清除旧缓存）
            </div>
          )}
          <div
            ref={containerRef}
            id="vditor-container"
            className="absolute inset-0 w-full h-full"
          />

          {/* StackEdit-style Split-View middle bar (仅左 / 双栏 / 仅右 + 可拖动分界条) */}
          {activeMode === 'sv' && (
            <div
              id="sv-middle-bar"
              className={`sv-middle-bar ${
                svLayout === 'both'
                  ? 'sv-middle-bar--both'
                  : svLayout === 'editor'
                  ? 'sv-middle-bar--editor'
                  : 'sv-middle-bar--preview'
              }`}
              style={{
                top: `${svBarTop}px`,
                ...(svLayout === 'both' ? { left: `${svRatio}%` } : {}),
              }}
              onPointerDown={svLayout === 'both' ? handleDividerPointerDown : undefined}
              onDoubleClick={() => {
                if (svLayout === 'both') updateSvRatio(50);
              }}
              title={svLayout === 'both' ? '左右拖动调整比例，双击重置为 50/50' : undefined}
            >
              {svLayout === 'both' && (
                <div className="sv-middle-pill">
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="仅显示左侧编辑区"
                    aria-label="仅显示左侧编辑区"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSvLayout('editor');
                    }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div
                    className="sv-middle-grip"
                    title="拖动调整左右宽度，双击复位"
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </div>
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="仅显示右侧预览区"
                    aria-label="仅显示右侧预览区"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSvLayout('preview');
                    }}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {svLayout === 'editor' && (
                <div className="sv-middle-docked-group">
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="仅右：切换到预览"
                    aria-label="仅右：切换到预览"
                    onClick={() => updateSvLayout('preview')}
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="展开双栏分屏"
                    aria-label="展开双栏分屏"
                    onClick={() => updateSvLayout('both')}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {svLayout === 'preview' && (
                <div className="sv-middle-docked-group">
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="仅左：返回编辑"
                    aria-label="仅左：返回编辑"
                    onClick={() => updateSvLayout('editor')}
                  >
                    <PenLine className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    className="sv-middle-btn"
                    title="展开双栏分屏"
                    aria-label="展开双栏分屏"
                    onClick={() => updateSvLayout('both')}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);

VditorEditor.displayName = 'VditorEditor';
