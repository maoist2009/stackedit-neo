import { DocItem } from '../types';
import { getLowerDoc, SearchOptions } from './searchEngine';
import { getWorkspaceSearchDbName } from './workspace';

const INDEX_DB_NAME = getWorkspaceSearchDbName();
const INDEX_DB_VERSION = 3;
const STORE_META = 'meta';
const STORE_CJK_UNI_SHARDS = 'cjkUniV3';
const STORE_CJK_BI_SHARDS = 'cjkBiV3';
const STORE_LATIN_WORD_SHARDS = 'latinWordV3';
const STORE_LATIN_TRI_SHARDS = 'latinTriV3';
const HEADER_KEY = 'header';
const INDEX_FORMAT_VERSION = 3;

const CJK_UNI_SHARD_COUNT = 4;    // power of 2 (hash & 3)
const CJK_BI_SHARD_COUNT = 16;    // power of 2 (hash & 15)
const LATIN_WORD_SHARD_COUNT = 16; // power of 2 (hash & 15)
const LATIN_TRI_SHARD_COUNT = 32;  // power of 2 (hash & 31)

const CHUNK_TIME_BUDGET_MS = 8; // time-slice per idle chunk to keep UI 60fps
const PERSIST_DEBOUNCE_MS = 1500;
const MEMTABLE_FLUSH_DOCS = 32; // compact mutable memtable into Delta+Varint shards
const COMPACT_MIN_DEAD = 128;
const COMPACT_DEAD_RATIO = 0.25;
const MAX_QUERY_GRAMS = 16; // pick rarest posting lists to intersect

export interface SearchIndexState {
  enabled: boolean;
  status: 'disabled' | 'idle' | 'hydrating' | 'indexing' | 'ready';
  indexedCount: number;
  missingCount: number;
  totalCount: number;
  progress: number; // 0..100
  uniqueGrams: number;
  persisted: boolean;
  persistedBytes: number;
}

interface SlotEntry {
  slot: number;
  docId: string;
  signature: string;
  titleLower: string;
  contentLen: number;
  trashed: boolean;
  docRef?: DocItem;
}

interface PersistedSlotEntry {
  slot: number;
  docId: string;
  signature: string;
  titleLower: string;
  contentLen: number;
  trashed: boolean;
}

interface PersistedHeader {
  key: string;
  version: number;
  slots: PersistedSlotEntry[];
  updatedAt: number;
}

/**
 * Compact sealed shard stored IDENTICALLY in RAM and IndexedDB:
 * - `hashes`: sorted ascending 32-bit FNV-1a gram hashes (4 bytes/key, binary-searched)
 * - `offsets`: byte offset of each posting list inside `data` (4 bytes/key)
 * - `data`: Delta + LEB128 Varint encoded posting lists:
 *           [varint(count), varint(slot0), varint(slot1 - slot0 - 1), ...]
 */
interface PackedShard {
  hashes: Uint32Array;
  offsets: Uint32Array;
  data: Uint8Array;
}

const EMPTY_PACKED_SHARD: PackedShard = {
  hashes: new Uint32Array(0),
  offsets: new Uint32Array(0),
  data: new Uint8Array(0),
};

interface IndexTable {
  shardCount: number;
  storeName: string;
  sealed: PackedShard[];
  memtable: Map<number, number[]>;
}

export interface IndexCandidateResult {
  /**
   * Candidate doc IDs whose content may match `query` (zero false negatives).
   * `null` means the index cannot safely narrow this query (caller should scan all docs).
   */
  candidateIds: Set<string> | null;
  /**
   * Optional doc IDs whose titles matched plain-text query (computed directly from slot titleLower).
   */
  titleMatchedIds: Set<string> | null;
  usedIndex: boolean;
}

const ASCII_WORD_RE = /[0-9A-Za-z_]/;

function isWordBoundary(text: string, start: number, end: number): boolean {
  const before = start > 0 ? text[start - 1] : '';
  const after = end < text.length ? text[end] : '';
  if (start < end && ASCII_WORD_RE.test(text[start]) && before && ASCII_WORD_RE.test(before)) {
    return false;
  }
  if (start < end && ASCII_WORD_RE.test(text[end - 1]) && after && ASCII_WORD_RE.test(after)) {
    return false;
  }
  return true;
}

function isLatinWordCode(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f
  );
}

function isCjkCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

function hash3(a: number, b: number, c: number): number {
  let h = 0x811c9dc5;
  h ^= a;
  h = Math.imul(h, 0x01000193);
  h ^= b;
  h = Math.imul(h, 0x01000193);
  h ^= c;
  h = Math.imul(h, 0x01000193);
  return h >>> 0;
}

function hash2(a: number, b: number): number {
  let h = 0x9e3779b9;
  h ^= a;
  h = Math.imul(h, 0x01000193);
  h ^= b;
  h = Math.imul(h, 0x01000193);
  return h >>> 0;
}

