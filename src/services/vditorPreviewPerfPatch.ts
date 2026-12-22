import Vditor from 'vditor';
import { renderTikzCustom } from './vditorCodeMetaPatch';

interface PreviewBlockEntry {
  key: string;
  nodes: Node[];
}

const katexHtmlCache = new Map<string, string>();
const hljsHtmlCache = new Map<string, string>();

const MAX_KATEX_CACHE = 400;
const MAX_HLJS_CACHE = 200;
const MAX_BLOCK_HTML_CACHE = 800;

function setBoundedCache(cache: Map<string, string>, maxSize: number, key: string, val: string) {
  if (cache.size >= maxSize) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, val);
}

function getNodeRawKey(node: Node): string {
  if (node.nodeType === Node.ELEMENT_NODE) {
    return 'E:' + (node as Element).outerHTML;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    return 'T:' + (node.nodeValue || '');
  }
  if (node.nodeType === Node.COMMENT_NODE) {
    return 'C:' + (node.nodeValue || '');
  }
  return '';
}

function getAdaptivePreviewDelay(markdownLength: number): number {
  if (markdownLength <= 15_000) return 140;
  if (markdownLength <= 60_000) return 200;
  if (markdownLength <= 150_000) return 300;
  return 450;
}

const FOOTNOTE_OR_LINK_DEF_RE = /^[ \t]{0,3}\[\^?[^\]]+\]:|^[ \t]*\[toc\][ \t]*$/i;

function canUseBlockIncremental(markdown: string): boolean {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence) {
      const closeRe = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    const fenceOpen = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceOpen) {
      const marker = fenceOpen[1];
      const info = fenceOpen[2] || '';
      if (!(marker[0] === '`' && info.includes('`'))) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        continue;
      }
    }
    if (FOOTNOTE_OR_LINK_DEF_RE.test(line)) {
      return false;
    }
  }
  return true;
}

const LIST_ITEM_RE = /^[ ]{0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/;

/**
 * Splits Markdown into independent top-level blocks outside fenced code blocks,
 * display math blocks ($$), indented continuations, and blockquote runs so each
 * block can be compiled and cached individually via Lute.Md2HTML.
 */
function splitMarkdownBlocks(markdown: string): string[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let buf: string[] = [];

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inMathBlock = false;
  let sawBlankLine = false;

  const flush = () => {
    if (buf.length === 0) return;
    const text = buf.join('\n').trim();
    if (text) blocks.push(text);
    buf = [];
    sawBlankLine = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (inFence) {
      buf.push(line);
      const closeRe = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    if (inMathBlock) {
      buf.push(line);
      if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) {
        inMathBlock = false;
      }
      continue;
    }

    if (trimmed === '') {
      if (buf.length > 0) {
        buf.push(line);
        sawBlankLine = true;
      }
      continue;
    }

    // If previous line(s) were blank, decide whether this line starts a new block
    if (sawBlankLine) {
      const isIndentedContinuation = /^(?:[ ]{2,}|\t)/.test(line);
      const prevNonBlank = [...buf].reverse().find((l) => l.trim() !== '') || '';
      const continuesBlockquote =
        /^[ ]{0,3}>/.test(trimmed) && /^[ ]{0,3}>/.test(prevNonBlank.trim());
      const continuesLooseList =
        LIST_ITEM_RE.test(line) &&
        buf.some((l) => LIST_ITEM_RE.test(l) || /^(?:[ ]{2,}|\t)/.test(l)) &&
        LIST_ITEM_RE.test(buf[0] || '');
      if (!isIndentedContinuation && !continuesBlockquote && !continuesLooseList) {
        flush();
      } else {
        sawBlankLine = false;
      }
    }

    buf.push(line);

    const fenceOpen = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceOpen) {
      const marker = fenceOpen[1];
      const info = fenceOpen[2] || '';
      if (!(marker[0] === '`' && info.includes('`'))) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        continue;
      }
    }

    // Standalone $$ starts a display math block
    if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) {
      inMathBlock = true;
    }
  }

  flush();
  return blocks;
}

function decodeHtmlCode160To32(text: string): string {
  return text.replace(/\u00a0/g, ' ');
}

