import { getOrCreateDeviceId } from '../auth/deviceId.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import type { AuthSessionUser } from '../types/runtime.ts';

export const FIELD_CLIENT_TYPE = 'field';
export const FIELD_CSRF_HEADER_VALUE = 'SiDANDI-Field';
export const FIELD_AUTH_REFRESH_PATH = '/api/v1/field/auth/refresh';
export const FIELD_AUTH_LOGOUT_PATH = '/api/v1/field/auth/logout';
export const FIELD_AUTH_LOGIN_PATH = '/api/auth/login';

const SAFE_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const NO_REFRESH_PATHS = new Set([
  FIELD_AUTH_REFRESH_PATH,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_AUTH_LOGIN_PATH,
]);

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly isNetworkError: boolean;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    isNetworkError = false,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.isNetworkError = isNetworkError;
  }
}

export interface ApiRequestOptions {
  readonly method?: 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly companyId?: string | null;
  readonly signal?: AbortSignal;
  readonly skipAuth?: boolean;
  readonly skipRefresh?: boolean;
  /**
   * Explicitly marks a mutation as safe to replay once after a 401 token refresh
   * (e.g. when the caller supplies an Idempotency-Key or idempotent clientEventId).
   * Unsafe mutations without idempotency are never automatically replayed.
   */
  readonly idempotent?: boolean;
}

const TENANT_HEADER_SKIP_PATHS = new Set<string>([
  '/api/v1/field/me',
  '/api/v1/field/auth/refresh',
  '/api/v1/field/auth/logout',
]);

let activeCompanyIdProvider: (() => string | null) | null = null;

export function setActiveCompanyIdProvider(provider: (() => string | null) | null): void {
  activeCompanyIdProvider = provider;
}

function resolveTenantCompanyIdHeader(
  path: string,
  explicitCompanyId: string | null | undefined,
): string | null {
  const cleanExplicit = typeof explicitCompanyId === 'string' ? explicitCompanyId.trim().toLowerCase() : '';
  if (cleanExplicit) {
    return cleanExplicit;
  }
  const basePath = path.split('?')[0] ?? path;
  if (!basePath.startsWith('/api/v1/field/') || TENANT_HEADER_SKIP_PATHS.has(basePath)) {
    return null;
  }
  const provided = activeCompanyIdProvider?.() ?? null;
  const cleanProvided = typeof provided === 'string' ? provided.trim().toLowerCase() : '';
  return cleanProvided || null;
}

export interface RefreshSuccessResult {
  readonly ok: true;
  readonly accessExpiresAt: string;
  readonly user: AuthSessionUser;
}

export interface RefreshFailureResult {
  readonly ok: false;
  readonly reason: 'unauthorized' | 'network' | 'server' | 'invalid_response';
  readonly error: ApiClientError;
}

export type RefreshResult = RefreshSuccessResult | RefreshFailureResult;

interface BackendErrorShape {
  readonly ok?: unknown;
  readonly code?: unknown;
  readonly error?: unknown;
  readonly message?: unknown;
}

interface RefreshResponseShape {
  readonly ok?: unknown;
  readonly token?: unknown;
  readonly accessExpiresAt?: unknown;
  readonly clientType?: unknown;
  readonly username?: unknown;
  readonly role?: unknown;
  readonly namaLengkap?: unknown;
}

/**
 * Validates that a request path is strictly same-origin relative.
 * Rejects absolute URLs (`https://...`), protocol-relative (`//evil.com`),
 * and any scheme prefix before sending a request.
 */
export function assertSameOriginPath(path: string): void {
  const trimmed = path.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.includes('://')
  ) {
    throw new ApiClientError(
      'Permintaan API Field hanya mengizinkan path same-origin relatif.',
      0,
      'CROSS_ORIGIN_REJECTED',
    );
  }
}

