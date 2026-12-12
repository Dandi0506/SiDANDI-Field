import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  FIELD_AUTH_LOGIN_PATH,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_AUTH_REFRESH_PATH,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import { FIELD_NAV_ITEMS } from '../src/app/navItems.ts';
import {
  FIELD_ROUTES,
  type RouterWindowLike,
  createFieldRouter,
  normalizeFieldPath,
  resolveFieldRoute,
  resolveRouteGuard,
} from '../src/app/router.ts';
import {
  DeviceIdUnavailableError,
  resetCachedDeviceIdForTests,
} from '../src/auth/deviceId.ts';
import {
  HTTPS_REQUIRED_MESSAGE,
  mapLoginErrorToMessage,
} from '../src/auth/loginErrors.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  ensureBootstrapStarted,
  resetBootstrapGuardForTests,
  retryBootstrapSession,
} from '../src/auth/useAuthSession.ts';
import { loginField, logoutField } from '../src/services/authService.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function futureIso(minutes = 30): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function createFakeWindow(initialPath: string): {
  win: RouterWindowLike;
  historyStack: string[];
  goBack: () => void;
  goForward: () => void;
} {
  const historyStack = [initialPath];
  let cursor = 0;
  const popListeners = new Set<() => void>();

  const win: RouterWindowLike = {
    location: {
      get pathname() {
        return historyStack[cursor] ?? FIELD_ROUTES.home;
      },
    },
    history: {
      pushState(_data, _unused, url) {
        const next = String(url ?? FIELD_ROUTES.home);
        historyStack.splice(cursor + 1);
        historyStack.push(next);
        cursor = historyStack.length - 1;
      },
      replaceState(_data, _unused, url) {
        historyStack[cursor] = String(url ?? FIELD_ROUTES.home);
      },
    },
    addEventListener(_type, listener) {
      popListeners.add(listener);
    },
    removeEventListener(_type, listener) {
      popListeners.delete(listener);
    },
  };

  return {
    win,
    historyStack,
    goBack() {
      if (cursor > 0) {
        cursor -= 1;
        for (const fn of popListeners) fn();
      }
    },
    goForward() {
      if (cursor < historyStack.length - 1) {
        cursor += 1;
        for (const fn of popListeners) fn();
      }
    },
  };
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  resetBootstrapGuardForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  resetBootstrapGuardForTests();
});

describe('Phase 3 Gate 3 — Native History API Router', () => {
  it('resolves initial routes, deep links, trailing slash normalization, and unknown routes', () => {
    assert.equal(normalizeFieldPath('/field'), '/field/');
    assert.equal(normalizeFieldPath('/field/'), '/field/');
    assert.equal(normalizeFieldPath('/field/login/'), '/field/login');
    assert.equal(normalizeFieldPath('/field/projects///'), '/field/projects');
    assert.equal(normalizeFieldPath('/field/profile?tab=1#top'), '/field/profile');

    assert.equal(resolveFieldRoute('/field/login').id, 'login');
    assert.equal(resolveFieldRoute('/field/login').isProtected, false);
    assert.equal(resolveFieldRoute('/field/').id, 'home');
    assert.equal(resolveFieldRoute('/field/check-in').id, 'check-in');
    assert.equal(resolveFieldRoute('/field/projects').id, 'projects');
    assert.equal(resolveFieldRoute('/field/profile').id, 'profile');

    const unknown = resolveFieldRoute('/field/does-not-exist/123');
    assert.equal(unknown.id, 'not-found');
    assert.equal(unknown.path, '/field/does-not-exist/123');
  });

  it('enforces /field namespace boundary and rejects external or traversal paths', () => {
    for (const bad of [
      '/',
      '/proyek',
      '/login',
      'https://evil.example.com/field/',
      '//evil.example.com/field/',
      '/field/../admin',
      '/field/..\\secret',
    ]) {
      assert.equal(normalizeFieldPath(bad), null, `Expected null for ${bad}`);
    }

    const fake = createFakeWindow('/field/');
    const router = createFieldRouter(fake.win);
    assert.equal(router.navigate('/proyek'), false);
    assert.equal(router.navigate('https://evil.example.com/field/'), false);
    assert.equal(router.getSnapshot().path, '/field/');
    router.destroy();
  });

  it('supports internal pushState navigation and browser Back/Forward via popstate', () => {
    const fake = createFakeWindow('/field/projects/');
    const router = createFieldRouter(fake.win);

    // Trailing slash normalized on init via replaceState
    assert.equal(router.getSnapshot().id, 'projects');
    assert.equal(fake.win.location.pathname, '/field/projects');

    let notifications = 0;
    const unsub = router.subscribe(() => {
      notifications += 1;
    });

    assert.equal(router.navigate(FIELD_ROUTES.profile), true);
    assert.equal(router.getSnapshot().id, 'profile');
    assert.equal(notifications, 1);

    assert.equal(router.navigate(FIELD_ROUTES.home), true);
    assert.equal(router.getSnapshot().id, 'home');
    assert.equal(notifications, 2);

    // Browser Back -> profile -> projects
    fake.goBack();
    assert.equal(router.getSnapshot().id, 'profile');
    fake.goBack();
    assert.equal(router.getSnapshot().id, 'projects');

    // Browser Forward -> profile
    fake.goForward();
    assert.equal(router.getSnapshot().id, 'profile');

    unsub();
    router.destroy();
  });
});

