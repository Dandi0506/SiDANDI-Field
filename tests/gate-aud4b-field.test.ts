import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  ApiClientError,
  FIELD_AUTH_LOGOUT_PATH,
  FIELD_AUTH_REFRESH_PATH,
  resetRefreshCoordinatorForTests,
  setActiveCompanyIdProvider,
} from '../src/api/httpClient.ts';
import { resolveFieldNavItems } from '../src/app/navItems.ts';
import { FIELD_ROUTES, resolveFieldRoute } from '../src/app/router.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  OfflineSyncLockBusyError,
  broadcastOfflineQueueChanged,
  resetOfflineSyncCoordinatorForTests,
  subscribeOfflineQueueChanged,
  withOfflineSyncLock,
} from '../src/offline/syncCoordinator.ts';
import {
  uploadAttendancePhoto,
  validateAndNormalizeMediaBase64,
} from '../src/services/attendanceService.ts';
import {
  loginField,
  logoutField,
  startTwoFactorSetup,
  verifyTwoFactorSetup,
} from '../src/services/authService.ts';
import {
  enrollBiometricFace,
  resetBiometricFace,
} from '../src/services/biometricService.ts';
import { fieldContextStore } from '../src/services/fieldContextStore.ts';
import {
  FIELD_ATTENDANCES_CORRECT_PATH,
  FIELD_ATTENDANCES_REOPEN_PATH,
  FIELD_ATTENDANCES_REVIEW_PATH,
  FIELD_SUMMARY_PATH,
  fetchFieldSummary,
  filterReopenableAttendances,
  reopenAttendanceRecord,
  resubmitOperatorProposal,
  submitAttendanceReview,
  submitDataCorrection,
} from '../src/services/fieldWorkflowService.ts';
import type { AttendanceRecord, FieldSummarySnapshot } from '../src/types/attendance.ts';
import type { FieldUserIdentity } from '../src/types/field.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

// Valid minimal binary magic headers for JPEG (FFD8FFE0...) and WebP (RIFF....WEBP)
const VALID_JPEG_BASE64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00,
]).toString('base64');
const VALID_WEBP_BASE64 = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
]).toString('base64');
const PNG_BYTES_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]).toString('base64');

const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as { window?: unknown }).window;
const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
const originalNavigator = globalThis.navigator;

function installBrowserLikeGlobals(storage = makeMemoryStorage()) {
  const fakeWindow = {
    location: { origin: 'https://field.sidandi.test', protocol: 'https:', pathname: '/field/' },
    localStorage: storage,
    addEventListener: () => {},
    removeEventListener: () => {},
    crypto: globalThis.crypto,
  };
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

function restoreGlobals() {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    configurable: true,
    writable: true,
  });
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  }
  if (originalLocalStorage === undefined) {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  } else {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  }
}

function setExpiredSession() {
  tokenStore.setSession({
    accessToken: 'expired-tok',
    accessExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    user: { username: 'budi.hr', role: 'admin', namaLengkap: 'Budi Santoso' },
  });
}

function setActiveSession() {
  tokenStore.setSession({
    accessToken: 'active-tok',
    accessExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    user: { username: 'budi.hr', role: 'admin', namaLengkap: 'Budi Santoso' },
  });
}

beforeEach(() => {
  installBrowserLikeGlobals();
  tokenStore.clear();
  fieldContextStore.reset();
  setActiveCompanyIdProvider(() => fieldContextStore.getActiveCompanyId());
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  resetOfflineSyncCoordinatorForTests();
});

afterEach(() => {
  tokenStore.clear();
  fieldContextStore.reset();
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  resetOfflineSyncCoordinatorForTests();
  restoreGlobals();
});

