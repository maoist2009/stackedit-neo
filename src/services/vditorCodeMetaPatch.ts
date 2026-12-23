import {
  deleteCachedSvg,
  getCachedSvg,
  getMemoryCachedSvg,
  hashString,
} from '../lib/tikzjax/cache.js';
import { prepareTikzInput, type TikzFenceMeta } from '../lib/tikzjax/preamble.js';
import { enqueueTikzTask, exportPortableSvg } from '../lib/tikzjax/renderer.js';
import { initTikzEngine, parseTikzFenceInfo } from './tikzParser';

export interface FencedCodeBlockMeta {
  info: string;
  code: string;
}

interface CachedTikzRender {
  svg: string;
  portableSvg?: string;
}

const MAX_LOCAL_TIKZ_CACHE = 500;
const tikzSvgCache = new Map<string, CachedTikzRender>();
const pendingDebounceTimers = new WeakMap<HTMLElement, number>();
const pendingTaskHandles = new WeakMap<HTMLElement, { cancel: () => void }>();
const panelRenderTokens = new WeakMap<HTMLElement, number>();

interface SvTikzSlotState {
  timer?: number;
  graceTimer?: number;
  handle?: { cancel: () => void };
  lastSvg?: string;
  token: number;
}
const svSlotStates = new WeakMap<HTMLElement, Map<number, SvTikzSlotState>>();

const ZWSP = '\u200b';
const NBSP_RE = /\u00a0/g;

function normalizeInfoSpaces(text: string): string {
  return text.replace(NBSP_RE, ' ');
}

function setLocalTikzCache(hashKey: string, entry: CachedTikzRender): void {
  if (tikzSvgCache.size >= MAX_LOCAL_TIKZ_CACHE) {
    const oldest = tikzSvgCache.keys().next().value;
    if (oldest !== undefined) tikzSvgCache.delete(oldest);
  }
  tikzSvgCache.set(hashKey, entry);
}

function getBuildCacheKey(code: string, meta: TikzFenceMeta): string {
  const prepared = prepareTikzInput(code, meta);
  return hashString(prepared.cacheSignature);
}

function getSyncCachedTikz(hashKey: string): CachedTikzRender | null {
  const local = tikzSvgCache.get(hashKey);
  if (local) return local;
  const memSvg = getMemoryCachedSvg(hashKey);
  if (memSvg) {
    const entry: CachedTikzRender = { svg: memSvg };
    setLocalTikzCache(hashKey, entry);
    return entry;
  }
  return null;
}

/**
 * Extract all fenced code block info strings & bodies in document order
 * following CommonMark rules (ignoring container blockquote/list prefixes).
 */
