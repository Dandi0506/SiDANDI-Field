import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  ApiClientError,
  refreshAccessToken,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import { resolveFieldNavItems } from '../src/app/navItems.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  evaluateOfflineDuplicateGuard,
  hasPendingOfflineAction,
} from '../src/domain/attendanceState.ts';
import { executeIdempotentAttendanceSubmit } from '../src/services/attendanceService.ts';
import { logoutField } from '../src/services/authService.ts';
import {
  clearCachedBiometricStatus,
  fetchBiometricStatus,
  getCachedBiometricStatus,
} from '../src/services/biometricService.ts';
import type { FieldContextSnapshot } from '../src/services/fieldContextStore.ts';
import type { OfflineAttendanceQueueItem } from '../src/types/attendance.ts';

const ROOT_DIR = path.resolve(process.cwd());

const originalFetch = globalThis.fetch;
const originalBroadcastChannel = globalThis.BroadcastChannel;

class FakeBroadcastChannel {
  static channelsByName = new Map<string, Set<FakeBroadcastChannel>>();
  readonly name: string;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  closed = false;

  constructor(name: string) {
    this.name = name;
    let set = FakeBroadcastChannel.channelsByName.get(name);
    if (!set) {
      set = new Set();
      FakeBroadcastChannel.channelsByName.set(name, set);
    }
    set.add(this);
  }

  postMessage(data: unknown): void {
    const set = FakeBroadcastChannel.channelsByName.get(this.name);
    if (!set) return;
    for (const peer of set) {
      if (peer === this || peer.closed || typeof peer.onmessage !== 'function') continue;
      peer.onmessage({ data } as MessageEvent<unknown>);
    }
  }

  close(): void {
    this.closed = true;
    FakeBroadcastChannel.channelsByName.get(this.name)?.delete(this);
  }

  static reset(): void {
    FakeBroadcastChannel.channelsByName.clear();
  }
}

beforeEach(() => {
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  clearCachedBiometricStatus();
  FakeBroadcastChannel.reset();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.BroadcastChannel = originalBroadcastChannel;
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  clearCachedBiometricStatus();
  FakeBroadcastChannel.reset();
});