describe('Gate AUD-4B — Cross-tab Sync Lock [FIELD-REL-H2]', () => {
  it('serializes sync with localStorage lease fallback and rejects overlapping tab', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
      writable: true,
    });

    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstTask = withOfflineSyncLock(
      async () => {
        await firstDone;
        return 'first-ok';
      },
      { ownerId: 'tab-A', leaseTtlMs: 5_000 },
    );

    await assert.rejects(
      () =>
        withOfflineSyncLock(async () => 'should-not-run', {
          ownerId: 'tab-B',
          leaseTtlMs: 5_000,
        }),
      (err: unknown) => err instanceof OfflineSyncLockBusyError && err.code === 'OFFLINE_SYNC_LOCK_BUSY',
    );

    releaseFirst();
    assert.equal(await firstTask, 'first-ok');

    // Once released, tab-B can acquire cleanly
    const secondResult = await withOfflineSyncLock(async () => 'second-ok', {
      ownerId: 'tab-B',
      leaseTtlMs: 5_000,
    });
    assert.equal(secondResult, 'second-ok');
  });

  it('rejects via navigator.locks ifAvailable=true when another tab holds the lock', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        locks: {
          async request(
            _name: string,
            _opts: { mode?: string; ifAvailable?: boolean },
            cb: (lock: unknown) => Promise<unknown>,
          ) {
            return cb(null);
          },
        },
      },
      configurable: true,
      writable: true,
    });

    await assert.rejects(
      () => withOfflineSyncLock(async () => 'blocked'),
      (err: unknown) => err instanceof OfflineSyncLockBusyError,
    );
  });

  it('broadcasts queue changes over BroadcastChannel and safely unsubscribes', async () => {
    const received: string[] = [];
    const unsubscribe = subscribeOfflineQueueChanged((evt) => {
      received.push(evt.reason);
    });
    broadcastOfflineQueueChanged('synced');
    // Same-tab BroadcastChannel never echoes back to sender in Web spec
    assert.equal(received.length, 0);
    unsubscribe();
  });
});

describe('Gate AUD-4B — Pre-flight Token Refresh [FIELD-SEC-M1]', () => {
  it('refreshes expired token before non-idempotent biometric & workflow mutations', async () => {
    const scenarios: Array<{
      readonly expectedPath: string;
      readonly run: () => Promise<unknown>;
    }> = [
      {
        expectedPath: '/api/v1/field/biometric/enroll',
        run: () =>
          enrollBiometricFace({
            descriptor: [0.1, 0.2, 0.3],
            livenessPassed: true,
            consentAccepted: true,
          }),
      },
      {
        expectedPath: '/api/v1/field/biometric/reset?employeeId=42',
        run: () => resetBiometricFace(42),
      },
      {
        expectedPath: FIELD_ATTENDANCES_REVIEW_PATH,
        run: () => submitAttendanceReview({ attendanceId: 'att-1', decision: 'approved' }),
      },
      {
        expectedPath: FIELD_ATTENDANCES_CORRECT_PATH,
        run: () =>
          submitDataCorrection({
            attendanceId: 'att-2',
            expectedRevisionNo: 1,
            reason: 'Koreksi jam datang',
            sourceReference: 'Buku Hadir #12',
          }),
      },
      {
        expectedPath: FIELD_ATTENDANCES_CORRECT_PATH,
        run: () =>
          resubmitOperatorProposal({
            attendanceId: 'att-3',
            expectedRevisionNo: 2,
            reason: 'Lengkapi catatan operator',
            sourceReference: 'Buku Hadir #13',
          }),
      },
      {
        expectedPath: FIELD_ATTENDANCES_REOPEN_PATH,
        run: () =>
          reopenAttendanceRecord({
            attendanceId: 'att-4',
            reason: 'Salah pilih oleh supervisor',
            companyId: 'nkp',
          }),
      },
    ];

    for (const scenario of scenarios) {
      setExpiredSession();
      const callOrder: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        callOrder.push(url);
        if (url === FIELD_AUTH_REFRESH_PATH) {
          return jsonResponse({
            ok: true,
            token: 'fresh-rotated-tok',
            accessExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            clientType: 'field',
            username: 'budi.hr',
            role: 'admin',
            namaLengkap: 'Budi Santoso',
          });
        }
        return jsonResponse({
          ok: true,
          enrolled: true,
          revoked: true,
          employeeId: 42,
          modelVersion: 'face-api-128d-v1',
          enrolledBy: 'budi.hr',
          enrolledAt: new Date().toISOString(),
          record: null,
        });
      }) as typeof fetch;

      await scenario.run();
      assert.deepEqual(callOrder, [FIELD_AUTH_REFRESH_PATH, scenario.expectedPath]);
      resetRefreshCoordinatorForTests();
    }
  });
});

