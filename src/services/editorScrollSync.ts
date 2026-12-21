export interface ScrollAnchorPair {
  svY: number;
  pvY: number;
}

export interface SavedScrollAnchor {
  docId: string;
  ratio: number;
  headingText?: string;
  headingLevel?: number;
  headingOccurrence?: number;
  headingOffsetPx?: number;
  snippet?: string;
  updatedAt: number;
}

function normalizeTextForMatch(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*\d+\.\s+/, '')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getCleanElementText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('.vditor-ir__marker, .vditor-wysiwyg__marker, sup.footnotes-ref, sup[data-type="footnotes-ref"]')
    .forEach((m) => m.remove());
  return normalizeTextForMatch(clone.textContent || el.innerText || '');
}

/**
 * Checks whether a line starts a Markdown footnote definition (`[^label]: ...`).
 */
export function isFootnoteDefStart(line: string): boolean {
  return /^\[\^[^\]]+\]:/.test(line);
}

/**
 * Walks `.vditor-sv` text nodes once and records the exact scroll-relative Y position
 * of every requested 1-based line number.
 */
function measureSvLineTops(svEl: HTMLElement, targetLines: number[]): Map<number, number> {
  const result = new Map<number, number>();
  if (targetLines.length === 0) return result;

  const uniqueSorted = Array.from(new Set(targetLines))
    .filter((n) => n >= 1)
    .sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return result;

  const svRect = svEl.getBoundingClientRect();
  const baseOffset = svEl.scrollTop - svRect.top;

  const walker = document.createTreeWalker(svEl, NodeFilter.SHOW_TEXT);
  let currentLine = 1;
  let targetIdx = 0;
  let node: Node | null;

  while ((node = walker.nextNode()) && targetIdx < uniqueSorted.length) {
    const txt = node.nodeValue || '';
    let i = 0;
    while (i < txt.length && targetIdx < uniqueSorted.length) {
      if (currentLine === uniqueSorted[targetIdx]) {
        try {
          const range = document.createRange();
          const end = Math.min(txt.length, i + 1);
          range.setStart(node, i);
          range.setEnd(node, end);
          const rects = range.getClientRects();
          const rect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
          if (rect.height > 0 || rect.width > 0 || rect.top !== 0) {
            result.set(currentLine, Math.max(0, rect.top + baseOffset));
          }
        } catch {
          // ignore range error on detached/empty text nodes
        }
        targetIdx++;
      }
      if (txt[i] === '\n') {
        currentLine++;
      }
      i++;
    }
  }

  return result;
}

/**
 * Measures the 1-based line number currently sitting at the top edge of `.vditor-sv`.
 */
function findSvLineAtViewportTop(svEl: HTMLElement, maxLines: number): { line: number; offsetPx: number } {
  const svRect = svEl.getBoundingClientRect();
  const targetY = svRect.top + 8;
  const walker = document.createTreeWalker(svEl, NodeFilter.SHOW_TEXT);

  let currentLine = 1;
  let bestLine = 1;
  let bestOffset = 0;
  let found = false;
  let node: Node | null;

  while ((node = walker.nextNode())) {
    const txt = node.nodeValue || '';
    for (let i = 0; i < txt.length; i++) {
      const isLineStart = i === 0 || txt[i - 1] === '\n';
      if (isLineStart && currentLine <= maxLines) {
        try {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, Math.min(txt.length, i + 1));
          const rect = range.getBoundingClientRect();
          if (rect.height > 0 || rect.width > 0) {
            if (rect.top <= targetY + 4) {
              bestLine = currentLine;
              bestOffset = targetY - rect.top;
              found = true;
            } else if (found) {
              return { line: bestLine, offsetPx: bestOffset };
            }
          }
        } catch {
          // ignore
        }
      }
      if (txt[i] === '\n') currentLine++;
    }
  }

  return { line: bestLine, offsetPx: bestOffset };
}

interface ParsedSvBlock {
  line: number; // 1-based
  kind: 'heading' | 'body';
  level?: number;
  norm: string;
  occurrence?: number;
}

/**
 * Builds strictly monotonic anchor pairs between `.vditor-sv` and `.vditor-preview`.
 * Footnote definitions (`[^id]: ...`) are excluded from body anchors in SV because Lute
 * moves all rendered footnotes to a single `.footnotes-block` at the bottom of preview.
 */
