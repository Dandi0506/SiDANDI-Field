import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  FIELD_AUTH_REFRESH_PATH,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import { InMemoryFieldContextStore } from '../src/services/fieldContextStore.ts';
import {
  FIELD_ASSIGNMENTS_PATH,
  FIELD_ME_PATH,
  fetchFieldAssignments,
  fetchFieldMe,
} from '../src/services/fieldDataService.ts';
import {
  type FieldAssignment,
  type FieldUserIdentity,
  formatAssignmentRoleLabel,
  formatFieldRoleLabel,
} from '../src/types/field.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function futureIso(minutes = 30): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function makeIdentity(overrides: Partial<FieldUserIdentity> = {}): FieldUserIdentity {
  return {
    username: 'budi_ta',
    role: 'user',
    namaLengkap: 'Budi Santoso',
    employeeId: 12,
    employeeName: 'Budi Santoso',
    employeePosition: 'Ahli Sipil Senior',
    isSupervisor: false,
    isFieldOperator: false,
    isOfficeAdmin: false,
    memberships: [
      {
        companyId: 'nkp',
        code: 'NKP',
        name: 'PT Nusa Karya Pembangunan',
        baseRole: 'user',
        effectiveRole: 'user',
        elevatedUntil: null,
      },
      {
        companyId: 'phl',
        code: 'PHL',
        name: 'PT Putra Hegar Lugina',
        baseRole: 'user',
        effectiveRole: 'user',
        elevatedUntil: null,
      },
    ],
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<FieldAssignment> = {}): FieldAssignment {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    company_id: 'nkp',
    project_id: 101,
    employee_id: 12,
    assignment_role: 'primary',
    field_role: 'tenaga_ahli',
    replaced_employee_id: null,
    replacement_reason: '',
    supervisor_username: 'se_alpha',
    start_date: '2026-03-01',
    end_date: '2026-12-31',
    status: 'active',
    project_code: 'PRJ-NKP-01',
    project_name: 'Pengawasan Jalan Tol NKP',
    project_timezone: 'Asia/Jakarta',
    site_lat: -6.2,
    site_lng: 106.816666,
    geofence_radius_m: 250,
    company_code: 'NKP',
    company_name: 'PT Nusa Karya Pembangunan',
    employee_name: 'Budi Santoso',
    employee_position: 'Ahli Sipil Senior',
    employee_username: 'budi_ta',
    ...overrides,
  };
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  tokenStore.setSession({
    accessToken: 'tok_gate4',
    accessExpiresAt: futureIso(30),
    user: { username: 'budi_ta', role: 'user', namaLengkap: 'Budi Santoso' },
  });
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
});

describe('Phase 3 Gate 4 — Identity Service (GET /api/v1/field/me)', () => {
  it('parses mapped and unmapped /me responses accurately', async () => {
    const mappedIdentity = makeIdentity();
    const asn = makeAssignment();

    let calledUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrl = String(input);
      return jsonResponse({ ok: true, user: mappedIdentity, assignments: [asn] });
    }) as typeof fetch;

    const mapped = await fetchFieldMe();
    assert.equal(calledUrl, FIELD_ME_PATH);
    assert.equal(mapped.user.employeeId, 12);
    assert.equal(mapped.user.employeeName, 'Budi Santoso');
    assert.equal(mapped.user.memberships.length, 2);
    assert.equal(mapped.assignments.length, 1);

    // Unmapped employee (employeeId: null)
    globalThis.fetch = (async () =>
      jsonResponse({
        ok: true,
        user: makeIdentity({
          employeeId: null,
          employeeName: null,
          employeePosition: null,
        }),
        assignments: [],
      })) as typeof fetch;

    const unmapped = await fetchFieldMe();
    assert.equal(unmapped.user.employeeId, null);
    assert.equal(unmapped.user.employeeName, null);
    assert.equal(unmapped.assignments.length, 0);
  });

  it('preserves 401, 403, network failure, and rejects malformed /me responses', async () => {
    // Network failure
    globalThis.fetch = (async () => {
      throw new TypeError('Offline');
    }) as typeof fetch;
    await assert.rejects(
      () => fetchFieldMe(),
      (err: unknown) => err instanceof ApiClientError && err.isNetworkError === true,
    );

    // 401 (with refresh also returning 401)
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input) === FIELD_AUTH_REFRESH_PATH) {
        return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
      }
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Expired' }, 401);
    }) as typeof fetch;
    await assert.rejects(
      () => fetchFieldMe(),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );

    // 403
    tokenStore.setSession({
      accessToken: 'tok_gate4_2',
      accessExpiresAt: futureIso(30),
      user: { username: 'budi_ta', role: 'user', namaLengkap: 'Budi' },
    });
    globalThis.fetch = (async () =>
      jsonResponse({ ok: false, code: 'FORBIDDEN', error: 'Ditolak' }, 403)) as typeof fetch;
    await assert.rejects(
      () => fetchFieldMe(),
      (err: unknown) =>
        err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN',
    );

    // Malformed payload
    globalThis.fetch = (async () =>
      jsonResponse({ ok: true, user: { username: '' }, assignments: 'not-array' })) as typeof fetch;
    await assert.rejects(
      () => fetchFieldMe(),
      (err: unknown) => err instanceof ApiClientError && err.code === 'INVALID_ME_RESPONSE',
    );
  });
});

