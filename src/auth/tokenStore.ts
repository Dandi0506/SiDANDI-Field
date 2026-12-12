import type {
  AuthBoundarySnapshot,
  AuthBoundaryStatus,
  AuthSessionScope,
  AuthSessionUser,
} from '../types/runtime.ts';

export interface AccessSessionPayload {
  readonly accessToken: string;
  readonly accessExpiresAt: string | null;
  readonly user: AuthSessionUser;
  readonly requires2faSetup?: boolean;
  readonly scope?: AuthSessionScope;
}

export interface AccessTokenReadOptions {
  readonly nowMs?: number;
  readonly leewayMs?: number;
}

type Listener = () => void;

/**
 * Strictly in-memory access token & session boundary (Architecture Decision D-1).
 *
 * Security invariants:
 * - Access tokens MUST NEVER be written to localStorage, sessionStorage,
 *   IndexedDB, JS-managed cookies, or Service Worker caches.
 * - Refresh tokens are NEVER stored here; the backend owns the HttpOnly cookie.
 * - `getSnapshot()` returns a referentially stable object compatible with
 *   React `useSyncExternalStore`.
 * - `clear()` clears both the access token and all session-derived user state.
 */
export class InMemoryTokenStore {
  private accessToken: string | null = null;
  private accessExpiresAtIso: string | null = null;
  private accessExpiresAtMs: number | null = null;
  private status: AuthBoundaryStatus = 'idle';
  private user: AuthSessionUser | null = null;
  private requires2faSetup = false;
  private scope: AuthSessionScope = 'full';
  private lastError: string | null = null;
  private readonly listeners = new Set<Listener>();
  private snapshot: AuthBoundarySnapshot;

  constructor() {
    this.snapshot = this.buildSnapshot();
  }

  private buildSnapshot(): AuthBoundarySnapshot {
    return {
      status: this.status,
      storageMode: 'in-memory-only',
      hasAccessToken: this.accessToken !== null,
      accessExpiresAt: this.accessExpiresAtIso,
      user: this.user,
      requires2faSetup: this.requires2faSetup,
      scope: this.scope,
      lastError: this.lastError,
    };
  }

  private commit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  setSession(payload: AccessSessionPayload): void {
    const cleanToken = payload.accessToken.trim();
    const isSetupOnly =
      payload.scope === '2fa_setup_only' || payload.requires2faSetup === true;
    const rawExp = typeof payload.accessExpiresAt === 'string' ? payload.accessExpiresAt.trim() : '';
    const expMs = rawExp ? Date.parse(rawExp) : Number.NaN;
    if (!cleanToken) {
      throw new Error('Access token tidak boleh kosong.');
    }
    if (!isSetupOnly && !Number.isFinite(expMs)) {
      throw new Error('accessExpiresAt harus berupa timestamp ISO-8601 yang valid.');
    }

    this.accessToken = cleanToken;
    this.accessExpiresAtIso = Number.isFinite(expMs) ? new Date(expMs).toISOString() : null;
    this.accessExpiresAtMs = Number.isFinite(expMs) ? expMs : null;
    this.user = {
      username: payload.user.username,
      role: payload.user.role,
      namaLengkap: payload.user.namaLengkap,
    };
    this.requires2faSetup = isSetupOnly;
    this.scope = payload.scope ?? (isSetupOnly ? '2fa_setup_only' : 'full');
    this.status = 'authenticated';
    this.lastError = null;
    this.commit();
  }

  require2faSetup(): void {
    if (this.status !== 'authenticated') return;
    if (this.requires2faSetup && this.scope === '2fa_setup_only') return;
    this.requires2faSetup = true;
    this.scope = '2fa_setup_only';
    this.commit();
  }

  dismissRequires2faSetup(): void {
    if (!this.requires2faSetup && this.scope === 'full') return;
    if (this.accessToken && this.accessExpiresAtMs === null) {
      const fallbackExp = Date.now() + 15 * 60 * 1000;
      this.accessExpiresAtMs = fallbackExp;
      this.accessExpiresAtIso = new Date(fallbackExp).toISOString();
    }
    this.requires2faSetup = false;
    this.scope = 'full';
    this.commit();
  }

  upgradeAfterTwoFactorSetup(payload: {
    readonly accessToken: string;
    readonly accessExpiresAt: string;
  }): void {
    const cleanToken = payload.accessToken.trim();
    const expMs = Date.parse(payload.accessExpiresAt.trim());
    if (!cleanToken) {
      throw new Error('Access token baru tidak boleh kosong.');
    }
    if (!Number.isFinite(expMs)) {
      throw new Error('accessExpiresAt harus berupa timestamp ISO-8601 yang valid.');
    }
    this.accessToken = cleanToken;
    this.accessExpiresAtIso = new Date(expMs).toISOString();
    this.accessExpiresAtMs = expMs;
    this.requires2faSetup = false;
    this.scope = 'full';
    this.status = 'authenticated';
    this.lastError = null;
    this.commit();
  }

  setStatus(status: AuthBoundaryStatus, lastError: string | null = null): void {
    if (status === 'unauthenticated' || status === 'idle' || status === 'not-connected') {
      this.accessToken = null;
      this.accessExpiresAtIso = null;
      this.accessExpiresAtMs = null;
      this.user = null;
      this.requires2faSetup = false;
      this.scope = 'full';
    }
    this.status = status;
    this.lastError = lastError;
    this.commit();
  }

  isAccessTokenExpired(nowMs: number = Date.now(), leewayMs = 0): boolean {
    if (!this.accessToken) {
      return true;
    }
    if (this.scope === '2fa_setup_only' && this.accessExpiresAtMs === null) {
      return false;
    }
    if (this.accessExpiresAtMs === null) {
      return true;
    }
    return nowMs >= this.accessExpiresAtMs - Math.max(0, leewayMs);
  }

  getAccessToken(options: AccessTokenReadOptions = {}): string | null {
    const nowMs = options.nowMs ?? Date.now();
    const leewayMs = options.leewayMs ?? 0;
    if (this.isAccessTokenExpired(nowMs, leewayMs)) {
      return null;
    }
    return this.accessToken;
  }

  getAccessExpiresAt(): string | null {
    return this.accessExpiresAtIso;
  }

  clear(nextStatus: 'unauthenticated' | 'idle' = 'unauthenticated'): void {
    this.accessToken = null;
    this.accessExpiresAtIso = null;
    this.accessExpiresAtMs = null;
    this.user = null;
    this.requires2faSetup = false;
    this.scope = 'full';
    this.lastError = null;
    this.status = nextStatus;
    this.commit();
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AuthBoundarySnapshot => this.snapshot;
}

export const tokenStore = new InMemoryTokenStore();
