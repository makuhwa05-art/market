// Smart Device Storage Layer for BLUEYAD
// Uses IndexedDB (structured public feeds/listings/profiles & safe offline action queue),
// Cache Storage API awareness, and safe localStorage helpers.
// STRICT PRIVACY RULE: Never cache or rely on cache for wallet balances, payment status,
// subscriptions, user permissions, passwords, private messages, or dating WhatsApp contacts.

const DB_NAME = 'blueyad_cache_v1';
const DB_VERSION = 1;
const STORE_FEEDS = 'feeds';
const STORE_QUEUE = 'offlineQueue';

const MAX_FEED_ENTRIES = 30;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface CachedFeedRecord<T = unknown> {
  key: string;
  data: T;
  updatedAt: number;
  expiresAt: number;
}

export type SafeOfflineActionType = 'social_like' | 'social_comment' | 'saved_toggle';

export interface OfflineQueueItem {
  id: string;
  idempotencyKey: string;
  action: SafeOfflineActionType;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface DeviceCacheStats {
  cachedPages: number;
  queuedActions: number;
  imageCacheEntries: number;
  approxMb: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FEEDS)) {
          const feedStore = db.createObjectStore(STORE_FEEDS, { keyPath: 'key' });
          feedStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          feedStore.createIndex('expiresAt', 'expiresAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          const queueStore = db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
          queueStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

// Strip sensitive fields recursively just in case any object accidentally carries private keys
const SENSITIVE_KEYS = new Set([
  'walletBalanceUsd',
  'passwordHash',
  'resetToken',
  'whatsapp',
  'phone',
  'datingProfile',
  'walletTransactions',
  'topups',
  'paymentReference',
  'merchantReference',
  'privateMessages',
]);

function sanitizePublicCacheData<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizePublicCacheData(entry)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k)) continue;
    // Skip huge inline base64 blobs (>40KB) from IndexedDB cache to protect device storage quota
    if (typeof v === 'string' && v.startsWith('data:') && v.length > 40_000) continue;
    out[k] = sanitizePublicCacheData(v);
  }
  return out as T;
}

