import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  FIELD_AUTH_LOGIN_PATH,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_AUTH_REFRESH_PATH,
  apiRequest,
  ensureFreshAccessToken,
  refreshAccessToken,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import {
  DEVICE_ID_STORAGE_KEY,
  DeviceIdUnavailableError,
  type StorageLike,
  generateSecureUuidV4,
  getOrCreateDeviceId,
  isValidDeviceId,
  resetCachedDeviceIdForTests,
} from '../src/auth/deviceId.ts';
import { InMemoryTokenStore, tokenStore } from '../src/auth/tokenStore.ts';
import {
  TRUSTED_DEVICE_STORAGE_KEY,
  clearTrustedDeviceToken,
  getTrustedDeviceToken,
  saveTrustedDeviceToken,
} from '../src/auth/trustedDevice.ts';
import {
  bootstrapFieldSession,
  loginField,
  logoutField,
} from '../src/services/authService.ts';

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

function futureIso(minutes = 30): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function pastIso(minutes = 5): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function makeMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
});

describe('Phase 3 Gate 2 — InMemoryTokenStore', () => {
  it('supports setSession, getAccessToken, expiry-aware reads, and clear', () => {
    const store = new InMemoryTokenStore();
    assert.equal(store.getAccessToken(), null);
    assert.equal(store.getSnapshot().status, 'idle');

    const exp = futureIso(30);
    store.setSession({
      accessToken: 'tok_live_123',
      accessExpiresAt: exp,
      user: { username: 'budi', role: 'user', namaLengkap: 'Budi Lapangan' },
    });

    assert.equal(store.getAccessToken(), 'tok_live_123');
    assert.equal(store.getAccessExpiresAt(), exp);
    assert.equal(store.isAccessTokenExpired(), false);
    assert.equal(store.getSnapshot().status, 'authenticated');
    assert.equal(store.getSnapshot().user?.username, 'budi');

    // Expiry-aware check with future nowMs
    const afterExp = Date.parse(exp) + 1000;
    assert.equal(store.isAccessTokenExpired(afterExp), true);
    assert.equal(store.getAccessToken({ nowMs: afterExp }), null);

    // Clearing wipes token AND session-derived user metadata
    store.clear('unauthenticated');
    assert.equal(store.getAccessToken(), null);
    assert.equal(store.getAccessExpiresAt(), null);
    assert.equal(store.getSnapshot().status, 'unauthenticated');
    assert.equal(store.getSnapshot().user, null);
    assert.equal(store.getSnapshot().hasAccessToken, false);
  });

  it('notifies subscribers, supports unsubscribe, and keeps getSnapshot() referentially stable', () => {
    const store = new InMemoryTokenStore();
    const snap1 = store.getSnapshot();
    const snap2 = store.getSnapshot();
    assert.strictEqual(snap1, snap2);

    let calls = 0;
    const unsub = store.subscribe(() => {
      calls += 1;
    });

    store.setStatus('bootstrapping');
    assert.equal(calls, 1);
    const snap3 = store.getSnapshot();
    assert.notStrictEqual(snap3, snap1);
    assert.strictEqual(snap3, store.getSnapshot());

    unsub();
    store.clear('unauthenticated');
    assert.equal(calls, 1);
  });
});

describe('Phase 3 Gate 2 — Device ID', () => {
  it('reuses a valid stored UUID v4 and regenerates when stored value is invalid', () => {
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';
    const storageOk = makeMemoryStorage({ [DEVICE_ID_STORAGE_KEY]: validUuid });
    assert.equal(getOrCreateDeviceId(storageOk), validUuid);

    resetCachedDeviceIdForTests();
    const storageBad = makeMemoryStorage({ [DEVICE_ID_STORAGE_KEY]: 'not-a-uuid' });
    const generated = getOrCreateDeviceId(storageBad);
    assert.equal(isValidDeviceId(generated), true);
    assert.notEqual(generated, 'not-a-uuid');
    assert.equal(storageBad.dump()[DEVICE_ID_STORAGE_KEY], generated);
  });

  it('handles missing or throwing localStorage safely via in-memory cache', () => {
    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    const id1 = getOrCreateDeviceId(throwingStorage);
    const id2 = getOrCreateDeviceId(throwingStorage);
    assert.equal(isValidDeviceId(id1), true);
    assert.equal(id1, id2);

    resetCachedDeviceIdForTests();
    const idNull = getOrCreateDeviceId(null);
    assert.equal(isValidDeviceId(idNull), true);
  });

  it('throws explicit DeviceIdUnavailableError when no CSPRNG is available', () => {
    assert.throws(
      () => generateSecureUuidV4({} as Crypto),
      (err: unknown) => err instanceof DeviceIdUnavailableError,
    );
  });
});

