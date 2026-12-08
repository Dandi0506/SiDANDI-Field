/**
 * Persistent storage for opaque server-issued 2FA trusted-device tokens.
 *
 * Security invariants:
 * - Stores ONLY the opaque `deviceToken` issued by `POST /api/auth/login`
 *   when `trustDevice: true` is confirmed after TOTP verification.
 * - NEVER stores passwords, access tokens, refresh tokens, or TOTP secrets.
 * - Keyed by normalized lowercase username and degrades safely when storage throws.
 */

export const TRUSTED_DEVICE_STORAGE_KEY = 'sidandi_field_trusted_device_v1';

export interface TrustedDeviceStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function getDefaultStorage(): TrustedDeviceStorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted browser / private context
  }
  return null;
}

function normalizeUsernameKey(username: string): string | null {
  const key = username.trim().toLowerCase();
  if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') {
    return null;
  }
  return key;
}

function readTokenMap(storage: TrustedDeviceStorageLike | null): Record<string, string> {
  const empty = (): Record<string, string> => Object.create(null) as Record<string, string>;
  if (!storage) return empty();
  try {
    const raw = storage.getItem(TRUSTED_DEVICE_STORAGE_KEY);
    if (!raw) return empty();
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty();
    const clean = empty();
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const normKey = normalizeUsernameKey(k);
      if (normKey && typeof v === 'string' && v.trim()) {
        clean[normKey] = v.trim();
      }
    }
    return clean;
  } catch {
    return empty();
  }
}

export function getTrustedDeviceToken(
  username: string,
  storage: TrustedDeviceStorageLike | null = getDefaultStorage(),
): string | null {
  const key = normalizeUsernameKey(username);
  if (!key) return null;
  const map = readTokenMap(storage);
  const value = Object.hasOwn(map, key) ? map[key] : undefined;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function saveTrustedDeviceToken(
  username: string,
  deviceToken: string,
  storage: TrustedDeviceStorageLike | null = getDefaultStorage(),
): void {
  const key = normalizeUsernameKey(username);
  const token = deviceToken.trim();
  if (!key || !token || !storage) return;
  try {
    const map = readTokenMap(storage);
    map[key] = token;
    storage.setItem(TRUSTED_DEVICE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / security errors cleanly
  }
}

export function clearTrustedDeviceToken(
  username: string,
  storage: TrustedDeviceStorageLike | null = getDefaultStorage(),
): void {
  const key = normalizeUsernameKey(username);
  if (!key || !storage) return;
  try {
    const map = readTokenMap(storage);
    if (!Object.hasOwn(map, key)) return;
    delete map[key];
    if (Object.keys(map).length === 0 && typeof storage.removeItem === 'function') {
      storage.removeItem(TRUSTED_DEVICE_STORAGE_KEY);
    } else {
      storage.setItem(TRUSTED_DEVICE_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage errors cleanly
  }
}
