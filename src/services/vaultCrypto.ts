import { VaultMetaEnvelope } from '../types';

export const VAULT_META_FILENAME = 'vault-meta.json';
export const DEFAULT_PBKDF2_ITERATIONS = 310_000;
const VAULT_CHECK_PLAINTEXT = 'STACKEDIT_CLOUD_E2EE_OK_V1';
const VAULT_ENVELOPE_VERSION = 1;

export interface VaultObjectPayload {
  path: string;
  title: string;
  folderPath: string;
  content: string;
  updatedAt: number;
}

export interface VaultObjectEnvelope {
  v: 1;
  id: string;
  iv: string; // base64 12 bytes
  ct: string; // base64 AES-256-GCM ciphertext + tag
}

function getSubtle(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('当前环境不支持 Web Crypto API（需要 HTTPS 或 localhost）');
  }
  return crypto.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toUtf8Bytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(str);
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

function randomBytes(len: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(len));
  crypto.getRandomValues(buf);
  return buf;
}

async function deriveKek(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    toUtf8Bytes(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

/**
 * Create a brand-new cloud E2EE key envelope (`vault-meta.json`) from the user's passphrase.
 * Uses KEK (PBKDF2-SHA256) wrapping a random 256-bit DEK (AES-GCM) so changing passphrase
 * later never requires re-encrypting every document on Git.
 */
export async function createVaultMeta(
  passphrase: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<{ meta: VaultMetaEnvelope; dek: CryptoKey }> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('加密口令至少需要 4 个字符');
  }
  const subtle = getSubtle();
  const salt = randomBytes(16);
  const kek = await deriveKek(passphrase, salt, iterations);

  // Extractable so it can be wrapped & later re-wrapped if the user changes passphrase
  const dek = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);

  const wrapIv = randomBytes(12);
  const wrappedDek = new Uint8Array(
    await subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv: wrapIv })
  );

  const checkIv = randomBytes(12);
  const checkCipher = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: checkIv, additionalData: toUtf8Bytes('vault-check-v1') },
      dek,
      toUtf8Bytes(VAULT_CHECK_PLAINTEXT)
    )
  );

  const now = Date.now();
  const meta: VaultMetaEnvelope = {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltB64: bytesToBase64(salt),
    wrappedDekB64: bytesToBase64(wrappedDek),
    wrappedDekIvB64: bytesToBase64(wrapIv),
    checkCipherB64: bytesToBase64(checkCipher),
    checkIvB64: bytesToBase64(checkIv),
    createdAt: now,
    updatedAt: now,
  };
  return { meta, dek };
}

/**
 * Derive KEK from the user's passphrase, unwrap DEK, and verify the check token.
 */
export async function unlockVaultMeta(
  meta: VaultMetaEnvelope,
  passphrase: string
): Promise<CryptoKey> {
  if (!meta || meta.version !== 1 || meta.kdf !== 'PBKDF2-SHA256') {
    throw new Error('不支持的 vault-meta.json 格式版本');
  }
  if (!passphrase) {
    throw new Error('请输入加密口令');
  }
  const subtle = getSubtle();
  const salt = base64ToBytes(meta.saltB64);
  const kek = await deriveKek(passphrase, salt, meta.iterations || DEFAULT_PBKDF2_ITERATIONS);

  let dek: CryptoKey;
  try {
    dek = await subtle.unwrapKey(
      'raw',
      base64ToBytes(meta.wrappedDekB64),
      kek,
      { name: 'AES-GCM', iv: base64ToBytes(meta.wrappedDekIvB64) },
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
  } catch {
    throw new Error('加密口令错误，无法解开云端密钥');
  }

  try {
    const plainBuf = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(meta.checkIvB64),
        additionalData: toUtf8Bytes('vault-check-v1'),
      },
      dek,
      base64ToBytes(meta.checkCipherB64)
    );
    const decoded = new TextDecoder().decode(plainBuf);
    if (decoded !== VAULT_CHECK_PLAINTEXT) {
      throw new Error('校验失败');
    }
  } catch {
    throw new Error('加密口令错误或校验数据已损坏');
  }

  return dek;
}

/**
 * Re-wrap an existing DEK under a new passphrase (O(1) — no document re-encryption required).
 */