describe('Phase 3 Gate 2 — HTTP Client Contract & Error Parsing', () => {
  it('attaches Field headers, Bearer token, credentials include, no-store, and preserves caller headers', async () => {
    tokenStore.setSession({
      accessToken: 'tok_abc',
      accessExpiresAt: futureIso(30),
      user: { username: 'ani', role: 'user', namaLengkap: 'Ani' },
    });

    let capturedInit: RequestInit | undefined;
    let capturedUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse({ ok: true, items: [] });
    }) as typeof fetch;

    const data = await apiRequest<{ ok: boolean; items: unknown[] }>('/api/v1/field/me', {
      headers: { 'X-Custom-Header': 'custom-val' },
    });

    assert.equal(data.ok, true);
    assert.equal(capturedUrl, '/api/v1/field/me');
    assert.equal(capturedInit?.credentials, 'include');
    assert.equal(capturedInit?.cache, 'no-store');

    const headers = new Headers(capturedInit?.headers);
    assert.equal(headers.get('X-Client-Type'), 'field');
    assert.equal(headers.get('X-Requested-With'), 'SiDANDI-Field');
    assert.equal(isValidDeviceId(headers.get('X-Device-Id')), true);
    assert.equal(headers.get('Authorization'), 'Bearer tok_abc');
    assert.equal(headers.get('X-Custom-Header'), 'custom-val');
    assert.equal(headers.get('Idempotency-Key'), null);
  });

  it('rejects cross-origin and protocol-relative URLs before calling fetch', async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    for (const bad of [
      'https://evil.example.com/api/v1/field/me',
      'http://127.0.0.1:3001/api/v1/field/me',
      '//evil.example.com/api/v1/field/me',
      'api/v1/field/me',
    ]) {
      await assert.rejects(
        () => apiRequest(bad),
        (err: unknown) =>
          err instanceof ApiClientError && err.code === 'CROSS_ORIGIN_REJECTED',
      );
    }
    assert.equal(called, false);
  });

  it('parses structured backend error { ok: false, code, error } and non-JSON errors safely', async () => {
    globalThis.fetch = (async () =>
      jsonResponse(
        { ok: false, code: 'PROJECT_COMPANY_MISMATCH', error: 'Lintas perusahaan ditolak.' },
        403,
        'Forbidden',
      )) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/v1/field/assignments'),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 403 &&
        err.code === 'PROJECT_COMPANY_MISMATCH' &&
        err.message === 'Lintas perusahaan ditolak.',
    );

    globalThis.fetch = (async () =>
      new Response('Bad Gateway HTML', { status: 502, statusText: 'Bad Gateway' })) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/v1/field/me'),
      (err: unknown) =>
        err instanceof ApiClientError && err.status === 502 && err.code === 'HTTP_502',
    );
  });
});

