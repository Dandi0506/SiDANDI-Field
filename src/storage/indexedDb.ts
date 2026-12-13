import type { OfflineAttendanceQueueItem, OfflineQueueItemStatus } from '../types/attendance.ts';
import type { MetadataRecord } from '../types/storage.ts';

export const FIELD_DB_NAME = 'sidandi_field_v1';
export const FIELD_DB_SCHEMA_VERSION = 3;
export const METADATA_STORE = 'app_metadata';
export const OFFLINE_ATTENDANCE_STORE = 'offline_attendance_queue';
export const OFFLINE_ATTENDANCE_USERNAME_INDEX = 'by_username';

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
      let queueStore: IDBObjectStore;
      if (!db.objectStoreNames.contains(OFFLINE_ATTENDANCE_STORE)) {
        queueStore = db.createObjectStore(OFFLINE_ATTENDANCE_STORE, { keyPath: 'clientEventId' });
      } else {
        queueStore = request.transaction!.objectStore(OFFLINE_ATTENDANCE_STORE);
      }
      if (!queueStore.indexNames.contains(OFFLINE_ATTENDANCE_USERNAME_INDEX)) {
        queueStore.createIndex(OFFLINE_ATTENDANCE_USERNAME_INDEX, 'username', { unique: false });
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

function normalizeQueueUsername(raw?: string | null): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export async function enqueueOfflineAttendance(
  item: OfflineAttendanceQueueItem,
): Promise<void> {
  const cleanUser = normalizeQueueUsername(item.username);
  const record: OfflineAttendanceQueueItem = cleanUser
    ? { ...item, username: cleanUser }
    : item;
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readwrite');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    store.put(record);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function listOfflineAttendances(
  employeeId?: number,
  assignmentId?: string,
  username?: string,
): Promise<ReadonlyArray<OfflineAttendanceQueueItem>> {
  const cleanUser = normalizeQueueUsername(username);
  // OOD-FIELD-OFFLINE-STATE-MACHINE (HIGH-FLD-03): fail-closed bila username kosong
  if (!cleanUser) {
    return [];
  }
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readonly');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    const all = await requestToPromise(
      store.getAll() as IDBRequest<OfflineAttendanceQueueItem[]>,
    );
    return (Array.isArray(all) ? all : [])
      .filter((item) => {
        if (normalizeQueueUsername(item.username) !== cleanUser) return false;
        if (employeeId !== undefined && item.employeeId !== employeeId) return false;
        if (assignmentId !== undefined && item.assignmentId !== assignmentId) return false;
        return true;
      })
      .sort((a, b) => Date.parse(a.clientTimestamp) - Date.parse(b.clientTimestamp));
  } finally {
    db.close();
  }
}

export async function removeOfflineAttendance(
  clientEventId: string,
  expectedUsername?: string,
): Promise<void> {
  const cleanUser = normalizeQueueUsername(expectedUsername);
  // OOD-FIELD-OFFLINE-STATE-MACHINE (HIGH-FLD-03): fail-closed bila username kosong
  if (!cleanUser) {
    return;
  }
  const db = await openFieldDatabase();
  try {
    const tx = db.transaction(OFFLINE_ATTENDANCE_STORE, 'readwrite');
    const store = tx.objectStore(OFFLINE_ATTENDANCE_STORE);
    const existing = await requestToPromise(
      store.get(clientEventId) as IDBRequest<OfflineAttendanceQueueItem | undefined>,
    );
    if (!existing || normalizeQueueUsername(existing.username) !== cleanUser) {
      await transactionDone(tx);
      return;
    }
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
