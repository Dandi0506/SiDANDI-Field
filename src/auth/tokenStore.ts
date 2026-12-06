import type { AuthBoundarySnapshot } from '@/types/runtime';

/**
 * Strictly in-memory access token boundary (Architecture Decision D-1).
 *
 * Security invariants:
 * - Access tokens MUST NEVER be written to localStorage, sessionStorage, or IndexedDB.
 * - Long-lived session refresh will rely on HttpOnly SameSite=Lax cookies served
 *   by the main SiDANDI origin once Phase 2A backend auth is implemented.
 * - No dummy login or fabricated tokens are permitted in Phase 0.
 */
class InMemoryTokenStore {
  private accessToken: string | null = null;

  getAccessToken(): string | null {
    return this.accessToken;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  clear(): void {
    this.accessToken = null;
  }

  getSnapshot(): AuthBoundarySnapshot {
    return {
      status: this.accessToken ? 'unauthenticated' : 'not-connected',
      storageMode: 'in-memory-only',
      hasAccessToken: this.accessToken !== null,
    };
  }
}

export const tokenStore = new InMemoryTokenStore();