describe('Phase 3 Gate 2 — Single-Flight Refresh Coordinator', () => {
  it('coalesces concurrent refreshAccessToken() calls into exactly ONE network request', async () => {
    let refreshCalls = 0;
    const nextExp = futureIso(30);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), FIELD_AUTH_REFRESH_PATH);
      assert.equal(init?.credentials, 'include');
      const h = new Headers(init?.headers);
      assert.equal(h.get('X-Client-Type'), 'field');
      assert.equal(h.get('X-Requested-With'), 'SiDANDI-Field');
      assert.equal(isValidDeviceId(h.get('X-Device-Id')), true);

      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return jsonResponse({
        ok: true,
        token: 'tok_rotated_1',
        accessExpiresAt: nextExp,
        clientType: 'field',
        username: 'se_alpha',
        role: 'user',
        namaLengkap: 'SE Alpha',
      });
    }) as typeof fetch;

    const results = await Promise.all([
      refreshAccessToken(),
      refreshAccessToken(),
      refreshAccessToken(),
    ]);

    assert.equal(refreshCalls, 1);
    for (const r of results) {
      assert.equal(r.ok, true);
    }
    assert.equal(tokenStore.getAccessToken(), 'tok_rotated_1');
  });

  it('coordinates concurrent 401 GET callers with ONE refresh and retries each at most once', async () => {
    tokenStore.setSession({
      accessToken: 'tok_old',
      accessExpiresAt: futureIso(5),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    let refreshCount = 0;
    let meCalls = 0;
    let asnCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('Authorization');

      if (url === FIELD_AUTH_REFRESH_PATH) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse({
          ok: true,
          token: 'tok_fresh',
          accessExpiresAt: futureIso(30),
          clientType: 'field',
          username: 'ta1',
          role: 'user',
          namaLengkap: 'TA 1',
        });
      }

      if (url === '/api/v1/field/me') {
        meCalls += 1;
        if (auth === 'Bearer tok_old') return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
        return jsonResponse({ ok: true, user: { username: 'ta1' } });
      }

      if (url === '/api/v1/field/assignments') {
        asnCalls += 1;
        if (auth === 'Bearer tok_old') return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
        return jsonResponse({ ok: true, items: [] });
      }

      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const [meRes, asnRes] = await Promise.all([
      apiRequest<{ ok: boolean }>('/api/v1/field/me'),
      apiRequest<{ ok: boolean }>('/api/v1/field/assignments'),
    ]);

    assert.equal(meRes.ok, true);
    assert.equal(asnRes.ok, true);
    assert.equal(refreshCount, 1);
    assert.equal(meCalls, 2);
    assert.equal(asnCalls, 2);
  });

  it('retries at most once (no infinite loop) and never recursively refreshes /auth/refresh', async () => {
    let refreshCount = 0;
    let endpointCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === FIELD_AUTH_REFRESH_PATH) {
        refreshCount += 1;
        return jsonResponse({
          ok: true,
          token: 'tok_still_rejected',
          accessExpiresAt: futureIso(30),
          clientType: 'field',
          username: 'ta1',
          role: 'user',
          namaLengkap: 'TA 1',
        });
      }
      endpointCalls += 1;
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Still rejected' }, 401);
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/v1/field/me'),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );
    assert.equal(refreshCount, 1);
    assert.equal(endpointCalls, 2);

    // Calling apiRequest directly on refresh path with 401 must NOT trigger recursive refresh
    let directRefreshCalls = 0;
    globalThis.fetch = (async () => {
      directRefreshCalls += 1;
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'No cookie' }, 401);
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest(FIELD_AUTH_REFRESH_PATH, { method: 'POST' }),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );
    assert.equal(directRefreshCalls, 1);
  });

  it('does NOT replay unsafe mutation on 401 without Idempotency-Key, but replays when Idempotency-Key is present', async () => {
    let unsafeCalls = 0;
    let safeMutCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === FIELD_AUTH_REFRESH_PATH) {
        return jsonResponse({
          ok: true,
          token: 'tok_after_refresh',
          accessExpiresAt: futureIso(30),
          clientType: 'field',
          username: 'ta1',
          role: 'user',
          namaLengkap: 'TA 1',
        });
      }
      const auth = new Headers(init?.headers).get('Authorization');
      if (url === '/api/v1/field/unsafe-mut') {
        unsafeCalls += 1;
        return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
      }
      if (url === '/api/v1/field/idem-mut') {
        safeMutCalls += 1;
        if (auth !== 'Bearer tok_after_refresh') {
          return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
        }
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected ${url}`);
    }) as typeof fetch;

    // Unsafe POST without Idempotency-Key -> refreshed, NOT replayed
    await assert.rejects(
      () => apiRequest('/api/v1/field/unsafe-mut', { method: 'POST', body: { a: 1 } }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'UNSAFE_RETRY_SKIPPED',
    );
    assert.equal(unsafeCalls, 1);

    // POST with explicit Idempotency-Key -> refreshed AND replayed once
    tokenStore.setSession({
      accessToken: 'tok_stale',
      accessExpiresAt: futureIso(5),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });
    const okRes = await apiRequest<{ ok: boolean }>('/api/v1/field/idem-mut', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'evt-123' },
      body: { a: 1 },
    });
    assert.equal(okRes.ok, true);
    assert.equal(safeMutCalls, 2);
  });

  it('clears local session state when refresh returns 401', async () => {
    tokenStore.setSession({
      accessToken: 'tok_valid',
      accessExpiresAt: futureIso(10),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    globalThis.fetch = (async () =>
      jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Cookie revoked' }, 401)) as typeof fetch;

    const res = await refreshAccessToken();
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'unauthorized');
    assert.equal(tokenStore.getAccessToken(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');
    assert.equal(tokenStore.getSnapshot().user, null);
  });
});

describe('Phase 3 Gate 2 — AuthService (Login, 2FA, Bootstrap, Logout)', () => {
  it('handles login success, 2FA challenge (without authenticating), and invalid login payload', async () => {
    // 1. Login success
    let sentBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), FIELD_AUTH_LOGIN_PATH);
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        ok: true,
        token: 'tok_login_ok',
        accessExpiresAt: futureIso(30),
        clientType: 'field',
        username: 'dandi',
        role: 'dev',
        namaLengkap: 'Dandi',
        requires2faSetup: false,
      });
    }) as typeof fetch;

    const okLogin = await loginField({ username: 'dandi', password: 'secret' });
    assert.equal(okLogin.status, 'authenticated');
    assert.equal(tokenStore.getAccessToken(), 'tok_login_ok');
    assert.equal(sentBody?.['clientType'], 'field');
    assert.equal(isValidDeviceId(sentBody?.['deviceId']), true);

    // 2. 2FA challenge MUST NOT authenticate
    tokenStore.clear('unauthenticated');
    globalThis.fetch = (async () =>
      jsonResponse({
        ok: false,
        require2fa: true,
        allowTrustDevice: true,
        trustDays: 30,
        message: 'Masukkan kode 6 digit Authenticator.',
      })) as typeof fetch;

    const totpChallenge = await loginField({ username: 'dandi', password: 'secret' });
    assert.equal(totpChallenge.status, 'require_2fa');
    assert.equal(totpChallenge.allowTrustDevice, true);
    assert.equal(totpChallenge.trustDays, 30);
    assert.equal(tokenStore.getAccessToken(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');

    // 3. Invalid login response (wrong clientType or missing expiry)
    globalThis.fetch = (async () =>
      jsonResponse({
        ok: true,
        token: 'tok_bad',
        accessExpiresAt: pastIso(1),
        clientType: 'web',
        username: 'dandi',
        role: 'dev',
      })) as typeof fetch;

    await assert.rejects(
      () => loginField({ username: 'dandi', password: 'secret' }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'INVALID_LOGIN_RESPONSE',
    );
    assert.equal(tokenStore.getAccessToken(), null);
  });

  it('handles silent bootstrap: success, 401 unauthenticated, and recoverable network error', async () => {
    // 1. Success
    globalThis.fetch = (async () =>
      jsonResponse({
        ok: true,
        token: 'tok_boot',
        accessExpiresAt: futureIso(30),
        clientType: 'field',
        username: 'se1',
        role: 'user',
        namaLengkap: 'SE 1',
      })) as typeof fetch;

    const bootOk = await bootstrapFieldSession();
    assert.equal(bootOk.status, 'authenticated');
    assert.equal(tokenStore.getAccessToken(), 'tok_boot');

    // 2. 401 -> cleanly unauthenticated without throwing
    tokenStore.clear('idle');
    globalThis.fetch = (async () =>
      jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'No cookie' }, 401)) as typeof fetch;

    const boot401 = await bootstrapFieldSession();
    assert.equal(boot401.status, 'unauthenticated');
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');

    // 3. Network failure -> recoverable network-error state (not confirmed logout)
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    const bootNet = await bootstrapFieldSession();
    assert.equal(bootNet.status, 'network-error');
    assert.equal(tokenStore.getSnapshot().status, 'network-error');
  });

  it('logs out cleanly on success and still clears local token on network failure', async () => {
    tokenStore.setSession({
      accessToken: 'tok_out_1',
      accessExpiresAt: futureIso(30),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    let logoutUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      logoutUrl = String(input);
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    const outOk = await logoutField();
    assert.equal(logoutUrl, FIELD_AUTH_LOGOUT_PATH);
    assert.equal(outOk.ok, true);
    assert.equal(outOk.networkFailed, false);
    assert.equal(tokenStore.getAccessToken(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');

    // Network failure still clears local token
    tokenStore.setSession({
      accessToken: 'tok_out_2',
      accessExpiresAt: futureIso(30),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });
    globalThis.fetch = (async () => {
      throw new TypeError('Offline');
    }) as typeof fetch;

    const outFail = await logoutField();
    assert.equal(outFail.ok, false);
    assert.equal(outFail.networkFailed, true);
    assert.equal(tokenStore.getAccessToken(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');
  });

  it('P1: trustedDevice stores, reads, isolates by username, clears, and degrades safely on storage errors', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    assert.equal(getTrustedDeviceToken('Dandi', storage), null);
    saveTrustedDeviceToken('Dandi', 'devtok_alpha_1', storage);
    saveTrustedDeviceToken('penguji', 'devtok_beta_2', storage);

    assert.equal(getTrustedDeviceToken(' dandi ', storage), 'devtok_alpha_1');
    assert.equal(getTrustedDeviceToken('PENGUJI', storage), 'devtok_beta_2');
    assert.equal(store.has(TRUSTED_DEVICE_STORAGE_KEY), true);

    assert.equal(getTrustedDeviceToken('toString', storage), null);
    assert.equal(getTrustedDeviceToken('constructor', storage), null);

    clearTrustedDeviceToken('dandi', storage);
    assert.equal(getTrustedDeviceToken('dandi', storage), null);
    assert.equal(getTrustedDeviceToken('penguji', storage), 'devtok_beta_2');

    // Throwing storage degrades safely
    const brokenStorage = {
      getItem: () => {
        throw new Error('QuotaExceeded');
      },
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
    };
    assert.equal(getTrustedDeviceToken('penguji', brokenStorage), null);
    assert.doesNotThrow(() => saveTrustedDeviceToken('penguji', 'x', brokenStorage));
  });

  it('P1: loginField propagates requires2faSetup into tokenStore snapshot and dismissRequires2faSetup clears it', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        ok: true,
        token: 'tok_2fa_setup_needed',
        accessExpiresAt: futureIso(30),
        clientType: 'field',
        username: 'ta1',
        role: 'user',
        namaLengkap: 'TA 1',
        requires2faSetup: true,
      })) as typeof fetch;

    const loginRes = await loginField({ username: 'ta1', password: 'secret' });
    assert.equal(loginRes.status, 'authenticated');
    assert.equal(loginRes.requires2faSetup, true);
    assert.equal(tokenStore.getSnapshot().status, 'authenticated');
    assert.equal(tokenStore.getSnapshot().requires2faSetup, true);

    tokenStore.dismissRequires2faSetup();
    assert.equal(tokenStore.getSnapshot().status, 'authenticated');
    assert.equal(tokenStore.getSnapshot().requires2faSetup, false);
  });

  it('P1: cross-tab navigator.locks skips duplicate HTTP refresh if another tab already updated tokenStore', async () => {
    tokenStore.setSession({
      accessToken: 'tok_old_before_lock',
      accessExpiresAt: new Date(Date.now() + 5_000).toISOString(),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return jsonResponse({ ok: false }, 500);
    }) as typeof fetch;

    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let usedLockName = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          async request<T>(name: string, fn: () => Promise<T>): Promise<T> {
            usedLockName = name;
            // Simulate sibling tab completing refresh while waiting on lock
            tokenStore.setSession({
              accessToken: 'tok_fresh_from_sibling_tab',
              accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
              user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
            });
            return fn();
          },
        },
      },
    });

    try {
      const res = await refreshAccessToken();
      assert.equal(usedLockName, 'sidandi_field_auth_refresh_lock');
      assert.equal(res.ok, true);
      assert.equal(fetchCount, 0);
      assert.equal(tokenStore.getAccessToken(), 'tok_fresh_from_sibling_tab');
    } finally {
      if (origNavDesc) {
        Object.defineProperty(globalThis, 'navigator', origNavDesc);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
      resetRefreshCoordinatorForTests();
    }
  });

  it('FE-1: ensureFreshAccessToken skips refresh when token is fresh and refreshes expired token once', async () => {
    let refreshCalls = 0;
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === FIELD_AUTH_REFRESH_PATH) {
        refreshCalls += 1;
        return jsonResponse({
          ok: true,
          token: 'tok_refreshed_preflight',
          accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          clientType: 'field',
          username: 'ta1',
          role: 'user',
          namaLengkap: 'TA 1',
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    tokenStore.setSession({
      accessToken: 'tok_still_fresh',
      accessExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });
    await ensureFreshAccessToken(60_000);
    assert.equal(refreshCalls, 0);

    // Near-expiry (< 60s leeway) triggers coordinated refresh
    tokenStore.setSession({
      accessToken: 'tok_expiring_soon',
      accessExpiresAt: new Date(Date.now() + 10_000).toISOString(),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });
    await ensureFreshAccessToken(60_000);
    assert.equal(refreshCalls, 1);
    assert.equal(tokenStore.getAccessToken(), 'tok_refreshed_preflight');

    // Unauthorized refresh throws ApiClientError 401 UNAUTHORIZED
    tokenStore.clear('unauthenticated');
    globalThis.fetch = async () => jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
    await assert.rejects(
      () => ensureFreshAccessToken(60_000),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 401 &&
        err.code === 'UNAUTHORIZED',
    );
  });
});
