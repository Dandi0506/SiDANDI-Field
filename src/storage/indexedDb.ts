import type { OfflineAttendanceQueueItem, OfflineQueueItemStatus } from '../types/attendance.ts';
import type { MetadataRecord } from '../types/storage.ts';

export const FIELD_DB_NAME = 'sidandi_field_v1';
export const FIELD_DB_SCHEMA_VERSION = 2;
export const METADATA_STORE = 'app_metadata';
export const OFFLINE_ATTENDANCE_STORE = 'offline_attendance_queue';

export const FIELD_DB_STORES = [METADATA_STORE, OFFLINE_ATTENDANCE_STORE] as const;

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
      if (!db.objectStoreNames.contains(OFFLINE_ATTENDANCE_STORE)) {
        db.createObjectStore(OFFLINE_ATTENDANCE_STORE, { keyPath: 'clientEventId' });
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

export async function enqueueOfflineAttendance(
  item: OfflineAttendanceQueueItem,
): Promise<void> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readwrite');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    store.put(item);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function listOfflineAttendances(
  employeeId?: number,
  assignmentId?: string,
): Promise<ReadonlyArray<OfflineAttendanceQueueItem>> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readonly');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    const all = await requestToPromise(
      store.getAll() as IDBRequest<OfflineAttendanceQueueItem[]>,
    );
    return (Array.isArray(all) ? all : [])
      .filter((item) => {
        if (employeeId !== undefined && item.employeeId !== employeeId) return false;
        if (assignmentId !== undefined && item.assignmentId !== assignmentId) return false;
        return true;
      })
      .sort((a, b) => Date.parse(a.clientTimestamp) - Date.parse(b.clientTimestamp));
  } finally {
    db.close();
  }
}

export async function removeOfflineAttendance(clientEventId: string): Promise<void> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readwrite');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    store.delete(clientEventId);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function updateOfflineAttendanceStatus(
  clientEventId: string,
  localStatus: OfflineQueueItemStatus,
  lastError: string | null,
): Promise<void> {
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readwrite');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    const existing = await requestToPromise(
      store.get(clientEventId) as IDBRequest<OfflineAttendanceQueueItem | undefined>,
    );
    if (existing) {
      store.put({
        ...existing,
        localStatus,
        lastError,
      });
    }
    await transactionDone(tx);
  } finally {
    db.close();
  }
}