function isDiagramOrMathCode(codeEl: Element): boolean {
  const cls = codeEl.classList;
  return (
    cls.contains('language-tikz') ||
    cls.contains('language-mermaid') ||
    cls.contains('language-flowchart') ||
    cls.contains('language-echarts') ||
    cls.contains('language-mindmap') ||
    cls.contains('language-plantuml') ||
    cls.contains('language-markmap') ||
    cls.contains('language-abc') ||
    cls.contains('language-graphviz') ||
    cls.contains('language-math') ||
    cls.contains('language-smiles') ||
    cls.contains('language-wavedrom')
  );
}

function applyImageCaptionToBlock(el: Element): Element {
  const processParagraph = (p: HTMLParagraphElement): Element => {
    const contentNodes = Array.from(p.childNodes).filter((node) => {
      if (node.nodeType === Node.COMMENT_NODE) return false;
      if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent || '').replace(/\u200b/g, '').trim() !== '';
      }
      if (node instanceof HTMLElement && node.tagName === 'WBR') return false;
      return true;
    });
    if (contentNodes.length !== 1 || !(contentNodes[0] instanceof HTMLElement)) {
      return p;
    }
    const container = contentNodes[0];
    let img: HTMLImageElement | null = null;
    if (container instanceof HTMLImageElement) {
      img = container;
    } else if (container instanceof HTMLAnchorElement) {
      const linkNodes = Array.from(container.childNodes).filter((node) => {
        if (node.nodeType === Node.COMMENT_NODE) return false;
        if (node.nodeType === Node.TEXT_NODE) {
          return (node.textContent || '').replace(/\u200b/g, '').trim() !== '';
        }
        return true;
      });
      if (linkNodes.length === 1 && linkNodes[0] instanceof HTMLImageElement) {
        img = linkNodes[0];
      }
    }
    const caption = img?.getAttribute('title')?.trim();
    if (!img || !caption) return p;

    const figure = document.createElement('figure');
    Array.from(p.attributes).forEach((attr) => {
      figure.setAttribute(attr.name, attr.value);
    });
    figure.classList.add('vditor-image');
    const figcaption = document.createElement('figcaption');
    figcaption.textContent = caption;
    figure.append(container, figcaption);
    p.replaceWith(figure);
    return figure;
  };

  if (el instanceof HTMLParagraphElement) {
    return processParagraph(el);
  }
  el.querySelectorAll('p').forEach((p) => {
    processParagraph(p);
  });
  return el;
}

function attachCopyButtonToCode(codeEl: HTMLElement, hljsOption: { renderMenu?: (el: Element, div: HTMLElement) => void }) {
  if (codeEl.style.maxHeight.indexOf('px') > -1) return;
  let codeText = codeEl.innerText || codeEl.textContent || '';
  if (codeText.endsWith('\n')) {
    codeText = codeText.slice(0, -1);
  }
  const win = window as unknown as { VditorI18n?: { copy?: string; copied?: string } };
  const copyLabel = win.VditorI18n?.copy || '复制';
  const copiedLabel = win.VditorI18n?.copied || '已复制';
  let iconHTML = '<svg><use xlink:href="#vditor-icon-copy"></use></svg>';
  if (!document.getElementById('vditorIconScript')) {
    iconHTML =
      '<svg viewBox="0 0 32 32"><path d="M22.545-0h-17.455c-1.6 0-2.909 1.309-2.909 2.909v20.364h2.909v-20.364h17.455v-2.909zM26.909 5.818h-16c-1.6 0-2.909 1.309-2.909 2.909v20.364c0 1.6 1.309 2.909 2.909 2.909h16c1.6 0 2.909-1.309 2.909-2.909v-20.364c0-1.6-1.309-2.909-2.909-2.909zM26.909 29.091h-16v-20.364h16v20.364z"></path></svg>';
  }
  const divElement = document.createElement('div');
  divElement.className = 'vditor-copy';
  divElement.innerHTML = `<span aria-label="${copyLabel}" onmouseover="this.setAttribute('aria-label', '${copyLabel}')" class="vditor-tooltipped vditor-tooltipped__w" onclick="event.stopPropagation();this.previousElementSibling.select();document.execCommand('copy');this.setAttribute('aria-label', '${copiedLabel}');this.previousElementSibling.blur()">${iconHTML}</span>`;
  const textarea = document.createElement('textarea');
  textarea.value = decodeHtmlCode160To32(codeText);
  divElement.insertAdjacentElement('afterbegin', textarea);
  if (hljsOption?.renderMenu) {
    hljsOption.renderMenu(codeEl, divElement);
  }
  codeEl.before(divElement);
  codeEl.style.maxHeight = `${window.outerHeight - 40}px`;
  codeEl.insertAdjacentHTML('afterend', '<span style="position: absolute">\u200b</span>');
}