export function buildSvPreviewAnchorMap(
  svEl: HTMLElement,
  previewEl: HTMLElement,
  markdown: string
): ScrollAnchorPair[] {
  const svMaxScroll = Math.max(0, svEl.scrollHeight - svEl.clientHeight);
  const pvMaxScroll = Math.max(0, previewEl.scrollHeight - previewEl.clientHeight);
  if (svMaxScroll <= 0 && pvMaxScroll <= 0) {
    return [{ svY: 0, pvY: 0 }];
  }

  const lines = markdown.split('\n');
  const svBlocks: ParsedSvBlock[] = [];
  const headingOcc = new Map<string, number>();

  let inCode = false;
  let inFootnoteDef = false;
  let lastNonFootnoteBodyLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      inCode = !inCode;
      inFootnoteDef = false;
      lastNonFootnoteBodyLine = i + 1;
      continue;
    }
    if (inCode) {
      lastNonFootnoteBodyLine = i + 1;
      continue;
    }

    if (isFootnoteDefStart(line)) {
      inFootnoteDef = true;
      continue;
    }

    if (inFootnoteDef) {
      // Continuation lines of a footnote definition are indented or blank before the next unindented block
      if (trimmed === '' || /^( {2,}|\t)/.test(line)) {
        continue;
      }
      inFootnoteDef = false;
    }

    if (trimmed === '') continue;
    lastNonFootnoteBodyLine = i + 1;

    const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const norm = normalizeTextForMatch(hMatch[2]);
      if (norm) {
        const key = `${level}:${norm}`;
        const occ = headingOcc.get(key) || 0;
        headingOcc.set(key, occ + 1);
        svBlocks.push({ line: i + 1, kind: 'heading', level, norm, occurrence: occ });
      }
      continue;
    }

    // Collect concise paragraph / blockquote / list starts as secondary anchors
    const isPrevBlank = i === 0 || lines[i - 1].trim() === '' || isFootnoteDefStart(lines[i - 1]);
    if (isPrevBlank && !/^---+$|^\*\*\*+$|^___+$/.test(trimmed)) {
      const norm = normalizeTextForMatch(trimmed);
      if (norm.length >= 6) {
        svBlocks.push({ line: i + 1, kind: 'body', norm: norm.slice(0, 32) });
      }
    }
  }

  // Locate rendered preview elements outside the collected footnotes block at the bottom
  const fnBlock = previewEl.querySelector('.footnotes-block') as HTMLElement | null;
  const pvRect = previewEl.getBoundingClientRect();
  const pvBase = previewEl.scrollTop - pvRect.top;

  const pvHeadingsByKey = new Map<string, HTMLElement[]>();
  previewEl.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el) => {
    const htmlEl = el as HTMLElement;
    if (fnBlock && fnBlock.contains(htmlEl)) return;
    const level = Number(htmlEl.tagName.slice(1));
    const norm = getCleanElementText(htmlEl);
    if (!norm) return;
    const key = `${level}:${norm}`;
    const list = pvHeadingsByKey.get(key) || [];
    list.push(htmlEl);
    pvHeadingsByKey.set(key, list);
  });

  const pvBodyEls: Array<{ el: HTMLElement; norm: string }> = [];
  previewEl.querySelectorAll('p, li, blockquote > p').forEach((el) => {
    const htmlEl = el as HTMLElement;
    if (fnBlock && fnBlock.contains(htmlEl)) return;
    const norm = getCleanElementText(htmlEl);
    if (norm.length >= 6) {
      pvBodyEls.push({ el: htmlEl, norm: norm.slice(0, 48) });
    }
  });

  const linesToMeasure: number[] = [lastNonFootnoteBodyLine];
  const matchedRaw: Array<{ svLine: number; pvY: number; isHeading: boolean }> = [];
  let pvBodyCursor = 0;

  for (const blk of svBlocks) {
    if (blk.kind === 'heading') {
      const key = `${blk.level}:${blk.norm}`;
      const list = pvHeadingsByKey.get(key);
      const targetEl = list && list[blk.occurrence || 0];
      if (targetEl) {
        const y = Math.max(0, targetEl.getBoundingClientRect().top + pvBase);
        matchedRaw.push({ svLine: blk.line, pvY: y, isHeading: true });
        linesToMeasure.push(blk.line);
      }
      continue;
    }

    // Secondary paragraph anchor: match monotonically within a modest lookahead window
    const needle = blk.norm.slice(0, 18);
    if (needle.length < 6) continue;
    const limit = Math.min(pvBodyEls.length, pvBodyCursor + 20);
    for (let j = pvBodyCursor; j < limit; j++) {
      if (pvBodyEls[j].norm.includes(needle) || needle.includes(pvBodyEls[j].norm.slice(0, 14))) {
        const y = Math.max(0, pvBodyEls[j].el.getBoundingClientRect().top + pvBase);
        matchedRaw.push({ svLine: blk.line, pvY: y, isHeading: false });
        linesToMeasure.push(blk.line);
        pvBodyCursor = j + 1;
        break;
      }
    }
  }

  const svLineYs = measureSvLineTops(svEl, linesToMeasure);

  const pairs: ScrollAnchorPair[] = [{ svY: 0, pvY: 0 }];

  // Sort by SV line so piecewise-linear mapping stays strictly monotonic
  matchedRaw.sort((a, b) => a.svLine - b.svLine || Number(b.isHeading) - Number(a.isHeading));

  for (const item of matchedRaw) {
    const svY = svLineYs.get(item.svLine);
    if (svY === undefined) continue;
    const prev = pairs[pairs.length - 1];
    // Keep strictly increasing pairs to prevent scroll reversals or jitter
    if (svY > prev.svY + 6 && item.pvY > prev.pvY + 6) {
      if (svY < svMaxScroll - 4 && item.pvY < pvMaxScroll - 4) {
        pairs.push({ svY, pvY: item.pvY });
      }
    }
  }

  // Footnote-aware body-end anchor: align last non-footnote SV line with top of `.footnotes-block`
  if (fnBlock) {
    const pvFnTopY = Math.max(0, fnBlock.getBoundingClientRect().top + pvBase);
    const svBodyEndY = svLineYs.get(lastNonFootnoteBodyLine);
    const prev = pairs[pairs.length - 1];
    if (
      svBodyEndY !== undefined &&
      svBodyEndY > prev.svY + 8 &&
      pvFnTopY > prev.pvY + 8 &&
      svBodyEndY < svMaxScroll &&
      pvFnTopY < pvMaxScroll
    ) {
      pairs.push({ svY: svBodyEndY, pvY: pvFnTopY });
    }
  }

  const last = pairs[pairs.length - 1];
  if (svMaxScroll > last.svY || pvMaxScroll > last.pvY) {
    pairs.push({
      svY: Math.max(last.svY + 1, svMaxScroll),
      pvY: Math.max(last.pvY + 1, pvMaxScroll),
    });
  }

  return pairs;
}

