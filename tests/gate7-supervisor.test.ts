import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import {
  canAccessSupervisorReview,
  resolveFieldNavItems,
} from '../src/app/navItems.ts';
import { FIELD_ROUTES, resolveFieldRoute } from '../src/app/router.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  FIELD_ATTENDANCES_CORRECT_PATH,
  FIELD_ATTENDANCES_REVIEW_PATH,
  buildDataCorrectionPayload,
  buildReviewAttendancePayload,
  filterAuthorityCorrectionRecords,
  filterSupervisorReviewQueue,
  isSelfApprovalBlockedForReview,
  submitAttendanceReview,
  submitDataCorrection,
} from '../src/services/fieldWorkflowService.ts';
import type { AttendanceRecord } from '../src/types/attendance.ts';
import type { FieldUserIdentity } from '../src/types/field.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSupervisorIdentity(
  overrides: Partial<FieldUserIdentity> = {},
): FieldUserIdentity {
  return {
    username: 'sup_nkp',
    role: 'user',
    namaLengkap: 'Supervisor NKP',
    employeeId: 10,
    employeeName: 'Supervisor NKP',
    employeePosition: 'Supervisor Engineer',
    isSupervisor: true,
    isFieldOperator: false,
    isOfficeAdmin: false,
    memberships: [],
    ...overrides,
  };
}

function makeRecord(overrides: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    client_event_id: '22222222-2222-4222-8222-222222222222',
    company_id: 'nkp',
    employee_id: 22,
    assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    work_date: '2026-12-08',
    attendance_type: 'check_in',
    paired_check_in_id: null,
    client_timestamp: '2026-12-08T01:00:00.000Z',
    server_received_at: '2026-12-08T01:05:00.000Z',
    timezone: 'Asia/Jakarta',
    lat: null,
    lng: null,
    accuracy_m: null,
    gps_status: 'unavailable',
    distance_from_site_m: null,
    media_id: null,
    photo_r2_key: null,
    photo_bypass_reason: '',
    verification_flags: ['OUT_OF_GEOFENCE'],
    attendance_method: 'offline_fallback',
    attendance_source: 'field_pwa_offline_sync',
    review_status: 'pending',
    revision_no: 1,
    review_reason: null,
    reviewed_by: null,
    reviewed_at: null,
    source_reference: null,
    recorded_by: 'budi_ta',
    employee_name: 'Budi Pekerja',
    employee_position: 'Teknisi',
    project_id: 101,
    ...overrides,
  };
}