describe('Phase 3 Gate 3 — Auth Bootstrap & Route Guards', () => {
  it('enforces guard decisions for loading, authenticated, unauthenticated, and network-error states', () => {
    const home = resolveFieldRoute('/field/');
    const projects = resolveFieldRoute('/field/projects');
    const login = resolveFieldRoute('/field/login');

    assert.deepEqual(resolveRouteGuard(home, 'idle'), { action: 'loading' });
    assert.deepEqual(resolveRouteGuard(home, 'bootstrapping'), { action: 'loading' });

    // Network error MUST NOT redirect to login
    assert.deepEqual(resolveRouteGuard(projects, 'network-error'), {
      action: 'network-error',
    });

    // Unauthenticated accessing protected route -> redirect to /field/login
    assert.deepEqual(resolveRouteGuard(projects, 'unauthenticated'), {
      action: 'redirect',
      to: FIELD_ROUTES.login,
    });
    assert.deepEqual(resolveRouteGuard(login, 'unauthenticated'), {
      action: 'render',
      route: login,
    });

    // Authenticated accessing /field/login -> redirect to /field/
    assert.deepEqual(resolveRouteGuard(login, 'authenticated'), {
      action: 'redirect',
      to: FIELD_ROUTES.home,
    });
    assert.deepEqual(resolveRouteGuard(projects, 'authenticated'), {
      action: 'render',
      route: projects,
    });
  });

  it('prevents duplicate bootstrap calls and supports retry recovery after network failure', async () => {
    let refreshCalls = 0;
    let shouldFailNetwork = true;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), FIELD_AUTH_REFRESH_PATH);
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      if (shouldFailNetwork) {
        throw new TypeError('Offline');
      }
      return jsonResponse({
        ok: true,
        token: 'tok_recovered',
        accessExpiresAt: futureIso(30),
        clientType: 'field',
        username: 'se_alpha',
        role: 'user',
        namaLengkap: 'SE Alpha',
      });
    }) as typeof fetch;

    // Simulate React StrictMode calling ensureBootstrapStarted() twice concurrently
    const [r1, r2] = await Promise.all([
      ensureBootstrapStarted(),
      ensureBootstrapStarted(),
    ]);
    assert.equal(refreshCalls, 1);
    assert.equal(r1?.status, 'network-error');
    assert.equal(r2?.status, 'network-error');
    assert.equal(tokenStore.getSnapshot().status, 'network-error');

    // Explicit user retry after server recovers
    shouldFailNetwork = false;
    const retryRes = await retryBootstrapSession();
    assert.equal(refreshCalls, 2);
    assert.equal(retryRes.status, 'authenticated');
    assert.equal(tokenStore.getSnapshot().status, 'authenticated');
    assert.equal(tokenStore.getAccessToken(), 'tok_recovered');
  });
});