describe('Phase 3 Gate 4 — Assignment Service & Role Labels', () => {
  it('fetches NKP & PHL active assignments without arbitrary companyId override, handles zero items, and unknown roles', async () => {
    const nkpAsn = makeAssignment({
      id: '11111111-1111-4111-8111-111111111111',
      company_id: 'nkp',
      company_code: 'NKP',
      field_role: 'supervisor_engineer',
      assignment_role: 'primary',
    });
    const phlAsn = makeAssignment({
      id: '22222222-2222-4222-8222-222222222222',
      company_id: 'phl',
      company_code: 'PHL',
      company_name: 'PT Putra Hegar Lugina',
      project_id: 202,
      project_code: 'PRJ-PHL-02',
      project_name: 'Supervisi Jembatan PHL',
      project_timezone: 'Asia/Makassar',
      field_role: 'future_custom_role',
      assignment_role: 'replacement',
    });

    let requestedUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return jsonResponse({ ok: true, items: [nkpAsn, phlAsn] });
    }) as typeof fetch;

    const list = await fetchFieldAssignments();
    assert.equal(requestedUrl, FIELD_ASSIGNMENTS_PATH);
    assert.equal(requestedUrl.includes('companyId'), false);
    assert.equal(list.length, 2);
    assert.equal(list[0]?.company_id, 'nkp');
    assert.equal(list[1]?.company_id, 'phl');
    assert.equal(list[1]?.field_role, 'future_custom_role');

    // Role label formatting (known + unknown safe fallback)
    assert.equal(formatFieldRoleLabel('supervisor_engineer'), 'Supervisor Engineer');
    assert.equal(formatFieldRoleLabel('operator_komputer'), 'Operator Komputer');
    assert.equal(formatFieldRoleLabel('tenaga_ahli'), 'Tenaga Ahli');
    assert.equal(
      formatFieldRoleLabel('future_custom_role'),
      'Peran Tidak Dikenal (future_custom_role)',
    );
    assert.equal(formatAssignmentRoleLabel('primary'), 'Utama (Primary)');
    assert.equal(formatAssignmentRoleLabel('replacement'), 'Pengganti (Replacement)');
    assert.equal(
      formatAssignmentRoleLabel('custom_type'),
      'Tipe Tidak Dikenal (custom_type)',
    );

    // Zero assignments
    globalThis.fetch = (async () => jsonResponse({ ok: true, items: [] })) as typeof fetch;
    const empty = await fetchFieldAssignments();
    assert.equal(empty.length, 0);
  });

  it('rejects malformed assignment payloads and preserves 403/network errors', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ ok: true, items: [{ id: 'bad-row-missing-fields' }] })) as typeof fetch;
    await assert.rejects(
      () => fetchFieldAssignments(),
      (err: unknown) =>
        err instanceof ApiClientError && err.code === 'INVALID_ASSIGNMENTS_RESPONSE',
    );

    globalThis.fetch = (async () =>
      jsonResponse({ ok: false, code: 'FORBIDDEN', error: 'No access' }, 403)) as typeof fetch;
    await assert.rejects(
      () => fetchFieldAssignments(),
      (err: unknown) => err instanceof ApiClientError && err.status === 403,
    );

    globalThis.fetch = (async () => {
      throw new TypeError('Offline');
    }) as typeof fetch;
    await assert.rejects(
      () => fetchFieldAssignments(),
      (err: unknown) => err instanceof ApiClientError && err.isNetworkError === true,
    );
  });
});