describe('Gate AUD-4B — Strict Media MIME & Magic Bytes [FIELD-SEC-M4]', () => {
  it('accepts valid JPEG and WebP images and rejects PNG/SVG/HTML/spoofed data URLs', async () => {
    const jpg = validateAndNormalizeMediaBase64(`data:image/jpeg;base64,${VALID_JPEG_BASE64}`);
    assert.equal(jpg.contentType, 'image/jpeg');

    const webp = validateAndNormalizeMediaBase64(`data:image/webp;base64,${VALID_WEBP_BASE64}`);
    assert.equal(webp.contentType, 'image/webp');

    const rejectedPayloads = [
      `data:image/png;base64,${PNG_BYTES_BASE64}`,
      `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
      // Spoofed JPEG MIME header wrapping PNG magic bytes
      `data:image/jpeg;base64,${PNG_BYTES_BASE64}`,
      // Spoofed WebP MIME header wrapping JPEG magic bytes
      `data:image/webp;base64,${VALID_JPEG_BASE64}`,
    ];

    setActiveSession();
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    for (const bad of rejectedPayloads) {
      await assert.rejects(
        () => uploadAttendancePhoto({ companyId: 'nkp', dataBase64: bad }),
        (err: unknown) => err instanceof ApiClientError && err.code === 'INVALID_MEDIA_TYPE',
      );
    }
    assert.equal(fetchCount, 0, 'Invalid media must fail client-side before any network request');
  });
});

describe('Gate AUD-4B — X-Company-Id, Logout CSRF, and 2FA Setup Gate [FIELD-SEC-M2 / AUD-4A]', () => {
  it('sends X-Company-Id consistently via httpClient and X-Requested-With on logout', async () => {
    setActiveSession();
    const capturedHeaders: Array<{ url: string; companyId: string | null; xRequestedWith: string | null }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const url = String(input);
      capturedHeaders.push({
        url,
        companyId: headers.get('X-Company-Id'),
        xRequestedWith: headers.get('X-Requested-With'),
      });
      if (url.startsWith(FIELD_SUMMARY_PATH)) {
        return jsonResponse({
          ok: true,
          summary: {
            checkIns: 2,
            checkOuts: 2,
            attendanceBreakdown: {
              recognized: { total: 2, checkIns: 1, checkOuts: 1 },
              pending: { total: 0, checkIns: 0, checkOuts: 0 },
              rejected: { total: 0, checkIns: 0, checkOuts: 0 },
              legacy: { total: 1, checkIns: 1, checkOuts: 0 },
              byReviewStatus: {},
            },
            timesheetsDraft: 0,
            timesheetsSubmitted: 1,
            timesheetsApproved: 1,
            timesheetsRejected: 0,
            totalMinutes: 480,
          },
        });
      }
      if (url === FIELD_AUTH_LOGOUT_PATH) {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: true, record: null });
    }) as typeof fetch;

    await fetchFieldSummary({ companyId: 'PHL', from: '2026-12-01', to: '2026-12-12' });
    await reopenAttendanceRecord({ attendanceId: 'att-10', reason: 'Salah ketik', companyId: 'nkp' });
    await logoutField();

    assert.equal(capturedHeaders[0]?.companyId, 'phl');
    assert.equal(capturedHeaders[1]?.companyId, 'nkp');
    assert.equal(capturedHeaders[2]?.url, FIELD_AUTH_LOGOUT_PATH);
    assert.equal(capturedHeaders[2]?.xRequestedWith, 'SiDANDI-Field');
  });

  it('handles scope=2fa_setup_only login without accessExpiresAt and upgrades after 2FA verify', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/login') {
        return jsonResponse({
          ok: true,
          token: 'setup-only-jwt',
          clientType: 'field',
          username: 'new.user',
          role: 'staff',
          namaLengkap: 'New User',
          requires2faSetup: true,
          scope: '2fa_setup_only',
        });
      }
      if (url === '/api/profile/2fa/setup') {
        return jsonResponse({
          ok: true,
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/SiDANDI:new.user?secret=JBSWY3DPEHPK3PXP',
        });
      }
      if (url === '/api/profile/2fa/verify') {
        return jsonResponse({
          ok: true,
          enabled: true,
          scope: 'full',
          token: 'full-field-jwt',
          accessExpiresAt: '2099-01-01T00:00:00.000Z',
        });
      }
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    const loginRes = await loginField({ username: 'new.user', password: 'secret' });
    assert.equal(loginRes.status, 'authenticated');
    assert.equal(loginRes.requires2faSetup, true);
    assert.equal(loginRes.scope, '2fa_setup_only');
    assert.equal(tokenStore.getSnapshot().scope, '2fa_setup_only');
    assert.equal(tokenStore.getAccessToken(), 'setup-only-jwt');

    const setupRes = await startTwoFactorSetup();
    assert.equal(setupRes.secret, 'JBSWY3DPEHPK3PXP');

    await verifyTwoFactorSetup('123456');
    assert.equal(tokenStore.getSnapshot().requires2faSetup, false);
    assert.equal(tokenStore.getSnapshot().scope, 'full');
    assert.equal(tokenStore.getAccessToken(), 'full-field-jwt');
    assert.equal(tokenStore.getSnapshot().accessExpiresAt, '2099-01-01T00:00:00.000Z');
  });

  it('transitions active session into 2FA gate on 403 TWO_FA_SETUP_REQUIRED', async () => {
    setActiveSession();
    globalThis.fetch = (async () =>
      jsonResponse(
        {
          ok: false,
          code: 'TWO_FA_SETUP_REQUIRED',
          error: '2FA wajib diaktifkan.',
        },
        403,
      )) as typeof fetch;

    await assert.rejects(
      () => fetchFieldSummary({ companyId: 'nkp' }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'TWO_FA_SETUP_REQUIRED',
    );
    assert.equal(tokenStore.getSnapshot().requires2faSetup, true);
    assert.equal(tokenStore.getSnapshot().scope, '2fa_setup_only');
  });
});

describe('Gate AUD-4B — Admin/HR UI, Route, D3 Legacy Separation [FE-4]', () => {
  const adminIdentity: FieldUserIdentity = {
    username: 'hr.admin',
    role: 'admin',
    namaLengkap: 'HR Manager',
    employeeId: null,
    employeeName: null,
    employeePosition: null,
    isSupervisor: false,
    isFieldOperator: false,
    isOfficeAdmin: true,
    memberships: [
      {
        companyId: 'nkp',
        code: 'NKP',
        name: 'PT NKP',
        baseRole: 'admin',
        effectiveRole: 'admin',
        elevatedUntil: null,
      },
      {
        companyId: 'phl',
        code: 'PHL',
        name: 'PT PHL',
        baseRole: 'hr',
        effectiveRole: 'hr',
        elevatedUntil: null,
      },
    ],
  };

  it('exposes /field/admin route and nav item exclusively for isOfficeAdmin', () => {
    assert.equal(resolveFieldRoute(FIELD_ROUTES.admin).id, 'admin');
    const adminNav = resolveFieldNavItems(adminIdentity);
    assert.ok(adminNav.some((item) => item.id === 'admin' && item.href === FIELD_ROUTES.admin));

    const staffNav = resolveFieldNavItems({ ...adminIdentity, isOfficeAdmin: false });
    assert.equal(
      staffNav.some((item) => item.id === 'admin'),
      false,
    );
  });

  it('renders AdminHrPage for unmapped isOfficeAdmin and keeps D3 legacy separate from recognized', async () => {
    const summary: FieldSummarySnapshot = {
      checkIns: 10,
      checkOuts: 9,
      attendanceBreakdown: {
        recognized: { total: 15, checkIns: 8, checkOuts: 7 },
        pending: { total: 3, checkIns: 2, checkOuts: 1 },
        rejected: { total: 1, checkIns: 1, checkOuts: 0 },
        legacy: { total: 22, checkIns: 12, checkOuts: 10 },
        byReviewStatus: { approved: 10, auto_verified: 5, pending: 3, rejected: 1, legacy_recorded: 22 },
      },
      timesheetsDraft: 2,
      timesheetsSubmitted: 4,
      timesheetsApproved: 6,
      timesheetsRejected: 1,
      totalMinutes: 255,
    };

    const records: AttendanceRecord[] = [
      {
        id: 'att-approved-1',
        client_event_id: 'evt-1',
        company_id: 'nkp',
        employee_id: 11,
        employee_name: 'Siti Aminah',
        assignment_id: 'asg-1',
        work_date: '2026-12-10',
        attendance_type: 'check_in',
        paired_check_in_id: null,
        client_timestamp: '2026-12-10T01:00:00.000Z',
        server_received_at: '2026-12-10T01:00:02.000Z',
        timezone: 'Asia/Jakarta',
        lat: null,
        lng: null,
        accuracy_m: null,
        gps_status: 'unavailable',
        distance_from_site_m: null,
        media_id: null,
        photo_r2_key: null,
        photo_bypass_reason: 'Diinput Supervisor',
        verification_flags: [],
        review_status: 'approved',
        project_code: 'PRJ-01',
        project_name: 'Jembatan Utara',
      },
      {
        id: 'att-pending-skip',
        client_event_id: 'evt-2',
        company_id: 'nkp',
        employee_id: 12,
        employee_name: 'Joko Pending',
        assignment_id: 'asg-1',
        work_date: '2026-12-10',
        attendance_type: 'check_in',
        paired_check_in_id: null,
        client_timestamp: '2026-12-10T01:00:00.000Z',
        server_received_at: '2026-12-10T01:00:02.000Z',
        timezone: 'Asia/Jakarta',
        lat: null,
        lng: null,
        accuracy_m: null,
        gps_status: 'unavailable',
        distance_from_site_m: null,
        media_id: null,
        photo_r2_key: null,
        photo_bypass_reason: 'Offline',
        verification_flags: [],
        review_status: 'pending',
      },
    ];

    assert.equal(filterReopenableAttendances(records).length, 1);

    const vite: ViteDevServer = await createServer({
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
    });

    try {
      const mod = (await vite.ssrLoadModule('/src/pages/AdminHrPage.tsx')) as {
        AdminHrPage: typeof import('../src/pages/AdminHrPage.tsx').AdminHrPage;
      };
      const AdminHrPageComponent = mod.AdminHrPage;

      const html = renderToStaticMarkup(
        createElement(AdminHrPageComponent, {
          isOnline: true,
          onNavigate: () => {},
          initialSummary: summary,
          initialAttendances: records,
          fieldContext: {
            phase: 'unmapped',
            identity: adminIdentity,
            assignments: [],
            selectedAssignmentId: null,
            selectedAssignment: null,
            selectionNotice: null,
            error: null,
          },
        }),
      );

      assert.match(html, /Panel Admin &amp; HR/);
      assert.match(html, /Diakui \(Recognized\)<\/span><strong[^>]*>15<\/strong>/);
      assert.match(html, /Data Legacy \(Terpisah\)<\/span><strong[^>]*>22<\/strong>/);
      assert.match(html, /4 jam 15 menit/);
      assert.match(html, /Siti Aminah/);
      assert.doesNotMatch(html, /Joko Pending/);

      const deniedHtml = renderToStaticMarkup(
        createElement(AdminHrPageComponent, {
          isOnline: true,
          onNavigate: () => {},
          fieldContext: {
            phase: 'ready',
            identity: { ...adminIdentity, isOfficeAdmin: false, employeeId: 7 },
            assignments: [],
            selectedAssignmentId: null,
            selectedAssignment: null,
            selectionNotice: null,
            error: null,
          },
        }),
      );
      assert.match(deniedHtml, /Halaman Khusus Admin \/ HR/);
    } finally {
      await vite.close();
    }
  });
});