function highlightSingleCodeBlockSync(
  codeEl: HTMLElement,
  hljsOption: { enable?: boolean; style?: string; lineNumber?: boolean; defaultLang?: string }
): boolean {
  const win = window as unknown as {
    hljs?: {
      getLanguage?: (lang: string) => unknown;
      highlight?: (code: string, opts: { language: string; ignoreIllegals?: boolean }) => { value: string };
    };
  };
  if (!win.hljs?.highlight) return false;
  if (codeEl.classList.contains('hljs')) return true;

  if (hljsOption.defaultLang && codeEl.className.indexOf('language-') === -1) {
    codeEl.classList.add('language-' + hljsOption.defaultLang);
  }
  let language = codeEl.className.replace('language-', '').trim();
  if (!win.hljs.getLanguage || !win.hljs.getLanguage(language)) {
    language = 'plaintext';
  }
  const rawText = codeEl.textContent || '';
  const cacheKey = `${language}:${hljsOption.style || 'github'}:${rawText}`;
  let highlighted = hljsHtmlCache.get(cacheKey);
  if (highlighted === undefined) {
    highlighted = win.hljs.highlight(rawText, {
      language,
      ignoreIllegals: true,
    }).value;
    setBoundedCache(hljsHtmlCache, MAX_HLJS_CACHE, cacheKey, highlighted);
  }
  codeEl.innerHTML = highlighted;
  codeEl.classList.add('hljs');

  if (hljsOption.lineNumber) {
    codeEl.classList.add('vditor-linenumber');
    let lineNumberTemp = codeEl.querySelector('.vditor-linenumber__temp') as HTMLElement | null;
    if (!lineNumberTemp) {
      lineNumberTemp = document.createElement('div');
      lineNumberTemp.className = 'vditor-linenumber__temp';
      codeEl.insertAdjacentElement('beforeend', lineNumberTemp);
    }
    const whiteSpace = getComputedStyle(codeEl).whiteSpace;
    const isSoftWrap = whiteSpace === 'pre-wrap' || whiteSpace === 'pre-line';
    const lineList = rawText.split(/\r\n|\r|\n/g);
    lineList.pop();
    let lineNumberHTML = '';
    for (let i = 0; i < lineList.length; i++) {
      let lineHeight = '';
      if (isSoftWrap) {
        lineNumberTemp.textContent = lineList[i] || '\n';
        lineHeight = ` style="height:${lineNumberTemp.getBoundingClientRect().height}px"`;
      }
      lineNumberHTML += `<span${lineHeight}></span>`;
    }
    lineNumberTemp.style.display = 'none';
    codeEl.insertAdjacentHTML('beforeend', `<span class="vditor-linenumber__rows">${lineNumberHTML}</span>`);
  }
  return true;
}

function renderMathElementSync(
  mathEl: HTMLElement,
  macros: Record<string, unknown> = {}
): boolean {
  const win = window as unknown as {
    katex?: {
      renderToString: (tex: string, opts: { displayMode: boolean; output: string; macros: Record<string, unknown> }) => string;
    };
  };
  if (!win.katex?.renderToString) return false;
  if (mathEl.getAttribute('data-math')) return true;

  const math = decodeHtmlCode160To32(mathEl.textContent || '');
  mathEl.setAttribute('data-math', math);
  const displayMode = mathEl.tagName === 'DIV';
  const cacheKey = `${displayMode ? 'D' : 'I'}:${math}`;
  let rendered = katexHtmlCache.get(cacheKey);
  if (rendered !== undefined) {
    mathEl.innerHTML = rendered;
  } else {
    try {
      rendered = win.katex.renderToString(math, {
        displayMode,
        output: 'html',
        macros,
      });
      setBoundedCache(katexHtmlCache, MAX_KATEX_CACHE, cacheKey, rendered);
      mathEl.innerHTML = rendered;
    } catch (e) {
      mathEl.innerHTML = e instanceof Error ? e.message : String(e);
      mathEl.className = 'language-math vditor-reset--error';
    }
  }
  mathEl.addEventListener('copy', (event: ClipboardEvent) => {
    event.stopPropagation();
    event.preventDefault();
    const targetMath = (event.currentTarget as Element)?.closest('.language-math');
    if (targetMath && event.clipboardData) {
      event.clipboardData.setData('text/html', targetMath.innerHTML);
      event.clipboardData.setData('text/plain', targetMath.getAttribute('data-math') || '');
    }
  });
  return true;
}