export function interpolateScrollPos(
  anchors: ScrollAnchorPair[],
  sourcePos: number,
  direction: 'svToPv' | 'pvToSv'
): number {
  if (anchors.length === 0) return 0;
  if (anchors.length === 1) return 0;

  const getSrc = (p: ScrollAnchorPair) => (direction === 'svToPv' ? p.svY : p.pvY);
  const getDst = (p: ScrollAnchorPair) => (direction === 'svToPv' ? p.pvY : p.svY);

  if (sourcePos <= getSrc(anchors[0])) return getDst(anchors[0]);
  const last = anchors[anchors.length - 1];
  if (sourcePos >= getSrc(last)) return getDst(last);

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const sA = getSrc(a);
    const sB = getSrc(b);
    if (sourcePos >= sA && sourcePos <= sB) {
      const span = Math.max(1, sB - sA);
      const t = (sourcePos - sA) / span;
      return getDst(a) + t * (getDst(b) - getDst(a));
    }
  }

  return getDst(last);
}

function pickActualScrollPane(candidates: Array<HTMLElement | null>): HTMLElement | null {
  const isVisible = (el: HTMLElement | null): el is HTMLElement =>
    Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

  const visible = candidates.filter(isVisible);
  if (visible.length === 0) return null;

  // Prefer an element that is already scrolled
  const scrolled = visible.find((el) => el.scrollTop > 0);
  if (scrolled) return scrolled;

  // Otherwise prefer the element with actual scrollable overflow
  const scrollable = visible.find((el) => {
    const cs = window.getComputedStyle(el);
    return (
      (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
      el.scrollHeight > el.clientHeight + 2
    );
  });
  if (scrollable) return scrollable;

  return visible[0];
}

function getVisiblePane(
  root: HTMLElement
): { kind: 'sv' | 'preview' | 'ir' | 'wysiwyg'; el: HTMLElement } | null {
  const isVisible = (el: HTMLElement | null) =>
    Boolean(el && window.getComputedStyle(el).display !== 'none' && el.clientHeight > 0);

  const svEl = root.querySelector('.vditor-sv') as HTMLElement | null;
  const pvEl = root.querySelector('.vditor-preview') as HTMLElement | null;
  const irWrap = root.querySelector('.vditor-ir') as HTMLElement | null;
  const irReset = root.querySelector('.vditor-ir > pre.vditor-reset') as HTMLElement | null;
  const wyWrap = root.querySelector('.vditor-wysiwyg') as HTMLElement | null;
  const wyReset = root.querySelector('.vditor-wysiwyg > pre.vditor-reset') as HTMLElement | null;

  if (isVisible(svEl)) {
    return { kind: 'sv', el: svEl! };
  }
  if (isVisible(pvEl)) {
    return { kind: 'preview', el: pvEl! };
  }
  if (isVisible(irWrap) || isVisible(irReset)) {
    const chosen = pickActualScrollPane([irReset, irWrap]);
    if (chosen) return { kind: 'ir', el: chosen };
  }
  if (isVisible(wyWrap) || isVisible(wyReset)) {
    const chosen = pickActualScrollPane([wyReset, wyWrap]);
    if (chosen) return { kind: 'wysiwyg', el: chosen };
  }
  return null;
}

/**
 * Captures the user's current reading position as a mode-independent anchor
 * (nearest heading + pixel offset, visible text snippet, and normalized scroll ratio).
 */
export function captureScrollAnchor(
  root: HTMLElement,
  docId: string,
  markdown: string
): SavedScrollAnchor | null {
  const active = getVisiblePane(root);
  if (!active) return null;

  const { kind, el } = active;
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
  const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollTop / maxScroll)) : 0;

  if (el.scrollTop <= 4) {
    return { docId, ratio: 0, updatedAt: Date.now() };
  }

  const anchor: SavedScrollAnchor = {
    docId,
    ratio,
    updatedAt: Date.now(),
  };

  if (kind === 'sv') {
    const lines = markdown.split('\n');
    const pos = findSvLineAtViewportTop(el, lines.length);
    const lineIdx = Math.max(0, Math.min(lines.length - 1, pos.line - 1));

    // Find nearest non-empty snippet at/near current viewport line
    for (let i = lineIdx; i < Math.min(lines.length, lineIdx + 6); i++) {
      const l = lines[i].trim();
      if (!l || /^\s{0,3}(`{3,}|~{3,})/.test(l)) continue;
      const norm = normalizeTextForMatch(l);
      if (norm.length >= 4) {
        anchor.snippet = norm.slice(0, 36);
        break;
      }
    }

    // Find nearest heading at or above the top line
    let inCode = false;
    const occMap = new Map<string, number>();
    let bestHeading: { level: number; text: string; occ: number; lineDiff: number } | null = null;
    for (let i = 0; i <= lineIdx; i++) {
      if (/^\s{0,3}(`{3,}|~{3,})/.test(lines[i])) {
        inCode = !inCode;
        continue;
      }
      if (inCode) continue;
      const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (m) {
        const level = m[1].length;
        const text = normalizeTextForMatch(m[2]);
        const key = `${level}:${text}`;
        const occ = occMap.get(key) || 0;
        occMap.set(key, occ + 1);
        bestHeading = { level, text, occ, lineDiff: lineIdx - i };
      }
    }
    if (bestHeading && bestHeading.lineDiff <= 12) {
      anchor.headingLevel = bestHeading.level;
      anchor.headingText = bestHeading.text;
      anchor.headingOccurrence = bestHeading.occ;
      anchor.headingOffsetPx = Math.max(0, Math.min(220, pos.offsetPx));
    }
    return anchor;
  }

  // Rendered / editable panes (preview, ir, wysiwyg)
  const paneRect = el.getBoundingClientRect();
  const topLineY = paneRect.top + 16;

  // Check nearest heading at/above viewport top
  const occMap = new Map<string, number>();
  let bestH: { level: number; text: string; occ: number; offsetPx: number } | null = null;
  el.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((node) => {
    const h = node as HTMLElement;
    const level = Number(h.tagName.slice(1));
    const text = getCleanElementText(h);
    if (!text) return;
    const key = `${level}:${text}`;
    const occ = occMap.get(key) || 0;
    occMap.set(key, occ + 1);
    const r = h.getBoundingClientRect();
    if (r.top <= topLineY + 24) {
      bestH = { level, text, occ, offsetPx: topLineY - r.top };
    }
  });
  if (bestH && bestH.offsetPx <= 240) {
    anchor.headingLevel = bestH.level;
    anchor.headingText = bestH.text;
    anchor.headingOccurrence = bestH.occ;
    anchor.headingOffsetPx = bestH.offsetPx;
  }

  // Also grab first visible block snippet for exact paragraph matching across modes
  const blocks = el.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote');
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i] as HTMLElement;
    const r = b.getBoundingClientRect();
    if (r.bottom >= paneRect.top + 12 && r.top <= paneRect.bottom - 12) {
      const clean = getCleanElementText(b);
      if (clean.length >= 4) {
        anchor.snippet = clean.slice(0, 36);
        break;
      }
    }
  }

  return anchor;
}

