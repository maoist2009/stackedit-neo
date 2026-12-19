const reactive = (v) => v;
import { getCachedSvg, getMemoryCachedSvg, hashString, namespaceSvgIds, setCachedSvg } from './cache.js';
import { prepareTikzInput } from './preamble.js';
import { validateTikzSyntax } from './validator.js';
export const DEFAULT_TIKZJAX_CDN = 'https://cdn.jsdelivr.net/npm/@drgrice1/tikzjax@1.0.0-beta24/dist';
const DEFAULT_FAST_TIMEOUT_MS = 35000;
const DEFAULT_HEAVY_TIMEOUT_MS = 120000;
const DEFAULT_FAST_IDLE_TIMEOUT_MS = 20000;
const DEFAULT_HEAVY_IDLE_TIMEOUT_MS = 45000;
const MAX_BATCH_SIZE = 6;
export const tikzLogState = reactive({
    logs: [],
    activeTasks: 0,
    fastBusy: false,
    heavyBusy: false
});
export function addGlobalLog(msg, type = 'worker') {
    const time = new Date().toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    tikzLogState.logs.push({ msg, time, type });
    if (tikzLogState.logs.length > 200)
        tikzLogState.logs.shift();
}
const config = {
    baseUrl: '',
    fontsCssUrl: '',
    dumpUrl: '',
    pgfplotsDumpUrl: '',
    timeoutMs: DEFAULT_FAST_TIMEOUT_MS,
    heavyTimeoutMs: DEFAULT_HEAVY_TIMEOUT_MS,
    idleTimeoutMs: DEFAULT_HEAVY_IDLE_TIMEOUT_MS,
    globalPreamble: '',
    enableStandbyPrewarm: true,
    // @drgrice1/dvi2html shares page-1 paperwidth/paperheight across all pages in one DVI,
    // so solo per-diagram texify inside parallel workers guarantees exact viewBox cropping.
    enableBatching: false,
    enableSyntaxPrecheck: true
};
export function configureTikzJax(next) {
    if (next.baseUrl !== undefined)
        config.baseUrl = next.baseUrl.replace(/\/+$/, '');
    if (next.fontsCssUrl !== undefined)
        config.fontsCssUrl = next.fontsCssUrl;
    if (next.dumpUrl !== undefined)
        config.dumpUrl = next.dumpUrl;
    if (next.pgfplotsDumpUrl !== undefined)
        config.pgfplotsDumpUrl = next.pgfplotsDumpUrl;
    if (next.timeoutMs !== undefined && next.timeoutMs > 0)
        config.timeoutMs = next.timeoutMs;
    if (next.heavyTimeoutMs !== undefined && next.heavyTimeoutMs > 0) {
        config.heavyTimeoutMs = next.heavyTimeoutMs;
    }
    if (next.idleTimeoutMs !== undefined && next.idleTimeoutMs > 0) {
        config.idleTimeoutMs = next.idleTimeoutMs;
    }
    if (next.globalPreamble !== undefined)
        config.globalPreamble = next.globalPreamble;
    if (next.enableStandbyPrewarm !== undefined) {
        config.enableStandbyPrewarm = next.enableStandbyPrewarm;
    }
    if (next.enableBatching !== undefined)
        config.enableBatching = next.enableBatching;
    if (next.enableSyntaxPrecheck !== undefined) {
        config.enableSyntaxPrecheck = next.enableSyntaxPrecheck;
    }
}
let resolvedBaseUrlPromise = null;
let fontsLoaded = false;
async function isValidAsset(url, expectedTypePrefix) {
    try {
        const res = await fetch(url, { method: 'HEAD' });
        if (!res.ok)
            return false;
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('text/html'))
            return false;
        return contentType.includes(expectedTypePrefix) || contentType === '';
    }
    catch {
        return false;
    }
}
async function resolveBaseUrl() {
    const globalOverride = typeof window !== 'undefined'
        ? window
            .__VITEPRESS_TIKZJAX_CONFIG__
        : undefined;
    if (globalOverride) {
        if (globalOverride.dumpUrl && !config.dumpUrl)
            config.dumpUrl = globalOverride.dumpUrl;
        if (globalOverride.pgfplotsDumpUrl && !config.pgfplotsDumpUrl) {
            config.pgfplotsDumpUrl = globalOverride.pgfplotsDumpUrl;
        }
    }
    if (config.baseUrl)
        return config.baseUrl;
    if (globalOverride?.baseUrl)
        return globalOverride.baseUrl.replace(/\/+$/, '');
    if (!resolvedBaseUrlPromise) {
        resolvedBaseUrlPromise = (async () => {
            if (typeof window !== 'undefined') {
                const origin = window.location.origin;
                if (await isValidAsset(`${origin}/tikzjax/run-tex.js`, 'javascript')) {
                    return `${origin}/tikzjax`;
                }
                if (await isValidAsset(`${origin}/run-tex.js`, 'javascript')) {
                    return origin;
                }
            }
            return DEFAULT_TIKZJAX_CDN;
        })();
    }
    return resolvedBaseUrlPromise;
}
export async function ensureTikzFontsLoaded() {
    if (typeof window === 'undefined' || typeof document === 'undefined' || fontsLoaded)
        return;
    fontsLoaded = true;
    if (document.querySelector('link[data-tikzjax-fonts="true"]'))
        return;
    let href = config.fontsCssUrl;
    if (!href) {
        const baseUrl = await resolveBaseUrl();
        href = `${baseUrl}/fonts.css`;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-tikzjax-fonts', 'true');
    document.head.appendChild(link);
}
const fontDataUriCache = new Map();
function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}
async function fetchFontAsDataUri(fontName) {
    const existing = fontDataUriCache.get(fontName);
    if (existing)
        return existing;
    const task = (async () => {
        try {
            const baseUrl = await resolveBaseUrl();
            const res = await fetch(`${baseUrl}/fonts/${encodeURIComponent(fontName)}.woff2`);
            if (!res.ok)
                return null;
            const buf = await res.arrayBuffer();
            return `data:font/woff2;base64,${arrayBufferToBase64(buf)}`;
        }
        catch {
            return null;
        }
    })();
    fontDataUriCache.set(fontName, task);
    return task;
}
/**
 * Embeds only the @font-face WOFF2 rules actually referenced by this SVG
 * so copied or downloaded SVGs render identically outside VitePress.
 */