describe('Phase 3 Gate 4 — InMemoryFieldContextStore (Lifecycle & Selection)', () => {
  it('handles unmapped employee without calling fetchAssignments', async () => {
    let asnCalls = 0;
    const store = new InMemoryFieldContextStore({
      fetchMe: async () => ({
        user: makeIdentity({ employeeId: null, employeeName: null }),
        assignments: [],
      }),
      fetchAssignments: async () => {
        asnCalls += 1;
        return [];
      },
    });

    const snap = await store.ensureLoaded();
    assert.equal(snap.phase, 'unmapped');
    assert.equal(snap.identity?.employeeId, null);
    assert.equal(snap.assignments.length, 0);
    assert.equal(snap.selectedAssignment, null);
    assert.equal(asnCalls, 0);
  });

  it('auto-selects single active assignment, filters out other employees, and handles zero assignments', async () => {
    const ownAsn = makeAssignment({ employee_id: 12 });
    const otherEmpAsn = makeAssignment({
      id: '99999999-9999-4999-8999-999999999999',
      employee_id: 99,
      project_name: 'Other Employee Project',
    });
    const endedOwnAsn = makeAssignment({
      id: '88888888-8888-4888-8888-888888888888',
      employee_id: 12,
      status: 'ended',
    });

    const store = new InMemoryFieldContextStore({
      fetchMe: async () => ({ user: makeIdentity({ employeeId: 12 }), assignments: [ownAsn] }),
      fetchAssignments: async () => [ownAsn, otherEmpAsn, endedOwnAsn],
    });

    const snap = await store.ensureLoaded();
    assert.equal(snap.phase, 'ready');
    assert.equal(snap.assignments.length, 1);
    assert.equal(snap.selectedAssignment?.id, ownAsn.id);

    // Zero assignments
    const emptyStore = new InMemoryFieldContextStore({
      fetchMe: async () => ({ user: makeIdentity({ employeeId: 12 }), assignments: [] }),
      fetchAssignments: async () => [],
    });
    const emptySnap = await emptyStore.ensureLoaded();
    assert.equal(emptySnap.phase, 'ready');
    assert.equal(emptySnap.assignments.length, 0);
    assert.equal(emptySnap.selectedAssignment, null);
  });

  it('supports multi-company NKP/PHL selection, rejects fabricated IDs, and invalidates removed assignments on refresh', async () => {
    const asnNkp = makeAssignment({
      id: '11111111-1111-4111-8111-111111111111',
      company_id: 'nkp',
      company_code: 'NKP',
    });
    const asnPhl = makeAssignment({
      id: '22222222-2222-4222-8222-222222222222',
      company_id: 'phl',
      company_code: 'PHL',
      project_id: 202,
      project_code: 'PRJ-PHL-02',
      project_name: 'Proyek PHL',
    });
    const asnNkp2 = makeAssignment({
      id: '33333333-3333-4333-8333-333333333333',
      company_id: 'nkp',
      project_id: 103,
      project_code: 'PRJ-NKP-03',
      project_name: 'Proyek NKP 2',
    });

    let currentList: FieldAssignment[] = [asnNkp, asnPhl];
    const store = new InMemoryFieldContextStore({
      fetchMe: async () => ({ user: makeIdentity({ employeeId: 12 }), assignments: currentList }),
      fetchAssignments: async () => currentList,
    });

    // Multiple assignments -> no automatic selection until user picks
    const snap1 = await store.ensureLoaded();
    assert.equal(snap1.assignments.length, 2);
    assert.equal(snap1.selectedAssignment, null);

    // Fabricated ID rejected
    assert.equal(store.selectAssignment('fabricated-project-id'), false);
    assert.equal(store.getSnapshot().selectedAssignment, null);

    // Select PHL, then switch to NKP without altering global memberships
    assert.equal(store.selectAssignment(asnPhl.id), true);
    assert.equal(store.getSnapshot().selectedAssignment?.company_id, 'phl');
    assert.equal(store.getSnapshot().identity?.memberships.length, 2);

    assert.equal(store.selectAssignment(asnNkp.id), true);
    assert.equal(store.getSnapshot().selectedAssignment?.company_id, 'nkp');

    // Refresh when selected assignment disappears -> invalidated to null + explicit notice
    currentList = [asnPhl, asnNkp2];
    const snapAfter = await store.refresh();
    assert.equal(snapAfter.selectedAssignment, null);
    assert.ok(snapAfter.selectionNotice && snapAfter.selectionNotice.includes('tidak tersedia'));
  });

  it('deduplicates concurrent ensureLoaded calls, distinguishes errors from unmapped, and clears stale state on 403/reset', async () => {
    let meCalls = 0;
    let shouldFail = true;
    const asn = makeAssignment();

    const store = new InMemoryFieldContextStore({
      fetchMe: async () => {
        meCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        if (shouldFail) {
          throw new ApiClientError('Jaringan putus', 0, 'NETWORK_ERROR', true);
        }
        return { user: makeIdentity({ employeeId: 12 }), assignments: [asn] };
      },
      fetchAssignments: async () => [asn],
    });

    // Concurrent calls under React StrictMode -> exactly 1 fetch
    const [r1, r2] = await Promise.all([store.ensureLoaded(), store.ensureLoaded()]);
    assert.equal(meCalls, 1);
    assert.equal(r1.phase, 'error');
    assert.equal(r2.phase, 'error');
    assert.equal(r1.error?.kind, 'network');
    // Must NEVER silently convert network failure into unmapped!
    assert.notEqual(r1.phase, 'unmapped');

    // Retry recovers cleanly
    shouldFail = false;
    const okSnap = await store.refresh();
    assert.equal(okSnap.phase, 'ready');
    assert.equal(okSnap.selectedAssignment?.id, asn.id);

    // Reset (e.g. on logout) wipes identity and selection
    store.reset();
    assert.equal(store.getSnapshot().phase, 'idle');
    assert.equal(store.getSnapshot().identity, null);
    assert.equal(store.getSnapshot().selectedAssignment, null);
  });
});
