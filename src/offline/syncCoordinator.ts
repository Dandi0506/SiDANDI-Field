/**
 * Cross-tab offline queue sync coordinator ([FIELD-REL-H2]).
 *
 * Ensures multiple open tabs do not replay the same IndexedDB `pending_sync`
 * records simultaneously by serializing `handleSyncOfflineQueue` via
 * `navigator.locks` (when supported) with a time-bounded `localStorage` lease
 * fallback, and notifies sibling tabs over `BroadcastChannel` when queue state
 * changes. Maintains `OOD-FIELD-OFFLINE-SYNC = Option B` (manual sync only).
 */

const OFFLINE_SYNC_LOCK_NAME = 'sidandi-field-offline-sync-lock-v1';
const OFFLINE_SYNC_LEASE_KEY = 'sidandi.field.offline.sync.lease.v1';
const OFFLINE_QUEUE_CHANNEL_NAME = 'sidandi-field-offline-queue-v1';
const DEFAULT_LEASE_TTL_MS = 45_000;

export interface OfflineQueueChangedEvent {
  readonly type: 'offline_queue_changed';
  readonly reason: 'enqueued' | 'synced' | 'removed' | 'updated';
  readonly senderId: string;
  readonly timestamp: string;
}

interface StoredSyncLease {
  readonly ownerId: string;
  readonly acquiredAt: number;
  readonly expiresAt: number;
}

export class OfflineSyncLockBusyError extends Error {
  readonly code = 'OFFLINE_SYNC_LOCK_BUSY';

  constructor(message = 'Sinkronisasi antrean offline sedang berjalan di tab lain. Silakan tunggu sebentar lalu coba lagi.') {
    super(message);
    this.name = 'OfflineSyncLockBusyError';
  }
}

let tabInstanceId = createRandomTabId();
let queueChannel: BroadcastChannel | null = null;
const localListeners = new Set<(event: OfflineQueueChangedEvent) => void>();

