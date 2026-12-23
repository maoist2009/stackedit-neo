const DB_NAME = 'vitepress-tikzjax-cache';
const DB_VERSION = 1;
const STORE_NAME = 'svgs';
const MAX_ENTRIES = 1000;
const MAX_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB IndexedDB budget
const MAX_MEMORY_ENTRIES = 120;
const MAX_MEMORY_BYTES = 12 * 1024 * 1024; // 12 MB in-memory LRU budget
const CACHE_SCHEMA_VERSION = 'v2';
const memoryCache = new Map();
let memoryCacheBytes = 0;
let preloadPromise = null;
let dbPromise = null;

function estimateSvgBytes(svg) {
    return (typeof svg === 'string' ? svg.length : 0) * 2 + 64;
}

function setMemoryEntry(key, svg) {
    const prev = memoryCache.get(key);
    if (prev !== undefined) {
        memoryCacheBytes -= estimateSvgBytes(prev);
        memoryCache.delete(key);
    }
    const nextBytes = estimateSvgBytes(svg);
    memoryCache.set(key, svg);
    memoryCacheBytes += nextBytes;
    while (memoryCache.size > MAX_MEMORY_ENTRIES || (memoryCacheBytes > MAX_MEMORY_BYTES && memoryCache.size > 1)) {
        const oldestKey = memoryCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestVal = memoryCache.get(oldestKey);
        memoryCache.delete(oldestKey);
        memoryCacheBytes -= estimateSvgBytes(oldestVal);
    }
    if (memoryCacheBytes < 0) memoryCacheBytes = 0;
}

function deleteMemoryEntry(key) {
    const prev = memoryCache.get(key);
    if (prev !== undefined) {
        memoryCacheBytes -= estimateSvgBytes(prev);
        if (memoryCacheBytes < 0) memoryCacheBytes = 0;
        memoryCache.delete(key);
    }
}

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
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => {
                    db.close();
                    dbPromise = null;
                };
                resolve(db);
            };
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
    const val = memoryCache.get(key);
    if (val === undefined) return null;
    // Refresh LRU order on read
    memoryCache.delete(key);
    memoryCache.set(key, val);
    return val;
}
export function preloadTikzMemoryCache(limit = MAX_MEMORY_ENTRIES) {
    if (preloadPromise)
        return preloadPromise;
    const cap = Math.min(limit, MAX_MEMORY_ENTRIES);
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
                const loaded = [];
                const req = index.openCursor(null, 'prev');
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (cursor && count < cap) {
                        const rec = cursor.value;
                        if (rec?.key && rec?.svg && !memoryCache.has(rec.key)) {
                            loaded.push(rec);
                        }
                        count++;
                        cursor.continue();
                    }
                    else {
                        // Insert oldest-first so newest entries stay hottest in LRU map
                        for (let i = loaded.length - 1; i >= 0; i--) {
                            setMemoryEntry(loaded[i].key, loaded[i].svg);
                        }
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
    const mem = getMemoryCachedSvg(key);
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
                    setMemoryEntry(key, record.svg);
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
    setMemoryEntry(key, svg);
    const db = await openCacheDb();
    if (!db)
        return;
    const bytes = estimateSvgBytes(svg);
    try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({
            key,
            svg,
            bytes,
            updatedAt: Date.now()
        });
        // Prune oldest entries whenever total count or byte budget is exceeded
        const entries = [];
        let totalBytes = 0;
        const index = store.index('updatedAt');
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
                const rec = cursor.value;
                const recBytes = typeof rec?.bytes === 'number' ? rec.bytes : estimateSvgBytes(rec?.svg);
                totalBytes += recBytes;
                entries.push({ key: cursor.primaryKey, bytes: recBytes });
                cursor.continue();
                return;
            }
            let remainingCount = entries.length;
            let remainingBytes = totalBytes;
            for (let i = 0; i < entries.length; i++) {
                if (remainingCount <= MAX_ENTRIES && (remainingBytes <= MAX_CACHE_BYTES || remainingCount <= 1)) {
                    break;
                }
                store.delete(entries[i].key);
                remainingCount--;
                remainingBytes -= entries[i].bytes;
            }
        };
    }
    catch {
        // Ignore storage quota or transaction errors gracefully
    }
}
export async function deleteCachedSvg(key) {
    deleteMemoryEntry(key);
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
    memoryCacheBytes = 0;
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
