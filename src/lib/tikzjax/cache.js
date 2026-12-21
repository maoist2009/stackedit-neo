const DB_NAME = 'vitepress-tikzjax-cache';
const DB_VERSION = 1;
const STORE_NAME = 'svgs';
const MAX_ENTRIES = 1000;
const CACHE_SCHEMA_VERSION = 'v2';
const memoryCache = new Map();
let preloadPromise = null;
let dbPromise = null;
function openCacheDb() {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
        return Promise.resolve(null);
    }
    if (dbPromise)
        return dbPromise;
    dbPromise = new Promise((resolve) => {
        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
                    store.createIndex('updatedAt', 'updatedAt', { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(null);
            request.onblocked = () => resolve(null);
        }
        catch {
            resolve(null);
        }
    });
    return dbPromise;
}
export function hashString(input) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < input.length; i++) {
        const ch = input.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${CACHE_SCHEMA_VERSION}_${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}
export function getMemoryCachedSvg(key) {
    return memoryCache.get(key) ?? null;
}
export function preloadTikzMemoryCache(limit = 300) {
    if (preloadPromise)
        return preloadPromise;
    preloadPromise = (async () => {
        const db = await openCacheDb();
        if (!db)
            return;
        await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const index = store.index('updatedAt');
                let count = 0;
                const req = index.openCursor(null, 'prev');
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (cursor && count < limit) {
                        const rec = cursor.value;
                        if (rec?.key && rec?.svg && !memoryCache.has(rec.key)) {
                            memoryCache.set(rec.key, rec.svg);
                        }
                        count++;
                        cursor.continue();
                    }
                    else {
                        resolve();
                    }
                };
                req.onerror = () => resolve();
            }
            catch {
                resolve();
            }
        });
    })();
    return preloadPromise;
}
export async function getCachedSvg(key) {
    const mem = memoryCache.get(key);
    if (mem)
        return mem;
    const db = await openCacheDb();
    if (!db)
        return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.get(key);
            req.onsuccess = () => {
                const record = req.result;
                if (record?.svg) {
                    memoryCache.set(key, record.svg);
                    resolve(record.svg);
                }
                else {
                    resolve(null);
                }
            };
            req.onerror = () => resolve(null);
        }
        catch {
            resolve(null);
        }
    });
}
export async function setCachedSvg(key, svg) {
    memoryCache.set(key, svg);
    const db = await openCacheDb();
    if (!db)
        return;
    try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({
            key,
            svg,
            updatedAt: Date.now()
        });
        const countReq = store.count();
        countReq.onsuccess = () => {
            const excess = countReq.result - MAX_ENTRIES;
            if (excess <= 0)
                return;
            const index = store.index('updatedAt');
            let deleted = 0;
            const cursorReq = index.openCursor();
            cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (cursor && deleted < excess) {
                    cursor.delete();
                    deleted++;
                    cursor.continue();
                }
            };
        };
    }
    catch {
        // Ignore storage quota or transaction errors gracefully
    }
}
export async function deleteCachedSvg(key) {
    memoryCache.delete(key);
    const db = await openCacheDb();
    if (!db)
        return;
    await new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        }
        catch {
            resolve();
        }
    });
}
export async function clearTikzCache() {
    memoryCache.clear();
    const db = await openCacheDb();
    if (!db)
        return;
    await new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        }
        catch {
            resolve();
        }
    });
}
/**
 * Namespaces pgf-generated SVG element IDs (clips, gradients, shadings, patterns)
 * so multiple diagrams on the same VitePress page never collide in the DOM.
 */
export function namespaceSvgIds(svg, uniqueHash) {
    const idMatches = svg.match(/\bid="pgf[^"]*"/g);
    if (!idMatches || idMatches.length === 0)
        return svg;
    // Replace longest IDs first so prefix collisions (e.g. pgfid1 vs pgfid10) don't occur
    const uniqueIds = Array.from(new Set(idMatches))
        .map((m) => m.slice(4, -1))
        .sort((a, b) => b.length - a.length);
    let result = svg;
    for (const oldId of uniqueIds) {
        const suffix = oldId.slice(3); // strip 'pgf'
        const newId = `pgf_${uniqueHash}_${suffix}`;
        result = result.split(`"${oldId}"`).join(`"${newId}"`);
        result = result.split(`#${oldId}`).join(`#${newId}`);
    }
    return result;
}