export async function rewrapVaultMeta(
  prevMeta: VaultMetaEnvelope,
  dek: CryptoKey,
  newPassphrase: string,
  iterations: number = prevMeta.iterations || DEFAULT_PBKDF2_ITERATIONS
): Promise<VaultMetaEnvelope> {
  if (!newPassphrase || newPassphrase.length < 4) {
    throw new Error('新口令至少需要 4 个字符');
  }
  const subtle = getSubtle();
  const salt = randomBytes(16);
  const kek = await deriveKek(newPassphrase, salt, iterations);
  const wrapIv = randomBytes(12);
  const wrappedDek = new Uint8Array(
    await subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv: wrapIv })
  );
  return {
    ...prevMeta,
    iterations,
    saltB64: bytesToBase64(salt),
    wrappedDekB64: bytesToBase64(wrappedDek),
    wrappedDekIvB64: bytesToBase64(wrapIv),
    updatedAt: Date.now(),
  };
}

/**
 * Encrypt one document payload into a self-contained JSON envelope using a fresh 12-byte IV
 * and `objectId` as AAD (prevents swapping ciphertexts across objects on Git).
 */
export async function encryptVaultObject(
  dek: CryptoKey,
  objectId: string,
  payload: VaultObjectPayload
): Promise<string> {
  const subtle = getSubtle();
  const iv = randomBytes(12);
  const plainBytes = toUtf8Bytes(JSON.stringify(payload));
  const ct = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: toUtf8Bytes(objectId) },
      dek,
      plainBytes
    )
  );
  const envelope: VaultObjectEnvelope = {
    v: VAULT_ENVELOPE_VERSION,
    id: objectId,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypt a cloud `.enc` envelope back into the exact plaintext document payload.
 */
export async function decryptVaultObject(
  dek: CryptoKey,
  expectedObjectId: string,
  rawJson: string
): Promise<VaultObjectPayload> {
  const parsed = JSON.parse(rawJson) as VaultObjectEnvelope;
  if (!parsed || parsed.v !== VAULT_ENVELOPE_VERSION || !parsed.iv || !parsed.ct) {
    throw new Error('无效的云端密文格式');
  }
  const aadId = expectedObjectId || parsed.id;
  if (parsed.id && expectedObjectId && parsed.id !== expectedObjectId) {
    throw new Error('密文对象 ID 不匹配（可能存在篡改或错位）');
  }
  const subtle = getSubtle();
  const plainBuf = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(parsed.iv),
      additionalData: toUtf8Bytes(aadId),
    },
    dek,
    base64ToBytes(parsed.ct)
  );
  const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as VaultObjectPayload;
  if (typeof decoded.content !== 'string') {
    throw new Error('解密后的文档数据无效');
  }
  return decoded;
}

export function isVaultEnvelope(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('"ct"')) return false;
  try {
    const parsed = JSON.parse(trimmed) as Partial<VaultObjectEnvelope>;
    return parsed.v === 1 && typeof parsed.iv === 'string' && typeof parsed.ct === 'string';
  } catch {
    return false;
  }
}