export async function exportPortableSvg(svg) {
    if (!svg || !svg.includes('<svg'))
        return svg;
    const GENERIC_FONTS = new Set([
        'sans-serif',
        'serif',
        'monospace',
        'cursive',
        'fantasy',
        'system-ui',
        'ui-sans-serif',
        'ui-serif',
        'ui-monospace'
    ]);
    const usedFonts = new Set();
    const attrRegex = /font-family=["']([^"']+)["']/g;
    let match;
    while ((match = attrRegex.exec(svg)) !== null) {
        for (const part of match[1].split(',')) {
            const clean = part.trim().replace(/^['"]|['"]$/g, '');
            if (clean && !GENERIC_FONTS.has(clean.toLowerCase()) && /^[a-z0-9_-]+$/i.test(clean)) {
                usedFonts.add(clean);
            }
        }
    }
    if (usedFonts.size === 0)
        return svg;
    const rules = [];
    await Promise.all(Array.from(usedFonts).map(async (fontName) => {
        const dataUri = await fetchFontAsDataUri(fontName);
        if (dataUri) {
            rules.push(`@font-face{font-family:'${fontName}';src:url(${dataUri}) format('woff2');}`);
        }
    }));
    if (rules.length === 0)
        return svg;
    const styleBlock = `<style type="text/css">${rules.join('')}</style>`;
    return svg.replace(/<svg\b([^>]*)>/i, `<svg$1>${styleBlock}`);
}
// ============================================================================
// Web Worker Management + Persistent Asset Cache + PGFPlots Pre-fetcher
// ============================================================================
const PGFPLOTS_PREFETCH_FILES = [
    'l3backend-dvips.def.gz',
    'pgfsys-luatex.def.gz',
    'pgfplots.sty.gz',
    'pgfplots.revision.tex.gz',
    'pgfplots.code.tex.gz',
    'pgfplotscore.code.tex.gz',
    'pgfplotslibrary.code.tex.gz',
    'pgfplotsoldpgfsupp_loader.code.tex.gz',
    'pgfplotsoldpgfsupp_pgfutil-common-lists.tex.gz',
    'pgfplotsutil.code.tex.gz',
    'pgfplotsutil.verb.code.tex.gz',
    'pgfplotscolor.code.tex.gz',
    'pgfplotscolormap.code.tex.gz',
    'pgfplotsstackedplots.code.tex.gz',
    'pgfplotsplothandlers.code.tex.gz',
    'pgfplotsmeshplothandler.code.tex.gz',
    'pgfplotsmeshplotimage.code.tex.gz',
    'pgfplots.scaling.code.tex.gz',
    'pgfplotscoordprocessing.code.tex.gz',
    'pgfplots.errorbars.code.tex.gz',
    'pgfplots.markers.code.tex.gz',
    'pgfplotsticks.code.tex.gz',
    'pgfplots.paths.code.tex.gz',
    'pgfplotsliststructure.code.tex.gz',
    'pgfplotsliststructureext.code.tex.gz',
    'pgfplotsmatrix.code.tex.gz',
    'pgfplotsdeque.code.tex.gz',
    'pgfplotsarray.code.tex.gz',
    'pgfplotssysgeneric.code.tex.gz',
    'pgfplotstableshared.code.tex.gz',
    'pgflibraryfpu.code.tex.gz',
    'tikzlibraryfpu.code.tex.gz',
    'pgflibrarypgfplots.surfshading.code.tex.gz',
    'pgflibraryplotmarks.code.tex.gz',
    'tikzlibraryplotmarks.code.tex.gz',
    'tikzlibrarypgfplots.contourlua.code.tex.gz',
    'tikzlibrarydecorations.code.tex.gz',
    'pgfmoduledecorations.code.tex.gz',
    'tikzlibrarydecorations.pathmorphing.code.tex.gz',
    'pgflibrarydecorations.pathmorphing.code.tex.gz',
    'tikzlibrarydecorations.pathreplacing.code.tex.gz',
    'pgflibrarydecorations.pathreplacing.code.tex.gz'
];
const ALL_LANES = ['fastA', 'fastB', 'heavy'];
let workerSeq = 0;
const laneWorkers = {
    fastA: null,
    fastB: null,
    heavy: null
};
let standbyWorker = null;
let hasEverLoaded = false;
function buildWorkerBootstrap(baseUrl, customDumpUrl) {
    const safeBase = JSON.stringify(baseUrl);
    const safeCustomDump = JSON.stringify(customDumpUrl || '');
    const safePgfFiles = JSON.stringify(PGFPLOTS_PREFETCH_FILES);
    return `
    const TIKZ_BASE = ${safeBase};
    const CUSTOM_DUMP_URL = ${safeCustomDump};
    const PGF_FILES = ${safePgfFiles};
    const origFetch = self.fetch.bind(self);
    const texGzCache = new Map();
    const ASSET_CACHE_NAME = 'vitepress-tikzjax-assets-v1';

    // Eliminate browser 4ms / background-tab setTimeout(fn, 0) throttling during Asyncify TeX loops
    if (typeof MessageChannel !== 'undefined') {
      const origSetTimeout = self.setTimeout.bind(self);
      const origClearTimeout = self.clearTimeout.bind(self);
      const immediateQueue = new Map();
      let immediateSeq = 1;
      const mc = new MessageChannel();
      mc.port1.onmessage = function(ev) {
        const id = ev.data;
        const entry = immediateQueue.get(id);
        if (entry) {
          immediateQueue.delete(id);
          entry.fn.apply(null, entry.args);
        }
      };
      self.setTimeout = function(fn, delay) {
        if (typeof fn === 'function' && (!delay || delay <= 0)) {
          const args = Array.prototype.slice.call(arguments, 2);
          const id = -(immediateSeq++);
          immediateQueue.set(id, { fn, args });
          mc.port2.postMessage(id);
          return id;
        }
        return origSetTimeout.apply(self, arguments);
      };
      self.clearTimeout = function(id) {
        if (typeof id === 'number' && id < 0) {
          immediateQueue.delete(id);
          return;
        }
        return origClearTimeout(id);
      };
    }

    let assetCachePromise = null;
    function getAssetCache() {
      if (assetCachePromise) return assetCachePromise;
      if (typeof caches === 'undefined') {
        assetCachePromise = Promise.resolve(null);
      } else {
        assetCachePromise = caches.open(ASSET_CACHE_NAME).catch(function() { return null; });
      }
      return assetCachePromise;
    }

    async function fetchCachedBinary(url, contentType) {
      const cache = await getAssetCache();
      if (cache) {
        try {
          const hit = await cache.match(url);
          if (hit && hit.ok) {
            return await hit.arrayBuffer();
          }
        } catch {
          // ignore cache read failure
        }
      }
      try {
        const res = await origFetch(url);
        if (!res.ok) return null;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) return null;
        const buf = await res.arrayBuffer();
        if (cache) {
          try {
            await cache.put(
              url,
              new Response(buf.slice(0), {
                status: 200,
                headers: { 'Content-Type': contentType }
              })
            );
          } catch {
            // ignore quota errors
          }
        }
        return buf;
      } catch {
        return null;
      }
    }

    self.fetch = async function(input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (!/^https?:\\/\\//i.test(url)) {
        throw new Error('TeX resource not found locally: ' + url);
      }
      if (url.includes('/tex_files/') && url.endsWith('.gz')) {
        try {
          self.postMessage({ type: 'tex-activity' });
        } catch {
          // ignore
        }
        let promise = texGzCache.get(url);
        if (!promise) {
          promise = fetchCachedBinary(url, 'application/gzip');
          texGzCache.set(url, promise);
        }
        const buf = await promise;
        if (!buf) {
          throw new Error('TeX resource missing: ' + url);
        }
        return new Response(buf.slice(0), {
          status: 200,
          headers: { 'Content-Type': 'application/gzip' }
        });
      }
      if (url.endsWith('/core.dump.gz') || url.endsWith('/tex.wasm.gz')) {
        const ct = url.endsWith('.wasm.gz') ? 'application/wasm' : 'application/gzip';
        let buf = null;
        if (url.endsWith('/core.dump.gz') && CUSTOM_DUMP_URL) {
          buf = await fetchCachedBinary(CUSTOM_DUMP_URL, ct);
        }
        if (!buf) {
          buf = await fetchCachedBinary(url, ct);
        }
        if (!buf) {
          throw new Error('Failed to load TeX core asset: ' + (CUSTOM_DUMP_URL || url));
        }
        return new Response(buf, {
          status: 200,
          headers: { 'Content-Type': ct }
        });
      }
      const res = await origFetch(input, init);
      if (!res.ok) {
        throw new Error('Failed to fetch TeX resource (' + res.status + '): ' + url);
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('TeX resource missing (received HTML fallback): ' + url);
      }
      return res;
    };

    let pendingTexifyArgs = null;

    self.addEventListener('message', function(ev) {
      if (ev.data && ev.data.type === 'prefetch-pgfplots') {
        for (const f of PGF_FILES) {
          const url = TIKZ_BASE + '/tex_files/' + f;
          if (!texGzCache.has(url)) {
            texGzCache.set(url, fetchCachedBinary(url, 'application/gzip'));
          }
        }
      } else if (ev.data && ev.data.type === 'run' && ev.data.method === 'texify' && Array.isArray(ev.data.args)) {
        pendingTexifyArgs = ev.data.args;
      }
    });

    // Support TZDX v1 precompiled Asyncify memory snapshots (e.g. core-pgfplots.dump.gz)
    if (typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function') {
      const origInstantiate = WebAssembly.instantiate.bind(WebAssembly);
      const STAMP_OFFSET = 2450 * 65536;
      const TZDX_MAGIC = 0x58445a54;
      const utf8 = new TextEncoder();

      const decodeMemStr = function(u8, ptr, len) {
        let out = '';
        for (let i = 0; i < len; i++) {
          const b = u8[ptr + i];
          if (b === 0) break;
          out += String.fromCharCode(b);
        }
        return out;
      };

      const wrappedInstantiate = async function(mod, imports) {
        const mem = imports && imports.env && imports.env.memory;
        const origLib = imports && imports.library;
        if (!mem || !origLib || mem.buffer.byteLength < STAMP_OFFSET + 16) {
          return origInstantiate(mod, imports);
        }

        const dv = new DataView(mem.buffer, STAMP_OFFSET, 16);
        if (dv.getUint32(0, true) !== TZDX_MAGIC || dv.getUint32(4, true) !== 1) {
          return origInstantiate(mod, imports);
        }

        const frozenStackPtr = dv.getUint32(8, true);
        const asyncifyD = dv.getUint32(12, true);
        const memU8 = new Uint8Array(mem.buffer);
        memU8.fill(0, STAMP_OFFSET, STAMP_OFFSET + 16);

        const texArgs = pendingTexifyArgs || ['', {}];
        const rawBody = typeof texArgs[0] === 'string' ? texArgs[0] : '';
        const opts = (texArgs[1] && typeof texArgs[1] === 'object') ? texArgs[1] : {};
        let pkgs = {};
        try {
          pkgs = opts.texPackages ? JSON.parse(opts.texPackages) : {};
        } catch {
          pkgs = {};
        }
        const pkgStr = Object.entries(pkgs)
          .map(function(entry) {
            return '\\\\usepackage' + (entry[1] ? '[' + entry[1] + ']' : '') + '{' + entry[0] + '}';
          })
          .join('');
        const libStr = opts.tikzLibraries ? '\\\\usetikzlibrary{' + opts.tikzLibraries + '}' : '';
        const preStr = opts.addToPreamble || '';
        const jobContent = utf8.encode(pkgStr + libStr + preStr + '\\\\begin{document}\\n' + rawBody + '\\n');
        origLib.writeFileSync('__tikz_job__.tex', jobContent);

        // Occupy origLib slot 0 with TTY: so proxied files receive descriptor >= 1
        const scratchSave = memU8.slice(1024, 1028);
        memU8.set(utf8.encode('TTY:'), 1024);
        origLib.rewrite(4, 1024);
        memU8.set(scratchSave, 1024);

        const vFiles = new Map();
        let nextVfd = 120;
        const openOrigProxy = function(origFd) {
          if (origFd < 0) return -1;
          const vfd = nextVfd++;
          vFiles.set(vfd, { kind: 'orig', origFd: origFd });
          return vfd;
        };

        vFiles.set(0, { kind: 'stdout' });
        vFiles.set(2, {
          kind: 'buf',
          content: utf8.encode('\\n\\\\end{document}\\n'),
          pos: 0,
          eof: false,
          eoln: true,
          erstat: 0
        });
        vFiles.set(3, { kind: 'log', erstat: 0, eof: false, eoln: false });

        let origExports = null;
        let rewindingFromSnapshot = false;
        let didInitialRewind = false;
        const stopRewindIfNeeded = function() {
          if (rewindingFromSnapshot) {
            rewindingFromSnapshot = false;
            origExports.asyncify_stop_rewind();
          }
        };

        const wrappedLib = Object.assign({}, origLib, {
          getfilesize: function(len, ptr) {
            stopRewindIfNeeded();
            void decodeMemStr;
            return origLib.getfilesize(len, ptr);
          },
          reset: function(len, ptr) {
            stopRewindIfNeeded();
            return openOrigProxy(origLib.reset(len, ptr));
          },
          rewrite: function(len, ptr) {
            return openOrigProxy(origLib.rewrite(len, ptr));
          },
          eof: function(fd) {
            const rec = vFiles.get(fd);
            if (!rec) return origLib.eof(fd);
            if (rec.kind === 'orig') return origLib.eof(rec.origFd);
            return rec.eof ? 1 : 0;
          },
          eoln: function(fd) {
            const rec = vFiles.get(fd);
            if (!rec) return origLib.eoln(fd);
            if (rec.kind === 'orig') return origLib.eoln(rec.origFd);
            return rec.eoln ? 1 : 0;
          },
          erstat: function(fd) {
            const rec = vFiles.get(fd);
            if (!rec) return origLib.erstat(fd);
            if (rec.kind === 'orig') return origLib.erstat(rec.origFd);
            return rec.erstat;
          },
          close: function(fd) {
            const rec = vFiles.get(fd);
            if (!rec) return origLib.close(fd);
            if (rec.kind === 'orig') return origLib.close(rec.origFd);
            return 0;
          },
          inputln: function(fd, bypassEoln, bufPtr, firstPtr, lastPtr, _r, bufSize) {
            const rec = vFiles.get(fd);
            if (!rec) return origLib.inputln(fd, bypassEoln, bufPtr, firstPtr, lastPtr, _r, bufSize);
            if (rec.kind === 'orig') {
              return origLib.inputln(rec.origFd, bypassEoln, bufPtr, firstPtr, lastPtr, _r, bufSize);
            }
            const firstU32 = new Uint32Array(mem.buffer, firstPtr, 4);
            const lastU32 = new Uint32Array(mem.buffer, lastPtr, 4);
            lastU32[0] = firstU32[0];
            if (bypassEoln && !rec.eof && rec.eoln) rec.pos++;
            if (rec.eof || rec.pos >= rec.content.length) {
              rec.eof = true;
              return false;
            }
            let nl = rec.content.indexOf(10, rec.pos);
            if (nl < 0) nl = rec.content.length;
            const buf = new Uint8Array(mem.buffer, bufPtr, bufSize);
            buf.subarray(firstU32[0]).set(rec.content.subarray(rec.pos, nl));
            lastU32[0] = firstU32[0] + (nl - rec.pos);
            while (lastU32[0] > firstU32[0] && buf[lastU32[0] - 1] === 32) lastU32[0]--;
            rec.pos = nl;
            rec.eoln = true;
            return true;
          },
          get: function(fd, ptr, count) {
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'orig') return origLib.get(rec.origFd, ptr, count);
            return origLib.get(fd, ptr, count);
          },
          put: function(fd, ptr, count) {
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'orig') return origLib.put(rec.origFd, ptr, count);
            if (rec && (rec.kind === 'stdout' || rec.kind === 'log')) return;
            return origLib.put(fd, ptr, count);
          },
          printChar: function(fd, ch) {
            if (fd <= 0) return origLib.printChar(-1, ch);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printChar(rec.origFd, ch);
            return origLib.printChar(fd, ch);
          },
          printString: function(fd, ptr) {
            if (fd <= 0) return origLib.printString(-1, ptr);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printString(rec.origFd, ptr);
            return origLib.printString(fd, ptr);
          },
          printInteger: function(fd, val) {
            if (fd <= 0) return origLib.printInteger(-1, val);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printInteger(rec.origFd, val);
            return origLib.printInteger(fd, val);
          },
          printNewline: function(fd, ptr) {
            if (fd <= 0) return origLib.printNewline(-1, ptr);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printNewline(rec.origFd, ptr);
            return origLib.printNewline(fd, ptr);
          },
          printFloat: function(fd, val) {
            if (fd <= 0) return origLib.printFloat(-1, val);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printFloat(rec.origFd, val);
            return origLib.printFloat(fd, val);
          },
          printBoolean: function(fd, val) {
            if (fd <= 0) return origLib.printBoolean(-1, val);
            const rec = vFiles.get(fd);
            if (rec && rec.kind === 'log') return;
            if (rec && rec.kind === 'orig') return origLib.printBoolean(rec.origFd, val);
            return origLib.printBoolean(fd, val);
          }
        });

        const res = await origInstantiate(mod, Object.assign({}, imports, { library: wrappedLib }));
        origExports = res.instance.exports;
        const wrappedExports = Object.assign({}, origExports, {
          main: function() {
            if (!didInitialRewind) {
              didInitialRewind = true;
              rewindingFromSnapshot = true;
              origExports.setStackPointer(frozenStackPtr);
              origExports.asyncify_start_rewind(asyncifyD);
            }
            origExports.main();
          }
        });
        return {
          module: res.module,
          instance: { exports: wrappedExports }
        };
      };

      try {
        WebAssembly.instantiate = wrappedInstantiate;
      } catch {
        // Fallback if WebAssembly namespace property is non-writable
      }
    }

    importScripts(TIKZ_BASE + '/run-tex.js');
  `;
}
function deserializeWorkerError(errPayload) {
    if (!errPayload)
        return new Error('Unknown TikZ worker error');
    if (errPayload instanceof Error)
        return errPayload;
    if (typeof errPayload === 'string')
        return new Error(errPayload);
    const err = new Error(errPayload.message || 'TikZ compilation failed');
    if (errPayload.name)
        err.name = errPayload.name;
    if (errPayload.stack)
        err.stack = errPayload.stack;
    return err;
}
function destroyWorker(inst) {
    if (!inst || inst.dead)
        return;
    inst.dead = true;
    inst.onConsole = undefined;
    inst.onActivity = undefined;
    for (const [, p] of inst.pending) {
        p.reject(new Error('TikZ worker terminated'));
    }
    inst.pending.clear();
    try {
        inst.worker.terminate();
    }
    catch {
        // ignore
    }
    try {
        URL.revokeObjectURL(inst.blobUrl);
    }
    catch {
        // ignore
    }
}
function createWorker(baseUrl, customDumpUrl) {
    const id = ++workerSeq;
    const blob = new Blob([buildWorkerBootstrap(baseUrl, customDumpUrl)], {
        type: 'application/javascript'
    });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    const inst = {
        id,
        worker,
        blobUrl,
        ready: Promise.resolve(),
        isReady: false,
        dead: false,
        nextUid: 1,
        pending: new Map(),
        pgfplotsPrefetched: false
    };
    inst.ready = new Promise((resolveReady, rejectReady) => {
        let initSettled = false;
        const failAll = (err) => {
            if (!initSettled) {
                initSettled = true;
                rejectReady(err);
            }
            for (const [, p] of inst.pending) {
                p.reject(err);
            }
            inst.pending.clear();
            destroyWorker(inst);
        };
        worker.onerror = (ev) => {
            failAll(new Error(ev.message || 'TikZ Web Worker crashed'));
        };
        worker.onmessage = (ev) => {
            if (inst.dead)
                return;
            const data = ev.data;
            if (typeof data === 'string') {
                inst.onConsole?.(data);
                return;
            }
            if (!data || typeof data !== 'object')
                return;
            if (data.type === 'tex-activity') {
                inst.onActivity?.();
                return;
            }
            if (data.type === 'init') {
                const uid = inst.nextUid++;
                inst.pending.set(uid, {
                    resolve: () => {
                        inst.isReady = true;
                        hasEverLoaded = true;
                        if (!initSettled) {
                            initSettled = true;
                            resolveReady();
                        }
                    },
                    reject: (err) => {
                        if (!initSettled) {
                            initSettled = true;
                            rejectReady(err);
                        }
                    }
                });
                worker.postMessage({ type: 'run', uid, method: 'load', args: [baseUrl] });
                return;
            }
            if (data.type === 'result' && data.complete && typeof data.uid === 'number') {
                const rpc = inst.pending.get(data.uid);
                if (rpc) {
                    inst.pending.delete(data.uid);
                    rpc.resolve(data.payload);
                }
                return;
            }
            if (data.type === 'error' && typeof data.uid === 'number') {
                const rpc = inst.pending.get(data.uid);
                if (rpc) {
                    inst.pending.delete(data.uid);
                    rpc.reject(deserializeWorkerError(data.error));
                }
                return;
            }
            if (data.type === 'uncaughtError') {
                failAll(deserializeWorkerError(data.error));
            }
        };
    });
    return inst;
}
function resolveClientAssetUrl(rawUrl) {
    if (!rawUrl)
        return '';
    if (/^https?:\/\//i.test(rawUrl))
        return rawUrl;
    if (typeof window !== 'undefined' && window.location?.origin) {
        try {
            return new URL(rawUrl, window.location.origin).href;
        }
        catch {
            return rawUrl;
        }
    }
    return rawUrl;
}
function scheduleStandbyPrewarm() {
    if (!config.enableStandbyPrewarm ||
        !hasEverLoaded ||
        typeof window === 'undefined' ||
        (standbyWorker && !standbyWorker.dead)) {
        return;
    }
    setTimeout(async () => {
        if (standbyWorker && !standbyWorker.dead)
            return;
        try {
            const baseUrl = await resolveBaseUrl();
            if (standbyWorker && !standbyWorker.dead)
                return;
            const worker = createWorker(baseUrl, resolveClientAssetUrl(config.dumpUrl));
            standbyWorker = worker;
            await worker.ready;
        }
        catch {
            if (standbyWorker?.dead)
                standbyWorker = null;
        }
    }, 150);
}
async function acquireLaneWorker(lane, prefetchPgfplots) {
    const baseUrl = await resolveBaseUrl();
    let worker = laneWorkers[lane];
    const targetDump = resolveClientAssetUrl(lane === 'heavy' ? config.pgfplotsDumpUrl || config.dumpUrl : config.dumpUrl);
    if (!worker || worker.dead) {
        if (standbyWorker && !standbyWorker.dead && !targetDump) {
            worker = standbyWorker;
            standbyWorker = null;
        }
        else {
            worker = createWorker(baseUrl, targetDump);
        }
        laneWorkers[lane] = worker;
    }
    await worker.ready;
    if (prefetchPgfplots && !worker.pgfplotsPrefetched && !config.pgfplotsDumpUrl) {
        worker.pgfplotsPrefetched = true;
        worker.worker.postMessage({ type: 'prefetch-pgfplots' });
    }
    scheduleStandbyPrewarm();
    return worker;
}
function releaseFailedLaneWorker(lane) {
    const w = laneWorkers[lane];
    if (w) {
        destroyWorker(w);
        laneWorkers[lane] = null;
    }
}
export function warmupTikzEngine() {
    if (typeof window === 'undefined')
        return;
    void ensureTikzFontsLoaded();
    void acquireLaneWorker('fastA', false).catch(() => { });
}
function runTexifyInWorker(inst, body, dataset, onConsole, onActivity) {
    return new Promise((resolve, reject) => {
        if (inst.dead || !inst.isReady) {
            reject(new Error('Worker is not ready'));
            return;
        }
        const uid = inst.nextUid++;
        inst.onConsole = onConsole;
        inst.onActivity = onActivity;
        inst.pending.set(uid, {
            resolve: (svg) => {
                inst.onConsole = undefined;
                inst.onActivity = undefined;
                resolve(svg);
            },
            reject: (err) => {
                inst.onConsole = undefined;
                inst.onActivity = undefined;
                reject(err);
            }
        });
        inst.worker.postMessage({
            type: 'run',
            uid,
            method: 'texify',
            args: [body, dataset]
        });
    });
}
// ============================================================================
// Dual-Lane Priority Queue + Batch-First with Binary-Split Fallback
// ============================================================================
const FATAL_TEX_PATTERNS = [
    /^!\s+/m,
    /Emergency stop/i,
    /Runaway argument/i,
    /Paragraph ended before/i,
    /No room for a new/i,
    /Fatal error/i
];
const fastQueue = [];
const heavyQueue = [];
const activeByCacheKey = new Map();
const activeRuns = {
    fastA: null,
    fastB: null,
    heavy: null
};
function updateStateCounters() {
    const runningCount = (activeRuns.fastA?.tasks.length ?? 0) +
        (activeRuns.fastB?.tasks.length ?? 0) +
        (activeRuns.heavy?.tasks.length ?? 0);
    tikzLogState.activeTasks = fastQueue.length + heavyQueue.length + runningCount;
    tikzLogState.fastBusy = activeRuns.fastA !== null || activeRuns.fastB !== null;
    tikzLogState.heavyBusy = activeRuns.heavy !== null;
}
function getEffectivePriority(task) {
    return task.waiters.some((w) => w.priority === 'high') ? 1 : 0;
}
function sortLaneQueue(q) {
    q.sort((a, b) => getEffectivePriority(b) - getEffectivePriority(a));
}
function isHeavyPrepared(prepared, rawCode) {
    return (prepared.texPackages['pgfplots'] !== undefined ||
        rawCode.includes('\\addplot3') ||
        rawCode.includes('surf') ||
        rawCode.includes('contour'));
}
function broadcastTaskLog(tasks, msg) {
    for (const t of tasks) {
        t.logBuffer.push(msg);
        if (t.logBuffer.length > 200)
            t.logBuffer.shift();
        for (const w of t.waiters) {
            w.onLog?.(msg);
        }
    }
}
function repairUnclosedInnerSvgs(html) {
    const tagRegex = /<\/?svg\b[^>]*>/gi;
    const tokens = [];
    let match;
    while ((match = tagRegex.exec(html)) !== null) {
        const tag = match[0];
        const isClose = tag.startsWith('</');
        const isSelfClosing = !isClose && /\/>\s*$/.test(tag);
        tokens.push({
            isClose,
            isSelfClosing,
            start: match.index,
            end: match.index + tag.length
        });
    }
    let remainingCloses = tokens.filter((t) => t.isClose).length;
    const stack = [];
    const toStrip = [];
    for (const tok of tokens) {
        if (!tok.isClose) {
            if (!tok.isSelfClosing) {
                stack.push({ start: tok.start, end: tok.end });
            }
            continue;
        }
        remainingCloses--;
        if (stack.length === 0)
            continue;
        // dvi2html sometimes emits spurious inner <svg version="1.1"...> tags on empty tikz-cd
        // matrix cells without a matching </svg>. Keep the outermost <svg> for the final </svg>.
        if (remainingCloses === 0 && stack.length > 1) {
            const outer = stack[0];
            for (let i = 1; i < stack.length; i++) {
                toStrip.push(stack[i]);
            }
            stack.length = 0;
            void outer;
        }
        else {
            stack.pop();
        }
    }
    if (toStrip.length === 0)
        return html;
    toStrip.sort((a, b) => a.start - b.start);
    let out = '';
    let cursor = 0;
    for (const span of toStrip) {
        out += html.slice(cursor, span.start);
        cursor = span.end;
    }
    out += html.slice(cursor);
    return out;
}
function extractTopLevelSvgs(html, expectedCount) {
    const parse = (source) => {
        const svgs = [];
        const tagRegex = /<\/?svg\b[^>]*>/gi;
        let depth = 0;
        let startIdx = -1;
        let match;
        while ((match = tagRegex.exec(source)) !== null) {
            const tag = match[0];
            const isClose = tag.startsWith('</');
            const isSelfClosing = !isClose && /\/>\s*$/.test(tag);
            if (!isClose) {
                if (depth === 0)
                    startIdx = match.index;
                if (!isSelfClosing)
                    depth++;
                else if (depth === 0) {
                    svgs.push(source.slice(startIdx, match.index + tag.length));
                    startIdx = -1;
                }
            }
            else if (depth > 0) {
                depth--;
                if (depth === 0 && startIdx !== -1) {
                    svgs.push(source.slice(startIdx, match.index + tag.length));
                    startIdx = -1;
                }
            }
        }
        return svgs;
    };
    const initial = parse(html);
    if (expectedCount === 1 && initial.length === 0) {
        const repaired = repairUnclosedInnerSvgs(html);
        if (repaired !== html) {
            return parse(repaired);
        }
    }
    return initial;
}
function buildBatchPayload(tasks) {
    if (tasks.length === 1) {
        const p = tasks[0].prepared;
        return {
            body: p.body,
            texPackages: p.texPackages,
            tikzLibraries: p.tikzLibraries,
            addToPreamble: p.addToPreamble
        };
    }
    const texPackages = {};
    const libs = new Set();
    const preambleLines = new Set();
    for (const t of tasks) {
        Object.assign(texPackages, t.prepared.texPackages);
        if (t.prepared.tikzLibraries) {
            for (const l of t.prepared.tikzLibraries.split(',')) {
                if (l.trim())
                    libs.add(l.trim());
            }
        }
        for (const line of t.prepared.addToPreamble.split('\n')) {
            const trimmed = line.trim();
            if (trimmed)
                preambleLines.add(trimmed);
        }
    }
    return {
        body: tasks.map((t) => t.prepared.body).join('\n\n'),
        texPackages,
        tikzLibraries: Array.from(libs).join(','),
        addToPreamble: Array.from(preambleLines).join('\n') + '\n'
    };
}
function settleSingleSuccess(task, svg) {
    if (task.settled)
        return;
    task.settled = true;
    activeByCacheKey.delete(task.cacheKey);
    for (const w of task.waiters) {
        w.resolve(svg);
    }
    task.waiters = [];
}
function settleSingleFailure(task, reason) {
    if (task.settled)
        return;
    task.settled = true;
    activeByCacheKey.delete(task.cacheKey);
    addGlobalLog(`Task ${task.taskId} failed: ${reason}`, 'error');
    const tail = task.logBuffer.slice(-12).join('\n');
    const fullReason = tail && !reason.includes(tail) ? `${reason}\n\nLogs:\n${tail}` : reason;
    for (const w of task.waiters) {
        w.reject(fullReason);
    }
    task.waiters = [];
}
function pullNextBatchForLane(lane) {
    let sourceQueue = lane === 'heavy' ? heavyQueue : fastQueue;
    if (sourceQueue.length === 0 && lane === 'heavy' && fastQueue.length > 0) {
        // Work-stealing: idle heavy lane can pick up fast tasks without starving fast lane
        sourceQueue = fastQueue;
    }
    if (sourceQueue.length === 0)
        return [];
    sortLaneQueue(sourceQueue);
    // Drop aborted / waiterless tasks at head
    while (sourceQueue.length > 0 && (sourceQueue[0].aborted || sourceQueue[0].waiters.length === 0)) {
        const dead = sourceQueue.shift();
        activeByCacheKey.delete(dead.cacheKey);
        dead.settled = true;
    }
    if (sourceQueue.length === 0)
        return [];
    const first = sourceQueue.shift();
    if (!config.enableBatching || !first.batchable || first.disableBatch) {
        return [first];
    }
    const batch = [first];
    const remaining = [];
    for (const candidate of sourceQueue) {
        if (batch.length < MAX_BATCH_SIZE &&
            !candidate.aborted &&
            candidate.waiters.length > 0 &&
            candidate.batchable &&
            !candidate.disableBatch &&
            candidate.isHeavy === first.isHeavy) {
            batch.push(candidate);
        }
        else {
            remaining.push(candidate);
        }
    }
    sourceQueue.length = 0;
    sourceQueue.push(...remaining);
    return batch;
}
async function runLaneLoop(lane) {
    if (activeRuns[lane])
        return;
    const batch = pullNextBatchForLane(lane);
    if (batch.length === 0) {
        updateStateCounters();
        return;
    }
    const run = {
        lane,
        tasks: batch,
        aborted: false,
        settled: false
    };
    activeRuns[lane] = run;
    updateStateCounters();
    const isHeavyBatch = batch.some((t) => t.isHeavy);
    const hasPgfplots = batch.some((t) => t.prepared.texPackages['pgfplots'] !== undefined);
    const perItemBudget = isHeavyBatch ? config.heavyTimeoutMs : config.timeoutMs;
    const maxAllowed = isHeavyBatch ? Math.max(config.heavyTimeoutMs, 180000) : 45000;
    const runTimeoutMs = batch.length === 1
        ? Math.max(batch[0].timeoutMs, isHeavyBatch ? config.heavyTimeoutMs : config.timeoutMs)
        : Math.min(maxAllowed, perItemBudget + (batch.length - 1) * 15000);
    const idleTimeoutMs = isHeavyBatch
        ? Math.max(config.idleTimeoutMs, DEFAULT_HEAVY_IDLE_TIMEOUT_MS)
        : DEFAULT_FAST_IDLE_TIMEOUT_MS;
    try {
        await ensureTikzFontsLoaded();
        broadcastTaskLog(batch, batch.length > 1
            ? `Initializing batch compilation (${batch.length} diagrams)...`
            : 'Initializing TikZ WebAssembly worker...');
        const worker = await acquireLaneWorker(lane, hasPgfplots);
        if (run.aborted || batch.every((t) => t.aborted || t.waiters.length === 0)) {
            throw new Error('Aborted before execution');
        }
        const payload = buildBatchPayload(batch);
        broadcastTaskLog(batch, batch.length > 1
            ? `Compiling batch of ${batch.length} diagrams on ${lane} lane...`
            : `Compiling TikZ diagram on ${lane} lane...`);
        let killedByFatalLog = false;
        const rawHtml = await new Promise((resolve, reject) => {
            run.abortReject = reject;
            const resetIdleWatchdog = () => {
                if (run.settled)
                    return;
                if (run.idleTimer)
                    clearTimeout(run.idleTimer);
                run.idleTimer = setTimeout(() => {
                    if (!run.settled) {
                        reject(new Error(`Compilation stalled with no TeX activity for ${Math.round(idleTimeoutMs / 1000)}s. Worker terminated.`));
                    }
                }, idleTimeoutMs);
            };
            run.timer = setTimeout(() => {
                if (!run.settled) {
                    reject(new Error(`Compilation exceeded max limit of ${Math.round(runTimeoutMs / 1000)}s. Worker terminated.`));
                }
            }, runTimeoutMs);
            resetIdleWatchdog();
            runTexifyInWorker(worker, payload.body, {
                texPackages: JSON.stringify(payload.texPackages),
                tikzLibraries: payload.tikzLibraries,
                addToPreamble: payload.addToPreamble,
                showConsole: 'true'
            }, (line) => {
                if (run.settled)
                    return;
                resetIdleWatchdog();
                if (!line.includes('[vite]')) {
                    addGlobalLog(`[${lane}] ${line}`, 'worker');
                    broadcastTaskLog(batch, line);
                }
                if (FATAL_TEX_PATTERNS.some((pat) => pat.test(line))) {
                    killedByFatalLog = true;
                    reject(new Error(line));
                }
            }, () => {
                resetIdleWatchdog();
            })
                .then((res) => {
                if (!killedByFatalLog)
                    resolve(res);
            })
                .catch((err) => {
                if (!killedByFatalLog)
                    reject(err);
            });
        });
        run.settled = true;
        if (run.timer)
            clearTimeout(run.timer);
        if (run.idleTimer)
            clearTimeout(run.idleTimer);
        if (run.orphanTimer)
            clearTimeout(run.orphanTimer);
        const svgs = extractTopLevelSvgs(rawHtml, batch.length);
        if (svgs.length !== batch.length) {
            throw new Error(`Expected ${batch.length} SVG(s) from compilation, got ${svgs.length}.`);
        }
        const escapeXmlText = (text) => text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
        const CJK_FONT_STACK = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', system-ui, sans-serif";
        const restoreUnicodeSvgText = (svg, unicodeTokens) => {
            if (unicodeTokens.length === 0)
                return svg;
            return svg.replace(/<!--cjk:(\d+):([0-9.]+)-->\s*<text\b([^>]*)>[^<]*<\/text>/g, (full, idStr, _w, attrs) => {
                const id = Number(idStr);
                const original = unicodeTokens[id];
                if (original === undefined)
                    return full;
                const updatedAttrs = /font-family=["'][^"']*["']/i.test(attrs)
                    ? attrs.replace(/font-family=["'][^"']*["']/i, `font-family="${CJK_FONT_STACK}"`)
                    : `${attrs} font-family="${CJK_FONT_STACK}"`;
                return `<text${updatedAttrs}>${escapeXmlText(original)}</text>`;
            });
        };
        await Promise.all(batch.map(async (task, i) => {
            const restored = restoreUnicodeSvgText(svgs[i], task.prepared.unicodeTokens);
            const namespaced = namespaceSvgIds(restored, task.cacheKey);
            await setCachedSvg(task.cacheKey, namespaced);
            settleSingleSuccess(task, namespaced);
        }));
    }
    catch (err) {
        run.settled = true;
        if (run.timer)
            clearTimeout(run.timer);
        if (run.idleTimer)
            clearTimeout(run.idleTimer);
        if (run.orphanTimer)
            clearTimeout(run.orphanTimer);
        releaseFailedLaneWorker(lane);
        const reason = err?.message || String(err) || 'TikZ compilation failed';
        const liveTasks = batch.filter((t) => !t.aborted && t.waiters.length > 0);
        if (liveTasks.length === 0) {
            for (const t of batch) {
                activeByCacheKey.delete(t.cacheKey);
                t.settled = true;
            }
        }
        else if (batch.length > 1) {
            // Binary-split fallback: isolate any failing diagram so healthy ones succeed fast
            addGlobalLog(`Batch of ${batch.length} failed (${reason}). Splitting to isolate error...`, 'error');
            const mid = Math.ceil(liveTasks.length / 2);
            const left = liveTasks.slice(0, mid);
            const right = liveTasks.slice(mid);
            // If only 1 item remains in a split, mark disableBatch so it runs cleanly solo
            if (left.length === 1)
                left[0].disableBatch = true;
            if (right.length === 1)
                right[0].disableBatch = true;
            const targetQueue = lane === 'heavy' ? heavyQueue : fastQueue;
            // Push to front so split halves finish before later queued items
            targetQueue.unshift(...left, ...right);
            broadcastTaskLog(liveTasks, `Batch interrupted (${reason}). Re-running in smaller isolated groups...`);
        }
        else {
            settleSingleFailure(batch[0], reason);
        }
    }
    finally {
        activeRuns[lane] = null;
        updateStateCounters();
        scheduleStandbyPrewarm();
        pumpAllLanes();
    }
}
let pumpTimer = null;
function pumpAllLanes() {
    if (!activeRuns.fastA && fastQueue.length > 0) {
        void runLaneLoop('fastA');
    }
    if (!activeRuns.fastB && fastQueue.length > 0) {
        void runLaneLoop('fastB');
    }
    if (!activeRuns.heavy && (heavyQueue.length > 0 || fastQueue.length > 0)) {
        void runLaneLoop('heavy');
    }
}
function schedulePump() {
    if (pumpTimer)
        return;
    pumpTimer = setTimeout(() => {
        pumpTimer = null;
        pumpAllLanes();
    }, 25);
}
function findActiveRunForTask(task) {
    for (const lane of ALL_LANES) {
        if (activeRuns[lane]?.tasks.includes(task))
            return activeRuns[lane];
    }
    return null;
}
function abortActiveRun(run, reason) {
    if (run.settled)
        return;
    run.aborted = true;
    run.settled = true;
    if (run.timer)
        clearTimeout(run.timer);
    if (run.idleTimer)
        clearTimeout(run.idleTimer);
    if (run.orphanTimer)
        clearTimeout(run.orphanTimer);
    releaseFailedLaneWorker(run.lane);
    run.abortReject?.(new Error(reason));
}
export function enqueueTikzTask(options) {
    const prepared = prepareTikzInput(options.code, options.meta, config.globalPreamble);
    const cacheKey = hashString(prepared.cacheSignature);
    const waiterId = Math.random().toString(36).slice(2, 9);
    const priority = options.priority ?? 'high';
    // 0. Fast structural syntax pre-check (catches unclosed braces/parens/envs in <1ms)
    if (config.enableSyntaxPrecheck) {
        const validation = validateTikzSyntax(options.code);
        if (!validation.valid) {
            const formatted = validation.issues
                .map((iss) => `Syntax Error (line ${iss.line}, col ${iss.column}): ${iss.message}`)
                .join('\n');
            addGlobalLog(`Pre-check rejected task: ${formatted}`, 'error');
            return {
                taskId: `lint_${waiterId}`,
                cacheKey,
                promise: Promise.reject(formatted),
                cancel: () => { },
                setPriority: () => { }
            };
        }
    }
    // 1. Synchronous memory cache hit
    const memSvg = getMemoryCachedSvg(cacheKey);
    if (memSvg) {
        addGlobalLog('Memory cache hit.', 'info');
        return {
            taskId: `mem_${waiterId}`,
            cacheKey,
            promise: Promise.resolve(memSvg),
            cancel: () => { },
            setPriority: () => { }
        };
    }
    let cancelledEarly = false;
    let innerCancel = null;
    let innerSetPriority = null;
    const promise = (async () => {
        // 2. Persistent IndexedDB cache hit
        const idbSvg = await getCachedSvg(cacheKey);
        if (idbSvg) {
            addGlobalLog('IndexedDB cache hit.', 'info');
            return idbSvg;
        }
        if (cancelledEarly) {
            throw 'Cancelled before queuing';
        }
        return new Promise((resolve, reject) => {
            const existing = activeByCacheKey.get(cacheKey);
            const waiter = {
                waiterId,
                priority,
                resolve,
                reject,
                onLog: options.onLog
            };
            const validation = validateTikzSyntax(options.code);
            const heavy = isHeavyPrepared(prepared, options.code);
            const targetQueue = heavy ? heavyQueue : fastQueue;
            if (existing && !existing.settled) {
                existing.waiters.push(waiter);
                const run = findActiveRunForTask(existing);
                if (run?.orphanTimer) {
                    clearTimeout(run.orphanTimer);
                    run.orphanTimer = undefined;
                }
                sortLaneQueue(fastQueue);
                sortLaneQueue(heavyQueue);
            }
            else {
                const timeoutMs = options.meta?.timeoutMs ?? (heavy ? config.heavyTimeoutMs : config.timeoutMs);
                const task = {
                    taskId: waiterId,
                    cacheKey,
                    rawCode: options.code,
                    prepared,
                    meta: options.meta,
                    isHeavy: heavy,
                    batchable: validation.batchable && prepared.unicodeTokens.length === 0,
                    timeoutMs,
                    waiters: [waiter],
                    logBuffer: [],
                    aborted: false,
                    settled: false
                };
                activeByCacheKey.set(cacheKey, task);
                targetQueue.push(task);
                updateStateCounters();
            }
            const taskRef = activeByCacheKey.get(cacheKey);
            innerSetPriority = (nextPriority) => {
                waiter.priority = nextPriority;
                sortLaneQueue(fastQueue);
                sortLaneQueue(heavyQueue);
            };
            innerCancel = () => {
                const idx = taskRef.waiters.findIndex((w) => w.waiterId === waiterId);
                if (idx !== -1) {
                    taskRef.waiters.splice(idx, 1);
                    waiter.reject('Cancelled');
                }
                if (taskRef.waiters.length === 0 && !taskRef.settled) {
                    const activeRun = findActiveRunForTask(taskRef);
                    if (activeRun) {
                        const anyAlive = activeRun.tasks.some((t) => !t.aborted && t.waiters.length > 0);
                        if (!anyAlive) {
                            activeRun.orphanTimer = setTimeout(() => {
                                const stillNone = activeRun.tasks.every((t) => t.waiters.length === 0);
                                if (!activeRun.settled && stillNone) {
                                    for (const t of activeRun.tasks)
                                        t.aborted = true;
                                    abortActiveRun(activeRun, 'Aborted after leaving view.');
                                }
                            }, 700);
                        }
                    }
                    else {
                        taskRef.aborted = true;
                        taskRef.settled = true;
                        activeByCacheKey.delete(taskRef.cacheKey);
                        const fIdx = fastQueue.indexOf(taskRef);
                        if (fIdx !== -1)
                            fastQueue.splice(fIdx, 1);
                        const hIdx = heavyQueue.indexOf(taskRef);
                        if (hIdx !== -1)
                            heavyQueue.splice(hIdx, 1);
                        updateStateCounters();
                    }
                }
            };
            // Preempt orphaned active runs immediately when a new page's task arrives
            for (const lane of ALL_LANES) {
                const run = activeRuns[lane];
                if (run && !run.settled && run.tasks.every((t) => t.waiters.length === 0)) {
                    for (const t of run.tasks)
                        t.aborted = true;
                    abortActiveRun(run, 'Preempted by new page.');
                }
            }
            schedulePump();
        });
    })();
    return {
        taskId: waiterId,
        cacheKey,
        promise,
        cancel: () => {
            cancelledEarly = true;
            innerCancel?.();
        },
        setPriority: (p) => {
            innerSetPriority?.(p);
        }
    };
}
/**
 * Legacy-compatible helper for skipping/cancelling by raw TikZ code.
 */
export function skipTask(code) {
    for (const lane of ALL_LANES) {
        const run = activeRuns[lane];
        const hit = run?.tasks.find((t) => t.rawCode === code);
        if (run && hit) {
            hit.aborted = true;
            settleSingleFailure(hit, 'Skipped by user.');
            if (run.tasks.every((t) => t.aborted || t.waiters.length === 0)) {
                abortActiveRun(run, 'Skipped by user.');
            }
            return;
        }
    }
    for (const q of [fastQueue, heavyQueue]) {
        const idx = q.findIndex((t) => t.rawCode === code);
        if (idx !== -1) {
            const task = q.splice(idx, 1)[0];
            task.aborted = true;
            settleSingleFailure(task, 'Skipped by user before compilation.');
            updateStateCounters();
            return;
        }
    }
}
/**
 * Legacy-compatible promise helper.
 */
export function renderTikz(code, onLog) {
    return enqueueTikzTask({ code, onLog }).promise;
}
