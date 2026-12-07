/**
 * Persistent non-secret device identifier for `X-Device-Id` binding (SEC-P2A-04).
 *
 * Security invariants:
 * - Stores ONLY a non-secret RFC 4122 v4 UUID in localStorage.
 * - NEVER stores passwords, access tokens, refresh tokens, or 2FA secrets.
 * - Uses `crypto.randomUUID()` first, with cryptographically secure
 *   `crypto.getRandomValues()` RFC 4122 v4 fallback.
 * - Throws an explicit error if no CSPRNG is available (never silently falls
 *   back to weak `Math.random()`).
 * - Safely degrades to in-memory per-tab caching if localStorage is unavailable
 *   or throws (e.g., private mode / storage quota / sandboxed iframe).
 */

export const DEVICE_ID_STORAGE_KEY = 'sidandi_field_device_id_v1';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class DeviceIdUnavailableError extends Error {
  readonly code = 'DEVICE_ID_CSPRNG_UNAVAILABLE';

  constructor(
    message = 'Browser tidak menyediakan Web Crypto CSPRNG untuk membuat deviceId aman.',
  ) {
    super(message);
    this.name = 'DeviceIdUnavailableError';
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let cachedDeviceId: string | null = null;

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4_RE.test(value.trim());
}

export function generateSecureUuidV4(cryptoObj: Crypto | undefined = globalThis.crypto): string {
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    const uuid = cryptoObj.randomUUID();
    if (isValidDeviceId(uuid)) {
      return uuid.toLowerCase();
    }
  }

  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    // RFC 4122 version 4 and variant 10xx
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  throw new DeviceIdUnavailableError();
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null) {
      return globalThis.localStorage;
    }
  } catch {
    // localStorage access may throw SecurityError in restricted contexts
  }
  return null;
}

export function getOrCreateDeviceId(
  storage: StorageLike | null | undefined = getDefaultStorage(),
  cryptoObj: Crypto | undefined = globalThis.crypto,
): string {
  if (cachedDeviceId && isValidDeviceId(cachedDeviceId)) {
    return cachedDeviceId;
  }

  if (storage) {
    try {
      const stored = storage.getItem(DEVICE_ID_STORAGE_KEY);
      if (isValidDeviceId(stored)) {
        cachedDeviceId = stored.trim().toLowerCase();
        return cachedDeviceId;
      }
    } catch {
      // Ignore storage read failure; generate and cache in memory
    }
  }

  const fresh = generateSecureUuidV4(cryptoObj);
  cachedDeviceId = fresh;

  if (storage) {
    try {
      storage.setItem(DEVICE_ID_STORAGE_KEY, fresh);
    } catch {
      // Ignore storage write failure; in-memory cache remains active
    }
  }

  return fresh;
}

export function resetCachedDeviceIdForTests(): void {
  cachedDeviceId = null;
}