async function safeReadBodyText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function tryParseJson(text: string): unknown {
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function parseApiError(response: Response): Promise<ApiClientError> {
  const rawText = await safeReadBodyText(response);
  const parsed = tryParseJson(rawText);
  if (parsed && typeof parsed === 'object') {
    const body = parsed as BackendErrorShape;
    const code =
      typeof body.code === 'string' && body.code.trim()
        ? body.code.trim()
        : `HTTP_${response.status}`;
    const message =
      (typeof body.error === 'string' && body.error.trim()) ||
      (typeof body.message === 'string' && body.message.trim()) ||
      `HTTP ${response.status} ${response.statusText}`.trim();
    return new ApiClientError(message, response.status, code);
  }

  const fallbackMsg =
    rawText.trim().slice(0, 200) || `HTTP ${response.status} ${response.statusText}`.trim();
  return new ApiClientError(fallbackMsg, response.status, `HTTP_${response.status}`);
}

function buildFieldHeaders(
  callerHeaders: Readonly<Record<string, string>> | undefined,
  options: {
    readonly includeBearer: boolean;
    readonly hasJsonBody: boolean;
    readonly companyId?: string | null;
  },
): Headers {
  const headers = new Headers();
  if (callerHeaders) {
    for (const [k, v] of Object.entries(callerHeaders)) {
      headers.set(k, v);
    }
  }

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  headers.set('X-Client-Type', FIELD_CLIENT_TYPE);
  headers.set('X-Device-Id', getOrCreateDeviceId());
  headers.set('X-Requested-With', FIELD_CSRF_HEADER_VALUE);
  if (options.companyId && !headers.has('X-Company-Id')) {
    headers.set('X-Company-Id', options.companyId);
  }

  if (options.hasJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (options.includeBearer) {
    const accessToken = tokenStore.getAccessToken();
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    } else {
      headers.delete('Authorization');
    }
  } else {
    headers.delete('Authorization');
  }

  return headers;
}

function isRequestSafeToRetryAfterRefresh(
  method: string,
  headers: Headers,
  explicitIdempotent: boolean | undefined,
): boolean {
  if (SAFE_RETRY_METHODS.has(method)) return true;
  if (explicitIdempotent === true) return true;
  const idemHeader = headers.get('Idempotency-Key');
  return Boolean(idemHeader && idemHeader.trim().length > 0);
}

let inFlightRefresh: Promise<RefreshResult> | null = null;
const CROSS_TAB_REFRESH_LOCK_NAME = 'sidandi_field_auth_refresh_lock';
const CROSS_TAB_LEASE_KEY = 'sidandi_field_auth_refresh_lock_v1';
const CROSS_TAB_CHANNEL_NAME = 'sidandi_field_auth_sync_v1';
const CROSS_TAB_LEASE_TTL_MS = 5_000;

interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

interface SessionSyncedMessage {
  readonly type: 'session_refreshed';
  readonly accessToken: string;
  readonly accessExpiresAt: string;
  readonly user: AuthSessionUser;
}

interface SessionLoggedOutMessage {
  readonly type: 'session_logged_out';
}

type CrossTabSessionMessage = SessionSyncedMessage | SessionLoggedOutMessage;

let syncChannel: BroadcastChannel | null = null;

function ensureCrossTabSyncListener(): void {
  if (syncChannel || typeof globalThis.BroadcastChannel !== 'function') return;
  try {
    const ch = new globalThis.BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
    (ch as unknown as { unref?: () => void }).unref?.();
    ch.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as Partial<CrossTabSessionMessage> | null;
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'session_logged_out') {
        tokenStore.clear('unauthenticated');
        return;
      }
      if (
        data.type === 'session_refreshed' &&
        typeof data.accessToken === 'string' &&
        typeof data.accessExpiresAt === 'string' &&
        data.user &&
        typeof data.user.username === 'string'
      ) {
        try {
          tokenStore.setSession({
            accessToken: data.accessToken,
            accessExpiresAt: data.accessExpiresAt,
            user: data.user,
          });
        } catch {
          // Ignore malformed broadcast payload
        }
      }
    };
    syncChannel = ch;
  } catch {
    syncChannel = null;
  }
}

export function initCrossTabAuthSync(): void {
  ensureCrossTabSyncListener();
}

function postCrossTabSessionMessage(msg: CrossTabSessionMessage): void {
  if (typeof globalThis.BroadcastChannel !== 'function') return;
  try {
    if (syncChannel) {
      syncChannel.postMessage(msg);
      return;
    }
    const tmp = new globalThis.BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
    (tmp as unknown as { unref?: () => void }).unref?.();
    tmp.postMessage(msg);
    tmp.close();
  } catch {
    // Ignore broadcast errors
  }
}

export function broadcastSessionLoggedOut(): void {
  postCrossTabSessionMessage({ type: 'session_logged_out' });
}