async function pruneFeedCache(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(STORE_FEEDS, 'readwrite');
    const store = tx.objectStore(STORE_FEEDS);
    const req = store.getAll();
    await new Promise<void>((resolve) => {
      req.onsuccess = () => {
        const records = (req.result as CachedFeedRecord[]) || [];
        const now = Date.now();
        const valid: CachedFeedRecord[] = [];
        for (const rec of records) {
          if (!rec.expiresAt || rec.expiresAt <= now) {
            store.delete(rec.key);
          } else {
            valid.push(rec);
          }
        }
        if (valid.length > MAX_FEED_ENTRIES) {
          valid.sort((a, b) => a.updatedAt - b.updatedAt);
          const toDelete = valid.slice(0, valid.length - MAX_FEED_ENTRIES);
          for (const old of toDelete) {
            store.delete(old.key);
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore quota/cleanup failure
  }
}

export async function getCachedData<T>(key: string): Promise<CachedFeedRecord<T> | null> {
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FEEDS, 'readonly');
      const store = tx.objectStore(STORE_FEEDS);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as CachedFeedRecord<T> | undefined;
        if (!record) {
          resolve(null);
          return;
        }
        if (record.expiresAt && record.expiresAt <= Date.now()) {
          // Expired: remove asynchronously and return null
          const delTx = db.transaction(STORE_FEEDS, 'readwrite');
          delTx.objectStore(STORE_FEEDS).delete(key);
          resolve(null);
          return;
        }
        resolve(record);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedData<T>(
  key: string,
  data: T,
  ttlMs: number = DEFAULT_TTL_MS
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  const sanitized = sanitizePublicCacheData(data);
  const now = Date.now();
  const record: CachedFeedRecord<T> = {
    key,
    data: sanitized,
    updatedAt: now,
    expiresAt: now + ttlMs,
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FEEDS, 'readwrite');
      const store = tx.objectStore(STORE_FEEDS);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    void pruneFeedCache(db);
  } catch (err) {
    // Handle QuotaExceededError gracefully by clearing old entries once
    if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'QuotaExceededError') {
      try {
        const clearTx = db.transaction(STORE_FEEDS, 'readwrite');
        clearTx.objectStore(STORE_FEEDS).clear();
      } catch {
        // ignore
      }
    }
  }
}

export async function removeCachedKeysByPrefix(prefix: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_FEEDS, 'readwrite');
    const store = tx.objectStore(STORE_FEEDS);
    const req = store.getAllKeys();
    await new Promise<void>((resolve) => {
      req.onsuccess = () => {
        const keys = (req.result as string[]) || [];
        for (const k of keys) {
          if (typeof k === 'string' && k.startsWith(prefix)) {
            store.delete(k);
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

// =========================================================================
// SAFE OFFLINE ACTION QUEUE
// Strictly limited to safe social/bookmark actions. Financial/payment/auth
// mutations are NEVER queued offline.
// =========================================================================

const ALLOWED_OFFLINE_ACTIONS = new Set<SafeOfflineActionType>([
  'social_like',
  'social_comment',
  'saved_toggle',
]);

export async function enqueueOfflineAction(
  action: SafeOfflineActionType,
  payload: Record<string, unknown>,
  idempotencyKey?: string
): Promise<OfflineQueueItem | null> {
  if (!ALLOWED_OFFLINE_ACTIONS.has(action)) {
    throw new Error(`Action "${action}" cannot be queued offline for security reasons.`);
  }
  const db = await openCacheDb();
  if (!db) return null;

  const dedupKey =
    idempotencyKey ||
    (action === 'social_like' || action === 'saved_toggle'
      ? `${action}:${String(payload.targetType)}:${String(payload.targetId)}`
      : `${action}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);

  const item: OfflineQueueItem = {
    id: dedupKey,
    idempotencyKey: dedupKey,
    action,
    payload,
    createdAt: Date.now(),
  };

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      const req = store.put(item);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
    window.dispatchEvent(new CustomEvent('blueyad:queue-changed'));
    return item;
  } catch {
    return null;
  }
}

export async function getOfflineQueue(): Promise<OfflineQueueItem[]> {
  const db = await openCacheDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => {
        const items = (req.result as OfflineQueueItem[]) || [];
        items.sort((a, b) => a.createdAt - b.createdAt);
        resolve(items);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function removeOfflineAction(id: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const req = tx.objectStore(STORE_QUEUE).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
    window.dispatchEvent(new CustomEvent('blueyad:queue-changed'));
  } catch {
    // ignore
  }
}

export async function getOfflineQueueCount(): Promise<number> {
  const db = await openCacheDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).count();
      req.onsuccess = () => resolve(Number(req.result || 0));
      req.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

export async function getDeviceCacheStats(): Promise<DeviceCacheStats> {
  let cachedPages = 0;
  let queuedActions = 0;
  let imageCacheEntries = 0;
  let approxMb = 0;

  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction([STORE_FEEDS, STORE_QUEUE], 'readonly');
        const c1 = tx.objectStore(STORE_FEEDS).count();
        const c2 = tx.objectStore(STORE_QUEUE).count();
        c1.onsuccess = () => {
          cachedPages = Number(c1.result || 0);
        };
        c2.onsuccess = () => {
          queuedActions = Number(c2.result || 0);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const names = await window.caches.keys();
      for (const name of names) {
        if (name.includes('blueyad')) {
          const cache = await window.caches.open(name);
          const keys = await cache.keys();
          imageCacheEntries += keys.length;
        }
      }
    } catch {
      // ignore
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      if (estimate.usage) {
        approxMb = Math.round((estimate.usage / (1024 * 1024)) * 100) / 100;
      }
    } catch {
      // ignore
    }
  }

  return { cachedPages, queuedActions, imageCacheEntries, approxMb };
}

export async function clearBlueyadDeviceCache(): Promise<void> {
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_FEEDS, 'readwrite');
        const req = tx.objectStore(STORE_FEEDS).clear();
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const names = await window.caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              name.includes('blueyad-media-thumbs') ||
              name.includes('blueyad-static-images') ||
              name.includes('blueyad-public-meta')
          )
          .map((name) => window.caches.delete(name))
      );
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('blueyad:cache-cleared'));
  }
}
