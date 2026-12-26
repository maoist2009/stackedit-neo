// StackEdit Markdown Editor - Progressive Web App Service Worker
const CACHE_PREFIX = 'stackedit-pwa-';
const CACHE_VERSION = 'stackedit-pwa-v6';

const CORE_PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
  '/vditor/dist/index.css',
  '/vditor/dist/js/icons/ant.js',
  '/vditor/dist/js/lute/lute.min.js',
  '/vditor/dist/js/i18n/zh_CN.js',
  '/vditor/dist/css/content-theme/dark.css',
  '/vditor/dist/css/content-theme/light.css',
  '/vditor/dist/js/katex/katex.min.css',
  '/vditor/dist/js/katex/katex.min.js',
  '/vditor/dist/js/katex/mhchem.min.js',
  '/vditor/dist/js/highlight.js/highlight.min.js',
  '/vditor/dist/js/highlight.js/third-languages.js',
  '/vditor/dist/js/highlight.js/styles/github.min.css',
];

const OPTIONAL_PRECACHE_ASSETS = [
  '/vditor/dist/js/katex/fonts/KaTeX_AMS-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Caligraphic-Bold.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Fraktur-Bold.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Fraktur-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Main-Bold.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Main-BoldItalic.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Main-Italic.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Main-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Math-BoldItalic.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Math-Italic.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_SansSerif-Italic.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_SansSerif-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Script-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Size1-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Size2-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Size3-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Size4-Regular.woff2',
  '/vditor/dist/js/katex/fonts/KaTeX_Typewriter-Regular.woff2',
];

function isDevOrApiRequest(url) {
  const path = url.pathname;
  return (
    path.startsWith('/api/') ||
    path.startsWith('/auth/') ||
    path.startsWith('/@vite') ||
    path.startsWith('/@react-refresh') ||
    path.startsWith('/@id/') ||
    path.startsWith('/@fs/') ||
    path.startsWith('/src/') ||
    path.startsWith('/node_modules/') ||
    url.searchParams.has('t') ||
    url.searchParams.has('import')
  );
}

function isAssetExpectingNonHtml(path) {
  return /\.(js|mjs|css|woff2?|ttf|eot|svg|png|jpg|jpeg|webp|wasm|gz|dump|json|webmanifest)$/i.test(
    path
  );
}

function isVditorAsset(path) {
  return path.startsWith('/vditor/dist/');
}

function isImmutableBuildAsset(path) {
  return path.startsWith('/assets/') || isVditorAsset(path);
}

function isValidCacheableResponse(path, response) {
  if (!response || response.status !== 200) return false;
  const ct = response.headers.get('content-type') || '';
  if (isAssetExpectingNonHtml(path) && ct.includes('text/html')) return false;
  return true;
}

// Install event: Precache core assets strictly; optional assets best-effort
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const missingCore = [];

      await Promise.all(
        CORE_PRECACHE_ASSETS.map(async (asset) => {
          try {
            const resp = await fetch(asset, { cache: 'no-cache' });
            if (isValidCacheableResponse(asset, resp)) {
              await cache.put(asset, resp);
            } else {
              missingCore.push(`${asset} (status=${resp.status})`);
            }
          } catch (e) {
            missingCore.push(`${asset} (${e && e.message ? e.message : 'fetch error'})`);
          }
        })
      );

      if (missingCore.length > 0) {
        // Abort install so the previously installed working SW & cache stay active
        throw new Error(`[SW] Core precache failed: ${missingCore.join(', ')}`);
      }

      await Promise.all(
        OPTIONAL_PRECACHE_ASSETS.map(async (asset) => {
          try {
            const resp = await fetch(asset, { cache: 'no-cache' });
            if (isValidCacheableResponse(asset, resp)) {
              await cache.put(asset, resp);
            }
          } catch (e) {
            console.warn(`[SW] Optional precache skipped: ${asset}`, e);
          }
        })
      );

      await self.skipWaiting();
    })
  );
});

// Activate event: Clean up only previous stackedit-pwa-* caches (preserve TikZJax cache, etc.)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION) {
              return caches.delete(key);
            }
            return undefined;
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch event
self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Only handle http/https GET requests
  if (request.method !== 'GET' || !request.url.startsWith('http')) {
    return;
  }

  const url = new URL(request.url);

  // Never intercept cross-origin requests (e.g. GitHub / Gitea APIs),
  // authenticated requests, or explicit no-store requests
  if (
    url.origin !== self.location.origin ||
    request.cache === 'no-store' ||
    request.headers.has('Authorization') ||
    isDevOrApiRequest(url)
  ) {
    return;
  }

  // HTML navigation requests: Network-First with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_VERSION);
          const cached = await cache.match(request);
          if (cached) return cached;
          const rootCached = await cache.match('/');
          if (rootCached) return rootCached;
          const fallback = await cache.match('/index.html');
          return fallback || Response.error();
        })
    );
    return;
  }

  // Normalize Vditor asset keys (strip ?v=... query string so versioned requests hit precache)
  const vditorAsset = isVditorAsset(url.pathname);
  const cacheKey = vditorAsset ? url.pathname : request;
  const matchOptions = vditorAsset ? { ignoreSearch: true } : undefined;
  const immutableAsset = isImmutableBuildAsset(url.pathname);

  // Static assets: Cache-First scoped to CACHE_VERSION with strict MIME guard
  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cachedResponse = await cache.match(cacheKey, matchOptions);
      if (cachedResponse) {
        if (!immutableAsset) {
          // Stale-while-revalidate for mutable non-versioned static assets only
          fetch(request)
            .then((networkResponse) => {
              if (!isValidCacheableResponse(url.pathname, networkResponse)) return;
              const copy = networkResponse.clone();
              cache.put(cacheKey, copy);
            })
            .catch(() => {});
        }
        return cachedResponse;
      }

      try {
        const networkResponse = await fetch(request);
        if (isValidCacheableResponse(url.pathname, networkResponse)) {
          const copy = networkResponse.clone();
          cache.put(cacheKey, copy);
        }
        return networkResponse;
      } catch {
        return Response.error();
      }
    })
  );
});
