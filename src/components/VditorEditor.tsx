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
  Link2,
  Link2Off,
  PenLine,
} from 'lucide-react';
import Vditor from 'vditor';
import 'vditor/dist/js/icons/ant.js';
import { EditorMode, EditorSettings, TOCHeading } from '../types';
import {
  enrichHtmlWithCachedTikz,
  installGlobalLutePatchHook,
  patchVditorHintAndBehavior,
  renderTikzCustom,
} from '../services/vditorCodeMetaPatch';
import { patchVditorPreviewPerformance } from '../services/vditorPreviewPerfPatch';
import {
  buildSvPreviewAnchorMap,
  captureScrollAnchor,
  interpolateScrollPos,
  restoreScrollAnchor,
  SavedScrollAnchor,
  ScrollAnchorPair,
} from '../services/editorScrollSync';
import { compileSearchRegex, isWordBoundary, SearchOptions } from '../services/searchEngine';

interface HighlightRegistryLike {
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => boolean;
}

function getCssHighlights(): HighlightRegistryLike | null {
  if (typeof window === 'undefined') return null;
  const cssObj = (window as unknown as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
  const HighlightCtor = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!cssObj?.highlights || typeof HighlightCtor !== 'function') return null;
  return cssObj.highlights;
}

export interface VditorEditorRef {
  getValue: () => string;
  setValue: (val: string) => void;
  getHtml: () => string;
  focus: () => void;
  hasPendingEdit: () => boolean;
  markClean: () => void;
  getSelectionText: () => string;
  highlightSearchMatches: (params: {
    query: string;
    options: SearchOptions;
    activeIndex: number;
    scroll?: boolean;
    fallbackLine?: number;
    fallbackSnippet?: string;
  }) => number;
  clearSearchHighlights: () => void;
  scrollToHeading: (heading: TOCHeading) => void;
  scrollToLineOrSnippet: (target: { line?: number; snippet?: string }) => void;
  clearJumpHighlight: () => void;
  resetShellScroll: () => void;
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

export const VditorEditor = React.memo(
  forwardRef<VditorEditorRef, VditorEditorProps>(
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
    const hasUserEditedRef = useRef(false);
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

    const [svScrollSync, setSvScrollSync] = useState<boolean>(() => {
      try {
        const saved = localStorage.getItem('stackedit_sv_scroll_sync');
        if (saved === '0' || saved === 'false') return false;
      } catch {
        // ignore storage errors
      }
      return true;
    });
    const measureRef = useRef<() => void>(() => {});
    const attachObserversRef = useRef<() => void>(() => {});
    const savedScrollAnchorsRef = useRef<Map<string, SavedScrollAnchor>>(new Map());
    const svLayoutRef = useRef(svLayout);
    const svScrollSyncRef = useRef(svScrollSync);
    const markScrollAnchorsDirtyRef = useRef<() => void>(() => {});
    const triggerRestoreRef = useRef<() => void>(() => {});
    const syncPreviewNowRef = useRef<() => void>(() => {});
    const lastObservedModeRef = useRef<EditorMode>(mode);

    const toggleSvScrollSync = useCallback(() => {
      setSvScrollSync((prev) => {
        const next = !prev;
        svScrollSyncRef.current = next;
        try {
          localStorage.setItem('stackedit_sv_scroll_sync', next ? '1' : '0');
        } catch {
          // ignore storage errors
        }
        if (next) {
          markScrollAnchorsDirtyRef.current();
          window.requestAnimationFrame(() => syncPreviewNowRef.current());
        }
        return next;
      });
    }, []);

    useEffect(() => {
      svLayoutRef.current = svLayout;
      markScrollAnchorsDirtyRef.current();
    }, [svLayout]);

    useEffect(() => {
      svScrollSyncRef.current = svScrollSync;
    }, [svScrollSync]);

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
          if (lastObservedModeRef.current !== vMode) {
            lastObservedModeRef.current = vMode;
            triggerRestoreRef.current();
          }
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

    const suppressPillClickRef = useRef(false);

    const handleDividerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
      if (svLayout !== 'both') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const stageEl = stageRef.current;
      if (!stageEl) return;

      const startedOnButton = Boolean((e.target as HTMLElement | null)?.closest('button'));
      // Do not preventDefault immediately when touching a button so a simple tap still fires onClick.
      if (!startedOnButton) {
        e.preventDefault();
      }
      e.stopPropagation();

      const target = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = !startedOnButton;

      const beginDrag = () => {
        dragging = true;
        suppressPillClickRef.current = true;
        try {
          target.setPointerCapture(pointerId);
        } catch {
          // ignore if unsupported (some mobile WebViews)
        }
        setIsResizingSv(true);
      };

      if (dragging) {
        try {
          target.setPointerCapture(pointerId);
        } catch {
          // ignore if unsupported
        }
        setIsResizingSv(true);
      }

      const moveHandler = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (!dragging) {
          const dx = Math.abs(ev.clientX - startX);
          const dy = Math.abs(ev.clientY - startY);
          // Require a deliberate move before hijacking a button tap into a divider drag
          if (dx >= 6 || dy >= 10) {
            beginDrag();
          } else {
            return;
          }
        }
        ev.preventDefault();
        const rect = stageEl.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        updateSvRatio(pct);
      };

      const touchMoveGuard = (ev: TouchEvent) => {
        if (dragging) {
          ev.preventDefault();
        }
      };

      const endHandler = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const wasDragging = dragging;
        setIsResizingSv(false);
        try {
          if (target.hasPointerCapture?.(pointerId)) {
            target.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', moveHandler);
        window.removeEventListener('pointerup', endHandler);
        window.removeEventListener('pointercancel', endHandler);
        window.removeEventListener('touchmove', touchMoveGuard);

        if (wasDragging && startedOnButton) {
          window.setTimeout(() => {
            suppressPillClickRef.current = false;
          }, 80);
        } else {
          suppressPillClickRef.current = false;
        }
      };

      window.addEventListener('pointermove', moveHandler, { passive: false });
      window.addEventListener('pointerup', endHandler);
      window.addEventListener('pointercancel', endHandler);
      window.addEventListener('touchmove', touchMoveGuard, { passive: false });
    };

    // Parse headings from markdown content for the Outline / TOC (with inclusive subtree word counts)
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

      const countWords = (text: string): number => {
        if (!text) return 0;
        const cjk = (text.match(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
        const latin = (
          text
            .replace(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g, ' ')
            .match(/[a-zA-Z0-9_\u00C0-\u00FF'-]+/g) || []
        ).length;
        return cjk + latin;
      };

      // Inclusive subtree word count per section (from heading line + 1 until next heading with level <= current)
      for (let i = 0; i < results.length; i++) {
        const cur = results[i];
        const startLine = (cur.line ?? 0) + 1;
        let endLine = lines.length;
        for (let j = i + 1; j < results.length; j++) {
          if (results[j].level <= cur.level) {
            endLine = results[j].line ?? lines.length;
            break;
          }
        }
        const sectionBody = lines.slice(startLine, endLine).join('\n');
        cur.wordCount = countWords(sectionBody);
      }
      return results;
    };

    useImperativeHandle(ref, () => ({
      getValue: () => {
        return vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
      },
      setValue: (val: string) => {
        if (vditorRef.current && isReadyRef.current) {
          isUpdatingFromPropRef.current = true;
          hasUserEditedRef.current = false;
          vditorRef.current.setValue(val);
          lastEmittedValueRef.current = val;
          onHeadingsChange(parseHeadings(val));
          setTimeout(() => {
            isUpdatingFromPropRef.current = false;
          }, 100);
        }
      },
      hasPendingEdit: () => hasUserEditedRef.current,
      markClean: () => {
        hasUserEditedRef.current = false;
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
      clearJumpHighlight: () => {
        const root = containerRef.current;
        if (!root) return;
        root.querySelectorAll('.agent-jump-highlight').forEach((node) => {
          node.classList.remove('agent-jump-highlight');
        });
      },
      getSelectionText: () => {
        try {
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && containerRef.current?.contains(sel.anchorNode)) {
            const text = sel.toString();
            if (text && !text.includes('\n') && text.length <= 200) {
              return text;
            }
          }
        } catch {
          // ignore
        }
        return '';
      },
      clearSearchHighlights: () => {
        const registry = getCssHighlights();
        if (registry) {
          registry.delete('se-search-match');
          registry.delete('se-search-active');
        }
      },
      highlightSearchMatches: ({
        query,
        options,
        activeIndex,
        scroll = true,
        fallbackLine,
        fallbackSnippet,
      }) => {
        const registry = getCssHighlights();
        const clearAll = () => {
          if (registry) {
            registry.delete('se-search-match');
            registry.delete('se-search-active');
          }
        };

        const root = containerRef.current;
        if (!root || !query) {
          clearAll();
          return 0;
        }

        const isVisible = (el: HTMLElement | null) =>
          Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

        const svEl = root.querySelector('.vditor-sv') as HTMLElement | null;
        const previewEl = root.querySelector('.vditor-preview') as HTMLElement | null;
        const irResetEl = root.querySelector('.vditor-ir > pre.vditor-reset') as HTMLElement | null;
        const wyResetEl = root.querySelector('.vditor-wysiwyg > pre.vditor-reset') as HTMLElement | null;
        const irEl = irResetEl || (root.querySelector('.vditor-ir') as HTMLElement | null);
        const wyEl = wyResetEl || (root.querySelector('.vditor-wysiwyg') as HTMLElement | null);

        const scopes: HTMLElement[] = [];
        if (isVisible(svEl)) {
          scopes.push(svEl!);
        } else if (isVisible(irEl)) {
          scopes.push(irEl!);
        } else if (isVisible(wyEl)) {
          scopes.push(wyEl!);
        } else if (isVisible(previewEl)) {
          scopes.push(previewEl!);
        }

        if (scopes.length === 0) {
          clearAll();
          return 0;
        }

        const findScrollPane = (el: HTMLElement | null, fallback: HTMLElement): HTMLElement => {
          let cur: HTMLElement | null = el;
          while (cur && cur !== root) {
            if (
              cur.classList.contains('vditor-reset') ||
              cur.classList.contains('vditor-preview') ||
              cur.classList.contains('vditor-sv')
            ) {
              if (cur.scrollHeight > cur.clientHeight + 2) return cur;
            }
            const cs = window.getComputedStyle(cur);
            if (
              (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
              cur.scrollHeight > cur.clientHeight + 2
            ) {
              return cur;
            }
            cur = cur.parentElement;
          }
          return fallback;
        };

        // Compile matcher once
        let matcherRe: RegExp | null = null;
        if (options.useRegex) {
          const compiled = compileSearchRegex(query, options);
          if (compiled.error || !compiled.regex) {
            clearAll();
            return 0;
          }
          matcherRe = compiled.regex;
        }
        const plainNeedle = options.caseSensitive ? query : query.toLowerCase();

        const MAX_RANGES = 1200;
        const ranges: Range[] = [];
        const scope = scopes[0];
        const isIrOrWy = scope === irEl || scope === wyEl;

        const BLOCK_TAGS = new Set([
          'DIV',
          'P',
          'H1',
          'H2',
          'H3',
          'H4',
          'H5',
          'H6',
          'LI',
          'BLOCKQUOTE',
          'PRE',
          'TR',
          'TD',
          'TH',
          'HR',
        ]);
        const getBlockHost = (node: Node): HTMLElement => {
          let el = node.parentElement;
          while (el && el !== scope) {
            if (BLOCK_TAGS.has(el.tagName)) return el;
            el = el.parentElement;
          }
          return scope;
        };
        const countBreaksBetween = (a: Node, b: Node): number => {
          if (a.nextSibling === b) return 0;
          const range = document.createRange();
          try {
            range.setStartAfter(a);
            range.setEndBefore(b);
            const frag = range.cloneContents();
            return frag.querySelectorAll('br').length;
          } catch {
            return 0;
          }
        };

        interface TextSlice {
          node: Text;
          start: number;
          end: number;
        }
        interface BlockSegment {
          text: string;
          slices: TextSlice[];
        }

        const segments: BlockSegment[] = [];
        let curBlock: HTMLElement | null = null;
        let curText = '';
        let curSlices: TextSlice[] = [];
        let prevNode: Text | null = null;

        const flushSegment = () => {
          if (curSlices.length > 0 && curText.length > 0) {
            segments.push({ text: curText, slices: curSlices });
          }
          curText = '';
          curSlices = [];
          prevNode = null;
        };

        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            const parent = node.parentElement;
            if (!parent) return NodeFilter.FILTER_REJECT;
            // Skip duplicate rendered preview panes inside IR/WYSIWYG when editable source exists,
            // and skip line-number gutters & copy button UI.
            if (
              parent.closest('.vditor-linenumber__rows, .vditor-copy, .tikz-ir-actions')
            ) {
              return NodeFilter.FILTER_REJECT;
            }
            if (isIrOrWy && parent.closest('.vditor-ir__preview, .vditor-wysiwyg__preview')) {
              return NodeFilter.FILTER_REJECT;
            }
            if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          },
        });

        let cur: Node | null;
        while ((cur = walker.nextNode())) {
          const textNode = cur as Text;
          const val = textNode.nodeValue || '';
          if (!val) continue;
          const block = getBlockHost(textNode);
          if (block !== curBlock) {
            flushSegment();
            curBlock = block;
          } else if (prevNode) {
            const brCount = countBreaksBetween(prevNode, textNode);
            if (brCount > 0) curText += '\n'.repeat(brCount);
          }
          const start = curText.length;
          curText += val;
          curSlices.push({ node: textNode, start, end: start + val.length });
          prevNode = textNode;
        }
        flushSegment();

        const buildRangeForSpan = (slices: TextSlice[], spanStart: number, spanEnd: number): Range | null => {
          let startSlice: TextSlice | null = null;
          let startOffset = 0;
          let endSlice: TextSlice | null = null;
          let endOffset = 0;

          for (let i = 0; i < slices.length; i++) {
            const sl = slices[i];
            if (!startSlice && sl.end > spanStart) {
              startSlice = sl;
              startOffset = Math.max(0, spanStart - sl.start);
            }
            if (sl.start < spanEnd) {
              endSlice = sl;
              endOffset = Math.min(sl.end - sl.start, spanEnd - sl.start);
            } else {
              break;
            }
          }
          if (!startSlice || !endSlice) return null;
          if (startSlice.node === endSlice.node && endOffset <= startOffset) return null;
          try {
            const r = document.createRange();
            r.setStart(startSlice.node, startOffset);
            r.setEnd(endSlice.node, endOffset);
            return r;
          } catch {
            return null;
          }
        };

        for (let segIdx = 0; segIdx < segments.length && ranges.length < MAX_RANGES; segIdx++) {
          const { text, slices } = segments[segIdx];
          if (matcherRe) {
            matcherRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = matcherRe.exec(text)) !== null && ranges.length < MAX_RANGES) {
              const s = m.index;
              const e = s + m[0].length;
              if (e > s && (!options.wholeWord || isWordBoundary(text, s, e))) {
                const r = buildRangeForSpan(slices, s, e);
                if (r) ranges.push(r);
              }
              if (m[0].length === 0) {
                matcherRe.lastIndex++;
                if (matcherRe.lastIndex > text.length) break;
              }
            }
          } else {
            const hay = options.caseSensitive ? text : text.toLowerCase();
            let pos = 0;
            let idx: number;
            while ((idx = hay.indexOf(plainNeedle, pos)) !== -1 && ranges.length < MAX_RANGES) {
              const end = idx + plainNeedle.length;
              if (!options.wholeWord || isWordBoundary(text, idx, end)) {
                const r = buildRangeForSpan(slices, idx, end);
                if (r) ranges.push(r);
              }
              pos = Math.max(pos + 1, end);
            }
          }
        }

        if (ranges.length === 0) {
          clearAll();
          if (scroll && (fallbackLine || fallbackSnippet)) {
            const scrollPane = findScrollPane(scope, scope);
            try {
              const val = vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
              const totalLines = Math.max(1, val.split('\n').length);
              if (fallbackLine && fallbackLine >= 1 && scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
                const ratio = Math.min(1, Math.max(0, (fallbackLine - 1) / Math.max(1, totalLines - 1)));
                scrollPane.scrollTo({
                  top: Math.max(0, ratio * (scrollPane.scrollHeight - scrollPane.clientHeight)),
                  behavior: 'auto',
                });
              }
            } catch {
              // ignore
            }
          }
          return 0;
        }

        const safeActive = ((activeIndex % ranges.length) + ranges.length) % ranges.length;
        const activeRange = ranges[safeActive];

        if (registry) {
          const HighlightCtor = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
          const others = ranges.filter((_, i) => i !== safeActive);
          if (others.length > 0) {
            registry.set('se-search-match', new HighlightCtor(...others));
          } else {
            registry.delete('se-search-match');
          }
          registry.set('se-search-active', new HighlightCtor(activeRange));
        }

        if (scroll) {
          try {
            const parent =
              activeRange.startContainer.nodeType === Node.TEXT_NODE
                ? activeRange.startContainer.parentElement
                : (activeRange.startContainer as Element | null);
            const scrollPane = findScrollPane(parent as HTMLElement | null, scope);
            const rect = activeRange.getBoundingClientRect();
            const paneRect = scrollPane.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0 && fallbackLine) {
              // Collapsed node (e.g. inside hidden marker): scroll by line ratio
              const val = vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
              const totalLines = Math.max(1, val.split('\n').length);
              const ratio = Math.min(1, Math.max(0, (fallbackLine - 1) / Math.max(1, totalLines - 1)));
              if (scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
                scrollPane.scrollTo({
                  top: Math.max(0, ratio * (scrollPane.scrollHeight - scrollPane.clientHeight)),
                  behavior: 'auto',
                });
              }
            } else if (scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
              // Only scroll if active match is outside comfortable viewport band
              const relTop = rect.top - paneRect.top;
              const relBottom = rect.bottom - paneRect.top;
              if (relTop < 56 || relBottom > scrollPane.clientHeight - 36) {
                const nextTop = scrollPane.scrollTop + relTop - scrollPane.clientHeight * 0.35;
                scrollPane.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
              }
            }
            if (!registry) {
              const sel = window.getSelection();
              if (sel) {
                sel.removeAllRanges();
                sel.addRange(activeRange);
              }
            }
          } catch {
            // ignore scroll measurement error
          }
        }

        return ranges.length;
      },
      resetShellScroll: () => {
        if (typeof window !== 'undefined' && (window.scrollX !== 0 || window.scrollY !== 0)) {
          window.scrollTo(0, 0);
        }
        const root = containerRef.current;
        const shellSelectors = [
          '#stackedit-app',
          '#editor-workspace',
          '#vditor-wrapper',
          '#vditor-container',
        ];
        const els = new Set<Element>();
        els.add(document.documentElement);
        els.add(document.body);
        shellSelectors.forEach((sel) => {
          const found = document.querySelector(sel);
          if (found) els.add(found);
        });
        let cur: HTMLElement | null = root;
        while (cur) {
          const isEditorPane =
            cur.classList.contains('vditor-sv') ||
            cur.classList.contains('vditor-preview') ||
            cur.classList.contains('vditor-reset');
          if (!isEditorPane) {
            els.add(cur);
          }
          cur = cur.parentElement;
        }
        root?.querySelectorAll('.vditor, .vditor-content').forEach((el) => els.add(el));
        els.forEach((el) => {
          if (el.scrollTop !== 0) el.scrollTop = 0;
          if (el.scrollLeft !== 0) el.scrollLeft = 0;
        });
      },
      scrollToHeading: (heading: TOCHeading) => {
        const root = containerRef.current;
        if (!root) return;

        const isVisible = (el: HTMLElement | null) =>
          Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

        const findScrollPane = (el: HTMLElement, fallbackPane: HTMLElement): HTMLElement => {
          let cur: HTMLElement | null = el.parentElement;
          while (cur && cur !== root) {
            if (
              cur.classList.contains('vditor-reset') ||
              cur.classList.contains('vditor-preview') ||
              cur.classList.contains('vditor-sv')
            ) {
              if (cur.scrollHeight > cur.clientHeight + 2) return cur;
            }
            const cs = window.getComputedStyle(cur);
            if (
              (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
              cur.scrollHeight > cur.clientHeight + 2
            ) {
              return cur;
            }
            cur = cur.parentElement;
          }
          return fallbackPane;
        };

        const scrollRectIntoPane = (
          pane: HTMLElement,
          rect: DOMRect,
          align: 'start' | 'center'
        ) => {
          const paneRect = pane.getBoundingClientRect();
          const offset = align === 'start' ? 18 : pane.clientHeight * 0.35;
          const nextTop = pane.scrollTop + (rect.top - paneRect.top) - offset;
          pane.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
        };

        const flashElement = (el: HTMLElement | null) => {
          if (!el) return;
          el.classList.remove('agent-jump-highlight');
          void el.offsetWidth;
          el.classList.add('agent-jump-highlight');
          window.setTimeout(() => el.classList.remove('agent-jump-highlight'), 1900);
        };

        const resetOuter = () => {
          if (typeof window !== 'undefined' && (window.scrollX !== 0 || window.scrollY !== 0)) {
            window.scrollTo(0, 0);
          }
          let cur: HTMLElement | null = root;
          while (cur) {
            if (cur.scrollTop !== 0) cur.scrollTop = 0;
            if (cur.scrollLeft !== 0) cur.scrollLeft = 0;
            cur = cur.parentElement;
          }
          root.querySelectorAll('.vditor, .vditor-content').forEach((el) => {
            if (el.scrollTop !== 0) el.scrollTop = 0;
            if (el.scrollLeft !== 0) el.scrollLeft = 0;
          });
        };

        const normalizeText = (raw: string): string =>
          raw
            .replace(/^#{1,6}\s+/, '')
            .replace(/[*_~`\\]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();

        const getHeadingCleanText = (el: HTMLElement): string => {
          // Clone to strip hidden/expanded IR markdown markers before comparing
          const clone = el.cloneNode(true) as HTMLElement;
          clone
            .querySelectorAll('.vditor-ir__marker, .vditor-wysiwyg__marker')
            .forEach((m) => m.remove());
          return normalizeText(clone.textContent || el.innerText || '');
        };

        // Determine occurrence index among same-level headings with identical normalized text
        const targetNorm = normalizeText(heading.text);
        let occurrence = 0;
        try {
          if (heading.line !== undefined && vditorRef.current && isReadyRef.current) {
            const mdLines = vditorRef.current.getValue().split('\n');
            let inCode = false;
            for (let i = 0; i < Math.min(heading.line, mdLines.length); i++) {
              if (/^\s{0,3}(`{3,}|~{3,})/.test(mdLines[i])) {
                inCode = !inCode;
                continue;
              }
              if (inCode) continue;
              const m = mdLines[i].match(/^(#{1,6})\s+(.+)$/);
              if (m && m[1].length === heading.level && normalizeText(m[2]) === targetNorm) {
                occurrence++;
              }
            }
          }
        } catch {
          occurrence = 0;
        }

        const matchHeadingInPane = (pane: HTMLElement): HTMLElement | null => {
          const headingElements = Array.from(pane.querySelectorAll(`h${heading.level}`)) as HTMLElement[];
          const exactMatches = headingElements.filter(
            (el) => getHeadingCleanText(el) === targetNorm
          );
          if (exactMatches.length > 0) {
            return exactMatches[Math.min(occurrence, exactMatches.length - 1)];
          }
          for (const el of headingElements) {
            const txt = getHeadingCleanText(el);
            if (txt && targetNorm && (txt.includes(targetNorm) || targetNorm.includes(txt))) {
              return el;
            }
          }
          return null;
        };

        const scrollSvToLine = (svPane: HTMLElement, oneBasedLine?: number) => {
          if (!oneBasedLine || oneBasedLine < 1) return;
          const walker = document.createTreeWalker(svPane, NodeFilter.SHOW_TEXT);
          let currentLine = 1;
          let node: Node | null;
          while ((node = walker.nextNode())) {
            const txt = node.nodeValue || '';
            for (let i = 0; i < txt.length; i++) {
              if (currentLine === oneBasedLine) {
                try {
                  const range = document.createRange();
                  const nl = txt.indexOf('\n', i);
                  const end = Math.min(txt.length, Math.max(i + 1, nl >= 0 ? nl : txt.length));
                  range.setStart(node, i);
                  range.setEnd(node, end);
                  const rect = range.getBoundingClientRect();
                  if (svPane.scrollHeight > svPane.clientHeight + 2) {
                    scrollRectIntoPane(svPane, rect, 'start');
                  }
                  flashElement(node.parentElement);
                  return;
                } catch {
                  // fall through to ratio scroll
                }
              }
              if (txt[i] === '\n') currentLine++;
            }
          }
          try {
            const val = vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
            const totalLines = Math.max(1, val.split('\n').length);
            const ratio = Math.min(1, Math.max(0, (oneBasedLine - 1) / Math.max(1, totalLines - 1)));
            if (svPane.scrollHeight > svPane.clientHeight + 2) {
              svPane.scrollTo({
                top: Math.max(0, ratio * (svPane.scrollHeight - svPane.clientHeight)),
                behavior: 'smooth',
              });
            }
          } catch {
            // ignore
          }
        };

        const svEl = root.querySelector('.vditor-sv') as HTMLElement | null;
        const previewEl = root.querySelector('.vditor-preview') as HTMLElement | null;
        const irResetEl = root.querySelector('.vditor-ir > pre.vditor-reset') as HTMLElement | null;
        const wyResetEl = root.querySelector('.vditor-wysiwyg > pre.vditor-reset') as HTMLElement | null;
        const irEl = irResetEl || (root.querySelector('.vditor-ir') as HTMLElement | null);
        const wyEl = wyResetEl || (root.querySelector('.vditor-wysiwyg') as HTMLElement | null);

        // Scroll strictly inside actual scrollable Vditor panes — NEVER call native scrollIntoView()
        if (isVisible(previewEl)) {
          const hit = matchHeadingInPane(previewEl!);
          if (hit) {
            const pane = findScrollPane(hit, previewEl!);
            scrollRectIntoPane(pane, hit.getBoundingClientRect(), 'start');
            flashElement(hit);
          }
        }
        if (isVisible(svEl)) {
          const oneBasedLine = heading.line !== undefined ? heading.line + 1 : undefined;
          scrollSvToLine(svEl!, oneBasedLine);
        }
        if (isVisible(irEl)) {
          const hit = matchHeadingInPane(irEl!);
          if (hit) {
            const pane = findScrollPane(hit, irEl!);
            scrollRectIntoPane(pane, hit.getBoundingClientRect(), 'start');
            flashElement(hit);
          }
        }
        if (isVisible(wyEl)) {
          const hit = matchHeadingInPane(wyEl!);
          if (hit) {
            const pane = findScrollPane(hit, wyEl!);
            scrollRectIntoPane(pane, hit.getBoundingClientRect(), 'start');
            flashElement(hit);
          }
        }

        resetOuter();
        window.requestAnimationFrame(resetOuter);
      },
      scrollToLineOrSnippet: (target: { line?: number; snippet?: string }) => {
        const root = containerRef.current;
        if (!root) return;

        const flashElement = (el: HTMLElement | null) => {
          if (!el) return;
          el.classList.remove('agent-jump-highlight');
          void el.offsetWidth;
          el.classList.add('agent-jump-highlight');
          window.setTimeout(() => el.classList.remove('agent-jump-highlight'), 1900);
        };

        const resetOuter = () => {
          if (typeof window !== 'undefined' && (window.scrollX !== 0 || window.scrollY !== 0)) {
            window.scrollTo(0, 0);
          }
          let cur: HTMLElement | null = root;
          while (cur) {
            if (cur.scrollTop !== 0) cur.scrollTop = 0;
            if (cur.scrollLeft !== 0) cur.scrollLeft = 0;
            cur = cur.parentElement;
          }
          root.querySelectorAll('.vditor, .vditor-content').forEach((el) => {
            if (el.scrollTop !== 0) el.scrollTop = 0;
            if (el.scrollLeft !== 0) el.scrollLeft = 0;
          });
        };

        const findScrollPane = (el: HTMLElement | null, fallback: HTMLElement): HTMLElement => {
          let cur: HTMLElement | null = el;
          while (cur && cur !== root) {
            if (
              cur.classList.contains('vditor-reset') ||
              cur.classList.contains('vditor-preview') ||
              cur.classList.contains('vditor-sv')
            ) {
              if (cur.scrollHeight > cur.clientHeight + 2) return cur;
            }
            const cs = window.getComputedStyle(cur);
            if (
              (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
              cur.scrollHeight > cur.clientHeight + 2
            ) {
              return cur;
            }
            cur = cur.parentElement;
          }
          return fallback;
        };

        const rawSnippet = (target.snippet || '').trim();
        const candidateNeedles: string[] = [];
        if (rawSnippet) {
          const cleanedLines = rawSnippet
            .replace(/^[…]+|[…]+$/g, '')
            .split('\n')
            .map((l) => l.trim().replace(/^#{1,6}\s+/, '').replace(/^[-*+]\s+/, '').trim())
            .filter((l) => l.length >= 2);
          for (const cl of cleanedLines) {
            candidateNeedles.push(cl);
            if (cl.length > 36) {
              candidateNeedles.push(cl.slice(0, 36));
              candidateNeedles.push(cl.slice(-30));
            }
          }
        }

        const totalLines = (() => {
          try {
            const val = vditorRef.current && isReadyRef.current ? vditorRef.current.getValue() : '';
            return Math.max(1, val.split('\n').length);
          } catch {
            return 1;
          }
        })();

        const svEl = root.querySelector('.vditor-sv') as HTMLElement | null;
        const previewEl = root.querySelector('.vditor-preview') as HTMLElement | null;
        const irResetEl = root.querySelector('.vditor-ir > pre.vditor-reset') as HTMLElement | null;
        const wyResetEl = root.querySelector('.vditor-wysiwyg > pre.vditor-reset') as HTMLElement | null;
        const irEl = irResetEl || (root.querySelector('.vditor-ir') as HTMLElement | null);
        const wyEl = wyResetEl || (root.querySelector('.vditor-wysiwyg') as HTMLElement | null);

        const isVisible = (el: HTMLElement | null) =>
          Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

        // Helper: find text match inside a root element via TreeWalker and scroll ONLY its real scroll pane
        const selectTextInRoot = (
          scope: HTMLElement,
          needles: string[],
          updateSelection: boolean
        ): HTMLElement | null => {
          const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
          const nodes: Text[] = [];
          let cur: Node | null;
          while ((cur = walker.nextNode())) {
            nodes.push(cur as Text);
          }
          for (const needle of needles) {
            if (!needle) continue;
            for (const node of nodes) {
              const text = node.nodeValue || '';
              const idx = text.indexOf(needle);
              if (idx >= 0) {
                const parent = node.parentElement;
                const blockEl =
                  (parent?.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,tr,div[data-block]') as HTMLElement | null) ||
                  parent;
                const scrollPane = findScrollPane(blockEl || parent, scope);
                try {
                  const range = document.createRange();
                  range.setStart(node, idx);
                  range.setEnd(node, Math.min(text.length, idx + needle.length));
                  if (updateSelection) {
                    const sel = window.getSelection();
                    if (sel) {
                      sel.removeAllRanges();
                      sel.addRange(range);
                    }
                  }
                  const rect = range.getBoundingClientRect();
                  const scopeRect = scrollPane.getBoundingClientRect();
                  if (scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
                    const nextTop =
                      scrollPane.scrollTop +
                      (rect.top - scopeRect.top) -
                      scrollPane.clientHeight * 0.35;
                    scrollPane.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
                  }
                } catch {
                  if (blockEl && scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
                    const blockRect = blockEl.getBoundingClientRect();
                    const scopeRect = scrollPane.getBoundingClientRect();
                    const nextTop =
                      scrollPane.scrollTop +
                      (blockRect.top - scopeRect.top) -
                      scrollPane.clientHeight * 0.35;
                    scrollPane.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
                  }
                }
                flashElement(blockEl);
                return blockEl;
              }
            }
          }
          return null;
        };

        const scrollByLineRatio = (
          scope: HTMLElement | null,
          lineNum?: number,
          updateSelection = true
        ) => {
          if (!scope || !lineNum || lineNum < 1) return;
          const scrollPane = findScrollPane(scope, scope);
          const ratio = Math.min(1, Math.max(0, (lineNum - 1) / Math.max(1, totalLines - 1)));
          if (scope.classList.contains('vditor-sv')) {
            const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
            let currentLine = 1;
            let node: Node | null;
            while ((node = walker.nextNode())) {
              const txt = node.nodeValue || '';
              for (let i = 0; i < txt.length; i++) {
                if (currentLine === lineNum) {
                  try {
                    const range = document.createRange();
                    const nl = txt.indexOf('\n', i);
                    const end = Math.min(txt.length, Math.max(i + 1, nl >= 0 ? nl : txt.length));
                    range.setStart(node, i);
                    range.setEnd(node, end);
                    if (updateSelection) {
                      const sel = window.getSelection();
                      if (sel) {
                        sel.removeAllRanges();
                        sel.addRange(range);
                      }
                    }
                    const rect = range.getBoundingClientRect();
                    const scopeRect = scope.getBoundingClientRect();
                    if (scope.scrollHeight > scope.clientHeight + 2) {
                      scope.scrollTo({
                        top: Math.max(
                          0,
                          scope.scrollTop + (rect.top - scopeRect.top) - scope.clientHeight * 0.35
                        ),
                        behavior: 'smooth',
                      });
                    }
                    flashElement(node.parentElement);
                    return;
                  } catch {
                    // fall through to ratio scroll
                  }
                }
                if (txt[i] === '\n') currentLine++;
              }
            }
          }
          if (scrollPane.scrollHeight > scrollPane.clientHeight + 2) {
            scrollPane.scrollTo({
              top: Math.max(0, ratio * (scrollPane.scrollHeight - scrollPane.clientHeight)),
              behavior: 'smooth',
            });
          }
        };

        // 1. Split-View mode (handle editor pane, preview pane, or both)
        if (isVisible(svEl)) {
          const hit =
            candidateNeedles.length > 0 ? selectTextInRoot(svEl!, candidateNeedles, true) : null;
          if (!hit) {
            scrollByLineRatio(svEl, target.line, true);
          }
          if (isVisible(previewEl)) {
            const pHit =
              candidateNeedles.length > 0
                ? selectTextInRoot(previewEl!, candidateNeedles, false)
                : null;
            if (!pHit) scrollByLineRatio(previewEl, target.line, false);
          }
          resetOuter();
          window.requestAnimationFrame(resetOuter);
          return;
        }
        if (isVisible(previewEl) && !isVisible(irEl) && !isVisible(wyEl)) {
          const pHit =
            candidateNeedles.length > 0
              ? selectTextInRoot(previewEl!, candidateNeedles, true)
              : null;
          if (!pHit) scrollByLineRatio(previewEl, target.line, true);
          resetOuter();
          window.requestAnimationFrame(resetOuter);
          return;
        }

        // 2. IR or WYSIWYG mode
        const activeEditable = isVisible(irEl) ? irEl : isVisible(wyEl) ? wyEl : null;
        if (activeEditable) {
          const hit =
            candidateNeedles.length > 0
              ? selectTextInRoot(activeEditable, candidateNeedles, true)
              : null;
          if (!hit) {
            scrollByLineRatio(activeEditable, target.line, true);
          }
        }
        resetOuter();
        window.requestAnimationFrame(resetOuter);
      },
    }));

    // Initialize or re-create Vditor safely under React StrictMode using an isolated mount node per instance
    useEffect(() => {
      const targetEl = containerRef.current;
      if (!targetEl) return;

      let disposed = false;
      isReadyRef.current = false;
      lastEmittedValueRef.current = initialValue;
      setInitError(null);
      targetEl.innerHTML = '';

      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      targetEl.appendChild(mountEl);

      // Footnote-aware SV <-> Preview bidirectional scroll sync state
      let cachedAnchors: ScrollAnchorPair[] = [];
      let anchorDirty = true;
      let anchorBuiltAt = 0;
      let lastSvDims = '';
      let lastPvDims = '';
      let scrollSyncRaf: number | null = null;
      let captureTimer: number | null = null;
      let headingsTimer: number | null = null;
      let restoreCancelledByUser = false;
      let isRestoring = false;
      let pendingRestoreTimers: number[] = [];
      let syncLock: { source: 'sv' | 'pv' | 'restore'; until: number } | null = null;

      const markAnchorsDirty = () => {
        anchorDirty = true;
      };
      markScrollAnchorsDirtyRef.current = markAnchorsDirty;

      const cancelPendingRestore = () => {
        restoreCancelledByUser = true;
        isRestoring = false;
        for (const tid of pendingRestoreTimers) window.clearTimeout(tid);
        pendingRestoreTimers = [];
      };

      const startRestoreSequence = () => {
        const savedAnchor = savedScrollAnchorsRef.current.get(docId);
        if (!savedAnchor) return;
        for (const tid of pendingRestoreTimers) window.clearTimeout(tid);
        pendingRestoreTimers = [];
        restoreCancelledByUser = false;
        isRestoring = true;

        const runRestore = () => {
          if (disposed || restoreCancelledByUser) return;
          syncLock = { source: 'restore', until: performance.now() + 200 };
          markAnchorsDirty();
          restoreScrollAnchor(mountEl, savedAnchor, getLatestMarkdown());
        };
        window.requestAnimationFrame(runRestore);
        pendingRestoreTimers.push(window.setTimeout(runRestore, 90));
        pendingRestoreTimers.push(window.setTimeout(runRestore, 220));
        pendingRestoreTimers.push(window.setTimeout(runRestore, 420));
        pendingRestoreTimers.push(
          window.setTimeout(() => {
            isRestoring = false;
            pendingRestoreTimers = [];
          }, 520)
        );
      };
      triggerRestoreRef.current = startRestoreSequence;

      const isPaneVisible = (el: HTMLElement | null): el is HTMLElement =>
        Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

      const getLatestMarkdown = (): string => {
        try {
          if (vditorRef.current && isReadyRef.current) {
            const val = vditorRef.current.getValue();
            if (typeof val === 'string') return val;
          }
        } catch {
          // fallback to ref
        }
        return lastEmittedValueRef.current || initialValue;
      };

      const scheduleCaptureAnchor = () => {
        if (captureTimer !== null) return;
        captureTimer = window.setTimeout(() => {
          captureTimer = null;
          if (disposed || !isReadyRef.current || isRestoring) return;
          if (syncLock && syncLock.source === 'restore' && performance.now() < syncLock.until) {
            return;
          }
          const captured = captureScrollAnchor(mountEl, docId, getLatestMarkdown());
          if (captured) {
            savedScrollAnchorsRef.current.set(docId, captured);
          }
        }, 120);
      };

      const ensureAnchorMap = (svEl: HTMLElement, pvEl: HTMLElement): ScrollAnchorPair[] => {
        const now = performance.now();
        const svDims = `${svEl.scrollHeight}x${svEl.clientHeight}x${svEl.clientWidth}`;
        const pvDims = `${pvEl.scrollHeight}x${pvEl.clientHeight}x${pvEl.clientWidth}`;
        if (
          anchorDirty ||
          cachedAnchors.length === 0 ||
          svDims !== lastSvDims ||
          pvDims !== lastPvDims ||
          now - anchorBuiltAt > 1200
        ) {
          cachedAnchors = buildSvPreviewAnchorMap(svEl, pvEl, getLatestMarkdown());
          lastSvDims = svDims;
          lastPvDims = pvDims;
          anchorBuiltAt = now;
          anchorDirty = false;
        }
        return cachedAnchors;
      };

      syncPreviewNowRef.current = () => {
        if (disposed) return;
        const svEl = mountEl.querySelector('.vditor-sv') as HTMLElement | null;
        const pvEl = mountEl.querySelector('.vditor-preview') as HTMLElement | null;
        if (!isPaneVisible(svEl) || !isPaneVisible(pvEl)) return;
        const anchors = ensureAnchorMap(svEl, pvEl);
        const dstTop = interpolateScrollPos(anchors, svEl.scrollTop, 'svToPv');
        const maxPv = Math.max(0, pvEl.scrollHeight - pvEl.clientHeight);
        syncLock = { source: 'sv', until: performance.now() + 90 };
        pvEl.scrollTop = Math.max(0, Math.min(maxPv, dstTop));
      };

      const handleCapturedScroll = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (!target || !mountEl.contains(target)) return;

        const isSv = target.classList.contains('vditor-sv');
        const isPv = target.classList.contains('vditor-preview');
        const isIr =
          target.classList.contains('vditor-ir') ||
          (target.classList.contains('vditor-reset') && Boolean(target.closest('.vditor-ir')));
        const isWy =
          target.classList.contains('vditor-wysiwyg') ||
          (target.classList.contains('vditor-reset') && Boolean(target.closest('.vditor-wysiwyg')));

        if (!isSv && !isPv && !isIr && !isWy) return;

        if (isSv || isPv) {
          // Always block Vditor's naive linear-ratio SV scroll listener
          e.stopPropagation();

          const now = performance.now();
          if (syncLock && now < syncLock.until) {
            if (
              syncLock.source === 'restore' ||
              (isSv && syncLock.source === 'pv') ||
              (isPv && syncLock.source === 'sv')
            ) {
              return;
            }
          }

          scheduleCaptureAnchor();

          // When user turned off scroll sync from the middle bar, let both panes scroll independently
          if (!svScrollSyncRef.current) return;

          const svEl = mountEl.querySelector('.vditor-sv') as HTMLElement | null;
          const pvEl = mountEl.querySelector('.vditor-preview') as HTMLElement | null;
          if (!isPaneVisible(svEl) || !isPaneVisible(pvEl)) return;

          const sourceKind: 'sv' | 'pv' = isSv ? 'sv' : 'pv';
          syncLock = { source: sourceKind, until: now + 90 };

          if (scrollSyncRaf !== null) window.cancelAnimationFrame(scrollSyncRaf);
          scrollSyncRaf = window.requestAnimationFrame(() => {
            scrollSyncRaf = null;
            if (disposed || !svScrollSyncRef.current || !isPaneVisible(svEl) || !isPaneVisible(pvEl)) {
              return;
            }
            const anchors = ensureAnchorMap(svEl, pvEl);
            if (sourceKind === 'sv') {
              const dstTop = interpolateScrollPos(anchors, svEl.scrollTop, 'svToPv');
              const maxPv = Math.max(0, pvEl.scrollHeight - pvEl.clientHeight);
              const clamped = Math.max(0, Math.min(maxPv, dstTop));
              if (Math.abs(pvEl.scrollTop - clamped) > 0.5) {
                syncLock = { source: 'sv', until: performance.now() + 90 };
                pvEl.scrollTop = clamped;
              }
            } else {
              const dstTop = interpolateScrollPos(anchors, pvEl.scrollTop, 'pvToSv');
              const maxSv = Math.max(0, svEl.scrollHeight - svEl.clientHeight);
              const clamped = Math.max(0, Math.min(maxSv, dstTop));
              if (Math.abs(svEl.scrollTop - clamped) > 0.5) {
                syncLock = { source: 'pv', until: performance.now() + 90 };
                svEl.scrollTop = clamped;
              }
            }
          });
          return;
        }

        // IR / WYSIWYG scroll: record the reading anchor for seamless mode switching
        scheduleCaptureAnchor();
      };

      const handleToolbarModeClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const modeBtn = target.closest('.vditor-toolbar [data-mode]') as HTMLElement | null;
        if (!modeBtn || !mountEl.contains(modeBtn)) return;
        // Capture current reading position BEFORE Vditor swaps panes in-place
        if (isReadyRef.current) {
          const captured = captureScrollAnchor(mountEl, docId, getLatestMarkdown());
          if (captured) {
            savedScrollAnchorsRef.current.set(docId, captured);
          }
        }
        window.setTimeout(() => {
          if (!disposed) startRestoreSequence();
        }, 20);
      };

      const handleUserInteract = () => {
        if (pendingRestoreTimers.length > 0 || isRestoring) {
          cancelPendingRestore();
        }
      };

      mountEl.addEventListener('scroll', handleCapturedScroll, true);
      mountEl.addEventListener('click', handleToolbarModeClick, true);
      mountEl.addEventListener('wheel', handleUserInteract, { passive: true, capture: true });
      mountEl.addEventListener('touchstart', handleUserInteract, { passive: true, capture: true });
      mountEl.addEventListener('pointerdown', handleUserInteract, { passive: true, capture: true });

      // Ensure Lute preserves spaces & metadata in fenced code block info before initUI()
      installGlobalLutePatchHook();

      const flashAnchorTarget = (el: HTMLElement | null) => {
        if (!el) return;
        el.classList.remove('agent-jump-highlight');
        void el.offsetWidth;
        el.classList.add('agent-jump-highlight');
        window.setTimeout(() => el.classList.remove('agent-jump-highlight'), 1900);
      };

      const findAnchorScrollPane = (el: HTMLElement, scope: HTMLElement): HTMLElement => {
        let cur: HTMLElement | null = el.parentElement;
        while (cur && cur !== mountEl) {
          if (
            cur.classList.contains('vditor-reset') ||
            cur.classList.contains('vditor-preview') ||
            cur.classList.contains('vditor-sv')
          ) {
            if (cur.scrollHeight > cur.clientHeight + 2) return cur;
          }
          const cs = window.getComputedStyle(cur);
          if (
            (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
            cur.scrollHeight > cur.clientHeight + 2
          ) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return scope;
      };

      const slugifyHeading = (raw: string): string =>
        raw
          .replace(/^#{1,6}\s+/, '')
          .replace(/[*_~`\\]/g, '')
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s-]/gu, '')
          .replace(/\s+/g, '-');

      const jumpToInDocAnchor = (rawHash: string, scope: HTMLElement): boolean => {
        let targetId = rawHash.replace(/^#/, '');
        try {
          targetId = decodeURIComponent(targetId);
        } catch {
          // keep raw targetId
        }
        if (!targetId) return false;

        const searchRoots: HTMLElement[] = [scope];
        const previewPane = mountEl.querySelector('.vditor-preview') as HTMLElement | null;
        if (previewPane && previewPane !== scope) searchRoots.push(previewPane);

        const escapeCss = (val: string) =>
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(val)
            : val.replace(/["\\]/g, '\\$&');

        let hit: HTMLElement | null = null;
        let hitRoot: HTMLElement = scope;

        for (const sr of searchRoots) {
          const esc = escapeCss(targetId);
          // 1. Exact id or name match (covers #footnotes-def-N, #footnotes-ref-N, #heading-id)
          hit = sr.querySelector(`#${esc}, a[name="${esc}"]`) as HTMLElement | null;
          if (hit) {
            hitRoot = sr;
            break;
          }
          // 2. Footnote label/def fallback in IR/WYSIWYG mode
          const fnDefMatch = /^footnotes-def-(.+)$/i.exec(targetId);
          if (fnDefMatch) {
            const label = fnDefMatch[1];
            const defs = Array.from(
              sr.querySelectorAll('[data-type="footnotes-def"], .footnotes-block li')
            ) as HTMLElement[];
            const idx = Number(label) - 1;
            hit =
              (sr.querySelector(`[data-footnotes-label="${escapeCss(label)}"]`) as HTMLElement | null) ||
              (Number.isInteger(idx) && idx >= 0 && defs[idx] ? defs[idx] : null);
            if (hit) {
              hitRoot = sr;
              break;
            }
          }
          const fnRefMatch = /^footnotes-ref-(.+)$/i.exec(targetId);
          if (fnRefMatch) {
            const label = fnRefMatch[1];
            const refs = Array.from(
              sr.querySelectorAll('sup[data-type="footnotes-ref"], sup.footnotes-ref')
            ) as HTMLElement[];
            const idx = Number(label) - 1;
            hit =
              (sr.querySelector(
                `sup[data-type="footnotes-ref"][data-footnotes-label="${escapeCss(label)}"]`
              ) as HTMLElement | null) ||
              (Number.isInteger(idx) && idx >= 0 && refs[idx] ? refs[idx] : null);
            if (hit) {
              hitRoot = sr;
              break;
            }
          }
          // 3. Heading slug fallback
          const targetSlug = slugifyHeading(targetId);
          if (targetSlug) {
            const headings = Array.from(sr.querySelectorAll('h1,h2,h3,h4,h5,h6')) as HTMLElement[];
            hit =
              headings.find((h) => {
                const clone = h.cloneNode(true) as HTMLElement;
                clone
                  .querySelectorAll('.vditor-ir__marker, .vditor-wysiwyg__marker')
                  .forEach((m) => m.remove());
                return slugifyHeading(clone.textContent || '') === targetSlug;
              }) || null;
            if (hit) {
              hitRoot = sr;
              break;
            }
          }
        }

        if (!hit) return false;
        const pane = findAnchorScrollPane(hit, hitRoot);
        const targetRect = hit.getBoundingClientRect();
        const paneRect = pane.getBoundingClientRect();
        const nextTop = pane.scrollTop + (targetRect.top - paneRect.top) - Math.min(80, pane.clientHeight * 0.2);
        pane.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
        const highlightEl =
          (hit.closest('li, sup, h1, h2, h3, h4, h5, h6, p') as HTMLElement | null) || hit;
        flashAnchorTarget(highlightEl);
        return true;
      };

      const handleInDocClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const anchor = target.closest('a') as HTMLAnchorElement | null;
        if (!anchor || !mountEl.contains(anchor)) return;

        const rawHref = (anchor.getAttribute('href') || '').trim();
        if (!rawHref) return;

        let hashPart = '';
        if (rawHref.startsWith('#')) {
          hashPart = rawHref.slice(1);
        } else {
          try {
            const resolved = new URL(rawHref, window.location.href);
            if (
              resolved.origin === window.location.origin &&
              resolved.pathname === window.location.pathname &&
              resolved.hash
            ) {
              hashPart = resolved.hash.slice(1);
            }
          } catch {
            // ignore invalid URL
          }
        }

        if (hashPart) {
          e.preventDefault();
          e.stopPropagation();
          anchor.removeAttribute('target');
          const scope =
            (anchor.closest('.vditor-preview, .vditor-ir, .vditor-wysiwyg, .vditor-sv') as HTMLElement | null) ||
            mountEl;
          jumpToInDocAnchor(hashPart, scope);
          return;
        }

        // In read-only preview pane, open external links safely in a new tab
        if (anchor.closest('.vditor-preview') && /^(https?:|mailto:|tel:)/i.test(rawHref)) {
          e.preventDefault();
          e.stopPropagation();
          window.open(rawHref, '_blank', 'noopener,noreferrer');
        }
      };

      mountEl.addEventListener('click', handleInDocClick, true);

      // ant.js SVG sprite is bundled statically above; mark #vditorIconScript so Vditor
      // skips its blocking synchronous XHR (and vditorPreviewPerfPatch uses #vditor-icon-copy).
      if (document.getElementById('vditor-icon-bold') && !document.getElementById('vditorIconScript')) {
        const marker = document.createElement('script');
        marker.id = 'vditorIconScript';
        marker.type = 'text/plain';
        document.head.appendChild(marker);
      }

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
            delay: 120,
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
              autoSpace: Boolean(settings.autoSpace),
              fixTermTypo: false,
            },
            theme: {
              current: theme === 'dark' ? 'dark' : 'light',
              path: window.location.origin + '/vditor/dist/css/content-theme',
            },
          },
          link: {
            isOpen: false,
            click: (el: Element) => {
              const rawHref = (
                el.getAttribute('href') ||
                el.textContent ||
                ''
              ).trim();
              if (!rawHref) return;
              const isHashLink =
                rawHref.startsWith('#') ||
                (rawHref.includes('#') &&
                  (() => {
                    try {
                      const u = new URL(rawHref, window.location.href);
                      return (
                        u.origin === window.location.origin &&
                        u.pathname === window.location.pathname &&
                        Boolean(u.hash)
                      );
                    } catch {
                      return false;
                    }
                  })());
              if (isHashLink) {
                const hashPart = rawHref.slice(rawHref.indexOf('#') + 1);
                const scope =
                  (el.closest('.vditor-preview, .vditor-ir, .vditor-wysiwyg, .vditor-sv') as HTMLElement | null) ||
                  mountEl;
                jumpToInDocAnchor(hashPart, scope);
                return;
              }
              if (/^(https?:|mailto:|tel:)/i.test(rawHref)) {
                window.open(rawHref, '_blank', 'noopener,noreferrer');
              }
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
              hasUserEditedRef.current = true;
              lastEmittedValueRef.current = value;
              markAnchorsDirty();
              onChange(value);
              if (headingsTimer !== null) window.clearTimeout(headingsTimer);
              headingsTimer = window.setTimeout(() => {
                headingsTimer = null;
                if (!disposed) {
                  onHeadingsChange(parseHeadings(lastEmittedValueRef.current));
                }
              }, 260);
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
            patchVditorPreviewPerformance(vditorInstance, () => {
              markAnchorsDirty();
            });

            // If Lute loaded before hook attached, re-render once with patched Lute
            if (!wasAlreadyPatched && vditorInstance) {
              isUpdatingFromPropRef.current = true;
              vditorInstance.setValue(initialValue, true);
              setTimeout(() => {
                isUpdatingFromPropRef.current = false;
              }, 60);
            }

            hasUserEditedRef.current = false;
            isReadyRef.current = true;
            vditorRef.current = vditorInstance;
            const currentVMode = (
              vditorInstance as unknown as { vditor?: { currentMode?: string } }
            )?.vditor?.currentMode;
            if (currentVMode === 'sv' || currentVMode === 'ir' || currentVMode === 'wysiwyg') {
              lastObservedModeRef.current = currentVMode;
              setActiveMode(currentVMode);
            }
            attachObserversRef.current();
            measureRef.current();
            onHeadingsChange(parseHeadings(initialValue));

            // Restore saved scroll position seamlessly across mode / theme switches
            startRestoreSequence();
          },
        });
        vditorRef.current = vditorInstance;
      } catch (err) {
        setInitError(err instanceof Error ? err.message : '编辑器初始化失败');
      }

      return () => {
        // Save the final reading position right before tearing down on mode/theme switch
        // (never overwrite a valid saved position with ratio 0 while a restore is still running)
        if (isReadyRef.current && !isRestoring) {
          const finalAnchor = captureScrollAnchor(
            mountEl,
            docId,
            lastEmittedValueRef.current || initialValue
          );
          if (finalAnchor) {
            const prev = savedScrollAnchorsRef.current.get(docId);
            if (finalAnchor.ratio > 0 || !prev || prev.ratio <= 0) {
              savedScrollAnchorsRef.current.set(docId, finalAnchor);
            }
          }
        }
        disposed = true;
        isReadyRef.current = false;
        hasUserEditedRef.current = false;
        markScrollAnchorsDirtyRef.current = () => {};
        triggerRestoreRef.current = () => {};
        syncPreviewNowRef.current = () => {};
        cancelPendingRestore();
        if (scrollSyncRaf !== null) window.cancelAnimationFrame(scrollSyncRaf);
        if (captureTimer !== null) window.clearTimeout(captureTimer);
        if (headingsTimer !== null) window.clearTimeout(headingsTimer);
        mountEl.removeEventListener('scroll', handleCapturedScroll, true);
        mountEl.removeEventListener('click', handleToolbarModeClick, true);
        mountEl.removeEventListener('wheel', handleUserInteract, true);
        mountEl.removeEventListener('touchstart', handleUserInteract, true);
        mountEl.removeEventListener('pointerdown', handleUserInteract, true);
        mountEl.removeEventListener('click', handleInDocClick, true);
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
    }, [docId, mode, theme, settings.codeTheme, settings.autoSpace]);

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
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressPillClickRef.current) return;
                      updateSvLayout('editor');
                    }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    className={`sv-middle-btn ${
                      svScrollSync ? 'sv-middle-btn--active' : 'sv-middle-btn--off'
                    }`}
                    title={svScrollSync ? '同步滚动：已开启（点击关闭）' : '同步滚动：已关闭（点击开启）'}
                    aria-label={svScrollSync ? '关闭同步滚动' : '开启同步滚动'}
                    aria-pressed={svScrollSync}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressPillClickRef.current) return;
                      toggleSvScrollSync();
                    }}
                  >
                    {svScrollSync ? (
                      <Link2 className="w-3.5 h-3.5" />
                    ) : (
                      <Link2Off className="w-3.5 h-3.5" />
                    )}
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
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressPillClickRef.current) return;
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
  )
);

VditorEditor.displayName = 'VditorEditor';