/**
 * Restores a previously captured reading position onto the active pane after a mode/theme switch.
 */
export function restoreScrollAnchor(
  root: HTMLElement,
  anchor: SavedScrollAnchor,
  markdown: string
): boolean {
  const active = getVisiblePane(root);
  if (!active) return false;

  const { kind, el } = active;
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
  if (anchor.ratio <= 0) {
    el.scrollTop = 0;
    return true;
  }
  if (maxScroll <= 0) {
    // Pane has not finished layout yet — caller should retry on next frame/timer
    return false;
  }

  const applyPreviewSync = () => {
    if (kind !== 'sv') return;
    const previewEl = root.querySelector('.vditor-preview') as HTMLElement | null;
    if (!previewEl || window.getComputedStyle(previewEl).display === 'none') return;
    const anchors = buildSvPreviewAnchorMap(el, previewEl, markdown);
    const pvTop = interpolateScrollPos(anchors, el.scrollTop, 'svToPv');
    previewEl.scrollTop = Math.max(0, pvTop);
  };

  const scrollToHeadingInSv = (): boolean => {
    if (!anchor.headingText || !anchor.headingLevel) return false;
    const lines = markdown.split('\n');
    let inCode = false;
    let occ = 0;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s{0,3}(`{3,}|~{3,})/.test(lines[i])) {
        inCode = !inCode;
        continue;
      }
      if (inCode) continue;
      const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (m && m[1].length === anchor.headingLevel) {
        const text = normalizeTextForMatch(m[2]);
        if (text === anchor.headingText) {
          if (occ === (anchor.headingOccurrence || 0)) {
            const ys = measureSvLineTops(el, [i + 1]);
            const y = ys.get(i + 1);
            if (y !== undefined) {
              el.scrollTop = Math.max(0, Math.min(maxScroll, y + (anchor.headingOffsetPx || 0) - 12));
              applyPreviewSync();
              return true;
            }
          }
          occ++;
        }
      }
    }
    return false;
  };

  const scrollToSnippetInSv = (): boolean => {
    if (!anchor.snippet || anchor.snippet.length < 4) return false;
    const needle = anchor.snippet.slice(0, 20);
    const lines = markdown.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (normalizeTextForMatch(lines[i]).includes(needle)) {
        const ys = measureSvLineTops(el, [i + 1]);
        const y = ys.get(i + 1);
        if (y !== undefined) {
          el.scrollTop = Math.max(0, Math.min(maxScroll, y - 12));
          applyPreviewSync();
          return true;
        }
      }
    }
    return false;
  };

  const scrollToHeadingInRendered = (): boolean => {
    if (!anchor.headingText || !anchor.headingLevel) return false;
    const paneRect = el.getBoundingClientRect();
    let occ = 0;
    const candidates = Array.from(el.querySelectorAll(`h${anchor.headingLevel}`)) as HTMLElement[];
    for (const h of candidates) {
      if (getCleanElementText(h) === anchor.headingText) {
        if (occ === (anchor.headingOccurrence || 0)) {
          const r = h.getBoundingClientRect();
          const nextTop = el.scrollTop + (r.top - paneRect.top) + (anchor.headingOffsetPx || 0) - 16;
          el.scrollTop = Math.max(0, Math.min(maxScroll, nextTop));
          return true;
        }
        occ++;
      }
    }
    return false;
  };

  const scrollToSnippetInRendered = (): boolean => {
    if (!anchor.snippet || anchor.snippet.length < 4) return false;
    const needle = anchor.snippet.slice(0, 20);
    const paneRect = el.getBoundingClientRect();
    const blocks = Array.from(
      el.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote')
    ) as HTMLElement[];
    for (const b of blocks) {
      if (getCleanElementText(b).includes(needle)) {
        const r = b.getBoundingClientRect();
        const nextTop = el.scrollTop + (r.top - paneRect.top) - 16;
        el.scrollTop = Math.max(0, Math.min(maxScroll, nextTop));
        return true;
      }
    }
    return false;
  };

  const ok =
    kind === 'sv'
      ? scrollToHeadingInSv() || scrollToSnippetInSv()
      : scrollToHeadingInRendered() || scrollToSnippetInRendered();

  if (!ok) {
    el.scrollTop = Math.max(0, Math.min(maxScroll, anchor.ratio * maxScroll));
    applyPreviewSync();
  }
  return true;
}
