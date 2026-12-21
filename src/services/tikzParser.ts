import type { TikzFenceMeta } from '../lib/tikzjax/preamble.js';
import { preloadTikzMemoryCache } from '../lib/tikzjax/cache.js';
import { configureTikzJax, ensureTikzFontsLoaded } from '../lib/tikzjax/renderer.js';

export interface ParsedTikzBlock {
  id: string;
  code: string;
  meta: TikzFenceMeta;
  rawInfo: string;
  startLine: number;
}

let initialized = false;

export function initTikzEngine(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  configureTikzJax({
    pgfplotsDumpUrl: `${window.location.origin}/tikzjax/core-pgfplots.dump`,
    heavyTimeoutMs: 120000,
    enableStandbyPrewarm: true,
    enableSyntaxPrecheck: true,
  });
  void ensureTikzFontsLoaded();
  void preloadTikzMemoryCache();
}

export function parseTikzFenceInfo(info: string): { isTikz: boolean; meta: TikzFenceMeta } {
  const trimmed = info.trim();
  const isTikz =
    /^tikz\b/i.test(trimmed) ||
    /^latex\s+tikz\b/i.test(trimmed) ||
    /\btikz\b/i.test(trimmed.split(/\s+/).slice(0, 2).join(' '));

  if (!isTikz) {
    return { isTikz: false, meta: {} };
  }

  const meta: TikzFenceMeta = {};
  const captionMatch = trimmed.match(/caption\s*=\s*(?:"([^"]*)"|'([^']*)')/);
  if (captionMatch) {
    meta.caption = captionMatch[1] ?? captionMatch[2];
  }
  const libsMatch = trimmed.match(/libs\s*=\s*([^\s]+)/);
  if (libsMatch) {
    meta.libraries = libsMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
  }
  const pkgsMatch = trimmed.match(/pkgs\s*=\s*([^\s]+)/);
  if (pkgsMatch) {
    meta.packages = pkgsMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
  }
  const timeoutMatch = trimmed.match(/timeout\s*=\s*(\d+)/);
  if (timeoutMatch) {
    meta.timeoutMs = Number(timeoutMatch[1]);
  }
  return { isTikz: true, meta };
}

export function extractTikzBlocks(markdown: string): ParsedTikzBlock[] {
  const lines = markdown.split('\n');
  const blocks: ParsedTikzBlock[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let currentInfo = '';
  let currentLines: string[] = [];
  let startLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        currentInfo = openMatch[2].trim();
        currentLines = [];
        startLine = i + 1;
      }
    } else {
      const closeRegex = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRegex.test(line)) {
        const { isTikz, meta } = parseTikzFenceInfo(currentInfo);
        if (isTikz) {
          const code = currentLines.join('\n').trim();
          if (code) {
            blocks.push({
              id: `tikz-${startLine}-${blocks.length}`,
              code,
              meta,
              rawInfo: currentInfo,
              startLine,
            });
          }
        }
        inFence = false;
        currentInfo = '';
        currentLines = [];
      } else {
        currentLines.push(line);
      }
    }
  }

  return blocks;
}