export function parseVaultMetaJson(raw: string): VaultMetaEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<VaultMetaEnvelope>;
    if (
      parsed.version === 1 &&
      parsed.kdf === 'PBKDF2-SHA256' &&
      typeof parsed.iterations === 'number' &&
      typeof parsed.saltB64 === 'string' &&
      typeof parsed.wrappedDekB64 === 'string' &&
      typeof parsed.wrappedDekIvB64 === 'string' &&
      typeof parsed.checkCipherB64 === 'string' &&
      typeof parsed.checkIvB64 === 'string'
    ) {
      return parsed as VaultMetaEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Derive an opaque deterministic object ID from a local docId using SHA-256 so neither
 * document title, folder name, nor raw local docId leaks to GitHub/Gitea.
 */
export async function computeOpaqueObjectId(docId: string): Promise<string> {
  const subtle = getSubtle();
  const digest = new Uint8Array(await subtle.digest('SHA-256', toUtf8Bytes(`se-obj:${docId}`)));
  let hex = '';
  for (let i = 0; i < 12; i++) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function buildOpaqueObjectPath(objectId: string, rootPath?: string): string {
  const prefix = (rootPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return prefix ? `${prefix}/objects/${objectId}.enc` : `objects/${objectId}.enc`;
}

export function extractObjectIdFromPath(path: string): string {
  const base = path.split('/').pop() || path;
  return base.replace(/\.enc$/i, '');
}

export function buildVaultMetaPath(rootPath?: string): string {
  const prefix = (rootPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return prefix ? `${prefix}/${VAULT_META_FILENAME}` : VAULT_META_FILENAME;
}

// Local DEK persistence registry — prevents GitHub/remote Git from ever seeing plaintext or passphrase.
// Only the derived AES-256-GCM DEK raw bytes (base64) are cached on this device when the user opts in
// (enabled by default for convenience on personal devices). Shared-device users can uncheck "remember"
// or click "Lock & clear local key" at any time.
const PERSISTED_DEKS_STORAGE_KEY = 'stackedit_vault_deks_v1';
const sessionDeks = new Map<string, CryptoKey>();
const sessionListeners = new Set<() => void>();
const inflightHydrations = new Map<string, Promise<CryptoKey | null>>();
const dekGenerations = new Map<string, number>();

function nextGeneration(workspaceId: string): number {
  const next = (dekGenerations.get(workspaceId) ?? 0) + 1;
  dekGenerations.set(workspaceId, next);
  return next;
}

function readPersistedDeks(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PERSISTED_DEKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedDeks(map: Record<string, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(PERSISTED_DEKS_STORAGE_KEY);
    } else {
      localStorage.setItem(PERSISTED_DEKS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Storage unavailable or quota exceeded; memory session still works
  }
}

function hasPersistedDek(workspaceId: string): boolean {
  return Boolean(readPersistedDeks()[workspaceId]);
}

function removePersistedDek(workspaceId: string): void {
  const map = readPersistedDeks();
  if (!(workspaceId in map)) return;
  delete map[workspaceId];
  writePersistedDeks(map);
}

async function persistDekBytes(workspaceId: string, dek: CryptoKey, gen: number): Promise<void> {
  try {
    const subtle = getSubtle();
    const raw = new Uint8Array(await subtle.exportKey('raw', dek));
    if ((dekGenerations.get(workspaceId) ?? 0) !== gen) return;
    const map = readPersistedDeks();
    map[workspaceId] = bytesToBase64(raw);
    writePersistedDeks(map);
  } catch {
    // Non-extractable key or unavailable storage; keep in-memory only
  }
}

function notifySession() {
  sessionListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
}

export const vaultSession = {
  getDek(workspaceId: string): CryptoKey | null {
    return sessionDeks.get(workspaceId) ?? null;
  },
  setDek(workspaceId: string, dek: CryptoKey): void {
    const gen = nextGeneration(workspaceId);
    sessionDeks.set(workspaceId, dek);
    void persistDekBytes(workspaceId, dek, gen);
    notifySession();
  },
  async setDekPersisted(workspaceId: string, dek: CryptoKey): Promise<void> {
    const gen = nextGeneration(workspaceId);
    sessionDeks.set(workspaceId, dek);
    await persistDekBytes(workspaceId, dek, gen);
    notifySession();
  },
  async hydrateDek(workspaceId: string): Promise<CryptoKey | null> {
    const cached = sessionDeks.get(workspaceId);
    if (cached) return cached;
    const existing = inflightHydrations.get(workspaceId);
    if (existing) return existing;
    const b64 = readPersistedDeks()[workspaceId];
    if (!b64) return null;
    const gen = dekGenerations.get(workspaceId) ?? 0;
    const task = (async (): Promise<CryptoKey | null> => {
      try {
        const subtle = getSubtle();
        const rawBytes = base64ToBytes(b64);
        const imported = await subtle.importKey(
          'raw',
          rawBytes,
          { name: 'AES-GCM', length: 256 },
          true,
          ['encrypt', 'decrypt']
        );
        if ((dekGenerations.get(workspaceId) ?? 0) !== gen) {
          return sessionDeks.get(workspaceId) ?? null;
        }
        sessionDeks.set(workspaceId, imported);
        notifySession();
        return imported;
      } catch {
        if ((dekGenerations.get(workspaceId) ?? 0) === gen) {
          removePersistedDek(workspaceId);
          notifySession();
        }
        return null;
      } finally {
        inflightHydrations.delete(workspaceId);
      }
    })();
    inflightHydrations.set(workspaceId, task);
    return task;
  },
  clearDek(workspaceId: string): void {
    nextGeneration(workspaceId);
    sessionDeks.delete(workspaceId);
    removePersistedDek(workspaceId);
    notifySession();
  },
  clearAll(): void {
    const ids = new Set<string>([
      ...sessionDeks.keys(),
      ...Object.keys(readPersistedDeks()),
      ...inflightHydrations.keys(),
    ]);
    ids.forEach((id) => nextGeneration(id));
    sessionDeks.clear();
    inflightHydrations.clear();
    writePersistedDeks({});
    notifySession();
  },
  isUnlocked(workspaceId: string): boolean {
    return sessionDeks.has(workspaceId) || hasPersistedDek(workspaceId);
  },
  subscribe(listener: () => void): () => void {
    sessionListeners.add(listener);
    return () => {
      sessionListeners.delete(listener);
    };
  },
};