describe('FE-3 — Supervisor Review Queue & Authority Correction', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    tokenStore.clear();
    tokenStore.setSession({
      accessToken: 'tok_supervisor_fe3',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      user: { username: 'sup_nkp', role: 'user', namaLengkap: 'Supervisor NKP' },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    tokenStore.clear();
    resetRefreshCoordinatorForTests();
    resetCachedDeviceIdForTests();
  });

  it('builds strict single-item /review payloads, requires reason on reject, and submits non-idempotently', async () => {
    assert.throws(
      () =>
        buildReviewAttendancePayload({
          attendanceId: 'att-1',
          decision: 'rejected',
          reason: '   ',
        }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'VALIDATION_ERROR',
    );

    const approveBody = buildReviewAttendancePayload({
      attendanceId: 'att-1',
      decision: 'approved',
    });
    assert.deepEqual(approveBody, { attendanceId: 'att-1', decision: 'approved' });
    for (const forbidden of [
      'items',
      'attendanceIds',
      'reviews',
      'reviewStatus',
      'reviewedBy',
      'companyId',
    ]) {
      assert.equal(Object.hasOwn(approveBody, forbidden), false);
    }

    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), FIELD_ATTENDANCES_REVIEW_PATH);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        ok: true,
        record: makeRecord({
          review_status: 'rejected',
          review_reason: 'Lokasi jauh dari proyek',
          reviewed_by: 'sup_nkp',
        }),
      });
    };

    const res = await submitAttendanceReview({
      attendanceId: '11111111-1111-4111-8111-111111111111',
      decision: 'rejected',
      reason: 'Lokasi jauh dari proyek',
    });
    assert.equal(res.ok, true);
    assert.equal(res.record?.review_status, 'rejected');
    assert.deepEqual(capturedBody, {
      attendanceId: '11111111-1111-4111-8111-111111111111',
      decision: 'rejected',
      reason: 'Lokasi jauh dari proyek',
    });
  });

  it('surfaces 403 SELF_APPROVAL_FORBIDDEN, 403 OFFLINE_REVIEW_SUPERVISOR_ONLY, and 409 INVALID_REVIEW_STATE cleanly', async () => {
    const errors: Array<{ status: number; code: string; error: string }> = [
      {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Self-approval dilarang.',
      },
      {
        status: 403,
        code: 'OFFLINE_REVIEW_SUPERVISOR_ONLY',
        error: 'Hanya Supervisor proyek.',
      },
      {
        status: 409,
        code: 'INVALID_REVIEW_STATE',
        error: 'Sudah tidak pending.',
      },
    ];

    let idx = 0;
    globalThis.fetch = async () => {
      const e = errors[idx++]!;
      return jsonResponse({ ok: false, code: e.code, error: e.error }, e.status);
    };

    for (const expected of errors) {
      await assert.rejects(
        () =>
          submitAttendanceReview({
            attendanceId: '11111111-1111-4111-8111-111111111111',
            decision: 'approved',
          }),
        (err: unknown) =>
          err instanceof ApiClientError &&
          err.status === expected.status &&
          err.code === expected.code,
      );
    }
  });

  it('builds allowlisted data_correction payload with expectedRevisionNo and handles 409/422 errors', async () => {
    assert.throws(
      () =>
        buildDataCorrectionPayload({
          attendanceId: 'att-auth-1',
          expectedRevisionNo: 1,
          reason: 'Koreksi jam',
        }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'NO_EFFECTIVE_CHANGE',
    );

    const payload = buildDataCorrectionPayload({
      attendanceId: 'att-auth-1',
      expectedRevisionNo: 2,
      reason: 'Salah ketik jam sheet',
      clientTimestamp: '2026-12-08T01:15:00.000Z',
    });
    assert.deepEqual(payload, {
      attendanceId: 'att-auth-1',
      mode: 'data_correction',
      expectedRevisionNo: 2,
      reason: 'Salah ketik jam sheet',
      clientTimestamp: '2026-12-08T01:15:00.000Z',
    });

    globalThis.fetch = async (input) => {
      assert.equal(String(input), FIELD_ATTENDANCES_CORRECT_PATH);
      return jsonResponse(
        {
          ok: false,
          code: 'WORK_DATE_CHANGE_NOT_ALLOWED',
          error: 'Koreksi check_in tidak boleh menggeser work_date.',
        },
        422,
      );
    };

    await assert.rejects(
      () =>
        submitDataCorrection({
          attendanceId: 'att-auth-1',
          expectedRevisionNo: 2,
          reason: 'Geser hari',
          clientTimestamp: '2026-12-09T01:00:00.000Z',
        }),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 422 &&
        err.code === 'WORK_DATE_CHANGE_NOT_ALLOWED',
    );
  });

  it('enforces Extended Dual Self-Approval Guard (including unmapped employeeId === null) and queue filters', () => {
    const sup = makeSupervisorIdentity({ username: 'sup_nkp', employeeId: 10 });
    assert.equal(
      isSelfApprovalBlockedForReview(makeRecord({ employee_id: 10, recorded_by: 'op_nkp' }), sup),
      true,
    );
    assert.equal(
      isSelfApprovalBlockedForReview(makeRecord({ employee_id: 22, recorded_by: 'SUP_NKP' }), sup),
      true,
    );
    assert.equal(
      isSelfApprovalBlockedForReview(makeRecord({ employee_id: 22, recorded_by: 'op_nkp' }), sup),
      false,
    );

    // Unmapped supervisor (employeeId === null) still guards by recorded_by
    const unmappedSup = makeSupervisorIdentity({ username: 'sup_ext', employeeId: null });
    assert.equal(
      isSelfApprovalBlockedForReview(makeRecord({ employee_id: 22, recorded_by: 'SUP_EXT' }), unmappedSup),
      true,
    );
    assert.equal(
      isSelfApprovalBlockedForReview(makeRecord({ employee_id: 22, recorded_by: 'op_nkp' }), unmappedSup),
      false,
    );

    const queue = filterSupervisorReviewQueue([
      makeRecord({ id: 'ok-off', attendance_source: 'field_pwa_offline_sync', review_status: 'pending' }),
      makeRecord({ id: 'ok-op', attendance_source: 'operator_proposal', review_status: 'pending' }),
      makeRecord({ id: 'skip-direct', attendance_source: 'field_pwa_online', review_status: 'pending' }),
      makeRecord({ id: 'skip-app', attendance_source: 'operator_proposal', review_status: 'approved' }),
    ]);
    assert.deepEqual(
      queue.map((r) => r.id),
      ['ok-off', 'ok-op'],
    );

    const authRows = filterAuthorityCorrectionRecords([
      makeRecord({ id: 'auth-1', review_status: 'recorded_by_authority' }),
      makeRecord({ id: 'non-auth', review_status: 'recorded_direct' }),
    ]);
    assert.deepEqual(
      authRows.map((r) => r.id),
      ['auth-1'],
    );
  });

  it('enforces OOD-FE-3 Opsi A conditional Review Tim tab for Supervisors only (4 / 5 / 6 tabs)', () => {
    const empNav = resolveFieldNavItems(
      makeSupervisorIdentity({ isSupervisor: false, isFieldOperator: false, isOfficeAdmin: false }),
    );
    assert.equal(empNav.length, 4);

    const opNav = resolveFieldNavItems(
      makeSupervisorIdentity({ isSupervisor: false, isFieldOperator: true }),
    );
    assert.equal(opNav.length, 5);
    assert.equal(opNav.some((i) => i.href === FIELD_ROUTES.review), false);

    const supIdentity = makeSupervisorIdentity({ isSupervisor: true });
    assert.equal(canAccessSupervisorReview(supIdentity), true);
    const supNav = resolveFieldNavItems(supIdentity);
    assert.equal(supNav.length, 6);
    assert.deepEqual(
      supNav.map((i) => i.label),
      ['Beranda', 'Absen', 'Proyek', 'Catat Tim', 'Review Tim', 'Profil'],
    );
    assert.equal(resolveFieldRoute('/field/review').id, 'review');
  });
});
