// StackEdit Markdown Editor - Progressive Web App Service Worker
const CACHE_VERSION = 'stackedit-pwa-v5';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
  '/vditor/dist/index.css',
  '/vditor/dist/index.min.js',
  '/vditor/dist/js/katex/katex.min.css',
  '/vditor/dist/js/katex/katex.min.js',
  '/vditor/dist/js/katex/mhchem.min.js',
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

// Install event: Precache core assets safely
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      for (const asset of PRECACHE_ASSETS) {
        try {
          const resp = await fetch(asset, { cache: 'no-cache' });
          const ct = resp.headers.get('content-type') || '';
          // Guard against accidentally caching SPA fallback HTML for JS/CSS assets
          if (resp.ok && (!isAssetExpectingNonHtml(asset) || !ct.includes('text/html'))) {
            await cache.put(asset, resp);
          }
        } catch (e) {
          console.warn(`[SW] Precache skipped: ${asset}`, e);
        }
      }
    })
  );
  self.skipWaiting();
});

// Activate event: Clean up previous caches (including any poisoned v3 cache)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_VERSION) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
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
          const cached = await caches.match(request);
          if (cached) return cached;
          const fallback = await caches.match('/index.html');
          return fallback || Response.error();
        })
    );
    return;
  }

  // Static assets: Cache-First with strict MIME guard (never return/cache HTML for JS/CSS!)
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        // Stale-while-revalidate in background
        fetch(request)
          .then((networkResponse) => {
            if (!networkResponse || !networkResponse.ok) return;
            const ct = networkResponse.headers.get('content-type') || '';
            if (isAssetExpectingNonHtml(url.pathname) && ct.includes('text/html')) return;
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          })
          .catch(() => {});
        return cachedResponse;
      }

      return fetch(request).then((networkResponse) => {
        if (
          networkResponse &&
          (networkResponse.status === 200 || networkResponse.type === 'opaque')
        ) {
          const ct = networkResponse.headers.get('content-type') || '';
          const invalidHtmlFallback =
            isAssetExpectingNonHtml(url.pathname) && ct.includes('text/html');
          if (!invalidHtmlFallback) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
        }
        return networkResponse;
      });
    })
  );
});
