import type { MetadataRecord } from '@/types/storage';

export const FIELD_DB_NAME = 'sidandi_field_v1';
export const FIELD_DB_SCHEMA_VERSION = 1;
export const METADATA_STORE = 'app_metadata';

export const FIELD_DB_STORES = [METADATA_STORE] as const;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openFieldDatabase(): Promise<IDBDatabase> {
  if (!isIndexedDbSupported()) {
    return Promise.reject(new Error('IndexedDB is not supported in this browser.'));
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(FIELD_DB_NAME, FIELD_DB_SCHEMA_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(METADATA_STORE)) {
        db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open IndexedDB database.'));
    request.onblocked = () =>
      reject(new Error('IndexedDB upgrade blocked by another open tab.'));
  });
}

export async function putMetadata(key: string, value: string): Promise<void> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(METADATA_STORE, 'readwrite');
    const store = tx.objectStore(METADATA_STORE);
    const record: MetadataRecord = {
      key,
      value,
      updatedAt: new Date().toISOString(),
    };
    store.put(record);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function getMetadata(key: string): Promise<MetadataRecord | undefined> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(METADATA_STORE, 'readonly');
    const store = tx.objectStore(METADATA_STORE);
    const result = await requestToPromise(store.get(key) as IDBRequest<MetadataRecord | undefined>);
    return result;
  } finally {
    db.close();
  }
}

export async function deleteMetadata(key: string): Promise<void> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(METADATA_STORE, 'readwrite');
    const store = tx.objectStore(METADATA_STORE);
    store.delete(key);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}