function createRandomTabId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readLease(storage: Storage): StoredSyncLease | null {
  try {
    const raw = storage.getItem(OFFLINE_SYNC_LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSyncLease>;
    if (
      typeof parsed.ownerId === 'string' &&
      parsed.ownerId.length > 0 &&
      typeof parsed.expiresAt === 'number' &&
      Number.isFinite(parsed.expiresAt)
    ) {
      return {
        ownerId: parsed.ownerId,
        acquiredAt: typeof parsed.acquiredAt === 'number' ? parsed.acquiredAt : 0,
        expiresAt: parsed.expiresAt,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function tryAcquireStorageLease(ownerId: string, ttlMs: number): boolean {
  const storage = getSafeStorage();
  if (!storage) {
    return true;
  }
  const now = Date.now();
  const existing = readLease(storage);
  if (existing && existing.ownerId !== ownerId && existing.expiresAt > now) {
    return false;
  }
  const nextLease: StoredSyncLease = {
    ownerId,
    acquiredAt: now,
    expiresAt: now + Math.max(1000, ttlMs),
  };
  try {
    storage.setItem(OFFLINE_SYNC_LEASE_KEY, JSON.stringify(nextLease));
    const verified = readLease(storage);
    return verified !== null && verified.ownerId === ownerId;
  } catch {
    return true;
  }
}

function releaseStorageLease(ownerId: string): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const existing = readLease(storage);
    if (existing && existing.ownerId === ownerId) {
      storage.removeItem(OFFLINE_SYNC_LEASE_KEY);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

function getQueueChannel(): BroadcastChannel | null {
  if (queueChannel) {
    return queueChannel;
  }
  if (typeof globalThis.BroadcastChannel !== 'function') {
    return null;
  }
  try {
    const ch = new globalThis.BroadcastChannel(OFFLINE_QUEUE_CHANNEL_NAME);
    // In Node.js test environments, unref prevents idle BroadcastChannel from holding the event loop open.
    (ch as unknown as { unref?: () => void }).unref?.();
    ch.addEventListener('message', (msgEvent) => {
      const data = (msgEvent as MessageEvent<unknown>).data;
      if (isQueueChangedEvent(data) && data.senderId !== tabInstanceId) {
        for (const listener of localListeners) {
          try {
            listener(data);
          } catch {
            // Listener failures must not break coordinator dispatch
          }
        }
      }
    });
    queueChannel = ch;
    return ch;
  } catch {
    return null;
  }
}

function isQueueChangedEvent(value: unknown): value is OfflineQueueChangedEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.type === 'offline_queue_changed' &&
    typeof candidate.senderId === 'string' &&
    typeof candidate.reason === 'string' &&
    typeof candidate.timestamp === 'string'
  );
}

/**
 * Serializes offline sync execution across tabs using `navigator.locks` (`ifAvailable: true`)
 * when available, combined with a `localStorage` lease guard as fallback/second defense.
 * Throws `OfflineSyncLockBusyError` immediately if another tab already holds the sync lock.
 */
function startLeaseHeartbeat(ownerId: string, ttlMs: number): () => void {
  const intervalMs = Math.max(5_000, Math.floor(ttlMs / 3));
  const timer = setInterval(() => {
    tryAcquireStorageLease(ownerId, ttlMs);
  }, intervalMs);
  (timer as unknown as { unref?: () => void }).unref?.();
  return () => clearInterval(timer);
}

export async function withOfflineSyncLock<T>(
  task: () => Promise<T>,
  options?: { readonly leaseTtlMs?: number; readonly ownerId?: string },
): Promise<T> {
  const ownerId = options?.ownerId ?? `${tabInstanceId}:${createRandomTabId()}`;
  const ttlMs = options?.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;

  const navLocks = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator.locks : undefined;
  if (navLocks && typeof navLocks.request === 'function') {
    return navLocks.request(
      OFFLINE_SYNC_LOCK_NAME,
      { mode: 'exclusive', ifAvailable: true },
      async (lock) => {
        if (!lock) {
          throw new OfflineSyncLockBusyError();
        }
        if (!tryAcquireStorageLease(ownerId, ttlMs)) {
          throw new OfflineSyncLockBusyError();
        }
        const stopHeartbeat = startLeaseHeartbeat(ownerId, ttlMs);
        try {
          return await task();
        } finally {
          stopHeartbeat();
          releaseStorageLease(ownerId);
        }
      },
    );
  }

  if (!tryAcquireStorageLease(ownerId, ttlMs)) {
    throw new OfflineSyncLockBusyError();
  }
  const stopHeartbeat = startLeaseHeartbeat(ownerId, ttlMs);
  try {
    return await task();
  } finally {
    stopHeartbeat();
    releaseStorageLease(ownerId);
  }
}

/**
 * Broadcasts an offline queue mutation event across sibling tabs on `BroadcastChannel`.
 */
export function broadcastOfflineQueueChanged(
  reason: OfflineQueueChangedEvent['reason'],
): void {
  const event: OfflineQueueChangedEvent = {
    type: 'offline_queue_changed',
    reason,
    senderId: tabInstanceId,
    timestamp: new Date().toISOString(),
  };
  const ch = getQueueChannel();
  if (ch) {
    try {
      ch.postMessage(event);
    } catch {
      // Ignore BroadcastChannel send failures
    }
  }
}

/**
 * Subscribes to offline queue change notifications from sibling tabs.
 */
export function subscribeOfflineQueueChanged(
  listener: (event: OfflineQueueChangedEvent) => void,
): () => void {
  localListeners.add(listener);
  getQueueChannel();
  return () => {
    localListeners.delete(listener);
  };
}

/**
 * Test helper: resets singleton channel, tab ID, listeners, and lease storage.
 */
export function resetOfflineSyncCoordinatorForTests(): void {
  localListeners.clear();
  if (queueChannel) {
    try {
      queueChannel.close();
    } catch {
      // Ignore close error
    }
    queueChannel = null;
  }
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.removeItem(OFFLINE_SYNC_LEASE_KEY);
    } catch {
      // Ignore storage error
    }
  }
  tabInstanceId = createRandomTabId();
}