describe('Phase 3 Gate 3 — Login, 2FA, Device ID Error & Logout Shell Flows', () => {
  it('completes 2-step 2FA login flow and maps DeviceIdUnavailableError to HTTPS-required message', async () => {
    // Device ID error message mapping
    assert.equal(
      mapLoginErrorToMessage(new DeviceIdUnavailableError()),
      HTTPS_REQUIRED_MESSAGE,
    );
    assert.equal(
      mapLoginErrorToMessage(new ApiClientError('Password salah.', 401, 'UNAUTHORIZED')),
      'Password salah.',
    );

    // Step 1: 2FA challenge -> stays unauthenticated
    let loginCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), FIELD_AUTH_LOGIN_PATH);
      loginCalls += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (!body['totpCode']) {
        return jsonResponse({
          ok: false,
          require2fa: true,
          allowTrustDevice: true,
          trustDays: 30,
          message: 'Masukkan kode 6 digit Authenticator.',
        });
      }
      assert.equal(body['totpCode'], '123456');
      assert.equal(body['trustDevice'], true);
      return jsonResponse({
        ok: true,
        token: 'tok_2fa_ok',
        accessExpiresAt: futureIso(30),
        clientType: 'field',
        username: 'dandi',
        role: 'dev',
        namaLengkap: 'Dandi',
        requires2faSetup: false,
      });
    }) as typeof fetch;

    const step1 = await loginField({ username: 'dandi', password: 'secret' });
    assert.equal(step1.status, 'require_2fa');
    assert.equal(tokenStore.getSnapshot().status, 'idle');

    // Step 2: submit TOTP -> authenticated
    const step2 = await loginField({
      username: 'dandi',
      password: 'secret',
      totpCode: '123456',
      trustDevice: true,
    });
    assert.equal(step2.status, 'authenticated');
    assert.equal(loginCalls, 2);
    assert.equal(tokenStore.getSnapshot().status, 'authenticated');
  });

  it('verifies shell nav items (Home, Absen, Projects, Profile) and logout cleanup on success & network error', async () => {
    assert.deepEqual(
      FIELD_NAV_ITEMS.map((n) => ({ id: n.id, href: n.href })),
      [
        { id: 'home', href: '/field/' },
        { id: 'check-in', href: '/field/check-in' },
        { id: 'projects', href: '/field/projects' },
        { id: 'profile', href: '/field/profile' },
      ],
    );

    const fake = createFakeWindow('/field/profile');
    const router = createFieldRouter(fake.win);

    // Logout success
    tokenStore.setSession({
      accessToken: 'tok_s1',
      accessExpiresAt: futureIso(30),
      user: { username: 'budi', role: 'user', namaLengkap: 'Budi' },
    });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), FIELD_AUTH_LOGOUT_PATH);
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    const out1 = await logoutField();
    assert.equal(out1.ok, true);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');
    router.navigate(FIELD_ROUTES.login, { replace: true });
    assert.equal(router.getSnapshot().id, 'login');

    // Logout network failure still cleans local session
    tokenStore.setSession({
      accessToken: 'tok_s2',
      accessExpiresAt: futureIso(30),
      user: { username: 'budi', role: 'user', namaLengkap: 'Budi' },
    });
    globalThis.fetch = (async () => {
      throw new TypeError('Network down');
    }) as typeof fetch;

    const out2 = await logoutField();
    assert.equal(out2.networkFailed, true);
    assert.equal(tokenStore.getAccessToken(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');
    router.destroy();
  });

  it('enforces strict CSP compliance across src/, index.html, and public/offline.html', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const collect = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collect(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
      }
      return out;
    };

    for (const file of collect(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(content, /style=\{\{/, `Inline React style found in ${file}`);
      assert.doesNotMatch(content, /<style[\s>]/i, `Inline <style> tag found in ${file}`);
      assert.doesNotMatch(content, /\beval\s*\(/, `eval() found in ${file}`);
      assert.doesNotMatch(content, /\bnew\s+Function\s*\(/, `new Function() found in ${file}`);
      assert.doesNotMatch(content, /dangerouslySetInnerHTML/, `dangerouslySetInnerHTML found in ${file}`);
      assert.doesNotMatch(content, /\.innerHTML\b/, `innerHTML assignment/access found in ${file}`);
      assert.doesNotMatch(content, /javascript:/i, `javascript: URI found in ${file}`);
    }

    for (const relHtml of ['index.html', path.join('public', 'offline.html')]) {
      const fullHtml = path.resolve(process.cwd(), relHtml);
      const html = fs.readFileSync(fullHtml, 'utf8');
      assert.doesNotMatch(html, /<style[\s>]/i, `Inline <style> tag found in ${relHtml}`);
      assert.doesNotMatch(html, /\sstyle\s*=\s*["']/i, `Inline style="" attribute found in ${relHtml}`);
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `Inline event handler found in ${relHtml}`);
      assert.doesNotMatch(
        html,
        /<script\b[^>]*>(?!\s*<\/script>)/is,
        `Inline <script> body found in ${relHtml}`,
      );
    }
  });
});