async function withCrossTabRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
  if (locks && typeof locks.request === 'function') {
    return locks.request(CROSS_TAB_REFRESH_LOCK_NAME, fn);
  }

  let storage: Storage | null = null;
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null) {
      storage = globalThis.localStorage;
    }
  } catch {
    storage = null;
  }

  if (!storage) {
    return fn();
  }

  const parseLeaseRecord = (rawValue: string | null): { owner: string; expiresAt: number } | null => {
    if (!rawValue) return null;
    try {
      const parsed = JSON.parse(rawValue) as { owner?: unknown; expiresAt?: unknown };
      if (typeof parsed?.owner !== 'string') return null;
      return { owner: parsed.owner, expiresAt: Number(parsed.expiresAt || 0) };
    } catch {
      return null;
    }
  };

  const owner = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 1_500;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      const now = Date.now();
      const existing = parseLeaseRecord(storage.getItem(CROSS_TAB_LEASE_KEY));
      const expired = !existing || !Number.isFinite(existing.expiresAt) || existing.expiresAt <= now;
      if (expired) {
        storage.setItem(
          CROSS_TAB_LEASE_KEY,
          JSON.stringify({ owner, expiresAt: now + CROSS_TAB_LEASE_TTL_MS }),
        );
        const verified = parseLeaseRecord(storage.getItem(CROSS_TAB_LEASE_KEY));
        if (verified?.owner === owner) {
          acquired = true;
          break;
        }
      }
    } catch {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  try {
    return await fn();
  } finally {
    if (acquired) {
      try {
        const current = parseLeaseRecord(storage.getItem(CROSS_TAB_LEASE_KEY));
        if (current?.owner === owner) {
          storage.removeItem(CROSS_TAB_LEASE_KEY);
        }
      } catch {
        // Ignore storage release errors
      }
    }
  }
}

async function executeRefreshRequest(): Promise<RefreshResult> {
  const headers = buildFieldHeaders(undefined, {
    includeBearer: false,
    hasJsonBody: false,
  });

  let response: Response;
  try {
    response = await fetch(FIELD_AUTH_REFRESH_PATH, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
  } catch {
    return {
      ok: false,
      reason: 'network',
      error: new ApiClientError(
        'Tidak dapat terhubung ke server untuk memperbarui sesi.',
        0,
        'NETWORK_ERROR',
        true,
      ),
    };
  }

  if (!response.ok) {
    const apiErr = await parseApiError(response);
    if (response.status === 401) {
      tokenStore.clear('unauthenticated');
      broadcastSessionLoggedOut();
      return { ok: false, reason: 'unauthorized', error: apiErr };
    }
    return { ok: false, reason: 'server', error: apiErr };
  }

  const rawText = await safeReadBodyText(response);
  const parsed = tryParseJson(rawText);
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      reason: 'invalid_response',
      error: new ApiClientError(
        'Respons refresh sesi tidak valid.',
        response.status,
        'INVALID_REFRESH_RESPONSE',
      ),
    };
  }

  const data = parsed as RefreshResponseShape;
  const token = typeof data.token === 'string' ? data.token.trim() : '';
  const accessExpiresAt =
    typeof data.accessExpiresAt === 'string' ? data.accessExpiresAt.trim() : '';
  const expiresMs = Date.parse(accessExpiresAt);
  const username = typeof data.username === 'string' ? data.username.trim() : '';
  const role = typeof data.role === 'string' ? data.role.trim() : '';
  const namaLengkap = typeof data.namaLengkap === 'string' ? data.namaLengkap : '';

  if (
    data.ok !== true ||
    !token ||
    !Number.isFinite(expiresMs) ||
    data.clientType !== FIELD_CLIENT_TYPE ||
    !username ||
    !role
  ) {
    return {
      ok: false,
      reason: 'invalid_response',
      error: new ApiClientError(
        'Respons refresh sesi tidak memenuhi kontrak SiDANDI Field.',
        response.status,
        'INVALID_REFRESH_RESPONSE',
      ),
    };
  }

  const user: AuthSessionUser = { username, role, namaLengkap };
  tokenStore.setSession({
    accessToken: token,
    accessExpiresAt: new Date(expiresMs).toISOString(),
    user,
  });

  return {
    ok: true,
    accessExpiresAt: new Date(expiresMs).toISOString(),
    user,
  };
}

/**
 * Single-flight refresh coordinator.
 *
 * Concurrency guarantee:
 * - At most one `POST /api/v1/field/auth/refresh` request is in flight at any time.
 * - Concurrent startup bootstrap calls and simultaneous 401 API callers all await
 *   the same promise and share the rotated access token.
 */