function hashSlice(str: string, start: number, end: number): number {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function computeDocSignature(doc: DocItem): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const content = doc.content;
  const len = content.length;
  for (let i = 0; i < len; i++) {
    const c = content.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const title = doc.title;
  h1 ^= 0xff;
  h1 = Math.imul(h1, 0x01000193);
  for (let i = 0; i < title.length; i++) {
    h1 ^= title.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `${len}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function hasUnsafeCaseFold(str: string): boolean {
  const lower = str.toLowerCase();
  if (lower.length !== str.length) return true;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (
      code === 0x0130 ||
      code === 0x0131 ||
      code === 0x017f ||
      code === 0x212a ||
      code === 0x00df ||
      code === 0x1e9e
    ) {
      return true;
    }
  }
  return false;
}

function extractRegexLiterals(pattern: string): string[] {
  const literals: string[] = [];
  let buf = '';
  let depth = 0;
  let inClass = false;

  const flush = () => {
    if (buf.length > 0) literals.push(buf);
    buf = '';
  };

  const dropLastAtom = () => {
    if (buf.length === 0) return;
    const lastCode = buf.charCodeAt(buf.length - 1);
    if (lastCode >= 0xdc00 && lastCode <= 0xdfff && buf.length >= 2) {
      const prevCode = buf.charCodeAt(buf.length - 2);
      if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
        buf = buf.slice(0, -2);
        return;
      }
    }
    buf = buf.slice(0, -1);
  };

  const isZeroMinQuantifier = (idx: number): boolean => {
    const ch = pattern[idx];
    if (ch === '?' || ch === '*') return true;
    if (ch === '{') {
      const m = pattern.slice(idx).match(/^\{(\d*)(?:,\d*)?\}/);
      if (m) {
        const min = m[1] === '' ? 0 : Number(m[1]);
        return min === 0;
      }
    }
    return false;
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (inClass) {
      if (ch === '\\') i++;
      else if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 >= pattern.length) {
        flush();
        break;
      }
      const next = pattern[i + 1];
      if (
        depth === 0 &&
        /[.*+?^${}()|[\]\\/-]/.test(next) &&
        !isZeroMinQuantifier(i + 2)
      ) {
        buf += next;
        i++;
        continue;
      }
      flush();
      // Skip multi-character regex escape payloads so they are never misread as required literals
      if (next === 'x') {
        if (/^[0-9a-fA-F]{2}/.test(pattern.slice(i + 2, i + 4))) {
          i += 3;
        } else {
          i++;
        }
      } else if (next === 'u') {
        if (pattern[i + 2] === '{') {
          const closeIdx = pattern.indexOf('}', i + 3);
          i = closeIdx !== -1 ? closeIdx : pattern.length;
        } else if (/^[0-9a-fA-F]{4}/.test(pattern.slice(i + 2, i + 6))) {
          i += 5;
        } else {
          i++;
        }
      } else if (next === 'c') {
        if (/[A-Za-z]/.test(pattern[i + 2] || '')) {
          i += 2;
        } else {
          i++;
        }
      } else if (next === 'p' || next === 'P') {
        if (pattern[i + 2] === '{') {
          const closeIdx = pattern.indexOf('}', i + 3);
          i = closeIdx !== -1 ? closeIdx : pattern.length;
        } else {
          i++;
        }
      } else if (next === 'k') {
        if (pattern[i + 2] === '<') {
          const closeIdx = pattern.indexOf('>', i + 3);
          i = closeIdx !== -1 ? closeIdx : pattern.length;
        } else {
          i++;
        }
      } else if (next >= '0' && next <= '9') {
        i++;
        while (i + 1 < pattern.length && pattern[i + 1] >= '0' && pattern[i + 1] <= '9') {
          i++;
        }
      } else {
        i++;
      }
      continue;
    }
    if (ch === '[') {
      flush();
      inClass = true;
      continue;
    }
    if (ch === '(') {
      flush();
      depth++;
      continue;
    }
    if (ch === ')') {
      flush();
      if (depth > 0) depth--;
      continue;
    }
    if (ch === '|' && depth === 0) return [];
    if (depth > 0) continue;
    if (ch === '.' || ch === '^' || ch === '$') {
      flush();
      continue;
    }
    if (ch === '?' || ch === '*' || ch === '+' || ch === '{') {
      if (isZeroMinQuantifier(i) && buf.length > 0) {
        dropLastAtom();
      }
      flush();
      if (ch === '{') {
        const closeIdx = pattern.indexOf('}', i);
        if (closeIdx !== -1) i = closeIdx;
      }
      continue;
    }
    buf += ch;
  }

  flush();
  return literals;
}

// ============================================================
// LEB128 Varint + Delta Compression Helpers
// ============================================================

function varintSize(v: number): number {
  let n = v >>> 0;
  let size = 1;
  while (n >= 0x80) {
    n >>>= 7;
    size++;
  }
  return size;
}

function writeVarint(buf: Uint8Array, pos: number, v: number): number {
  let n = v >>> 0;
  while (n >= 0x80) {
    buf[pos++] = (n & 0x7f) | 0x80;
    n >>>= 7;
  }
  buf[pos++] = n;
  return pos;
}

function binarySearchHash(hashes: Uint32Array, target: number): number {
  let lo = 0;
  let hi = hashes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const val = hashes[mid];
    if (val === target) return mid;
    if (val < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Decode a single Delta+Varint posting list from a PackedShard into a sorted number[].
 */
function decodeShardPosting(shard: PackedShard, idx: number): number[] {
  const data = shard.data;
  let pos = shard.offsets[idx];
  // Read count varint
  let count = 0;
  let shift = 0;
  while (true) {
    const b = data[pos++];
    count |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  const out = new Array<number>(count);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    let delta = 0;
    shift = 0;
    while (true) {
      const b = data[pos++];
      delta |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    const val = i === 0 ? delta : prev + delta + 1;
    out[i] = val;
    prev = val;
  }
  return out;
}

function readShardPostingCount(shard: PackedShard, idx: number): number {
  const data = shard.data;
  let pos = shard.offsets[idx];
  let count = 0;
  let shift = 0;
  while (true) {
    const b = data[pos++];
    count |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return count;
}

function mergeSortedUnique(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  const lenA = a.length;
  const lenB = b.length;
  while (i < lenA && j < lenB) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      out.push(va);
      i++;
      j++;
    } else if (va < vb) {
      out.push(va);
      i++;
    } else {
      out.push(vb);
      j++;
    }
  }
  while (i < lenA) out.push(a[i++]);
  while (j < lenB) out.push(b[j++]);
  return out;
}

function intersectSorted(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  const lenA = a.length;
  const lenB = b.length;
  while (i < lenA && j < lenB) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      out.push(va);
      i++;
      j++;
    } else if (va < vb) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

function estimateHeaderBytes(slots: PersistedSlotEntry[]): number {
  let bytes = 64;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    bytes += (s.docId.length + s.signature.length + s.titleLower.length + 32) * 2;
  }
  return bytes;
}

function shardByteSize(shard: PackedShard): number {
  return shard.hashes.byteLength + shard.offsets.byteLength + shard.data.byteLength;
}

function createEmptyShards(count: number): PackedShard[] {
  const arr = new Array<PackedShard>(count);
  for (let i = 0; i < count; i++) arr[i] = EMPTY_PACKED_SHARD;
  return arr;
}

function isValidPackedShard(raw: unknown): raw is PackedShard {
  return (
    Boolean(raw) &&
    typeof raw === 'object' &&
    (raw as PackedShard).hashes instanceof Uint32Array &&
    (raw as PackedShard).offsets instanceof Uint32Array &&
    (raw as PackedShard).data instanceof Uint8Array
  );
}

/**
 * Merge one sealed `PackedShard` + matching `memtable` entries + optional `slotRemap`
 * into a brand-new, compacted Delta+Varint `PackedShard`.
 */
function compactSingleShard(
  sealed: PackedShard,
  memEntries: Array<[number, number[]]>,
  slotRemap: Int32Array | null
): PackedShard {
  const merged = new Map<number, number[]>();

  // Helper to remap & keep strictly ascending unique slots
  const pushRemapped = (dest: number[], src: number[]) => {
    for (let i = 0; i < src.length; i++) {
      const s = src[i];
      const next = slotRemap ? slotRemap[s] : s;
      if (next >= 0) dest.push(next);
    }
  };

  // Seed from sealed shard
  const sealedCount = sealed.hashes.length;
  for (let i = 0; i < sealedCount; i++) {
    const h = sealed.hashes[i];
    const decoded = decodeShardPosting(sealed, i);
    const list: number[] = [];
    pushRemapped(list, decoded);
    if (list.length > 0) merged.set(h, list);
  }

  // Merge memtable postings
  for (let m = 0; m < memEntries.length; m++) {
    const [h, rawList] = memEntries[m];
    const remapped: number[] = [];
    pushRemapped(remapped, rawList);
    if (remapped.length === 0) continue;
    remapped.sort((a, b) => a - b);
    const dedup: number[] = [];
    for (let i = 0; i < remapped.length; i++) {
      if (i === 0 || remapped[i] !== remapped[i - 1]) dedup.push(remapped[i]);
    }
    const existing = merged.get(h);
    if (!existing) {
      merged.set(h, dedup);
    } else {
      merged.set(h, mergeSortedUnique(existing, dedup));
    }
  }

  if (merged.size === 0) return EMPTY_PACKED_SHARD;

  const sortedHashes = Array.from(merged.keys()).sort((a, b) => a - b);
  const keyCount = sortedHashes.length;

  // Pass 1: compute exact byte length for Delta+Varint data buffer
  let totalBytes = 0;
  for (let i = 0; i < keyCount; i++) {
    const list = merged.get(sortedHashes[i])!;
    totalBytes += varintSize(list.length);
    let prev = 0;
    for (let j = 0; j < list.length; j++) {
      const val = list[j];
      totalBytes += varintSize(j === 0 ? val : val - prev - 1);
      prev = val;
    }
  }

  // Pass 2: encode directly into tight typed arrays
  const hashes = new Uint32Array(keyCount);
  const offsets = new Uint32Array(keyCount);
  const data = new Uint8Array(totalBytes);
  let pos = 0;

  for (let i = 0; i < keyCount; i++) {
    const h = sortedHashes[i];
    const list = merged.get(h)!;
    hashes[i] = h >>> 0;
    offsets[i] = pos;
    pos = writeVarint(data, pos, list.length);
    let prev = 0;
    for (let j = 0; j < list.length; j++) {
      const val = list[j];
      pos = writeVarint(data, pos, j === 0 ? val : val - prev - 1);
      prev = val;
    }
  }

  return { hashes, offsets, data };
}

function appendMemtablePosting(map: Map<number, number[]>, key: number, slot: number): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [slot]);
  } else {
    list.push(slot);
  }
}

function openIndexDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(INDEX_DB_NAME, INDEX_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        for (const name of [
          STORE_CJK_UNI_SHARDS,
          STORE_CJK_BI_SHARDS,
          STORE_LATIN_WORD_SHARDS,
          STORE_LATIN_TRI_SHARDS,
        ]) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name);
          }
        }
        // Reclaim disk space by removing legacy v1 / v2 uncompressed shard stores
        for (const oldName of [
          'triShards',
          'biShards',
          'cjkUniShards',
          'cjkBiShards',
          'latinWordShards',
          'latinTriShards',
        ]) {
          if (db.objectStoreNames.contains(oldName)) {
            db.deleteObjectStore(oldName);
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Dual-pipeline LSM-style inverted search index (WeChat WCDB `one_or_binary` CJK + Latin):
 * - Chinese / CJK runs: 1-gram unigrams + overlapping 2-gram bigrams.
 * - English / Latin / Numbers / Code runs ([0-9A-Za-z_]+): exact word tokens (len >= 2)
 *   + intra-token trigrams (len >= 3).
 * - Sealed Delta + LEB128 Varint `PackedShard` blobs stored IDENTICALLY in RAM and IndexedDB
 *   (~3x-4x smaller on disk, ~7x-8x smaller in RAM than raw JS number[] posting maps).
 * - Small mutable `memtable` absorbs live edits with O(changed doc) cost and compacts cleanly.
 */
class SearchIndexManager {
  private cjkUniTable: IndexTable = {
    shardCount: CJK_UNI_SHARD_COUNT,
    storeName: STORE_CJK_UNI_SHARDS,
    sealed: createEmptyShards(CJK_UNI_SHARD_COUNT),
    memtable: new Map(),
  };
  private cjkBiTable: IndexTable = {
    shardCount: CJK_BI_SHARD_COUNT,
    storeName: STORE_CJK_BI_SHARDS,
    sealed: createEmptyShards(CJK_BI_SHARD_COUNT),
    memtable: new Map(),
  };
  private latinWordTable: IndexTable = {
    shardCount: LATIN_WORD_SHARD_COUNT,
    storeName: STORE_LATIN_WORD_SHARDS,
    sealed: createEmptyShards(LATIN_WORD_SHARD_COUNT),
    memtable: new Map(),
  };
  private latinTriTable: IndexTable = {
    shardCount: LATIN_TRI_SHARD_COUNT,
    storeName: STORE_LATIN_TRI_SHARDS,
    sealed: createEmptyShards(LATIN_TRI_SHARD_COUNT),
    memtable: new Map(),
  };

  private allTables: IndexTable[] = [
    this.cjkUniTable,
    this.cjkBiTable,
    this.latinWordTable,
    this.latinTriTable,
  ];

  private slots: Array<SlotEntry | null> = [];
  private docIdToSlot = new Map<string, number>();
  private deadSlotCount = 0;
  private memtableDocsCount = 0;

  // Incremental chunked build queue
  private latestDocs: DocItem[] = [];
  private pendingQueue: DocItem[] = [];
  private pendingDocIds = new Set<string>();
  private chunkTimer: number | null = null;
  private persistTimer: number | null = null;
  private epoch = 0;

  // Persistence state
  private enabled = true;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private hydrationPromise: Promise<void> | null = null;
  private hydrated = false;
  private dirty = false;
  private persisted = false;
  private persistedBytes = 0;

  // Listeners
  private listeners = new Set<(state: SearchIndexState) => void>();
  private lastEmittedProgress = -1;
  private lastEmittedStatus: SearchIndexState['status'] = 'idle';
  private lastEmittedBytes = -1;
  private lastEmittedEnabled = true;

  // Reusable scratch sets during indexing (avoids GC churn)
  private scratchCjkUni = new Set<number>();
  private scratchCjkBi = new Set<number>();
  private scratchLatinWord = new Set<number>();
  private scratchLatinTri = new Set<number>();

  private getDb(): Promise<IDBDatabase | null> {
    if (!this.dbPromise) {
      this.dbPromise = openIndexDb();
    }
    return this.dbPromise;
  }

  async closeConnection(): Promise<void> {
    if (!this.dbPromise) return;
    try {
      const db = await this.dbPromise;
      db?.close();
    } catch {
      // ignore
    } finally {
      this.dbPromise = null;
    }
  }

  private countUniqueGrams(): number {
    let total = 0;
    for (const t of this.allTables) {
      for (const s of t.sealed) total += s.hashes.length;
      total += t.memtable.size;
    }
    return total;
  }

  private computeCurrentBytes(): number {
    let bytes = 64;
    for (const s of this.slots) {
      if (!s) continue;
      bytes += (s.docId.length + s.signature.length + s.titleLower.length + 32) * 2;
    }
    for (const t of this.allTables) {
      for (const sh of t.sealed) bytes += shardByteSize(sh);
    }
    return bytes;
  }

  public getState(): SearchIndexState {
    const activeTotal = this.latestDocs.length;
    if (!this.enabled) {
      return {
        enabled: false,
        status: 'disabled',
        indexedCount: 0,
        missingCount: activeTotal,
        totalCount: activeTotal,
        progress: 0,
        uniqueGrams: 0,
        persisted: false,
        persistedBytes: 0,
      };
    }
    const pending = this.pendingDocIds.size;
    let indexedCount = 0;
    for (let i = 0; i < activeTotal; i++) {
      const id = this.latestDocs[i].id;
      if (this.docIdToSlot.has(id) && !this.pendingDocIds.has(id)) {
        indexedCount++;
      }
    }
    const missingCount = Math.max(0, activeTotal - indexedCount);
    const progress =
      activeTotal === 0 ? 100 : Math.min(100, Math.round((indexedCount / activeTotal) * 100));
    let status: SearchIndexState['status'] = 'ready';
    if (!this.hydrated && this.hydrationPromise) {
      status = 'hydrating';
    } else if (pending > 0) {
      status = 'indexing';
    } else if (activeTotal === 0) {
      status = 'idle';
    }
    return {
      enabled: true,
      status,
      indexedCount,
      missingCount,
      totalCount: activeTotal,
      progress,
      uniqueGrams: this.countUniqueGrams(),
      persisted: this.persisted,
      persistedBytes: this.persistedBytes,
    };
  }

  public subscribe(listener: (state: SearchIndexState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(force = false): void {
    if (this.listeners.size === 0) return;
    const state = this.getState();
    if (
      !force &&
      state.enabled === this.lastEmittedEnabled &&
      state.status === this.lastEmittedStatus &&
      state.progress === this.lastEmittedProgress &&
      state.persistedBytes === this.lastEmittedBytes
    ) {
      return;
    }
    this.lastEmittedEnabled = state.enabled;
    this.lastEmittedStatus = state.status;
    this.lastEmittedProgress = state.progress;
    this.lastEmittedBytes = state.persistedBytes;
    this.listeners.forEach((cb) => {
      try {
        cb(state);
      } catch {
        // ignore listener errors
      }
    });
  }

  public setEnabled(enabled: boolean, docs?: DocItem[]): void {
    if (docs) this.latestDocs = docs;
    if (this.enabled === enabled) {
      if (enabled && docs) this.syncDocs(docs);
      return;
    }
    this.enabled = enabled;
    if (!enabled) {
      void this.clear();
      return;
    }
    this.emitState(true);
    if (!this.hydrated) {
      void this.hydrate();
    } else if (this.latestDocs.length > 0) {
      this.syncDocs(this.latestDocs);
    }
  }

  public hydrate(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (this.hydrationPromise) return this.hydrationPromise;
    const myEpoch = this.epoch;
    this.hydrationPromise = (async () => {
      const db = await this.getDb();
      if (!db || myEpoch !== this.epoch || !this.enabled) {
        this.hydrated = true;
        this.emitState(true);
        return;
      }

      try {
        const header = await new Promise<PersistedHeader | null>((resolve) => {
          try {
            const tx = db.transaction(STORE_META, 'readonly');
            const req = tx.objectStore(STORE_META).get(HEADER_KEY);
            req.onsuccess = () => resolve((req.result as PersistedHeader) || null);
            req.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        });

        if (!header || header.version !== INDEX_FORMAT_VERSION || !Array.isArray(header.slots)) {
          this.hydrated = true;
          if (this.latestDocs.length > 0) this.syncDocs(this.latestDocs);
          this.emitState(true);
          return;
        }

        const loadShards = (storeName: string, count: number): Promise<PackedShard[]> =>
          new Promise((resolve) => {
            try {
              const tx = db.transaction(storeName, 'readonly');
              const store = tx.objectStore(storeName);
              const out = createEmptyShards(count);
              let remaining = count;
              if (count === 0) {
                resolve(out);
                return;
              }
              for (let i = 0; i < count; i++) {
                const idx = i;
                const req = store.get(idx);
                req.onsuccess = () => {
                  if (isValidPackedShard(req.result)) {
                    out[idx] = req.result;
                  }
                  if (--remaining === 0) resolve(out);
                };
                req.onerror = () => {
                  if (--remaining === 0) resolve(out);
                };
              }
            } catch {
              resolve(createEmptyShards(count));
            }
          });

        const [cjkUni, cjkBi, latinWord, latinTri] = await Promise.all([
          loadShards(STORE_CJK_UNI_SHARDS, CJK_UNI_SHARD_COUNT),
          loadShards(STORE_CJK_BI_SHARDS, CJK_BI_SHARD_COUNT),
          loadShards(STORE_LATIN_WORD_SHARDS, LATIN_WORD_SHARD_COUNT),
          loadShards(STORE_LATIN_TRI_SHARDS, LATIN_TRI_SHARD_COUNT),
        ]);

        if (myEpoch !== this.epoch) return;

        if (this.slots.length === 0) {
          this.cjkUniTable.sealed = cjkUni;
          this.cjkUniTable.memtable.clear();
          this.cjkBiTable.sealed = cjkBi;
          this.cjkBiTable.memtable.clear();
          this.latinWordTable.sealed = latinWord;
          this.latinWordTable.memtable.clear();
          this.latinTriTable.sealed = latinTri;
          this.latinTriTable.memtable.clear();

          const nextSlots: Array<SlotEntry | null> = [];
          const nextDocIdToSlot = new Map<string, number>();
          let dead = 0;

          for (const p of header.slots) {
            while (nextSlots.length < p.slot) {
              nextSlots.push(null);
              dead++;
            }
            nextSlots[p.slot] = {
              slot: p.slot,
              docId: p.docId,
              signature: p.signature,
              titleLower: p.titleLower,
              contentLen: p.contentLen,
              trashed: p.trashed,
            };
            nextDocIdToSlot.set(p.docId, p.slot);
          }

          this.slots = nextSlots;
          this.docIdToSlot = nextDocIdToSlot;
          this.deadSlotCount = dead;
          this.memtableDocsCount = 0;
          this.persisted = true;
          this.persistedBytes =
            estimateHeaderBytes(header.slots) +
            cjkUni.reduce((s, x) => s + shardByteSize(x), 0) +
            cjkBi.reduce((s, x) => s + shardByteSize(x), 0) +
            latinWord.reduce((s, x) => s + shardByteSize(x), 0) +
            latinTri.reduce((s, x) => s + shardByteSize(x), 0);
        }
      } catch {
        // gracefully fall back to rebuilding in memory
      } finally {
        if (myEpoch === this.epoch && this.enabled) {
          this.hydrated = true;
          if (this.latestDocs.length > 0) {
            this.syncDocs(this.latestDocs);
          } else {
            this.emitState(true);
          }
        }
      }
    })();
    return this.hydrationPromise;
  }

  public syncDocs(docs: DocItem[]): void {
    this.latestDocs = docs;
    if (!this.enabled) return;
    if (!this.hydrated) {
      if (!this.hydrationPromise) void this.hydrate();
      return;
    }

    const seenIds = new Set<string>();
    const toIndex: DocItem[] = [];
    let metadataChanged = false;

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      seenIds.add(doc.id);

      const existingSlotIdx = this.docIdToSlot.get(doc.id);
      const existing = existingSlotIdx !== undefined ? this.slots[existingSlotIdx] : null;

      if (existing && existing.docRef === doc) continue;

      const sig = computeDocSignature(doc);
      if (existing && existing.signature === sig) {
        const titleLower = doc.title.toLowerCase();
        if (existing.trashed !== Boolean(doc.trashed) || existing.titleLower !== titleLower) {
          existing.trashed = Boolean(doc.trashed);
          existing.titleLower = titleLower;
          metadataChanged = true;
        }
        existing.docRef = doc;
        continue;
      }

      toIndex.push(doc);
    }

    for (const [docId, slotIdx] of Array.from(this.docIdToSlot.entries())) {
      if (!seenIds.has(docId)) {
        this.slots[slotIdx] = null;
        this.docIdToSlot.delete(docId);
        this.pendingDocIds.delete(docId);
        this.deadSlotCount++;
        metadataChanged = true;
      }
    }

    if (toIndex.length === 0) {
      if (metadataChanged) {
        this.dirty = true;
        this.maybeCompactMemtable();
        this.schedulePersist();
      }
      this.emitState();
      return;
    }

    const newPendingMap = new Map<string, DocItem>();
    for (const d of this.pendingQueue) {
      if (seenIds.has(d.id)) newPendingMap.set(d.id, d);
    }
    for (const d of toIndex) {
      newPendingMap.set(d.id, d);
    }
    this.pendingQueue = Array.from(newPendingMap.values());
    this.pendingDocIds = new Set(newPendingMap.keys());

    if (this.pendingQueue.length <= 8) {
      const totalChars = this.pendingQueue.reduce((s, d) => s + d.content.length, 0);
      if (totalChars <= 300_000) {
        this.drainQueueSync();
        return;
      }
    }

    this.scheduleNextChunk();
    this.emitState(true);
  }

  private indexSingleDoc(doc: DocItem): void {
    const existingSlotIdx = this.docIdToSlot.get(doc.id);
    if (existingSlotIdx !== undefined) {
      this.slots[existingSlotIdx] = null;
      this.deadSlotCount++;
    }

    const slot = this.slots.length;
    const lowerContent = doc.content.toLowerCase();
    const signature = computeDocSignature(doc);
    const entry: SlotEntry = {
      slot,
      docId: doc.id,
      signature,
      titleLower: doc.title.toLowerCase(),
      contentLen: doc.content.length,
      trashed: Boolean(doc.trashed),
      docRef: doc,
    };
    this.slots.push(entry);
    this.docIdToSlot.set(doc.id, slot);

    const cjkUniSet = this.scratchCjkUni;
    const cjkBiSet = this.scratchCjkBi;
    const latinWordSet = this.scratchLatinWord;
    const latinTriSet = this.scratchLatinTri;
    cjkUniSet.clear();
    cjkBiSet.clear();
    latinWordSet.clear();
    latinTriSet.clear();

    const len = lowerContent.length;
    let i = 0;
    while (i < len) {
      const code = lowerContent.charCodeAt(i);

      if (isCjkCode(code)) {
        let prev = code;
        cjkUniSet.add(prev);
        i++;
        while (i < len) {
          const next = lowerContent.charCodeAt(i);
          if (!isCjkCode(next)) break;
          cjkUniSet.add(next);
          cjkBiSet.add(hash2(prev, next));
          prev = next;
          i++;
        }
        continue;
      }

      if (isLatinWordCode(code)) {
        const start = i;
        i++;
        while (i < len && isLatinWordCode(lowerContent.charCodeAt(i))) {
          i++;
        }
        const tokenLen = i - start;
        if (tokenLen >= 2) {
          latinWordSet.add(hashSlice(lowerContent, start, i));
        }
        if (tokenLen >= 3) {
          let c0 = lowerContent.charCodeAt(start);
          let c1 = lowerContent.charCodeAt(start + 1);
          for (let j = start + 2; j < i; j++) {
            const c2 = lowerContent.charCodeAt(j);
            latinTriSet.add(hash3(c0, c1, c2));
            c0 = c1;
            c1 = c2;
          }
        }
        continue;
      }

      i++;
    }

    for (const key of cjkUniSet) appendMemtablePosting(this.cjkUniTable.memtable, key, slot);
    for (const key of cjkBiSet) appendMemtablePosting(this.cjkBiTable.memtable, key, slot);
    for (const key of latinWordSet) appendMemtablePosting(this.latinWordTable.memtable, key, slot);
    for (const key of latinTriSet) appendMemtablePosting(this.latinTriTable.memtable, key, slot);

    this.memtableDocsCount++;
    this.dirty = true;
  }

  private drainQueueSync(): void {
    if (this.chunkTimer !== null) {
      window.clearTimeout(this.chunkTimer);
      this.chunkTimer = null;
    }
    while (this.pendingQueue.length > 0) {
      const doc = this.pendingQueue.shift()!;
      this.pendingDocIds.delete(doc.id);
      this.indexSingleDoc(doc);
    }
    this.maybeCompactMemtable();
    this.schedulePersist();
    this.emitState(true);
  }

  private scheduleNextChunk(): void {
    if (this.chunkTimer !== null) return;
    this.chunkTimer = window.setTimeout(() => {
      this.chunkTimer = null;
      const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
      while (this.pendingQueue.length > 0) {
        const doc = this.pendingQueue.shift()!;
        this.pendingDocIds.delete(doc.id);
        this.indexSingleDoc(doc);
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - start >= CHUNK_TIME_BUDGET_MS) break;
      }
      if (this.pendingQueue.length > 0) {
        this.maybeCompactMemtable();
        this.emitState();
        this.scheduleNextChunk();
      } else {
        this.compactAllIntoSealed();
        this.schedulePersist();
        this.emitState(true);
      }
    }, 12);
  }

  private maybeCompactMemtable(): void {
    const active = this.docIdToSlot.size;
    const needsDeadCompact =
      this.deadSlotCount >= COMPACT_MIN_DEAD &&
      this.deadSlotCount > active * COMPACT_DEAD_RATIO;
    if (this.memtableDocsCount >= MEMTABLE_FLUSH_DOCS || needsDeadCompact) {
      this.compactAllIntoSealed();
    }
  }

  /**
   * Flush all mutable memtables + drop all dead slots into tightly packed
   * Delta+Varint `PackedShard` typed arrays in RAM (identical to IndexedDB format).
   */
  private compactAllIntoSealed(): void {
    if (this.memtableDocsCount === 0 && this.deadSlotCount === 0) return;

    const oldLen = this.slots.length;
    const hasDead = this.deadSlotCount > 0;
    const remap = hasDead ? new Int32Array(oldLen) : null;
    if (remap) {
      remap.fill(-1);
      const nextSlots: Array<SlotEntry | null> = [];
      const nextDocIdToSlot = new Map<string, number>();
      for (let i = 0; i < oldLen; i++) {
        const entry = this.slots[i];
        if (!entry) continue;
        const nextIdx = nextSlots.length;
        remap[i] = nextIdx;
        nextSlots.push({ ...entry, slot: nextIdx });
        nextDocIdToSlot.set(entry.docId, nextIdx);
      }
      this.slots = nextSlots;
      this.docIdToSlot = nextDocIdToSlot;
      this.deadSlotCount = 0;
    }

    for (const table of this.allTables) {
      if (table.memtable.size === 0 && !remap) continue;
      const mask = table.shardCount - 1;
      const buckets: Array<Array<[number, number[]]>> = new Array(table.shardCount);
      for (let i = 0; i < table.shardCount; i++) buckets[i] = [];
      for (const [h, list] of table.memtable.entries()) {
        buckets[h & mask].push([h, list]);
      }
      for (let i = 0; i < table.shardCount; i++) {
        if (buckets[i].length === 0 && !remap) continue;
        table.sealed[i] = compactSingleShard(table.sealed[i], buckets[i], remap);
      }
      table.memtable.clear();
    }

    this.memtableDocsCount = 0;
    this.persistedBytes = this.computeCurrentBytes();
  }

  private schedulePersist(): void {
    if (!this.enabled || !this.dirty || typeof window === 'undefined') return;
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
    }
    const myEpoch = this.epoch;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      if (this.enabled && myEpoch === this.epoch && this.dirty) {
        void this.persistToIdb(myEpoch);
      }
    }, PERSIST_DEBOUNCE_MS);
  }

  private async persistToIdb(expectedEpoch: number): Promise<void> {
    const db = await this.getDb();
    if (!db || expectedEpoch !== this.epoch || !this.enabled) return;

    // Compact live memtable & dead slots first so RAM stays lean and IDB write is zero-repack
    this.compactAllIntoSealed();

    const headerSlots: PersistedSlotEntry[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s) continue;
      headerSlots.push({
        slot: s.slot,
        docId: s.docId,
        signature: s.signature,
        titleLower: s.titleLower,
        contentLen: s.contentLen,
        trashed: s.trashed,
      });
    }

    const header: PersistedHeader = {
      key: HEADER_KEY,
      version: INDEX_FORMAT_VERSION,
      slots: headerSlots,
      updatedAt: Date.now(),
    };

    const totalBytes = this.computeCurrentBytes();

    const ok = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(
          [
            STORE_META,
            STORE_CJK_UNI_SHARDS,
            STORE_CJK_BI_SHARDS,
            STORE_LATIN_WORD_SHARDS,
            STORE_LATIN_TRI_SHARDS,
          ],
          'readwrite'
        );
        tx.objectStore(STORE_META).put(header);
        for (const table of this.allTables) {
          const store = tx.objectStore(table.storeName);
          for (let i = 0; i < table.shardCount; i++) {
            store.put(table.sealed[i], i);
          }
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });

    if (ok && expectedEpoch === this.epoch && this.enabled) {
      this.dirty = false;
      this.persisted = true;
      this.persistedBytes = totalBytes;
      this.emitState(true);
    }
  }

  /**
   * Read a posting count estimate across sealed shard + memtable (used to pick rarest grams first).
   */
  private getPostingEstimate(table: IndexTable, key: number): number {
    const k = key >>> 0;
    const shard = table.sealed[k & (table.shardCount - 1)];
    let est = 0;
    const idx = binarySearchHash(shard.hashes, k);
    if (idx >= 0) est += readShardPostingCount(shard, idx);
    const mem = table.memtable.get(k);
    if (mem) est += mem.length;
    return est;
  }

  /**
   * Decode a posting list for `key` combining sealed Delta+Varint shard + mutable memtable.
   */
  private readPosting(table: IndexTable, key: number): number[] {
    const k = key >>> 0;
    const shard = table.sealed[k & (table.shardCount - 1)];
    const idx = binarySearchHash(shard.hashes, k);
    const mem = table.memtable.get(k);

    if (idx < 0 && !mem) return [];
    const sealedList = idx >= 0 ? decodeShardPosting(shard, idx) : null;
    if (!mem || mem.length === 0) return sealedList || [];

    const memSorted = mem.slice().sort((a, b) => a - b);
    const memDedup: number[] = [];
    for (let i = 0; i < memSorted.length; i++) {
      if (i === 0 || memSorted[i] !== memSorted[i - 1]) memDedup.push(memSorted[i]);
    }
    if (!sealedList || sealedList.length === 0) return memDedup;
    return mergeSortedUnique(sealedList, memDedup);
  }

  private lookupCandidateSlots(literals: string[], options: SearchOptions): number[] | null {
    const queryKeys: Array<{ table: IndexTable; key: number; est: number }> = [];
    const seenCjkUni = new Set<number>();
    const seenCjkBi = new Set<number>();
    const seenLatinWord = new Set<number>();
    const seenLatinTri = new Set<number>();
    const isPlain = !options.useRegex;

    const addKey = (table: IndexTable, key: number, seen: Set<number>): boolean => {
      const k = key >>> 0;
      if (seen.has(k)) return true;
      seen.add(k);
      const est = this.getPostingEstimate(table, k);
      if (est === 0) return false; // guaranteed miss among all indexed docs
      queryKeys.push({ table, key: k, est });
      return true;
    };

    for (const rawLit of literals) {
      if (hasUnsafeCaseFold(rawLit)) return null;
      const lit = rawLit.toLowerCase();
      const len = lit.length;
      let i = 0;

      while (i < len) {
        const code = lit.charCodeAt(i);

        if (isCjkCode(code)) {
          const start = i;
          i++;
          while (i < len && isCjkCode(lit.charCodeAt(i))) i++;
          const runLen = i - start;

          if (runLen === 1) {
            if (!addKey(this.cjkUniTable, lit.charCodeAt(start), seenCjkUni)) return [];
          } else {
            let prev = lit.charCodeAt(start);
            for (let j = start + 1; j < i; j++) {
              const next = lit.charCodeAt(j);
              if (!addKey(this.cjkBiTable, hash2(prev, next), seenCjkBi)) return [];
              prev = next;
            }
          }
          continue;
        }

        if (isLatinWordCode(code)) {
          const start = i;
          i++;
          while (i < len && isLatinWordCode(lit.charCodeAt(i))) i++;
          const tokenLen = i - start;

          const leftBounded = isPlain && (start > 0 || (options.wholeWord && start === 0));
          const rightBounded = isPlain && (i < len || (options.wholeWord && i === len));
          const isGuaranteedFullWord = leftBounded && rightBounded;

          if (isGuaranteedFullWord && tokenLen >= 2) {
            if (!addKey(this.latinWordTable, hashSlice(lit, start, i), seenLatinWord)) return [];
          } else if (tokenLen >= 3) {
            let c0 = lit.charCodeAt(start);
            let c1 = lit.charCodeAt(start + 1);
            for (let j = start + 2; j < i; j++) {
              const c2 = lit.charCodeAt(j);
              if (!addKey(this.latinTriTable, hash3(c0, c1, c2), seenLatinTri)) return [];
              c0 = c1;
              c1 = c2;
            }
          }
          continue;
        }

        i++;
      }
    }

    if (queryKeys.length === 0) return null;

    // Sort rarest posting list first so we only decode the minimal number of varint lists
    queryKeys.sort((a, b) => a.est - b.est);
    const limit = Math.min(queryKeys.length, MAX_QUERY_GRAMS);

    let acc = this.readPosting(queryKeys[0].table, queryKeys[0].key);
    if (acc.length === 0) return [];
    for (let i = 1; i < limit; i++) {
      acc = intersectSorted(acc, this.readPosting(queryKeys[i].table, queryKeys[i].key));
      if (acc.length === 0) return [];
    }
    return acc;
  }

  public getCandidates(
    docs: DocItem[],
    query: string,
    options: SearchOptions,
    extra?: { includeTitles?: boolean }
  ): IndexCandidateResult {
    if (!this.enabled || !query || this.docIdToSlot.size === 0) {
      return { candidateIds: null, titleMatchedIds: null, usedIndex: false };
    }

    if (
      docs.length > 0 &&
      this.docIdToSlot.size < docs.length * 0.2 &&
      this.pendingDocIds.size > 0
    ) {
      return { candidateIds: null, titleMatchedIds: null, usedIndex: false };
    }

    const includeTitles = extra?.includeTitles !== false;
    const literals = options.useRegex ? extractRegexLiterals(query) : [query];
    if (literals.length === 0) {
      return { candidateIds: null, titleMatchedIds: null, usedIndex: false };
    }

    const matchedSlots = this.lookupCandidateSlots(literals, options);
    if (matchedSlots === null) {
      return { candidateIds: null, titleMatchedIds: null, usedIndex: false };
    }

    const candidateIds = new Set<string>();
    for (let i = 0; i < matchedSlots.length; i++) {
      const entry = this.slots[matchedSlots[i]];
      if (entry && !entry.trashed) candidateIds.add(entry.docId);
    }

    for (const pendingId of this.pendingDocIds) {
      candidateIds.add(pendingId);
    }

    for (let i = 0; i < docs.length; i++) {
      const d = docs[i];
      if (d.trashed) continue;
      const slotIdx = this.docIdToSlot.get(d.id);
      const entry = slotIdx !== undefined ? this.slots[slotIdx] : null;
      if (!entry || entry.docRef !== d) {
        candidateIds.add(d.id);
      }
    }

    let titleMatchedIds: Set<string> | null = null;
    if (includeTitles && !options.useRegex) {
      titleMatchedIds = new Set<string>();
      const needle = options.caseSensitive ? query : query.toLowerCase();
      for (let i = 0; i < this.slots.length; i++) {
        const entry = this.slots[i];
        if (!entry || entry.trashed) continue;
        if (options.caseSensitive) {
          if (entry.titleLower.includes(query.toLowerCase())) {
            titleMatchedIds.add(entry.docId);
            candidateIds.add(entry.docId);
          }
        } else if (entry.titleLower.includes(needle)) {
          if (!options.wholeWord) {
            titleMatchedIds.add(entry.docId);
          } else {
            const idx = entry.titleLower.indexOf(needle);
            if (idx !== -1 && isWordBoundary(entry.titleLower, idx, idx + needle.length)) {
              titleMatchedIds.add(entry.docId);
            }
          }
          candidateIds.add(entry.docId);
        }
      }
    } else if (includeTitles && options.useRegex) {
      return { candidateIds, titleMatchedIds: null, usedIndex: true };
    }

    return { candidateIds, titleMatchedIds, usedIndex: true };
  }

  public filterDocsByPlainQuery(docs: DocItem[], query: string): DocItem[] {
    const trimmed = query.trim();
    if (!trimmed) return docs;
    const opts: SearchOptions = {
      caseSensitive: false,
      wholeWord: false,
      useRegex: false,
    };
    const { candidateIds } = this.getCandidates(docs, trimmed, opts, { includeTitles: true });
    const needle = trimmed.toLowerCase();

    if (!candidateIds) {
      return docs.filter((d) => {
        const { lowerTitle, lowerContent } = getLowerDoc(d);
        return lowerTitle.includes(needle) || lowerContent.includes(needle);
      });
    }

    const out: DocItem[] = [];
    for (let i = 0; i < docs.length; i++) {
      const d = docs[i];
      if (!candidateIds.has(d.id)) continue;
      const { lowerTitle, lowerContent } = getLowerDoc(d);
      if (lowerTitle.includes(needle) || lowerContent.includes(needle)) {
        out.push(d);
      }
    }
    return out;
  }

  public supplement(docs: DocItem[]): void {
    if (!this.enabled) return;
    this.latestDocs = docs;
    if (!this.hydrated) {
      void this.hydrate();
      return;
    }
    this.syncDocs(docs);
  }

  public async rebuild(docs: DocItem[]): Promise<void> {
    if (!this.enabled) return;
    await this.clear();
    this.hydrated = true;
    this.syncDocs(docs);
  }

  public async clear(): Promise<void> {
    this.epoch++;
    if (this.chunkTimer !== null) {
      window.clearTimeout(this.chunkTimer);
      this.chunkTimer = null;
    }
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    for (const table of this.allTables) {
      table.sealed = createEmptyShards(table.shardCount);
      table.memtable.clear();
    }
    this.slots = [];
    this.docIdToSlot.clear();
    this.deadSlotCount = 0;
    this.memtableDocsCount = 0;
    this.pendingQueue = [];
    this.pendingDocIds.clear();
    this.dirty = false;
    this.persisted = false;
    this.persistedBytes = 0;
    this.hydrated = true;
    this.hydrationPromise = null;
    this.emitState(true);

    const db = await this.getDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(
          [
            STORE_META,
            STORE_CJK_UNI_SHARDS,
            STORE_CJK_BI_SHARDS,
            STORE_LATIN_WORD_SHARDS,
            STORE_LATIN_TRI_SHARDS,
          ],
          'readwrite'
        );
        tx.objectStore(STORE_META).clear();
        for (const table of this.allTables) {
          tx.objectStore(table.storeName).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export const searchIndex = new SearchIndexManager();

export function getCandidateDocsForFolderScope(
  docs: DocItem[],
  folderScopeId: string,
  folderPaths: Map<string, string>,
  scopeSet: Set<string> | null
): DocItem[] {
  return docs.filter((doc) => {
    if (doc.trashed) return false;
    if (folderScopeId === 'unfiled' && doc.folderId && folderPaths.has(doc.folderId)) return false;
    if (scopeSet && (!doc.folderId || !scopeSet.has(doc.folderId))) return false;
    return true;
  });
}