/**
 * Patches a Vditor instance for responsive, low-overhead real-time preview:
 * 1. Replaces Vditor's 1000ms default SV preview debounce with adaptive 100-420ms delay.
 * 2. Skips wasted `outline.render` Lute roundtrips when Vditor's built-in outline panel is closed
 *    and there is no `[data-type="toc-block"]`.
 * 3. Performs block-level incremental DOM patching in SV preview, preserving unchanged KaTeX,
 *    Highlight.js, TikZ SVG, Mermaid, and image nodes across keystrokes.
 * 4. Runs post-renderers (KaTeX cache, HLJS cache, diagrams, TikZ) only on modified blocks.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function patchVditorPreviewPerformance(vditorInstance: any, onPreviewUpdated?: () => void): void {
  const internal = vditorInstance?.vditor;
  if (!internal || internal.__previewPerfPatched) return;
  internal.__previewPerfPatched = true;

  // 1. Skip unused built-in outline rendering (we render TOC in RightSidebar)
  if (internal.outline && typeof internal.outline.render === 'function') {
    const origOutlineRender = internal.outline.render.bind(internal.outline);
    internal.outline.render = (vditorArg: unknown, force?: boolean): string => {
      const outlineVisible = internal.outline?.element?.style?.display === 'block';
      const hasTocBlock = Boolean(
        internal.preview?.previewElement?.querySelector?.('[data-type="toc-block"]')
      );
      if (!force && !outlineVisible && !hasTocBlock) {
        return '';
      }
      return origOutlineRender(vditorArg);
    };
  }

  // 2. Wrap SV Preview.render with adaptive debounce + block-level incremental DOM patching
  const preview = internal.preview;
  if (!preview || typeof preview.render !== 'function' || internal.options?.preview?.url) {
    return;
  }

  const origPreviewRender = preview.render.bind(preview);
  let prevEntries: PreviewBlockEntry[] = [];
  let prevMdBlocks: string[] = [];
  let blockIncrementalActive = false;
  let lastMarkdown = '';
  const blockHtmlCache = new Map<string, string>();

  const compileBlockHtml = (blockMd: string): string => {
    const cached = blockHtmlCache.get(blockMd);
    if (cached !== undefined) return cached;
    let html: string = internal.lute.Md2HTML(blockMd);
    if (internal.options?.preview?.transform) {
      html = internal.options.preview.transform(html);
    }
    setBoundedCache(blockHtmlCache, MAX_BLOCK_HTML_CACHE, blockMd, html);
    return html;
  };

  const runPostProcessorsOnEntries = (
    previewElement: HTMLElement,
    dirtyEntries: PreviewBlockEntry[]
  ) => {
    if (dirtyEntries.length === 0) return;

    const imageCaptionEnabled = Boolean(internal.options?.preview?.markdown?.imageCaption);
    const hljsOption = internal.options?.preview?.hljs || {};
    const mathOption = internal.options?.preview?.math || { engine: 'KaTeX', macros: {} };
    const cdn = internal.options?.cdn;
    const theme = internal.options?.theme;

    let needsFallbackHljs = false;
    let needsFallbackMath = false;
    let hasTikz = false;
    let hasLink = false;
    let hasMermaid = false;
    let hasMarkmap = false;
    let hasSmiles = false;
    let hasFlowchart = false;
    let hasGraphviz = false;
    let hasWavedrom = false;
    let hasEcharts = false;
    let hasMindmap = false;
    let hasPlantuml = false;
    let hasAbc = false;

    for (const entry of dirtyEntries) {
      for (let ni = 0; ni < entry.nodes.length; ni++) {
        const rootNode = entry.nodes[ni];
        if (!(rootNode instanceof Element)) continue;

        let curEl: Element = rootNode;
        if (imageCaptionEnabled) {
          const replaced = applyImageCaptionToBlock(curEl);
          if (replaced !== curEl) {
            entry.nodes[ni] = replaced;
            curEl = replaced;
          }
        }

        const codeBlocks: Element[] = [];
        if (curEl.tagName === 'PRE') {
          const c = curEl.querySelector(':scope > code');
          if (c) codeBlocks.push(c);
        } else {
          curEl.querySelectorAll('pre > code').forEach((c) => codeBlocks.push(c));
        }

        for (const codeEl of codeBlocks) {
          if (codeEl.classList.contains('language-tikz')) {
            hasTikz = true;
            continue;
          }
          if (isDiagramOrMathCode(codeEl)) continue;

          if (hljsOption.enable !== false) {
            attachCopyButtonToCode(codeEl as HTMLElement, hljsOption);
            if (!highlightSingleCodeBlockSync(codeEl as HTMLElement, hljsOption)) {
              needsFallbackHljs = true;
            }
          }
        }

        const mathEls: Element[] = [];
        if (curEl.classList.contains('language-math')) {
          mathEls.push(curEl);
        }
        curEl.querySelectorAll('.language-math').forEach((m) => mathEls.push(m));
        for (const mathEl of mathEls) {
          if (mathOption.engine === 'KaTeX') {
            if (!renderMathElementSync(mathEl as HTMLElement, mathOption.macros || {})) {
              needsFallbackMath = true;
            }
          } else {
            needsFallbackMath = true;
          }
        }

        if (curEl.tagName === 'A' || curEl.querySelector('a')) hasLink = true;
        if (curEl.querySelector('.language-mermaid')) hasMermaid = true;
        if (curEl.querySelector('.language-markmap')) hasMarkmap = true;
        if (curEl.querySelector('.language-smiles')) hasSmiles = true;
        if (curEl.querySelector('.language-flowchart')) hasFlowchart = true;
        if (curEl.querySelector('.language-graphviz')) hasGraphviz = true;
        if (curEl.querySelector('.language-wavedrom')) hasWavedrom = true;
        if (curEl.querySelector('.language-echarts')) hasEcharts = true;
        if (curEl.querySelector('.language-mindmap')) hasMindmap = true;
        if (curEl.querySelector('.language-plantuml')) hasPlantuml = true;
        if (curEl.querySelector('.language-abc')) hasAbc = true;
      }
    }

    if (needsFallbackHljs) {
      Vditor.highlightRender(hljsOption, previewElement, cdn);
    }
    if (needsFallbackMath) {
      Vditor.mathRender(previewElement, { cdn, math: mathOption });
    }
    if (hasMermaid) Vditor.mermaidRender(previewElement, cdn, theme);
    if (hasMarkmap) Vditor.markmapRender(previewElement, cdn);
    if (hasSmiles) Vditor.SMILESRender(previewElement, cdn, theme);
    if (hasFlowchart) Vditor.flowchartRender(previewElement, cdn);
    if (hasGraphviz) Vditor.graphvizRender(previewElement, cdn);
    if (hasWavedrom) Vditor.wavedromRender(previewElement, cdn);
    if (hasEcharts) Vditor.chartRender(previewElement, cdn, theme);
    if (hasMindmap) Vditor.mindmapRender(previewElement, cdn, theme);
    if (hasPlantuml) Vditor.plantumlRender(previewElement, cdn);
    if (hasAbc) Vditor.abcRender(previewElement, cdn);
    if (hasLink && internal.options?.preview?.render?.media?.enable) {
      Vditor.mediaRender(previewElement);
    }

    if (hasTikz) {
      renderTikzCustom(previewElement);
      // Track newly inserted .tikz-sv-preview siblings alongside their <pre> so future diffs move/remove both cleanly
      for (const entry of dirtyEntries) {
        const snapshot = entry.nodes.slice();
        for (const n of snapshot) {
          if (
            n instanceof HTMLElement &&
            n.tagName === 'PRE' &&
            n.nextElementSibling instanceof HTMLElement &&
            n.nextElementSibling.classList.contains('tikz-sv-preview') &&
            !entry.nodes.includes(n.nextElementSibling)
          ) {
            const idx = entry.nodes.indexOf(n);
            entry.nodes.splice(idx + 1, 0, n.nextElementSibling);
          }
        }
      }
    }

    const tocBlocks = previewElement.querySelectorAll('[data-type="toc-block"]');
    if (tocBlocks.length > 0) {
      let tocHTML = internal.outline.render(internal, true);
      if (!tocHTML) tocHTML = '[ToC]';
      tocBlocks.forEach((item) => {
        item.innerHTML = tocHTML;
        Vditor.mathRender(item as HTMLElement, { cdn, math: mathOption });
      });
    }
  };

  const applyMdBlockIncremental = (markdownText: string, renderStartTime: number) => {
    const previewElement = preview.previewElement as HTMLElement;
    const nextBlocks = splitMarkdownBlocks(markdownText);

    if (!blockIncrementalActive || prevEntries.length === 0 || previewElement.childNodes.length === 0) {
      previewElement.innerHTML = '';
      const frag = document.createDocumentFragment();
      const seededEntries: PreviewBlockEntry[] = [];
      const temp = document.createElement('div');
      for (const blockMd of nextBlocks) {
        temp.innerHTML = compileBlockHtml(blockMd);
        const nodes = Array.from(temp.childNodes);
        for (const n of nodes) frag.appendChild(n);
        seededEntries.push({ key: blockMd, nodes });
      }
      previewElement.appendChild(frag);
      blockIncrementalActive = true;
      prevMdBlocks = nextBlocks;
      prevEntries = seededEntries;
      preview.afterRender(internal, renderStartTime);
      // Re-attach any .tikz-sv-preview siblings that afterRender inserted
      for (const entry of prevEntries) {
        const snapshot = entry.nodes.slice();
        for (const n of snapshot) {
          if (
            n instanceof HTMLElement &&
            n.tagName === 'PRE' &&
            n.nextElementSibling instanceof HTMLElement &&
            n.nextElementSibling.classList.contains('tikz-sv-preview') &&
            !entry.nodes.includes(n.nextElementSibling)
          ) {
            const idx = entry.nodes.indexOf(n);
            entry.nodes.splice(idx + 1, 0, n.nextElementSibling);
          }
        }
      }
      onPreviewUpdated?.();
      return;
    }

    // Prefix / suffix diff purely on Markdown block strings (zero Md2HTML on unchanged blocks!)
    let start = 0;
    const prevLen = prevMdBlocks.length;
    const nextLen = nextBlocks.length;
    while (start < prevLen && start < nextLen && prevMdBlocks[start] === nextBlocks[start]) {
      start++;
    }
    let prevEnd = prevLen;
    let nextEnd = nextLen;
    while (
      prevEnd > start &&
      nextEnd > start &&
      prevMdBlocks[prevEnd - 1] === nextBlocks[nextEnd - 1]
    ) {
      prevEnd--;
      nextEnd--;
    }

    if (start === prevLen && start === nextLen) {
      onPreviewUpdated?.();
      return;
    }

    const reusePool = new Map<string, PreviewBlockEntry[]>();
    for (let i = start; i < prevEnd; i++) {
      const entry = prevEntries[i];
      let list = reusePool.get(entry.key);
      if (!list) {
        list = [];
        reusePool.set(entry.key, list);
      }
      list.push(entry);
    }

    const reusedEntries = new Set<PreviewBlockEntry>();
    const middleEntries: PreviewBlockEntry[] = [];
    const dirtyEntries: PreviewBlockEntry[] = [];
    const temp = document.createElement('div');

    for (let i = start; i < nextEnd; i++) {
      const blockMd = nextBlocks[i];
      const poolList = reusePool.get(blockMd);
      const reused = poolList && poolList.length > 0 ? poolList.shift() : undefined;
      if (reused) {
        reusedEntries.add(reused);
        middleEntries.push(reused);
      } else {
        temp.innerHTML = compileBlockHtml(blockMd);
        const nodes = Array.from(temp.childNodes);
        const freshEntry: PreviewBlockEntry = { key: blockMd, nodes };
        middleEntries.push(freshEntry);
        dirtyEntries.push(freshEntry);
      }
    }

    for (let i = start; i < prevEnd; i++) {
      const entry = prevEntries[i];
      if (!reusedEntries.has(entry)) {
        for (const n of entry.nodes) {
          if (n.parentNode === previewElement) {
            previewElement.removeChild(n);
          }
        }
      }
    }

    let suffixAnchor: Node | null = null;
    for (let i = prevEnd; i < prevLen; i++) {
      if (prevEntries[i].nodes[0]) {
        suffixAnchor = prevEntries[i].nodes[0];
        break;
      }
    }

    for (const entry of middleEntries) {
      for (const n of entry.nodes) {
        if (n.parentNode !== previewElement) {
          previewElement.insertBefore(n, suffixAnchor);
        } else if (reusedEntries.has(entry) && n.nextSibling !== suffixAnchor) {
          previewElement.insertBefore(n, suffixAnchor);
        }
      }
    }

    prevEntries = [
      ...prevEntries.slice(0, start),
      ...middleEntries,
      ...prevEntries.slice(prevEnd),
    ];
    prevMdBlocks = nextBlocks;

    runPostProcessorsOnEntries(previewElement, dirtyEntries);
    onPreviewUpdated?.();
  };

  const seedEntriesFromExisting = (previewElement: HTMLElement) => {
    if (prevEntries.length > 0 || previewElement.childNodes.length === 0) return;
    prevEntries = [];
    const children = Array.from(previewElement.childNodes);
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      const nodes: Node[] = [node];
      if (
        node instanceof HTMLElement &&
        node.tagName === 'PRE' &&
        children[i + 1] instanceof HTMLElement &&
        (children[i + 1] as HTMLElement).classList.contains('tikz-sv-preview')
      ) {
        nodes.push(children[i + 1]);
        i++;
      }
      prevEntries.push({ key: getNodeRawKey(node), nodes });
    }
  };

  const applyIncrementalPreviewHtml = (html: string, renderStartTime: number) => {
    const previewElement = preview.previewElement as HTMLElement;
    const isInitialOrEmpty =
      blockIncrementalActive || prevEntries.length === 0 || previewElement.childNodes.length === 0;
    blockIncrementalActive = false;
    prevMdBlocks = [];

    const nextRoot = document.createElement('div');
    nextRoot.innerHTML = html;
    const rawNodes = Array.from(nextRoot.childNodes);
    const nextKeys = rawNodes.map(getNodeRawKey);

    if (isInitialOrEmpty) {
      previewElement.innerHTML = '';
      const frag = document.createDocumentFragment();
      const seededEntries: PreviewBlockEntry[] = rawNodes.map((n, idx) => {
        frag.appendChild(n);
        return { key: nextKeys[idx], nodes: [n] };
      });
      previewElement.appendChild(frag);
      preview.afterRender(internal, renderStartTime);

      const liveChildren = Array.from(previewElement.childNodes);
      if (liveChildren.length === seededEntries.length) {
        for (let i = 0; i < seededEntries.length; i++) {
          seededEntries[i].nodes = [liveChildren[i]];
        }
      } else {
        let cursorIdx = 0;
        for (let i = 0; i < seededEntries.length && cursorIdx < liveChildren.length; i++) {
          const first = liveChildren[cursorIdx];
          const nodes: Node[] = [first];
          cursorIdx++;
          if (
            first instanceof HTMLElement &&
            first.tagName === 'PRE' &&
            liveChildren[cursorIdx] instanceof HTMLElement &&
            (liveChildren[cursorIdx] as HTMLElement).classList.contains('tikz-sv-preview')
          ) {
            nodes.push(liveChildren[cursorIdx]);
            cursorIdx++;
          }
          seededEntries[i].nodes = nodes;
        }
      }
      prevEntries = seededEntries;
      onPreviewUpdated?.();
      return;
    }

    let start = 0;
    const prevLen = prevEntries.length;
    const nextLen = rawNodes.length;
    while (start < prevLen && start < nextLen && prevEntries[start].key === nextKeys[start]) {
      start++;
    }

    let prevEnd = prevLen;
    let nextEnd = nextLen;
    while (
      prevEnd > start &&
      nextEnd > start &&
      prevEntries[prevEnd - 1].key === nextKeys[nextEnd - 1]
    ) {
      prevEnd--;
      nextEnd--;
    }

    if (start === prevLen && start === nextLen) {
      onPreviewUpdated?.();
      return;
    }

    const reusePool = new Map<string, PreviewBlockEntry[]>();
    for (let i = start; i < prevEnd; i++) {
      const entry = prevEntries[i];
      if (!entry.key) continue;
      let list = reusePool.get(entry.key);
      if (!list) {
        list = [];
        reusePool.set(entry.key, list);
      }
      list.push(entry);
    }

    const reusedEntries = new Set<PreviewBlockEntry>();
    const middleEntries: PreviewBlockEntry[] = [];
    const dirtyEntries: PreviewBlockEntry[] = [];

    for (let i = start; i < nextEnd; i++) {
      const key = nextKeys[i];
      const poolList = reusePool.get(key);
      const reused = poolList && poolList.length > 0 ? poolList.shift() : undefined;
      if (reused) {
        reusedEntries.add(reused);
        middleEntries.push(reused);
      } else {
        const freshEntry: PreviewBlockEntry = { key, nodes: [rawNodes[i]] };
        middleEntries.push(freshEntry);
        dirtyEntries.push(freshEntry);
      }
    }

    for (let i = start; i < prevEnd; i++) {
      const entry = prevEntries[i];
      if (!reusedEntries.has(entry)) {
        for (const n of entry.nodes) {
          if (n.parentNode === previewElement) {
            previewElement.removeChild(n);
          }
        }
      }
    }

    let suffixAnchor: Node | null = null;
    for (let i = prevEnd; i < prevLen; i++) {
      if (prevEntries[i].nodes[0]) {
        suffixAnchor = prevEntries[i].nodes[0];
        break;
      }
    }

    for (const entry of middleEntries) {
      for (const n of entry.nodes) {
        if (n.parentNode !== previewElement) {
          previewElement.insertBefore(n, suffixAnchor);
        } else if (reusedEntries.has(entry) && n.nextSibling !== suffixAnchor) {
          previewElement.insertBefore(n, suffixAnchor);
        }
      }
    }

    prevEntries = [
      ...prevEntries.slice(0, start),
      ...middleEntries,
      ...prevEntries.slice(prevEnd),
    ];

    runPostProcessorsOnEntries(previewElement, dirtyEntries);
    onPreviewUpdated?.();
  };

  // Non-destructive baseline seeding: never wipe/re-render existing DOM on attach.
  try {
    const initialMd = typeof vditorInstance.getValue === 'function' ? vditorInstance.getValue() : '';
    const previewEl = preview.previewElement as HTMLElement | undefined;
    if (initialMd && previewEl && previewEl.childNodes.length > 0) {
      lastMarkdown = initialMd;
      if (canUseBlockIncremental(initialMd)) {
        const initialBlocks = splitMarkdownBlocks(initialMd);
        const grouped: PreviewBlockEntry[] = [];
        const children = Array.from(previewEl.childNodes);
        for (let i = 0; i < children.length; i++) {
          const node = children[i];
          // Skip pure formatting whitespace text nodes between block elements
          if (node.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim()) {
            continue;
          }
          const nodes: Node[] = [node];
          if (
            node instanceof HTMLElement &&
            node.tagName === 'PRE' &&
            children[i + 1] instanceof HTMLElement &&
            (children[i + 1] as HTMLElement).classList.contains('tikz-sv-preview')
          ) {
            nodes.push(children[i + 1]);
            i++;
          }
          grouped.push({ key: '', nodes });
        }
        if (grouped.length === initialBlocks.length) {
          for (let i = 0; i < grouped.length; i++) {
            grouped[i].key = initialBlocks[i];
          }
          prevMdBlocks = initialBlocks;
          prevEntries = grouped;
          blockIncrementalActive = true;
        }
      } else {
        seedEntriesFromExisting(previewEl);
      }
    }
  } catch {
    // ignore seed errors
  }

  preview.render = (vditorArg: unknown, value?: string) => {
    if (value !== undefined) {
      prevEntries = [];
      prevMdBlocks = [];
      blockIncrementalActive = false;
      lastMarkdown = '';
      origPreviewRender(vditorArg, value);
      return;
    }

    clearTimeout(preview.mdTimeoutId);
    if (preview.element.style.display === 'none') {
      if (preview.element.getAttribute('data-type') === 'renderPerformance') {
        internal.tip?.hide?.();
      }
      return;
    }

    let markdownText = '';
    try {
      markdownText = typeof vditorInstance.getValue === 'function' ? vditorInstance.getValue() : '';
    } catch {
      markdownText = '';
    }

    if (markdownText.replace(/^[\s\uFEFF\xA0]+|[\s\uFEFF\xA0]+$/g, '') === '') {
      preview.previewElement.innerHTML = '';
      prevEntries = [];
      prevMdBlocks = [];
      blockIncrementalActive = false;
      lastMarkdown = '';
      return;
    }

    if (
      markdownText === lastMarkdown &&
      preview.previewElement.childNodes.length > 0 &&
      prevEntries.length > 0
    ) {
      return;
    }

    const renderStartTime = Date.now();
    const adaptiveDelay = getAdaptivePreviewDelay(markdownText.length);
    preview.mdTimeoutId = window.setTimeout(() => {
      lastMarkdown = markdownText;
      if (canUseBlockIncremental(markdownText)) {
        applyMdBlockIncremental(markdownText, renderStartTime);
      } else {
        seedEntriesFromExisting(preview.previewElement);
        let html: string = internal.lute.Md2HTML(markdownText);
        if (internal.options?.preview?.transform) {
          html = internal.options.preview.transform(html);
        }
        applyIncrementalPreviewHtml(html, renderStartTime);
      }
    }, adaptiveDelay);
  };
}
