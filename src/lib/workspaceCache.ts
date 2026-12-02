const DB_NAME = 'prosmack_workspace_persistence_v1';
const STORE_NAME = 'checkpoints';
const RECORD_KEY = 'latest';

export interface StoredCheckpoint {
  checkpoint: string;
  savedAt: number;
}

let memoryFallback: StoredCheckpoint | null = null;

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

/**
 * Persists only the server-signed, AES-256-GCM encrypted opaque workspace
 * checkpoint in IndexedDB (never raw auth tokens or readable passwords).
 */
export async function saveSealedCheckpoint(checkpoint: string, savedAt: number): Promise<void> {
  if (!checkpoint || !Number.isFinite(savedAt)) return;
  if (memoryFallback && savedAt < memoryFallback.savedAt) return;
  const record: StoredCheckpoint = { checkpoint, savedAt };
  memoryFallback = record;

  const db = await openCheckpointDb();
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
}

export async function loadSealedCheckpoint(): Promise<StoredCheckpoint | null> {
  const db = await openCheckpointDb();
  if (!db) return memoryFallback;

  const stored = await new Promise<StoredCheckpoint | null>((resolve) => {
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

  if (stored && (!memoryFallback || stored.savedAt >= memoryFallback.savedAt)) {
    memoryFallback = stored;
    return stored;
  }
  return memoryFallback;
}
