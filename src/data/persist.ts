/**
 * Tiny IndexedDB key-value store for last-known-good provider data, so the app
 * opens instantly and still shows previously loaded information offline.
 * Everything degrades to a no-op where IndexedDB is unavailable.
 */

const DB_NAME = 'homefield';
const STORE = 'queries';
const MAX_ENTRIES = 250;
const MAX_AGE_MS = 21 * 24 * 3600_000;

export interface PersistedEntry<T = unknown> {
  key: string;
  data: T;
  fetchedAt: number;
  providerId?: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('fetchedAt', 'fetchedAt');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const t = db.transaction(STORE, mode);
          const req = fn(t.objectStore(STORE));
          t.oncomplete = () => resolve(req ? (req.result as T) : undefined);
          t.onerror = () => resolve(undefined);
          t.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export function readEntry<T>(key: string): Promise<PersistedEntry<T> | undefined> {
  return tx<PersistedEntry<T>>('readonly', (s) => s.get(key));
}

export function writeEntry<T>(entry: PersistedEntry<T>): Promise<void> {
  return tx('readwrite', (s) => {
    s.put(entry);
  }).then(() => undefined);
}

export function clearAll(): Promise<void> {
  return tx('readwrite', (s) => {
    s.clear();
  }).then(() => undefined);
}

export async function stats(): Promise<{ entries: number; approxBytes: number }> {
  const all = (await tx<PersistedEntry[]>('readonly', (s) => s.getAll())) ?? [];
  let approxBytes = 0;
  for (const e of all) approxBytes += JSON.stringify(e.data).length;
  return { entries: all.length, approxBytes };
}

/** Drop entries older than three weeks and keep at most MAX_ENTRIES (newest first). */
export async function prune(): Promise<void> {
  const all = (await tx<PersistedEntry[]>('readonly', (s) => s.getAll())) ?? [];
  const now = Date.now();
  const sorted = [...all].sort((a, b) => b.fetchedAt - a.fetchedAt);
  const doomed = sorted.filter((e, i) => i >= MAX_ENTRIES || now - e.fetchedAt > MAX_AGE_MS).map((e) => e.key);
  if (!doomed.length) return;
  await tx('readwrite', (s) => {
    for (const k of doomed) s.delete(k);
  });
}