export function extractFencedCodeBlocks(markdown: string): FencedCodeBlockMeta[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: FencedCodeBlockMeta[] = [];

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let openHasQuote = false;
  let currentInfo = '';
  let currentLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    // Strip optional blockquote markers '>' before checking fence
    const strippedContainer = rawLine.replace(/^(?:[ \t]*>[ \t]?)+/, '');

    if (!inFence) {
      const match = strippedContainer.match(
        /^[ ]{0,3}(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/
      );
      if (match) {
        const marker = match[1];
        const info = match[2];
        // CommonMark: backtick fence info string cannot contain backtick chars
        if (marker[0] === '`' && info.includes('`')) {
          continue;
        }
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        openHasQuote = strippedContainer !== rawLine;
        // Preserve spaces inside metadata (only trim indentation before info)
        currentInfo = info.trimStart();
        currentLines = [];
      }
    } else {
      const closeRe = new RegExp(`^[ ]{0,12}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(strippedContainer)) {
        blocks.push({
          info: currentInfo,
          code: currentLines.join('\n'),
        });
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        openHasQuote = false;
        currentInfo = '';
        currentLines = [];
      } else {
        currentLines.push(openHasQuote ? strippedContainer : rawLine);
      }
    }
  }

  // Unclosed fence reaches EOF in CommonMark
  if (inFence) {
    blocks.push({
      info: currentInfo,
      code: currentLines.join('\n'),
    });
  }

  return blocks;
}

/**
 * Walk a `code-block-info` span to read its normalized info string AND exact <wbr> cursor offset.
 */
function readInfoAndWbrOffset(infoEl: Element): { info: string; wbrOffset: number } {
  let raw = '';
  let wbrOffset = -1;

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const val = normalizeInfoSpaces(node.nodeValue || '');
      raw += val;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.tagName === 'WBR') {
        wbrOffset = raw.length;
      } else {
        el.childNodes.forEach(walk);
      }
    }
  };

  infoEl.childNodes.forEach(walk);

  // Strip leading ZWSP(s) that Vditor places at the start of code-block-info
  let leadingZwsp = 0;
  while (leadingZwsp < raw.length && raw[leadingZwsp] === ZWSP) {
    leadingZwsp++;
  }
  const withoutLeading = raw.slice(leadingZwsp);
  // Also strip any stray interior ZWSP while adjusting wbrOffset
  let info = '';
  let adjustedWbr = wbrOffset >= 0 ? Math.max(0, wbrOffset - leadingZwsp) : -1;
  for (let i = 0; i < withoutLeading.length; i++) {
    const ch = withoutLeading[i];
    if (ch === ZWSP) {
      if (adjustedWbr > info.length) {
        adjustedWbr--;
      }
    } else {
      info += ch;
    }
  }

  return { info, wbrOffset: adjustedWbr };
}

function writeInfoWithOptionalWbr(
  doc: Document,
  infoEl: Element,
  info: string,
  wbrOffset: number,
  includeZwsp: boolean
) {
  while (infoEl.firstChild) {
    infoEl.removeChild(infoEl.firstChild);
  }
  if (includeZwsp) {
    infoEl.appendChild(doc.createTextNode(ZWSP));
  }
  if (wbrOffset >= 0 && wbrOffset <= info.length) {
    const before = info.slice(0, wbrOffset);
    const after = info.slice(wbrOffset);
    if (before) infoEl.appendChild(doc.createTextNode(before));
    infoEl.appendChild(doc.createElement('wbr'));
    if (after) infoEl.appendChild(doc.createTextNode(after));
  } else if (info) {
    infoEl.appendChild(doc.createTextNode(info));
  }
}

function syncIrCodeBlockClasses(blockEl: Element, fullInfo: string) {
  const { isTikz } = parseTikzFenceInfo(fullInfo);
  const firstToken = fullInfo.trim().split(/\s+/)[0] || '';
  const langClass = isTikz ? 'language-tikz' : firstToken ? `language-${firstToken}` : '';

  const preCode = blockEl.querySelector('.vditor-ir__marker--pre > code');
  if (preCode) {
    preCode.className = langClass;
  }

  const previewEl = blockEl.querySelector('.vditor-ir__preview');
  if (previewEl) {
    const previewCode = previewEl.querySelector('code');
    if (previewCode) {
      previewCode.className = langClass;
    }
    if (isTikz) {
      previewEl.setAttribute('data-tikz-info', fullInfo);
    } else {
      previewEl.removeAttribute('data-tikz-info');
    }
  }
}

function syncWysiwygCodeBlock(blockEl: Element, fullInfo: string) {
  const { isTikz } = parseTikzFenceInfo(fullInfo);
  const firstToken = fullInfo.trim().split(/\s+/)[0] || '';
  const langClass = isTikz ? 'language-tikz' : firstToken ? `language-${firstToken}` : '';

  if (fullInfo) {
    blockEl.setAttribute('data-code-info', fullInfo);
  } else {
    blockEl.removeAttribute('data-code-info');
  }

  const preCode = blockEl.querySelector('.vditor-wysiwyg__pre > code');
  if (preCode) {
    preCode.className = langClass;
  }

  const previewEl = blockEl.querySelector('.vditor-wysiwyg__preview');
  if (previewEl) {
    const previewCode = previewEl.querySelector('code');
    if (previewCode) {
      previewCode.className = langClass;
    }
    if (isTikz) {
      previewEl.setAttribute('data-tikz-info', fullInfo);
    } else {
      previewEl.removeAttribute('data-tikz-info');
    }
  }
}

function extractSvCaret(): string {
  const win = typeof window !== 'undefined' ? (window as unknown as { Lute?: { Caret?: string } }) : undefined;
  return win?.Lute?.Caret || '‸';
}

function restoreSvInfos(html: string, fencedBlocks: FencedCodeBlockMeta[]): string {
  if (typeof document === 'undefined' || fencedBlocks.length === 0) return html;
  const container = document.createElement('div');
  container.innerHTML = html;

  const openMarkers = Array.from(container.querySelectorAll('span[data-type="code-block-open-marker"]'));
  const fencedInfoEls: Element[] = [];
  for (const marker of openMarkers) {
    const next = marker.nextElementSibling;
    if (next && next.getAttribute('data-type') === 'code-block-info') {
      fencedInfoEls.push(next);
    }
  }

  const caret = extractSvCaret();
  const limit = Math.min(fencedInfoEls.length, fencedBlocks.length);
  for (let i = 0; i < limit; i++) {
    const infoEl = fencedInfoEls[i];
    const rawInfo = fencedBlocks[i].info;
    const caretIdx = rawInfo.indexOf(caret);
    if (caretIdx >= 0) {
      const cleanInfo = rawInfo.slice(0, caretIdx) + rawInfo.slice(caretIdx + caret.length);
      writeInfoWithOptionalWbr(document, infoEl, cleanInfo, caretIdx, false);
    } else {
      writeInfoWithOptionalWbr(document, infoEl, rawInfo, -1, false);
    }
  }

  return container.innerHTML;
}

/**
 * Patches a Lute instance so fenced code block info strings preserve spaces and metadata
 * (e.g. `tikz caption="图 1"`, `latex tikz caption="图 2"`) across IR, SV, WYSIWYG, and HTML export.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function patchLuteInstance(lute: any): void {
  if (!lute || lute.__vditorCodeMetaPatched || typeof document === 'undefined') {
    return;
  }
  lute.__vditorCodeMetaPatched = true;

  const hasAnyFence = (text: string): boolean => text.includes('```') || text.includes('~~~');
  const needsCodeInfoPatch = (blocks: FencedCodeBlockMeta[]): boolean =>
    blocks.some((b) => /[ \t\u00a0]/.test(b.info) || /tikz/i.test(b.info));

  // 1. Md2VditorIRDOM(md)
  if (typeof lute.Md2VditorIRDOM === 'function') {
    const origMd2VditorIRDOM = lute.Md2VditorIRDOM.bind(lute);
    lute.Md2VditorIRDOM = (md: string): string => {
      const result = origMd2VditorIRDOM(md);
      if (!hasAnyFence(md)) return result;
      const fenced = extractFencedCodeBlocks(md);
      if (fenced.length === 0 || !needsCodeInfoPatch(fenced)) return result;

      const container = document.createElement('div');
      container.innerHTML = result;
      const infoEls = Array.from(container.querySelectorAll('[data-type="code-block-info"]'));
      const count = Math.min(infoEls.length, fenced.length);

      for (let i = 0; i < count; i++) {
        const infoEl = infoEls[i];
        const fullInfo = normalizeInfoSpaces(fenced[i].info);
        writeInfoWithOptionalWbr(document, infoEl, fullInfo, -1, true);
        const blockEl = infoEl.closest('[data-type="code-block"]');
        if (blockEl) {
          syncIrCodeBlockClasses(blockEl, fullInfo);
        }
      }
      return container.innerHTML;
    };
  }

  // 2. SpinVditorIRDOM(html)
  if (typeof lute.SpinVditorIRDOM === 'function') {
    const origSpinVditorIRDOM = lute.SpinVditorIRDOM.bind(lute);
    lute.SpinVditorIRDOM = (html: string): string => {
      if (!html.includes('code-block-info') && !hasAnyFence(html)) {
        return origSpinVditorIRDOM(html);
      }

      const inContainer = document.createElement('div');
      inContainer.innerHTML = html;

      interface CapturedInfo {
        kind: 'existing' | 'from-p';
        info: string;
        wbrOffset: number;
        hadWbrInInfo: boolean;
        hadWbrInBlock: boolean;
      }

      const existingCaptured: CapturedInfo[] = [];
      const allCaptured: CapturedInfo[] = [];

      // Collect existing code blocks and candidate <p> blocks starting with ``` / ~~~ in document order
      const elements = Array.from(inContainer.querySelectorAll('[data-type="code-block-info"], p'));
      for (const el of elements) {
        if (el.getAttribute('data-type') === 'code-block-info') {
          const { info, wbrOffset } = readInfoAndWbrOffset(el);
          const blockEl = el.closest('[data-type="code-block"]');
          const entry: CapturedInfo = {
            kind: 'existing',
            info,
            wbrOffset,
            hadWbrInInfo: wbrOffset >= 0,
            hadWbrInBlock: blockEl ? blockEl.querySelector('wbr') !== null : false,
          };
          existingCaptured.push(entry);
          allCaptured.push(entry);
        } else if (el.tagName === 'P') {
          // Check if user typed or inserted ```info... inside a <p>
          const rawText = normalizeInfoSpaces((el.textContent || '').replace(/\u200b/g, ''));
          const pFences = extractFencedCodeBlocks(rawText);
          if (pFences.length > 0) {
            const hadWbr = el.querySelector('wbr') !== null;
            for (const pf of pFences) {
              allCaptured.push({
                kind: 'from-p',
                info: pf.info,
                wbrOffset: -1,
                hadWbrInInfo: false,
                hadWbrInBlock: hadWbr,
              });
            }
          }
        }
      }

      const result = origSpinVditorIRDOM(html);
      if (
        allCaptured.length === 0 ||
        !allCaptured.some((c) => /[ \t\u00a0]/.test(c.info) || /tikz/i.test(c.info))
      ) {
        return result;
      }

      const outContainer = document.createElement('div');
      outContainer.innerHTML = result;
      const outInfos = Array.from(outContainer.querySelectorAll('[data-type="code-block-info"]'));

      if (outInfos.length === 0) {
        return result;
      }

      let sourceList: CapturedInfo[] | null = null;
      if (outInfos.length === existingCaptured.length) {
        sourceList = existingCaptured;
      } else if (outInfos.length === allCaptured.length) {
        sourceList = allCaptured;
      }

      if (!sourceList) {
        return result;
      }

      for (let i = 0; i < outInfos.length; i++) {
        const infoEl = outInfos[i];
        const cap = sourceList[i];
        const blockEl = infoEl.closest('[data-type="code-block"]');

        // Restore full info text & exact <wbr> cursor if cursor was inside code-block-info
        if (cap.hadWbrInInfo) {
          // Remove any stray <wbr> in infoEl or elsewhere in block if Lute moved/kept one erroneously
          if (blockEl) {
            blockEl.querySelectorAll('wbr').forEach((w) => w.remove());
          }
          writeInfoWithOptionalWbr(document, infoEl, cap.info, cap.wbrOffset, true);
          if (blockEl) {
            blockEl.classList.add('vditor-ir__node--expand');
          }
        } else {
          // Keep <wbr> in code body where Lute placed it, just restore info text & ensure expand if needed
          const existingWbrInInfo = infoEl.querySelector('wbr');
          if (existingWbrInInfo) {
            // Preserve position before space if somehow Lute placed <wbr> in info
            const { wbrOffset } = readInfoAndWbrOffset(infoEl);
            writeInfoWithOptionalWbr(document, infoEl, cap.info, wbrOffset, true);
          } else {
            writeInfoWithOptionalWbr(document, infoEl, cap.info, -1, true);
          }
          if (blockEl && cap.kind === 'from-p' && cap.hadWbrInBlock) {
            blockEl.classList.add('vditor-ir__node--expand');
          }
        }

        if (blockEl) {
          syncIrCodeBlockClasses(blockEl, cap.info);
        }
      }

      return outContainer.innerHTML;
    };
  }

  // 3. VditorIRDOM2Md(html) - sanitize NBSP in code-block-info so spaces export cleanly
  if (typeof lute.VditorIRDOM2Md === 'function') {
    const origVditorIRDOM2Md = lute.VditorIRDOM2Md.bind(lute);
    lute.VditorIRDOM2Md = (html: string): string => {
      if (html.includes('code-block-info')) {
        const container = document.createElement('div');
        container.innerHTML = html;
        container.querySelectorAll('[data-type="code-block-info"]').forEach((infoEl) => {
          const { info } = readInfoAndWbrOffset(infoEl);
          writeInfoWithOptionalWbr(document, infoEl, info, -1, true);
        });
        return origVditorIRDOM2Md(container.innerHTML);
      }
      return origVditorIRDOM2Md(html);
    };
  }

  // 4. Md2VditorSVDOM(md) & SpinVditorSVDOM(md)
  if (typeof lute.Md2VditorSVDOM === 'function') {
    const origMd2VditorSVDOM = lute.Md2VditorSVDOM.bind(lute);
    lute.Md2VditorSVDOM = (md: string): string => {
      const result = origMd2VditorSVDOM(md);
      if (!hasAnyFence(md)) return result;
      const fenced = extractFencedCodeBlocks(md);
      if (fenced.length === 0 || !needsCodeInfoPatch(fenced)) return result;
      return restoreSvInfos(result, fenced);
    };
  }

  if (typeof lute.SpinVditorSVDOM === 'function') {
    const origSpinVditorSVDOM = lute.SpinVditorSVDOM.bind(lute);
    lute.SpinVditorSVDOM = (md: string): string => {
      const result = origSpinVditorSVDOM(md);
      if (!hasAnyFence(md)) return result;
      const fenced = extractFencedCodeBlocks(md);
      if (fenced.length === 0 || !needsCodeInfoPatch(fenced)) return result;
      return restoreSvInfos(result, fenced);
    };
  }

  // 5. Md2HTML(md) - attach full info metadata & normalize `latex tikz` -> `language-tikz`
  if (typeof lute.Md2HTML === 'function') {
    const origMd2HTML = lute.Md2HTML.bind(lute);
    lute.Md2HTML = (md: string): string => {
      const result = origMd2HTML(md);
      if (!hasAnyFence(md) || !/tikz/i.test(md)) return result;
      const fenced = extractFencedCodeBlocks(md);
      if (fenced.length === 0 || !fenced.some((b) => /tikz/i.test(b.info))) return result;

      const container = document.createElement('div');
      container.innerHTML = result;
      const codeEls = Array.from(container.querySelectorAll('pre > code'));

      let fIdx = 0;
      for (const codeEl of codeEls) {
        if (fIdx >= fenced.length) break;
        const codeText = (codeEl.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
        const hasLang = codeEl.className.includes('language-');

        // Skip indented code blocks (which have no class and don't match fenced code)
        if (
          !hasLang &&
          fenced[fIdx].code.replace(/\n$/, '') !== codeText &&
          fenced[fIdx].code.trim() !== codeText.trim()
        ) {
          continue;
        }

        const fullInfo = normalizeInfoSpaces(fenced[fIdx].info);
        fIdx++;

        const { isTikz } = parseTikzFenceInfo(fullInfo);
        if (isTikz) {
          codeEl.className = 'language-tikz';
          codeEl.setAttribute('data-tikz-info', fullInfo);
          codeEl.parentElement?.setAttribute('data-tikz-info', fullInfo);
        }
      }

      return container.innerHTML;
    };
  }

  // 6. WYSIWYG mode: Md2VditorDOM, SpinVditorDOM, VditorDOM2Md
  if (typeof lute.Md2VditorDOM === 'function') {
    const origMd2VditorDOM = lute.Md2VditorDOM.bind(lute);
    lute.Md2VditorDOM = (md: string): string => {
      const result = origMd2VditorDOM(md);
      if (!hasAnyFence(md)) return result;
      const fenced = extractFencedCodeBlocks(md);
      if (fenced.length === 0 || !needsCodeInfoPatch(fenced)) return result;

      const container = document.createElement('div');
      container.innerHTML = result;
      const blocks = Array.from(container.querySelectorAll('[data-type="code-block"]'));

      let fIdx = 0;
      for (const block of blocks) {
        if (fIdx >= fenced.length) break;
        const codeEl = block.querySelector('.vditor-wysiwyg__pre > code');
        const codeText = (codeEl?.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
        const hasLang = codeEl?.className.includes('language-') || false;
        if (!hasLang && fenced[fIdx].code.replace(/\n$/, '') !== codeText) {
          continue;
        }
        const fullInfo = normalizeInfoSpaces(fenced[fIdx].info);
        fIdx++;
        syncWysiwygCodeBlock(block, fullInfo);
      }

      return container.innerHTML;
    };
  }

  if (typeof lute.SpinVditorDOM === 'function') {
    const origSpinVditorDOM = lute.SpinVditorDOM.bind(lute);
    lute.SpinVditorDOM = (html: string): string => {
      if (!html.includes('data-code-info')) return origSpinVditorDOM(html);
      const inContainer = document.createElement('div');
      inContainer.innerHTML = html;
      const savedInfos = Array.from(inContainer.querySelectorAll('[data-type="code-block"]')).map(
        (b) => b.getAttribute('data-code-info') || ''
      );

      const result = origSpinVditorDOM(html);
      if (savedInfos.every((s) => !s)) return result;

      const outContainer = document.createElement('div');
      outContainer.innerHTML = result;
      const outBlocks = Array.from(outContainer.querySelectorAll('[data-type="code-block"]'));
      if (outBlocks.length === savedInfos.length) {
        for (let i = 0; i < outBlocks.length; i++) {
          if (savedInfos[i]) {
            syncWysiwygCodeBlock(outBlocks[i], savedInfos[i]);
          }
        }
        return outContainer.innerHTML;
      }
      return result;
    };
  }

  if (typeof lute.VditorDOM2Md === 'function') {
    const origVditorDOM2Md = lute.VditorDOM2Md.bind(lute);
    lute.VditorDOM2Md = (html: string): string => {
      if (!html.includes('data-code-info')) return origVditorDOM2Md(html);
      const container = document.createElement('div');
      container.innerHTML = html;
      const blocks = Array.from(container.querySelectorAll('[data-type="code-block"]'));
      const savedInfos = blocks.map((b) => b.getAttribute('data-code-info') || '');
      let md: string = origVditorDOM2Md(html);
      if (savedInfos.some(Boolean)) {
        const lines = md.split('\n');
        let blockIdx = 0;
        let inFence = false;
        let fenceChar = '';
        let fenceLen = 0;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const match = /^([ ]{0,3}(`{3,}|~{3,}))(.*)$/.exec(line);
          if (!match) continue;
          const prefix = match[1];
          const marker = match[2];
          const rest = match[3];
          if (!inFence) {
            inFence = true;
            fenceChar = marker[0];
            fenceLen = marker.length;
            const saved = savedInfos[blockIdx++];
            if (saved) {
              lines[i] = `${prefix}${saved}`;
            }
          } else if (
            marker[0] === fenceChar &&
            marker.length >= fenceLen &&
            rest.trim() === ''
          ) {
            inFence = false;
            fenceChar = '';
            fenceLen = 0;
          }
        }
        md = lines.join('\n');
      }
      return md;
    };
  }
}

/**
 * Installs a hook on window.Lute.New BEFORE Vditor constructs its Lute instance,
 * so initial Markdown parsing in initUI() already runs through patched Lute.
 */
export function installGlobalLutePatchHook(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    Lute?: { New?: (...args: unknown[]) => unknown; __newPatched?: boolean };
    __vditorLuteHookInstalled?: boolean;
  };

  const wrapLuteObj = (luteNamespace: { New?: (...args: unknown[]) => unknown; __newPatched?: boolean }) => {
    if (!luteNamespace || luteNamespace.__newPatched || typeof luteNamespace.New !== 'function') return;
    luteNamespace.__newPatched = true;
    const origNew = luteNamespace.New;
    luteNamespace.New = function (...args: unknown[]) {
      const instance = origNew.apply(this, args);
      patchLuteInstance(instance);
      return instance;
    };
  };

  if (win.Lute) {
    wrapLuteObj(win.Lute);
    return;
  }

  if (win.__vditorLuteHookInstalled) return;
  win.__vditorLuteHookInstalled = true;

  let currentLute: { New?: (...args: unknown[]) => unknown; __newPatched?: boolean } | undefined;
  Object.defineProperty(window, 'Lute', {
    configurable: true,
    enumerable: true,
    get() {
      return currentLute;
    },
    set(val) {
      currentLute = val;
      if (val) {
        wrapLuteObj(val);
      }
    },
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractCleanCodeFromElement(codeEl: Element): string {
  const clone = codeEl.cloneNode(true) as Element;
  clone.querySelectorAll('.vditor-linenumber__rows').forEach((n) => n.remove());
  return normalizeInfoSpaces((clone.textContent || '').replace(/\u200b/g, '')).trim();
}

function resolveTikzInfoForPreview(previewEl: HTMLElement): string {
  const fromAttr = previewEl.getAttribute('data-tikz-info');
  if (fromAttr) return fromAttr;

  const codeChild = previewEl.querySelector('code');
  const fromCodeAttr = codeChild?.getAttribute('data-tikz-info');
  if (fromCodeAttr) return fromCodeAttr;

  const blockEl = previewEl.closest('[data-type="code-block"]');
  const infoSpan = blockEl?.querySelector('[data-type="code-block-info"]');
  if (infoSpan) {
    const { info } = readInfoAndWbrOffset(infoSpan);
    if (info) return info;
  }
  const blockSaved = blockEl?.getAttribute('data-code-info');
  if (blockSaved) return blockSaved;

  return 'tikz';
}

const tikzPaperLightSet = new Set<string>();

function buildTikzFigureElement(
  svg: string,
  meta: TikzFenceMeta,
  cacheKey: string,
  code: string,
  onRecompile: () => void
): HTMLElement {
  const figure = document.createElement('div');
  const isPaperLight = tikzPaperLightSet.has(cacheKey);
  figure.className = isPaperLight ? 'tikz-ir-figure is-paper-light' : 'tikz-ir-figure';
  figure.setAttribute('contenteditable', 'false');

  // Subtle top-right quick actions visible on hover (stopPropagation so clicking SVG itself expands code like normal IR)
  const actions = document.createElement('div');
  actions.className = 'tikz-ir-actions';

  const paperBtn = document.createElement('button');
  paperBtn.type = 'button';
  paperBtn.className = 'tikz-ir-btn tikz-dark-only';
  paperBtn.title = isPaperLight ? '恢复暗色反相画布' : '切换白纸原始配色';
  paperBtn.textContent = isPaperLight ? '暗底' : '白底';
  paperBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  paperBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const nextLight = !figure.classList.contains('is-paper-light');
    figure.classList.toggle('is-paper-light', nextLight);
    if (nextLight) {
      tikzPaperLightSet.add(cacheKey);
    } else {
      tikzPaperLightSet.delete(cacheKey);
    }
    paperBtn.textContent = nextLight ? '暗底' : '白底';
    paperBtn.title = nextLight ? '恢复暗色反相画布' : '切换白纸原始配色';
  });

  const recompileBtn = document.createElement('button');
  recompileBtn.type = 'button';
  recompileBtn.className = 'tikz-ir-btn';
  recompileBtn.title = '重新编译 TikZ';
  recompileBtn.textContent = '重绘';
  recompileBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  recompileBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    tikzSvgCache.delete(cacheKey);
    void deleteCachedSvg(cacheKey).finally(() => {
      onRecompile();
    });
  });

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'tikz-ir-btn';
  copyBtn.title = '复制便携式 SVG';
  copyBtn.textContent = '复制 SVG';
  copyBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  copyBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cached = tikzSvgCache.get(cacheKey);
    const portable = cached?.portableSvg || (await exportPortableSvg(svg));
    if (cached) cached.portableSvg = portable;
    await navigator.clipboard.writeText(portable);
    copyBtn.textContent = '已复制';
    setTimeout(() => {
      copyBtn.textContent = '复制 SVG';
    }, 1500);
  });

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.className = 'tikz-ir-btn';
  dlBtn.title = '下载 SVG';
  dlBtn.textContent = '下载';
  dlBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  dlBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cached = tikzSvgCache.get(cacheKey);
    const portable = cached?.portableSvg || (await exportPortableSvg(svg));
    if (cached) cached.portableSvg = portable;
    const blob = new Blob([portable], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(meta.caption || 'tikz-diagram').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  });

  actions.appendChild(paperBtn);
  actions.appendChild(recompileBtn);
  actions.appendChild(copyBtn);
  actions.appendChild(dlBtn);

  const stage = document.createElement('div');
  stage.className = 'tikz-ir-stage';
  stage.innerHTML = svg;

  figure.appendChild(actions);
  figure.appendChild(stage);

  if (meta.caption) {
    const captionEl = document.createElement('div');
    captionEl.className = 'tikz-ir-caption';
    captionEl.textContent = meta.caption;
    figure.appendChild(captionEl);
  }

  if (!tikzSvgCache.has(cacheKey)) {
    setLocalTikzCache(cacheKey, { svg });
  }
  void code;

  return figure;
}

function renderSinglePreviewPanel(previewPanel: HTMLElement): void {
  const codeEl = previewPanel.querySelector('code');
  const code = codeEl ? extractCleanCodeFromElement(codeEl) : extractCleanCodeFromElement(previewPanel);
  const rawInfo = resolveTikzInfoForPreview(previewPanel);
  const { meta } = parseTikzFenceInfo(rawInfo);
  const renderSig = `${rawInfo}\n__TIKZ_CODE__\n${code}`;

  previewPanel.setAttribute('data-tikz-info', rawInfo);
  previewPanel.setAttribute('data-tikz-rendered-sig', renderSig);

  if (!code) {
    previewPanel.innerHTML =
      '<div class="tikz-ir-empty" contenteditable="false">空白 TikZ 代码块（点击输入 \\begin{tikzpicture}...）</div>';
    return;
  }

  initTikzEngine();
  const cacheKey = getBuildCacheKey(code, meta);

  const startCompile = () => {
    const prevTimer = pendingDebounceTimers.get(previewPanel);
    if (prevTimer) {
      window.clearTimeout(prevTimer);
      pendingDebounceTimers.delete(previewPanel);
    }
    const prevHandle = pendingTaskHandles.get(previewPanel);
    if (prevHandle) {
      prevHandle.cancel();
      pendingTaskHandles.delete(previewPanel);
    }

    const nextToken = (panelRenderTokens.get(previewPanel) || 0) + 1;
    panelRenderTokens.set(previewPanel, nextToken);

    const cached = getSyncCachedTikz(cacheKey);
    if (cached) {
      previewPanel.innerHTML = '';
      previewPanel.appendChild(
        buildTikzFigureElement(cached.svg, meta, cacheKey, code, startCompile)
      );
      return;
    }

    const isActivelyEditing =
      previewPanel.closest('.vditor-ir__node--expand') !== null ||
      previewPanel.closest('.vditor-wysiwyg__block')?.querySelector('.vditor-wysiwyg__pre')?.getAttribute('style')?.includes('display: block') === true;

    const existingFig = previewPanel.querySelector('.tikz-ir-figure') as HTMLElement | null;
    if (existingFig) {
      existingFig.style.opacity = '0.65';
    }

    let graceTimer: number | null = null;
    if (!existingFig) {
      graceTimer = window.setTimeout(() => {
        if (panelRenderTokens.get(previewPanel) !== nextToken || !previewPanel.isConnected) return;
        previewPanel.innerHTML = `
          <div class="tikz-ir-loading" contenteditable="false">
            <span class="tikz-ir-spinner"></span>
            <span>TikZJax WASM 正在渲染矢量图...</span>
          </div>
        `;
      }, 65);
    }

    const executeTask = () => {
      if (panelRenderTokens.get(previewPanel) !== nextToken || !previewPanel.isConnected) return;
      if (!previewPanel.querySelector('.tikz-ir-loading')) {
        previewPanel.innerHTML = `
          <div class="tikz-ir-loading" contenteditable="false">
            <span class="tikz-ir-spinner"></span>
            <span>TikZJax WASM 正在渲染矢量图...</span>
          </div>
        `;
      }
      const handle = enqueueTikzTask({
        code,
        meta,
        priority: 'high',
      });
      pendingTaskHandles.set(previewPanel, handle);

      handle.promise
        .then((svg: string) => {
          pendingTaskHandles.delete(previewPanel);
          setLocalTikzCache(cacheKey, { svg });
          if (panelRenderTokens.get(previewPanel) !== nextToken || !previewPanel.isConnected) return;
          previewPanel.innerHTML = '';
          previewPanel.appendChild(
            buildTikzFigureElement(svg, meta, cacheKey, code, startCompile)
          );
        })
        .catch((err: unknown) => {
          pendingTaskHandles.delete(previewPanel);
          if (err === 'Cancelled' || panelRenderTokens.get(previewPanel) !== nextToken || !previewPanel.isConnected) return;
          const message =
            typeof err === 'string'
              ? err
              : err instanceof Error
              ? err.message
              : String(err || 'TikZ 编译失败');
          previewPanel.innerHTML = `
            <div class="tikz-ir-error" contenteditable="false">
              <div class="tikz-ir-error-title">TikZ 语法 / 编译错误</div>
              <pre class="tikz-ir-error-body">${escapeHtml(message)}</pre>
            </div>
          `;
        });
    };

    void getCachedSvg(cacheKey).then((idbSvg) => {
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (panelRenderTokens.get(previewPanel) !== nextToken || !previewPanel.isConnected) return;
      if (idbSvg) {
        setLocalTikzCache(cacheKey, { svg: idbSvg });
        previewPanel.innerHTML = '';
        previewPanel.appendChild(
          buildTikzFigureElement(idbSvg, meta, cacheKey, code, startCompile)
        );
        return;
      }
      if (isActivelyEditing) {
        const timer = window.setTimeout(executeTask, 480);
        pendingDebounceTimers.set(previewPanel, timer);
      } else {
        executeTask();
      }
    });
  };

  startCompile();
}

/**
 * Custom Vditor renderer for `language: 'tikz'`.
 * Handles both IR/WYSIWYG single-panel calls AND Split-View root container calls.
 */
export function renderTikzCustom(element: HTMLElement): void {
  if (!element) return;

  // IR or WYSIWYG mode passes the single <pre class="vditor-ir__preview"> / <pre class="vditor-wysiwyg__preview">
  if (
    element.classList.contains('vditor-ir__preview') ||
    element.classList.contains('vditor-wysiwyg__preview')
  ) {
    renderSinglePreviewPanel(element);
    return;
  }

  // Split-View (`sv`) passes the root `.vditor-preview` element after highlightRender & codeRender
  let slotMap = svSlotStates.get(element);
  if (!slotMap) {
    slotMap = new Map<number, SvTikzSlotState>();
    svSlotStates.set(element, slotMap);
  }

  const tikzCodes = element.querySelectorAll('pre > code.language-tikz');
  tikzCodes.forEach((codeEl, slotIdx) => {
    const preEl = codeEl.parentElement as HTMLElement | null;
    if (!preEl || preEl.dataset['tikzSvMounted'] === 'true') return;
    preEl.dataset['tikzSvMounted'] = 'true';

    // Remove Vditor copy toolbar added by codeRender in SV mode
    preEl.querySelectorAll('.vditor-copy').forEach((c) => c.remove());

    const rawCode = extractCleanCodeFromElement(codeEl);
    const rawInfo =
      codeEl.getAttribute('data-tikz-info') ||
      preEl.getAttribute('data-tikz-info') ||
      'tikz';
    const { meta } = parseTikzFenceInfo(rawInfo);

    if (!rawCode) return;
    initTikzEngine();

    const mount = document.createElement('div');
    mount.className = 'tikz-sv-preview my-4';
    preEl.insertAdjacentElement('afterend', mount);
    preEl.style.display = 'none';

    let slotState = slotMap!.get(slotIdx);
    if (!slotState) {
      slotState = { token: 0 };
      slotMap!.set(slotIdx, slotState);
    }

    const cacheKey = getBuildCacheKey(rawCode, meta);
    const renderSv = () => {
      if (slotState!.timer) {
        window.clearTimeout(slotState!.timer);
        slotState!.timer = undefined;
      }
      if (slotState!.graceTimer) {
        window.clearTimeout(slotState!.graceTimer);
        slotState!.graceTimer = undefined;
      }
      if (slotState!.handle) {
        slotState!.handle.cancel();
        slotState!.handle = undefined;
      }
      const nextToken = ++slotState!.token;

      const cached = getSyncCachedTikz(cacheKey);
      if (cached) {
        slotState!.lastSvg = cached.svg;
        mount.innerHTML = '';
        mount.appendChild(
          buildTikzFigureElement(cached.svg, meta, cacheKey, rawCode, renderSv)
        );
        return;
      }

      // Preserve last compiled SVG dimly while waiting / editing to prevent jarring spinner flashes
      if (slotState!.lastSvg) {
        mount.innerHTML = '';
        const staleFig = buildTikzFigureElement(
          slotState!.lastSvg,
          meta,
          cacheKey,
          rawCode,
          renderSv
        );
        staleFig.style.opacity = '0.68';
        mount.appendChild(staleFig);
      } else {
        slotState!.graceTimer = window.setTimeout(() => {
          slotState!.graceTimer = undefined;
          if (slotState!.token !== nextToken || !mount.isConnected) return;
          mount.innerHTML = `
            <div class="tikz-ir-loading">
              <span class="tikz-ir-spinner"></span>
              <span>TikZJax WASM 正在渲染矢量图...</span>
            </div>
          `;
        }, 65);
      }

      const executeSvTask = () => {
        if (slotState!.token !== nextToken || !mount.isConnected) return;
        if (!slotState!.lastSvg && !mount.querySelector('.tikz-ir-loading')) {
          mount.innerHTML = `
            <div class="tikz-ir-loading">
              <span class="tikz-ir-spinner"></span>
              <span>TikZJax WASM 正在渲染矢量图...</span>
            </div>
          `;
        }
        const handle = enqueueTikzTask({ code: rawCode, meta, priority: 'high' });
        slotState!.handle = handle;

        handle.promise
          .then((svg: string) => {
            if (slotState!.handle === handle) slotState!.handle = undefined;
            setLocalTikzCache(cacheKey, { svg });
            if (slotState!.token !== nextToken || !mount.isConnected) return;
            slotState!.lastSvg = svg;
            preEl.style.display = 'none';
            mount.innerHTML = '';
            mount.appendChild(
              buildTikzFigureElement(svg, meta, cacheKey, rawCode, renderSv)
            );
          })
          .catch((err: unknown) => {
            if (slotState!.handle === handle) slotState!.handle = undefined;
            if (err === 'Cancelled' || slotState!.token !== nextToken || !mount.isConnected) return;
            preEl.style.display = '';
            const msg =
              typeof err === 'string'
                ? err
                : err instanceof Error
                ? err.message
                : String(err || 'TikZ 编译失败');
            mount.innerHTML = `
              <div class="tikz-ir-error">
                <div class="tikz-ir-error-title">TikZ 语法 / 编译错误</div>
                <pre class="tikz-ir-error-body">${escapeHtml(msg)}</pre>
              </div>
            `;
          });
      };

      const isEditingInSv = Boolean(document.activeElement?.closest('.vditor-sv'));
      void getCachedSvg(cacheKey).then((idbSvg) => {
        if (slotState!.graceTimer) {
          window.clearTimeout(slotState!.graceTimer);
          slotState!.graceTimer = undefined;
        }
        if (slotState!.token !== nextToken || !mount.isConnected) return;
        if (idbSvg) {
          setLocalTikzCache(cacheKey, { svg: idbSvg });
          slotState!.lastSvg = idbSvg;
          preEl.style.display = 'none';
          mount.innerHTML = '';
          mount.appendChild(
            buildTikzFigureElement(idbSvg, meta, cacheKey, rawCode, renderSv)
          );
          return;
        }
        if (isEditingInSv && slotState!.lastSvg) {
          slotState!.timer = window.setTimeout(executeSvTask, 480);
        } else if (isEditingInSv) {
          slotState!.timer = window.setTimeout(executeSvTask, 280);
        } else {
          executeSvTask();
        }
      });
    };

    renderSv();
  });
}

/**
 * Replaces `<pre><code class="language-tikz">...</code></pre>` in exported/printed HTML
 * with inline SVG figures when present in cache or currently rendered in the editor.
 */
export function enrichHtmlWithCachedTikz(html: string, editorRoot?: HTMLElement | null): string {
  if (typeof document === 'undefined' || !html) return html;
  const container = document.createElement('div');
  container.innerHTML = html;

  const liveStageSvgs = editorRoot
    ? Array.from(editorRoot.querySelectorAll('.tikz-ir-figure')).map((fig) => ({
        svg: fig.querySelector('.tikz-ir-stage')?.innerHTML || '',
        caption: fig.querySelector('.tikz-ir-caption')?.textContent || '',
      }))
    : [];

  const tikzCodes = Array.from(container.querySelectorAll('pre > code.language-tikz'));
  tikzCodes.forEach((codeEl, idx) => {
    const preEl = codeEl.parentElement;
    if (!preEl) return;

    const rawCode = extractCleanCodeFromElement(codeEl);
    const rawInfo =
      codeEl.getAttribute('data-tikz-info') ||
      preEl.getAttribute('data-tikz-info') ||
      'tikz';
    const { meta } = parseTikzFenceInfo(rawInfo);
    const cacheKey = getBuildCacheKey(rawCode, meta);
    const cached = getSyncCachedTikz(cacheKey);
    const svg = cached?.portableSvg || cached?.svg || liveStageSvgs[idx]?.svg || '';
    const caption = meta.caption || liveStageSvgs[idx]?.caption || '';

    if (!svg) return;

    const figure = document.createElement('figure');
    figure.style.cssText =
      'margin: 16px 0; padding: 16px; border: 1px solid #e2e8f0; border-radius: 10px; background: #ffffff; text-align: center;';
    figure.innerHTML = svg;
    if (caption) {
      const cap = document.createElement('figcaption');
      cap.style.cssText = 'margin-top: 8px; font-size: 13px; color: #475569;';
      cap.textContent = caption;
      figure.appendChild(cap);
    }
    preEl.replaceWith(figure);
  });

  return container.innerHTML;
}

const TIKZ_RENDERED_SELECTOR = '.tikz-ir-figure, .tikz-ir-loading, .tikz-ir-error, .tikz-ir-empty';

function reconcileIrCodeBlockPreview(blockEl: Element): void {
  const infoEl = blockEl.querySelector('[data-type="code-block-info"]');
  const preCode = blockEl.querySelector('.vditor-ir__marker--pre > code');
  const previewEl = blockEl.querySelector('.vditor-ir__preview') as HTMLElement | null;
  if (!infoEl || !previewEl) return;

  const { info } = readInfoAndWbrOffset(infoEl);
  const fullInfo = normalizeInfoSpaces(info);
  syncIrCodeBlockClasses(blockEl, fullInfo);

  const sourceCode = preCode ? extractCleanCodeFromElement(preCode) : '';
  const { isTikz } = parseTikzFenceInfo(fullInfo);
  const firstToken = fullInfo.trim().split(/\s+/)[0] || '';
  const langClass = isTikz ? 'language-tikz' : firstToken ? `language-${firstToken}` : '';

  if (isTikz) {
    const sig = `${fullInfo}\n__TIKZ_CODE__\n${sourceCode}`;
    const alreadyRendered =
      previewEl.getAttribute('data-tikz-rendered-sig') === sig &&
      previewEl.querySelector(TIKZ_RENDERED_SELECTOR) !== null;
    if (!alreadyRendered) {
      previewEl.innerHTML = `<code class="language-tikz">${escapeHtml(sourceCode)}</code>`;
      previewEl.setAttribute('data-tikz-info', fullInfo);
      previewEl.setAttribute('data-tikz-rendered-sig', sig);
      previewEl.setAttribute('data-render', '1');
      renderTikzCustom(previewEl);
    }
  } else if (
    previewEl.hasAttribute('data-tikz-rendered-sig') ||
    previewEl.querySelector(TIKZ_RENDERED_SELECTOR) !== null
  ) {
    previewEl.removeAttribute('data-tikz-rendered-sig');
    previewEl.removeAttribute('data-tikz-info');
    previewEl.innerHTML = `<code class="${escapeHtml(langClass)}">${escapeHtml(sourceCode)}</code>`;
    previewEl.setAttribute('data-render', '2');
  }
}

function reconcileWysiwygCodeBlockPreview(blockEl: Element, overrideInfo?: string): void {
  const preCode = blockEl.querySelector('.vditor-wysiwyg__pre > code');
  const previewEl = blockEl.querySelector('.vditor-wysiwyg__preview') as HTMLElement | null;
  if (!preCode || !previewEl) return;

  const rawInfo =
    overrideInfo !== undefined
      ? normalizeInfoSpaces(overrideInfo)
      : blockEl.getAttribute('data-code-info') ||
        (preCode.className.startsWith('language-')
          ? preCode.className.slice('language-'.length)
          : '');
  syncWysiwygCodeBlock(blockEl, rawInfo);

  const sourceCode = extractCleanCodeFromElement(preCode);
  const { isTikz } = parseTikzFenceInfo(rawInfo);
  const firstToken = rawInfo.trim().split(/\s+/)[0] || '';
  const langClass = isTikz ? 'language-tikz' : firstToken ? `language-${firstToken}` : '';

  if (isTikz) {
    const sig = `${rawInfo}\n__TIKZ_CODE__\n${sourceCode}`;
    const alreadyRendered =
      previewEl.getAttribute('data-tikz-rendered-sig') === sig &&
      previewEl.querySelector(TIKZ_RENDERED_SELECTOR) !== null;
    if (!alreadyRendered) {
      previewEl.innerHTML = `<code class="language-tikz">${escapeHtml(sourceCode)}</code>`;
      previewEl.setAttribute('data-tikz-info', rawInfo);
      previewEl.setAttribute('data-tikz-rendered-sig', sig);
      previewEl.setAttribute('data-render', '1');
      renderTikzCustom(previewEl);
    }
  } else if (
    previewEl.hasAttribute('data-tikz-rendered-sig') ||
    previewEl.querySelector(TIKZ_RENDERED_SELECTOR) !== null
  ) {
    previewEl.removeAttribute('data-tikz-rendered-sig');
    previewEl.removeAttribute('data-tikz-info');
    previewEl.innerHTML = `<code class="${escapeHtml(langClass)}">${escapeHtml(sourceCode)}</code>`;
    previewEl.setAttribute('data-render', '2');
  }
}

function getActiveWysiwygCodeBlock(wyElement: HTMLElement | undefined): Element | null {
  if (!wyElement) return null;
  const blocks = Array.from(wyElement.querySelectorAll('.vditor-wysiwyg__block[data-type="code-block"]'));
  for (const block of blocks) {
    const pre = block.querySelector('.vditor-wysiwyg__pre') as HTMLElement | null;
    if (pre && pre.style.display !== 'none') {
      return block;
    }
  }
  const sel = window.getSelection();
  let node: Node | null = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : null;
  if (node && node.nodeType === Node.TEXT_NODE) {
    node = node.parentElement;
  }
  return (node as Element | null)?.closest?.('.vditor-wysiwyg__block[data-type="code-block"]') || null;
}

/**
 * Prevents Vditor's code language autocomplete (Hint) from wiping out metadata after spaces
 * inside `code-block-info`, adds `tikz` to language autocomplete, and reconciles TikZ rendering
 * whenever code block type or metadata changes in IR or WYSIWYG mode.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function patchVditorHintAndBehavior(vditorInstance: any): void {
  const internal = vditorInstance?.vditor;
  if (!internal || internal.__codeMetaBehaviorPatched) return;
  internal.__codeMetaBehaviorPatched = true;

  if (internal.lute) {
    patchLuteInstance(internal.lute);
  }

  // 1. Include `tikz` in code language hint suggestions for prefixes like `t`, `ti`, `tik`
  if (internal.hint && typeof internal.hint.genHTML === 'function') {
    const origGenHTML = internal.hint.genHTML.bind(internal.hint);
    internal.hint.genHTML = (
      dataList: Array<{ html: string; value: string }>,
      key: string,
      vditor: unknown
    ) => {
      try {
        const lowerKey = (key || '').toLowerCase();
        const isStrictTikzPrefix =
          lowerKey.length > 0 && lowerKey !== 'tikz' && 'tikz'.startsWith(lowerKey);
        if (isStrictTikzPrefix) {
          const sel = window.getSelection();
          let node: Node | null = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : null;
          if (node && node.nodeType === Node.TEXT_NODE) {
            node = node.parentElement;
          }
          const inIrInfo =
            internal.currentMode === 'ir' &&
            Boolean((node as Element | null)?.closest?.('[data-type="code-block-info"]'));
          const activeEl = document.activeElement as HTMLElement | null;
          const inWyInput =
            internal.currentMode === 'wysiwyg' &&
            Boolean(activeEl?.classList?.contains('vditor-input')) &&
            Boolean(activeEl?.closest?.('.vditor-wysiwyg__popover'));

          if ((inIrInfo || inWyInput) && !dataList.some((d) => d.value === 'tikz')) {
            dataList = [{ html: 'tikz', value: 'tikz' }, ...dataList];
          }
        }
      } catch {
        // ignore hint augmentation error
      }
      origGenHTML(dataList, key, vditor);
    };
  }

  // 2. Protect metadata & clean preview DOM when hint.fillEmoji inserts a selected language
  if (internal.hint && typeof internal.hint.fillEmoji === 'function') {
    const origFillEmoji = internal.hint.fillEmoji.bind(internal.hint);
    internal.hint.fillEmoji = (element: HTMLElement, vditor: unknown) => {
      try {
        const sel = window.getSelection();
        const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
        let node: Node | null = range?.startContainer || null;
        if (node && node.nodeType === Node.TEXT_NODE) {
          node = node.parentElement;
        }
        const infoEl = (node as Element | null)?.closest?.('[data-type="code-block-info"]');
        if (infoEl && internal.currentMode === 'ir') {
          const blockEl = infoEl.closest('[data-type="code-block"]');
          const { info } = readInfoAndWbrOffset(infoEl);
          const spaceIdx = info.search(/\s/);
          const trailingMeta = spaceIdx >= 0 ? info.slice(spaceIdx) : '';

          // Reset previewEl to bare <code> before origFillEmoji so Vditor's I() reads `firstElementChild.className` cleanly
          const preCode = blockEl?.querySelector('.vditor-ir__marker--pre > code');
          const previewEl = blockEl?.querySelector('.vditor-ir__preview') as HTMLElement | null;
          if (previewEl) {
            const sourceCode = preCode ? extractCleanCodeFromElement(preCode) : '';
            previewEl.removeAttribute('data-tikz-rendered-sig');
            previewEl.removeAttribute('data-tikz-info');
            previewEl.innerHTML = `<code>${escapeHtml(sourceCode)}</code>`;
          }

          origFillEmoji(element, vditor);

          if (trailingMeta) {
            const restored = (infoEl.textContent?.replace(/\u200b/g, '') || '').trimEnd() + trailingMeta;
            writeInfoWithOptionalWbr(document, infoEl, restored, restored.length, true);
          }
          if (blockEl) {
            reconcileIrCodeBlockPreview(blockEl);
          }
          return;
        }

        if (internal.currentMode === 'wysiwyg') {
          const activeEl = document.activeElement as HTMLInputElement | null;
          const wyInput =
            activeEl?.classList?.contains('vditor-input') &&
            activeEl.closest('.vditor-wysiwyg__popover')
              ? activeEl
              : (internal.wysiwyg?.popover?.querySelector('input.vditor-input') as HTMLInputElement | null);
          if (wyInput) {
            const spaceIdx = wyInput.value.search(/\s/);
            const trailingMeta = spaceIdx >= 0 ? wyInput.value.slice(spaceIdx) : '';
            const activeBlock = getActiveWysiwygCodeBlock(internal.wysiwyg?.element);
            origFillEmoji(element, vditor);
            if (trailingMeta) {
              wyInput.value = wyInput.value.trimEnd() + trailingMeta;
            }
            if (activeBlock) {
              queueMicrotask(() => reconcileWysiwygCodeBlockPreview(activeBlock, wyInput.value.trim()));
            }
            return;
          }
        }
      } catch {
        // fall through to original fillEmoji
      }
      origFillEmoji(element, vditor);
    };
  }

  // 3. IR mode: hide hint on Space in code-block-info & reconcile TikZ blocks after edits/pastes/IME
  if (internal.ir?.element) {
    let irReconcileTimer: number | null = null;
    const getActiveIrCodeBlock = (): Element | null => {
      const sel = window.getSelection();
      const rawNode = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : null;
      const el = rawNode?.nodeType === Node.TEXT_NODE ? rawNode.parentElement : (rawNode as Element | null);
      return el?.closest?.('[data-type="code-block"]') || null;
    };
    const scheduleIrReconcile = (delayMs = 0, fullScan = false) => {
      const run = () => {
        if (!internal.ir?.element?.isConnected) return;
        if (!fullScan) {
          const activeBlock = getActiveIrCodeBlock();
          if (activeBlock) {
            reconcileIrCodeBlockPreview(activeBlock);
            return;
          }
          // Fast skip when typing regular prose and no TikZ preview exists yet
          if (
            !internal.ir.element.querySelector(
              '[data-tikz-rendered-sig], code.language-tikz, [data-tikz-info]'
            )
          ) {
            return;
          }
        }
        internal.ir.element.querySelectorAll('[data-type="code-block"]').forEach((blockEl: Element) => {
          reconcileIrCodeBlockPreview(blockEl);
        });
      };
      if (irReconcileTimer !== null) {
        window.clearTimeout(irReconcileTimer);
        irReconcileTimer = null;
      }
      if (delayMs > 0) {
        irReconcileTimer = window.setTimeout(() => {
          irReconcileTimer = null;
          run();
        }, delayMs);
      } else {
        queueMicrotask(run);
      }
    };

    internal.ir.element.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (e.key !== ' ' || !internal.hint?.element) return;
        const sel = window.getSelection();
        const node = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : null;
        const el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element | null);
        if (el?.closest?.('[data-type="code-block-info"]')) {
          internal.hint.element.style.display = 'none';
        }
      },
      true
    );

    internal.ir.element.addEventListener('input', () => scheduleIrReconcile(0, false));
    internal.ir.element.addEventListener('compositionend', () => scheduleIrReconcile(20, false));
    internal.ir.element.addEventListener('paste', () => scheduleIrReconcile(30, true));
    internal.ir.element.addEventListener('focusout', () => scheduleIrReconcile(20, true));
  }

  // 4. WYSIWYG mode: keep popover language input & TikZ preview synced (including spaces/metadata)
  if (internal.wysiwyg?.popover) {
    const popoverEl = internal.wysiwyg.popover as HTMLElement;
    const syncPopoverInputValue = () => {
      const inputEl = popoverEl.querySelector('input.vditor-input') as HTMLInputElement | null;
      if (!inputEl || inputEl.dataset['tikzPopoverInit'] === 'true') return;
      const activeBlock = getActiveWysiwygCodeBlock(internal.wysiwyg?.element);
      const savedInfo = activeBlock?.getAttribute('data-code-info');
      if (savedInfo && inputEl.value !== savedInfo) {
        inputEl.value = savedInfo;
      }
      inputEl.dataset['tikzPopoverInit'] = 'true';
    };

    const popoverObserver = new MutationObserver(syncPopoverInputValue);
    popoverObserver.observe(popoverEl, { childList: true, subtree: true });

    popoverEl.addEventListener('input', (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.classList.contains('vditor-input')) return;
      const inputEl = target as HTMLInputElement;
      const activeBlock = getActiveWysiwygCodeBlock(internal.wysiwyg?.element);
      if (!activeBlock) return;
      queueMicrotask(() => {
        reconcileWysiwygCodeBlockPreview(activeBlock, inputEl.value.trim());
      });
    });

    if (internal.wysiwyg.element) {
      let wyReconcileTimer: number | null = null;
      const scheduleWyReconcile = (delayMs = 0, fullScan = false) => {
        const run = () => {
          if (!internal.wysiwyg?.element?.isConnected) return;
          if (!fullScan) {
            const activeBlock = getActiveWysiwygCodeBlock(internal.wysiwyg.element);
            if (activeBlock) {
              reconcileWysiwygCodeBlockPreview(activeBlock);
              return;
            }
            if (
              !internal.wysiwyg.element.querySelector(
                '[data-tikz-rendered-sig], code.language-tikz, [data-tikz-info]'
              )
            ) {
              return;
            }
          }
          internal.wysiwyg.element
            .querySelectorAll('.vditor-wysiwyg__block[data-type="code-block"]')
            .forEach((blockEl: Element) => {
              reconcileWysiwygCodeBlockPreview(blockEl);
            });
        };
        if (wyReconcileTimer !== null) {
          window.clearTimeout(wyReconcileTimer);
          wyReconcileTimer = null;
        }
        if (delayMs > 0) {
          wyReconcileTimer = window.setTimeout(() => {
            wyReconcileTimer = null;
            run();
          }, delayMs);
        } else {
          queueMicrotask(run);
        }
      };
      internal.wysiwyg.element.addEventListener('input', () => scheduleWyReconcile(0, false));
      internal.wysiwyg.element.addEventListener('compositionend', () => scheduleWyReconcile(20, false));
      internal.wysiwyg.element.addEventListener('paste', () => scheduleWyReconcile(30, true));
    }
  }
}
