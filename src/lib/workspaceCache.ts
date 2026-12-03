const DB_NAME = 'prosmack_workspace_persistence_v1';
const STORE_NAME = 'checkpoints';
const RECORD_KEY = 'latest';

export interface StoredCheckpoint {
  checkpoint: string;
  savedAt: number;
}

let memoryFallback: StoredCheckpoint | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function openCheckpointDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFromDb(db: IDBDatabase): Promise<StoredCheckpoint | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result as StoredCheckpoint | undefined;
        if (val && typeof val.checkpoint === 'string' && typeof val.savedAt === 'number') {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists only the server-signed, AES-256-GCM encrypted opaque workspace
 * checkpoint in IndexedDB (never raw auth tokens or readable passwords).
 * Guards against out-of-order or stale serverless responses overwriting newer commits.
 */
export function saveSealedCheckpoint(checkpoint: string, savedAt: number): Promise<void> {
  if (!checkpoint || !Number.isFinite(savedAt) || savedAt <= 0) return Promise.resolve();

  writeQueue = writeQueue.then(async () => {
    if (memoryFallback && savedAt < memoryFallback.savedAt) return;

    const db = await openCheckpointDb();
    if (db) {
      const existing = await readFromDb(db);
      if (existing && savedAt < existing.savedAt) {
        if (!memoryFallback || existing.savedAt > memoryFallback.savedAt) {
          memoryFallback = existing;
        }
        return;
      }
    }

    const record: StoredCheckpoint = { checkpoint, savedAt };
    memoryFallback = record;

    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  });

  return writeQueue;
}

export async function loadSealedCheckpoint(): Promise<StoredCheckpoint | null> {
  await writeQueue;
  const db = await openCheckpointDb();
  if (!db) return memoryFallback;

  const stored = await readFromDb(db);
  if (stored && (!memoryFallback || stored.savedAt >= memoryFallback.savedAt)) {
    memoryFallback = stored;
    return stored;
  }
  return memoryFallback;
}