export function refreshAccessToken(): Promise<RefreshResult> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  ensureCrossTabSyncListener();
  const tokenBeforeLock = tokenStore.getAccessToken({ leewayMs: 0 });

  const promise = withCrossTabRefreshLock<RefreshResult>(async () => {
    const freshAfterWait = tokenStore.getAccessToken({ leewayMs: 60_000 });
    if (freshAfterWait && freshAfterWait !== tokenBeforeLock) {
      const snap = tokenStore.getSnapshot();
      if (snap.accessExpiresAt && snap.user) {
        return {
          ok: true as const,
          accessExpiresAt: snap.accessExpiresAt,
          user: snap.user,
        };
      }
    }

    const result = await executeRefreshRequest();
    if (result.ok) {
      const issuedToken = tokenStore.getAccessToken({ leewayMs: 0 });
      if (issuedToken) {
        postCrossTabSessionMessage({
          type: 'session_refreshed',
          accessToken: issuedToken,
          accessExpiresAt: result.accessExpiresAt,
          user: result.user,
        });
      }
    }
    return result;
  }).finally(() => {
    if (inFlightRefresh === promise) {
      inFlightRefresh = null;
    }
  });
  inFlightRefresh = promise;
  return promise;
}

export function resetRefreshCoordinatorForTests(): void {
  inFlightRefresh = null;
  if (syncChannel) {
    try {
      syncChannel.close();
    } catch {
      // Ignore close error
    }
    syncChannel = null;
  }
}

/**
 * Ensures the in-memory access token has at least `leewayMs` before expiry,
 * running the coordinated single-flight + cross-tab refresh flow if needed.
 * Primarily used prior to non-idempotent uploads such as `POST /api/v1/field/media`.
 */
export async function ensureFreshAccessToken(leewayMs = 60_000): Promise<void> {
  const existing = tokenStore.getAccessToken({ leewayMs });
  if (existing) return;

  const refreshed = await refreshAccessToken();
  if (refreshed.ok) return;

  throw refreshed.error;
}

async function performRawFetch(
  path: string,
  method: string,
  options: ApiRequestOptions,
): Promise<Response> {
  const hasJsonBody = options.body !== undefined;
  const resolvedCompanyId = resolveTenantCompanyIdHeader(path, options.companyId);
  const headers = buildFieldHeaders(options.headers, {
    includeBearer: options.skipAuth !== true,
    hasJsonBody,
    companyId: resolvedCompanyId,
  });

  const init: RequestInit = {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers,
  };

  if (options.signal !== undefined) {
    init.signal = options.signal;
  }

  if (hasJsonBody) {
    init.body = JSON.stringify(options.body);
  }

  try {
    return await fetch(path, init);
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      'Permintaan jaringan gagal. Periksa koneksi Anda.',
      0,
      'NETWORK_ERROR',
      true,
    );
  }
}

/**
 * Same-origin HTTP boundary for SiDANDI Field APIs.
 *
 * - Enforces same-origin relative paths only.
 * - Always sends `credentials: 'include'`, `cache: 'no-store'`, and Field headers.
 * - Coordinates single-flight refresh on 401 and retries safe or explicitly
 *   idempotent requests at most once.
 * - Never logs access tokens, refresh cookies, or credentials.
 */
export async function apiRequest<TResponse>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<TResponse> {
  assertSameOriginPath(path);

  const method = (options.method ?? 'GET').toUpperCase();
  const basePathOnly = path.split('?')[0] ?? path;
  const canAttemptRefresh =
    options.skipRefresh !== true && !NO_REFRESH_PATHS.has(basePathOnly);

  let response = await performRawFetch(path, method, options);

  if (response.status === 401 && canAttemptRefresh) {
    const refreshResult = await refreshAccessToken();
    if (refreshResult.ok) {
      const checkHeaders = buildFieldHeaders(options.headers, {
        includeBearer: false,
        hasJsonBody: options.body !== undefined,
      });
      if (isRequestSafeToRetryAfterRefresh(method, checkHeaders, options.idempotent)) {
        // Retry at most once with freshly rotated in-memory Bearer token
        response = await performRawFetch(path, method, options);
      } else {
        throw new ApiClientError(
          'Sesi telah diperbarui, namun permintaan mutasi tidak diulang otomatis tanpa idempotency key.',
          401,
          'UNSAFE_RETRY_SKIPPED',
        );
      }
    } else {
      throw refreshResult.error;
    }
  }

  if (!response.ok) {
    const apiErr = await parseApiError(response);
    if (
      apiErr.status === 403 &&
      apiErr.code === 'TWO_FA_SETUP_REQUIRED' &&
      options.skipAuth !== true
    ) {
      tokenStore.require2faSetup();
    }
    throw apiErr;
  }

  if (response.status === 204) {
    return undefined as TResponse;
  }

  const rawText = await safeReadBodyText(response);
  if (!rawText.trim()) {
    return undefined as TResponse;
  }

  const parsed = tryParseJson(rawText);
  if (parsed === null) {
    throw new ApiClientError(
      'Respons server bukan JSON yang valid.',
      response.status,
      'INVALID_JSON_RESPONSE',
    );
  }

  return parsed as TResponse;
}
