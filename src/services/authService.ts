import {
  ApiClientError,
  FIELD_AUTH_LOGIN_PATH,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_CLIENT_TYPE,
  apiRequest,
  refreshAccessToken,
} from '../api/httpClient.ts';
import { getOrCreateDeviceId } from '../auth/deviceId.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import type { AuthSessionUser } from '../types/runtime.ts';

export interface FieldLoginCredentials {
  readonly username: string;
  readonly password: string;
  readonly totpCode?: string;
  readonly trustDevice?: boolean;
  readonly deviceToken?: string;
}

export interface FieldLoginSuccessResult {
  readonly status: 'authenticated';
  readonly user: AuthSessionUser;
  readonly accessExpiresAt: string;
  readonly requires2faSetup: boolean;
  readonly deviceToken?: string;
}

export interface FieldLogin2faRequiredResult {
  readonly status: 'require_2fa';
  readonly allowTrustDevice: boolean;
  readonly trustDays: number;
  readonly message: string;
}

export type FieldLoginResult =
  | FieldLoginSuccessResult
  | FieldLogin2faRequiredResult;

export interface BootstrapAuthenticatedResult {
  readonly status: 'authenticated';
  readonly user: AuthSessionUser;
  readonly accessExpiresAt: string;
}

export interface BootstrapUnauthenticatedResult {
  readonly status: 'unauthenticated';
}

export interface BootstrapNetworkErrorResult {
  readonly status: 'network-error';
  readonly message: string;
  readonly code: string;
}

export type FieldBootstrapResult =
  | BootstrapAuthenticatedResult
  | BootstrapUnauthenticatedResult
  | BootstrapNetworkErrorResult;

export interface FieldLogoutResult {
  readonly ok: boolean;
  readonly networkFailed: boolean;
}

interface BackendLoginResponse {
  readonly ok?: unknown;
  readonly token?: unknown;
  readonly accessExpiresAt?: unknown;
  readonly clientType?: unknown;
  readonly username?: unknown;
  readonly role?: unknown;
  readonly namaLengkap?: unknown;
  readonly requires2faSetup?: unknown;
  readonly deviceToken?: unknown;
  readonly require2fa?: unknown;
  readonly allowTrustDevice?: unknown;
  readonly trustDays?: unknown;
  readonly message?: unknown;
}

/**
 * Authenticates a Field user via `POST /api/auth/login` with `clientType: 'field'`.
 *
 * Security invariants:
 * - Never persists password or 2FA code.
 * - Never treats a `require2fa: true` challenge as an authenticated session.
 * - Stores access token strictly in memory via `tokenStore`.
 */
export async function loginField(
  credentials: FieldLoginCredentials,
): Promise<FieldLoginResult> {
  const deviceId = getOrCreateDeviceId();

  const body: Record<string, unknown> = {
    username: credentials.username.trim(),
    password: credentials.password,
    clientType: FIELD_CLIENT_TYPE,
    deviceId,
  };

  if (credentials.totpCode !== undefined && credentials.totpCode.trim() !== '') {
    body.totpCode = credentials.totpCode.trim();
  }
  if (credentials.trustDevice !== undefined) {
    body.trustDevice = credentials.trustDevice;
  }
  if (credentials.deviceToken !== undefined && credentials.deviceToken.trim() !== '') {
    body.deviceToken = credentials.deviceToken.trim();
  }

  const data = await apiRequest<BackendLoginResponse>(FIELD_AUTH_LOGIN_PATH, {
    method: 'POST',
    body,
    skipAuth: true,
    skipRefresh: true,
  });

  if (!data || typeof data !== 'object') {
    throw new ApiClientError('Respons login tidak valid.', 200, 'INVALID_LOGIN_RESPONSE');
  }

  // Handle 2FA challenge explicitly without authenticating
  if (data.ok === false && data.require2fa === true) {
    return {
      status: 'require_2fa',
      allowTrustDevice: Boolean(data.allowTrustDevice),
      trustDays: typeof data.trustDays === 'number' && Number.isFinite(data.trustDays) ? data.trustDays : 30,
      message:
        typeof data.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Masukkan kode 6 digit dari aplikasi Authenticator Anda.',
    };
  }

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
    throw new ApiClientError(
      'Respons login tidak memenuhi kontrak sesi SiDANDI Field.',
      200,
      'INVALID_LOGIN_RESPONSE',
    );
  }

  const normalizedExpiry = new Date(expiresMs).toISOString();
  const user: AuthSessionUser = { username, role, namaLengkap };

  const requires2faSetup = Boolean(data.requires2faSetup);

  tokenStore.setSession({
    accessToken: token,
    accessExpiresAt: normalizedExpiry,
    user,
    requires2faSetup,
  });

  const result: FieldLoginSuccessResult = {
    status: 'authenticated',
    user,
    accessExpiresAt: normalizedExpiry,
    requires2faSetup,
    ...(typeof data.deviceToken === 'string' && data.deviceToken.trim()
      ? { deviceToken: data.deviceToken.trim() }
      : {}),
  };
  return result;
}

/**
 * Attempts a single silent session bootstrap via HttpOnly refresh cookie.
 *
 * - Shares the single-flight refresh mutex with concurrent 401 API callers.
 * - On 401: cleanly transitions to `'unauthenticated'` without throwing.
 * - On network/server failure: transitions to recoverable `'network-error'`
 *   instead of treating the failure as a confirmed logout.
 */
export async function bootstrapFieldSession(): Promise<FieldBootstrapResult> {
  if (tokenStore.getSnapshot().status !== 'authenticated') {
    tokenStore.setStatus('bootstrapping');
  }

  const res = await refreshAccessToken();
  if (res.ok) {
    return {
      status: 'authenticated',
      user: res.user,
      accessExpiresAt: res.accessExpiresAt,
    };
  }

  if (res.reason === 'unauthorized') {
    return { status: 'unauthenticated' };
  }

  tokenStore.setStatus('network-error', res.error.message);
  return {
    status: 'network-error',
    message: res.error.message,
    code: res.error.code,
  };
}

/**
 * Logs out the Field session only (`POST /api/v1/field/auth/logout`).
 *
 * - Supports cookie-only logout even when the in-memory access token is absent/expired.
 * - Always clears local in-memory token and session-derived state in `finally`,
 *   even if the network request fails.
 * - Does not revoke Web Admin or mobile sessions.
 */
export async function logoutField(): Promise<FieldLogoutResult> {
  let networkFailed = false;
  try {
    await apiRequest<{ readonly ok?: boolean }>(FIELD_AUTH_LOGOUT_PATH, {
      method: 'POST',
      skipRefresh: true,
    });
  } catch {
    networkFailed = true;
  } finally {
    tokenStore.clear('unauthenticated');
  }

  return {
    ok: !networkFailed,
    networkFailed,
  };
}
