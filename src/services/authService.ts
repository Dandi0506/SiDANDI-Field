import {
  ApiClientError,
  FIELD_AUTH_LOGIN_PATH,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_CLIENT_TYPE,
  apiRequest,
  broadcastSessionLoggedOut,
  initCrossTabAuthSync,
  refreshAccessToken,
} from '../api/httpClient.ts';
import { getOrCreateDeviceId } from '../auth/deviceId.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import { clearCachedBiometricStatus } from './biometricService.ts';
import type { AuthSessionScope, AuthSessionUser } from '../types/runtime.ts';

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
  readonly accessExpiresAt: string | null;
  readonly requires2faSetup: boolean;
  readonly scope?: AuthSessionScope;
  readonly deviceToken?: string;
}

export interface TwoFactorSetupPayload {
  readonly secret: string;
  readonly otpauthUri: string;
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
  readonly scope?: unknown;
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
  const expiresMs = accessExpiresAt ? Date.parse(accessExpiresAt) : Number.NaN;
  const username = typeof data.username === 'string' ? data.username.trim() : '';
  const role = typeof data.role === 'string' ? data.role.trim() : '';
  const namaLengkap = typeof data.namaLengkap === 'string' ? data.namaLengkap : '';
  const requires2faSetup =
    Boolean(data.requires2faSetup) || data.scope === '2fa_setup_only';
  const sessionScope: AuthSessionScope =
    data.scope === '2fa_setup_only' || requires2faSetup ? '2fa_setup_only' : 'full';

  if (
    data.ok !== true ||
    !token ||
    (!requires2faSetup && !Number.isFinite(expiresMs)) ||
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

  const normalizedExpiry = Number.isFinite(expiresMs) ? new Date(expiresMs).toISOString() : null;
  const user: AuthSessionUser = { username, role, namaLengkap };

  tokenStore.setSession({
    accessToken: token,
    accessExpiresAt: normalizedExpiry,
    user,
    requires2faSetup,
    scope: sessionScope,
  });
  initCrossTabAuthSync();

  const result: FieldLoginSuccessResult = {
    status: 'authenticated',
    user,
    accessExpiresAt: normalizedExpiry,
    requires2faSetup,
    scope: sessionScope,
    ...(typeof data.deviceToken === 'string' && data.deviceToken.trim()
      ? { deviceToken: data.deviceToken.trim() }
      : {}),
  };
  return result;
}

/**
 * Initiates TOTP 2FA setup on `POST /api/profile/2fa/setup` using either a full
 * session or a restricted `scope=2fa_setup_only` token from Gate AUD-4A.
 */
export async function startTwoFactorSetup(): Promise<TwoFactorSetupPayload> {
  const data = await apiRequest<{
    readonly ok?: unknown;
    readonly secret?: unknown;
    readonly otpauthUri?: unknown;
  }>('/api/profile/2fa/setup', {
    method: 'POST',
    body: {},
    skipRefresh: true,
  });
  const secret = typeof data?.secret === 'string' ? data.secret.trim() : '';
  const otpauthUri = typeof data?.otpauthUri === 'string' ? data.otpauthUri.trim() : '';
  if (data?.ok !== true || !secret || !otpauthUri) {
    throw new ApiClientError(
      'Respons pengaturan 2FA dari server tidak valid.',
      200,
      'INVALID_2FA_SETUP_RESPONSE',
    );
  }
  return { secret, otpauthUri };
}

/**
 * Confirms TOTP 6-digit verification code on `POST /api/profile/2fa/verify`
 * and promotes the active session from `2fa_setup_only` to `full` using the
 * newly minted Field token & accessExpiresAt returned by the server.
 */
export async function verifyTwoFactorSetup(code: string): Promise<void> {
  const cleanCode = code.replace(/\s+/g, '').trim();
  const data = await apiRequest<{
    readonly ok?: unknown;
    readonly scope?: unknown;
    readonly token?: unknown;
    readonly accessExpiresAt?: unknown;
  }>('/api/profile/2fa/verify', {
    method: 'POST',
    body: { code: cleanCode },
    skipRefresh: true,
  });
  if (data?.ok !== true) {
    throw new ApiClientError(
      'Verifikasi 2FA gagal dikonfirmasi oleh server.',
      400,
      'TWO_FA_VERIFY_FAILED',
    );
  }
  const nextToken = typeof data.token === 'string' ? data.token.trim() : '';
  const nextExp = typeof data.accessExpiresAt === 'string' ? data.accessExpiresAt.trim() : '';
  if (nextToken && nextExp && Number.isFinite(Date.parse(nextExp))) {
    tokenStore.upgradeAfterTwoFactorSetup({
      accessToken: nextToken,
      accessExpiresAt: nextExp,
    });
    return;
  }
  tokenStore.dismissRequires2faSetup();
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
    clearCachedBiometricStatus();
    tokenStore.clear('unauthenticated');
    broadcastSessionLoggedOut();
  }

  return {
    ok: !networkFailed,
    networkFailed,
  };
}