describe('Gate AUD-2 — SiDANDI-Field UX, Offline Resilience & Shared-Device Security', () => {
  it('[FIELD-UX-C1 & FIELD-UX-H1] enforces standard scroll for multi-card pages, fixed 100dvh only for check-in, >=44px touch targets & 6-tab fit at 360px', async () => {
    const css = fs.readFileSync(path.join(ROOT_DIR, 'src/styles/field-shell.css'), 'utf8');

    // Multi-card default .page-stack & .field-shell allow vertical scroll (fixed overflow scoped to .field-shell--fixed)
    assert.doesNotMatch(css, /^\.field-shell\s*\{[^}]*overflow:\s*hidden/m);
    assert.doesNotMatch(css, /^\.field-shell__main\s*\{[^}]*overflow:\s*hidden/m);
    assert.match(css, /\.field-shell--fixed\s*\{[^}]*height:\s*100dvh[^}]*overflow:\s*hidden/s);
    assert.match(css, /\.field-shell--fixed\s+\.page-stack--scroll\s*\{[^}]*overflow-y:\s*auto/s);

    // .field-nav mobile uses equal-width 1fr grid (no horizontal overflow at 360px)
    assert.match(
      css,
      /\.field-nav\s*\{[^}]*display:\s*grid;[^}]*grid-auto-columns:\s*minmax\(0,\s*1fr\);[^}]*overflow-x:\s*hidden/s,
    );

    // Touch targets >= 44px (max(2.75rem, 44px)) across all 7 audited interactive CSS classes + desktop nav/checkbox rows
    for (const selector of [
      /\.auth-theme-btn\s*\{[^}]*min-height:\s*44px[^}]*\}/s,
      /\.btn--ghost\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.btn--compact\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.compact-segmented__btn\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.attendance__select\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.review-source-tab\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.link-btn\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.form-checkbox\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
      /\.biometric-check-row\s*\{[^}]*min-height:\s*max\(2\.75rem,\s*44px\)[^}]*\}/s,
    ]) {
      assert.match(css, selector, `Expected >= 44px touch target on ${selector}`);
    }

    const supNav = resolveFieldNavItems({
      username: 'sup_1',
      role: 'user',
      namaLengkap: 'Sup',
      employeeId: 10,
      employeeName: 'Sup',
      employeePosition: 'SE',
      homeCompanyId: 'nkp',
      memberships: [],
      companyRoles: {},
      adminCompanyIds: [],
      isOfficeAdmin: false,
      supervisedProjectIds: [1],
      operatorProjectIds: [],
      activeFieldRoles: ['supervisor_engineer'],
      isSupervisor: true,
      isFieldOperator: false,
    });
    assert.equal(supNav.length, 6);
    assert.equal(supNav.find((i) => i.id === 'team-entry')?.shortLabel, 'Catat');
    assert.equal(supNav.find((i) => i.id === 'review')?.shortLabel, 'Review');

    const vite: ViteDevServer = await createServer({
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    });
    try {
      const { MobileNavShell } = (await vite.ssrLoadModule('/src/components/MobileNavShell.tsx')) as {
        MobileNavShell: (props: Record<string, unknown>) => ReturnType<typeof createElement>;
      };

      const homeHtml = renderToStaticMarkup(
        createElement(
          MobileNavShell,
          {
            activeRoute: 'home',
            navItems: supNav,
            isOnline: true,
            swState: { status: 'idle' },
            installStatus: { status: 'unsupported' },
            onApplySwUpdate: () => {},
            onInstallPwa: () => {},
            onNavigate: () => {},
          },
          createElement('div', null, 'Home'),
        ),
      );
      assert.doesNotMatch(homeHtml, /field-shell--fixed/);
      assert.match(homeHtml, /field-nav__label--short[^>]*>Catat</);
      assert.match(homeHtml, /field-nav__label--short[^>]*>Review</);
      assert.match(homeHtml, /aria-label="Catat Tim"/);

      const checkInHtml = renderToStaticMarkup(
        createElement(
          MobileNavShell,
          {
            activeRoute: 'check-in',
            navItems: supNav,
            isOnline: true,
            swState: { status: 'idle' },
            installStatus: { status: 'unsupported' },
            onApplySwUpdate: () => {},
            onInstallPwa: () => {},
            onNavigate: () => {},
          },
          createElement('div', null, 'Absen'),
        ),
      );
      assert.match(checkInHtml, /field-shell field-shell--fixed/);
      assert.match(checkInHtml, /field-shell__main field-shell__main--fixed/);
    } finally {
      await vite.close();
    }
  });

  it('[OOD-FIELD-OFFLINE-SYNC = Option B] fixes misleading auto-sync copy & prevents duplicate pending check_in/check_out', async () => {
    const vite: ViteDevServer = await createServer({
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    });
    try {
      const { OfflineBanner } = (await vite.ssrLoadModule('/src/components/OfflineBanner.tsx')) as {
        OfflineBanner: (props: { isOnline: boolean }) => ReturnType<typeof createElement>;
      };
      const offlineHtml = renderToStaticMarkup(createElement(OfflineBanner, { isOnline: false }));
      assert.match(offlineHtml, /Tanpa sinyal/);
      assert.match(offlineHtml, /Kirim Catatan Tertunda/);
      assert.doesNotMatch(offlineHtml, /otomatis/i);
    } finally {
      await vite.close();
    }

    const baseQueue: OfflineAttendanceQueueItem[] = [
      {
        clientEventId: 'ev-pending-1',
        assignmentId: 'asn-1',
        companyId: 'nkp',
        employeeId: 7,
        attendanceType: 'check_in',
        clientTimestamp: '2026-12-12T01:00:00.000Z',
        lat: null,
        lng: null,
        accuracyM: null,
        gpsStatus: 'unavailable',
        photoBypassReason: 'Offline',
        localStatus: 'pending_sync',
        lastError: null,
        createdAt: '2026-12-12T01:00:00.000Z',
      },
      {
        clientEventId: 'ev-conflict-2',
        assignmentId: 'asn-1',
        companyId: 'nkp',
        employeeId: 7,
        attendanceType: 'check_out',
        clientTimestamp: '2026-12-12T09:00:00.000Z',
        lat: null,
        lng: null,
        accuracyM: null,
        gpsStatus: 'unavailable',
        photoBypassReason: 'Offline',
        localStatus: 'sync_conflict',
        lastError: 'DUPLICATE_ATTENDANCE',
        createdAt: '2026-12-12T09:00:00.000Z',
      },
    ];

    assert.equal(hasPendingOfflineAction(baseQueue, 'check_in', 'asn-1'), true);
    assert.equal(hasPendingOfflineAction(baseQueue, 'check_in', 'asn-2'), false);
    assert.equal(hasPendingOfflineAction(baseQueue, 'check_out', 'asn-1'), false);

    const guardBlocked = evaluateOfflineDuplicateGuard({
      nextAction: 'check_in',
      offlineQueue: baseQueue,
      assignmentId: 'asn-1',
    });
    assert.equal(guardBlocked.blocked, true);
    assert.match(guardBlocked.reason ?? '', /Absen Masuk sudah tersimpan di antrean offline/);

    const guardAllowed = evaluateOfflineDuplicateGuard({
      nextAction: 'check_out',
      offlineQueue: baseQueue,
      assignmentId: 'asn-1',
    });
    assert.equal(guardAllowed.blocked, false);
  });

  it('[FIELD-REL-C1 & FIELD-REL-C2] renders OfflineQueueFallbackPanel on FieldHomePage and error recovery (not Akun Belum Terhubung) on CheckInPage', async () => {
    const vite: ViteDevServer = await createServer({
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    });
    try {
      const [{ FieldHomePage }, { CheckInPage }, { OfflineQueueFallbackPanel }] = (await Promise.all([
        vite.ssrLoadModule('/src/pages/FieldHomePage.tsx'),
        vite.ssrLoadModule('/src/pages/CheckInPage.tsx'),
        vite.ssrLoadModule('/src/components/OfflineQueueFallbackPanel.tsx'),
      ])) as [
        { FieldHomePage: (props: Record<string, unknown>) => ReturnType<typeof createElement> },
        { CheckInPage: (props: Record<string, unknown>) => ReturnType<typeof createElement> },
        { OfflineQueueFallbackPanel: (props: Record<string, unknown>) => ReturnType<typeof createElement> },
      ];

      const errorSnapshot: FieldContextSnapshot = {
        phase: 'error',
        identity: null,
        assignments: [],
        selectedAssignmentId: null,
        selectedAssignment: null,
        selectionNotice: null,
        error: {
          status: 503,
          code: 'DATABASE_UNAVAILABLE',
          message: 'Server database sedang sibuk.',
          kind: 'server',
        },
      };

      const homeErrorHtml = renderToStaticMarkup(
        createElement(FieldHomePage, {
          fieldContext: errorSnapshot,
          isOnline: false,
          onNavigate: () => {},
          onRefresh: () => {},
        }),
      );
      assert.match(homeErrorHtml, /Gagal memuat data/);
      assert.match(homeErrorHtml, /Coba Lagi/);
      assert.match(homeErrorHtml, /offline-fallback-heading/);
      assert.match(homeErrorHtml, /Antrean Offline di Perangkat/);

      const checkInErrorHtml = renderToStaticMarkup(
        createElement(CheckInPage, {
          fieldContext: errorSnapshot,
          isOnline: false,
          onNavigate: () => {},
          onRefresh: () => {},
        }),
      );
      assert.match(checkInErrorHtml, /page-stack--scroll/);
      assert.match(checkInErrorHtml, /Gagal memuat data/);
      assert.match(checkInErrorHtml, /Coba Lagi/);
      assert.match(checkInErrorHtml, /offline-fallback-heading/);
      assert.doesNotMatch(checkInErrorHtml, /Akun belum terhubung/);

      const panelHtml = renderToStaticMarkup(
        createElement(OfflineQueueFallbackPanel, {
          isOnline: true,
          initialItems: [
            {
              clientEventId: 'ev-1',
              assignmentId: '11111111-aaaa-bbbb-cccc-111111111111',
              companyId: 'nkp',
              employeeId: 9,
              attendanceType: 'check_in',
              clientTimestamp: '2026-12-12T01:15:00.000Z',
              lat: null,
              lng: null,
              accuracyM: null,
              gpsStatus: 'unavailable',
              photoBypassReason: 'Offline',
              localStatus: 'pending_sync',
              lastError: null,
              createdAt: '2026-12-12T01:15:00.000Z',
            },
            {
              clientEventId: 'ev-2',
              assignmentId: '22222222-aaaa-bbbb-cccc-222222222222',
              companyId: 'phl',
              employeeId: 9,
              attendanceType: 'check_out',
              clientTimestamp: '2026-12-12T09:15:00.000Z',
              lat: null,
              lng: null,
              accuracyM: null,
              gpsStatus: 'unavailable',
              photoBypassReason: 'Offline',
              localStatus: 'sync_conflict',
              lastError: 'DUPLICATE_ATTENDANCE: sudah ada',
              createdAt: '2026-12-12T09:15:00.000Z',
            },
          ],
        }),
      );
      assert.match(panelHtml, /Antrean Offline di Perangkat \(2\)/);
      assert.match(panelHtml, /NKP · 11111111/);
      assert.match(panelHtml, /PHL · 22222222/);
      assert.match(panelHtml, /Hapus catatan ini/);
    } finally {
      await vite.close();
    }
  });

  it('[FIELD-REL-H3] preserves MODELS_CACHE_NAME across SW activate and CLEAR_SHELL_CACHE', async () => {
    const swCode = fs.readFileSync(path.join(ROOT_DIR, 'public/sw.js'), 'utf8');
    const listeners = new Map<string, (event: unknown) => void>();
    const cacheKeys = new Set([
      'sidandi-field-old-v1',
      'sidandi-field-dev',
      'sidandi-field-models-v1',
      'unrelated-app-cache',
    ]);
    let claimed = false;

    const context = {
      URL,
      Response,
      fetch: async () => new Response('ok'),
      self: {
        location: { origin: 'https://app.example.com' },
        addEventListener: (type: string, handler: (event: unknown) => void) => {
          listeners.set(type, handler);
        },
        skipWaiting: () => {},
        clients: {
          claim: async () => {
            claimed = true;
          },
        },
      },
      caches: {
        open: async () => ({
          addAll: async () => {},
          match: async () => undefined,
          put: async () => {},
        }),
        keys: async () => Array.from(cacheKeys),
        delete: async (k: string) => cacheKeys.delete(k),
      },
    };
    vm.runInNewContext(swCode, context);

    const activateHandler = listeners.get('activate');
    assert.ok(activateHandler, 'Expected activate listener');
    const waitPromises: Promise<unknown>[] = [];
    activateHandler({
      waitUntil: (p: Promise<unknown>) => {
        waitPromises.push(p);
      },
    });
    await Promise.all(waitPromises);
    assert.equal(claimed, true);
    assert.equal(cacheKeys.has('sidandi-field-old-v1'), false);
    assert.equal(cacheKeys.has('sidandi-field-dev'), true);
    assert.equal(cacheKeys.has('sidandi-field-models-v1'), true);
    assert.equal(cacheKeys.has('unrelated-app-cache'), true);

    const messageHandler = listeners.get('message');
    assert.ok(messageHandler, 'Expected message listener');
    const msgPromises: Promise<unknown>[] = [];
    messageHandler({
      data: { type: 'CLEAR_SHELL_CACHE' },
      waitUntil: (p: Promise<unknown>) => {
        msgPromises.push(p);
      },
    });
    await Promise.all(msgPromises);
    assert.equal(cacheKeys.has('sidandi-field-dev'), false);
    assert.equal(cacheKeys.has('sidandi-field-models-v1'), true);
    assert.equal(cacheKeys.has('unrelated-app-cache'), true);
  });

  it('[FIELD-SEC-H1 & FIELD-SEC-H2] clears cachedBiometricStatus on logout and broadcasts session_logged_out across tabs', async () => {
    globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel;
    const { initCrossTabAuthSync } = await import('../src/api/httpClient.ts');

    // Peer tab simulates an open tab authenticated on same origin
    const peerChannel = new FakeBroadcastChannel('sidandi_field_auth_sync_v1');
    const peerEvents: unknown[] = [];
    peerChannel.onmessage = (ev) => {
      peerEvents.push(ev.data);
    };

    tokenStore.setSession({
      accessToken: 'tok_user_a',
      accessExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: { username: 'user_a', role: 'user', namaLengkap: 'User A' },
    });
    initCrossTabAuthSync();

    // Populate biometric cache while user A is logged in
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/biometric/status')) {
        return new Response(
          JSON.stringify({
            ok: true,
            employeeId: 10,
            enrolled: true,
            modelVersion: 'v1',
            enrolledBy: 'admin',
            enrolledAt: '2026-12-01T00:00:00.000Z',
            threshold: 0.55,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await fetchBiometricStatus();
    assert.equal(getCachedBiometricStatus()?.enrolled, true);

    // Explicit logout clears biometric status cache & broadcasts session_logged_out
    await logoutField();
    assert.equal(getCachedBiometricStatus(), null);
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');
    assert.deepEqual(peerEvents, [{ type: 'session_logged_out' }]);

    // Another tab receiving session_logged_out clears its local session too
    tokenStore.setSession({
      accessToken: 'tok_tab_b',
      accessExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: { username: 'user_a', role: 'user', namaLengkap: 'User A' },
    });
    peerChannel.postMessage({ type: 'session_logged_out' });
    assert.equal(tokenStore.getSnapshot().status, 'unauthenticated');

    // Refresh returning 401 also broadcasts session_logged_out
    peerEvents.length = 0;
    tokenStore.setSession({
      accessToken: 'tok_expired',
      accessExpiresAt: new Date(Date.now() - 1000).toISOString(),
      user: { username: 'user_a', role: 'user', namaLengkap: 'User A' },
    });
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'Expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const refRes = await refreshAccessToken();
    assert.equal(refRes.ok, false);
    assert.equal(refRes.reason, 'unauthorized');
    assert.deepEqual(peerEvents, [{ type: 'session_logged_out' }]);
    peerChannel.close();
  });

  it('[FIELD-REL-M1] reuses identical { clientEventId, clientTimestamp, mediaId } across network-error retry without re-uploading photo', async () => {
    let uploadCalls = 0;
    const submittedPayloads: Array<Record<string, unknown>> = [];
    let shouldFailSubmit = true;

    const fakeUploadPhoto = async () => {
      uploadCalls += 1;
      return {
        id: 'media-frozen-1',
        company_id: 'nkp',
        employee_id: 42,
        r2_key: 'Field/nkp/42/selfie.jpg',
        mime_type: 'image/jpeg' as const,
        size_bytes: 1200,
        sha256: 'abc',
        status: 'staged' as const,
      };
    };

    const fakeSubmit = async (input: {
      clientEventId: string;
      clientTimestamp: string;
      mediaId?: string | null;
    }) => {
      submittedPayloads.push({
        clientEventId: input.clientEventId,
        clientTimestamp: input.clientTimestamp,
        mediaId: input.mediaId ?? null,
      });
      if (shouldFailSubmit) {
        throw new ApiClientError('Jaringan putus', 0, 'NETWORK_ERROR', true);
      }
      return {
        ok: true as const,
        status: 'applied' as const,
        targetEntityId: 'att-1',
        record: null,
      };
    };

    let uuidSeq = 0;
    let timeSeq = 0;
    const first = await executeIdempotentAttendanceSubmit({
      existingRetry: null,
      assignmentId: 'asn-1',
      companyId: 'nkp',
      attendanceType: 'check_in',
      gps: { lat: -6.2, lng: 106.8, accuracyM: 12, status: 'ok' },
      proofMode: 'photo',
      capturedPhotoDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      verifiedDescriptor: null,
      bypassReason: '',
      generateEventId: () => `uuid-${++uuidSeq}`,
      nowIso: () => `2026-12-12T01:00:0${++timeSeq}.000Z`,
      uploadPhoto: fakeUploadPhoto,
      submit: fakeSubmit as never,
    });

    assert.equal(first.ok, false);
    assert.ok(first.retrySnapshot);
    assert.equal(uploadCalls, 1);

    // Retry reuses frozen snapshot and does NOT re-upload photo or mint new timestamp/id
    shouldFailSubmit = false;
    const second = await executeIdempotentAttendanceSubmit({
      existingRetry: first.retrySnapshot,
      assignmentId: 'asn-1',
      companyId: 'nkp',
      attendanceType: 'check_in',
      gps: { lat: -6.2, lng: 106.8, accuracyM: 12, status: 'ok' },
      proofMode: 'photo',
      capturedPhotoDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      verifiedDescriptor: null,
      bypassReason: '',
      generateEventId: () => `uuid-${++uuidSeq}`,
      nowIso: () => `2026-12-12T01:00:0${++timeSeq}.000Z`,
      uploadPhoto: fakeUploadPhoto,
      submit: fakeSubmit as never,
    });

    assert.equal(second.ok, true);
    assert.equal(uploadCalls, 1, 'Retry MUST NOT upload a duplicate R2 selfie');
    assert.equal(submittedPayloads.length, 2);
    assert.deepEqual(submittedPayloads[1], submittedPayloads[0]);
    assert.deepEqual(submittedPayloads[0], {
      clientEventId: 'uuid-1',
      clientTimestamp: '2026-12-12T01:00:01.000Z',
      mediaId: 'media-frozen-1',
    });
  });

  it('keeps Strict CSP compliance across src/, index.html, and public/offline.html', () => {
    const srcRoot = path.join(ROOT_DIR, 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
    };
    walk(srcRoot);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(content, /style=\{\{/, `Inline React style found in ${file}`);
      assert.doesNotMatch(content, /<style[\s>]/i, `Inline <style> tag found in ${file}`);
      assert.doesNotMatch(content, /\beval\s*\(/, `eval() found in ${file}`);
      assert.doesNotMatch(content, /\bnew\s+Function\s*\(/, `new Function() found in ${file}`);
      assert.doesNotMatch(
        content,
        /dangerouslySetInnerHTML/,
        `dangerouslySetInnerHTML found in ${file}`,
      );
    }

    for (const htmlFile of [
      path.join(ROOT_DIR, 'index.html'),
      path.join(ROOT_DIR, 'public/offline.html'),
    ]) {
      const html = fs.readFileSync(htmlFile, 'utf8');
      assert.doesNotMatch(html, /<style[\s>]/i, `Inline <style> found in ${htmlFile}`);
      assert.doesNotMatch(html, /\sstyle=/i, `Inline style="" found in ${htmlFile}`);
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `Inline on*= handler found in ${htmlFile}`);
    }
  });
});
