import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import {
  FIELD_NAV_ITEMS,
  resolveFieldNavItems,
} from '../src/app/navItems.ts';
import { FIELD_ROUTES, resolveFieldRoute } from '../src/app/router.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  formatDatetimeLocalInProjectTz,
  parseDatetimeLocalInProjectTz,
} from '../src/domain/attendanceState.ts';
import { parseAttendanceRecord } from '../src/services/attendanceService.ts';
import {
  FIELD_ATTENDANCES_CORRECT_PATH,
  FIELD_ATTENDANCES_TRADITIONAL_PATH,
  buildOperatorResubmitPayload,
  buildTraditionalAttendancePayload,
  fetchScopedAttendances,
  filterTeamAssignmentsForEntry,
  isOwnRejectedOperatorProposal,
  resubmitOperatorProposal,
  resolveEffectiveTraditionalRoleLabel,
  submitTraditionalAttendance,
} from '../src/services/fieldWorkflowService.ts';
import type { AttendanceRecord } from '../src/types/attendance.ts';
import type { FieldAssignment, FieldUserIdentity } from '../src/types/field.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeAssignment(overrides: Partial<FieldAssignment> = {}): FieldAssignment {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    company_id: 'nkp',
    project_id: 101,
    employee_id: 22,
    assignment_role: 'primary',
    field_role: 'tenaga_ahli',
    replaced_employee_id: null,
    replacement_reason: '',
    supervisor_username: 'sup_nkp',
    start_date: '2026-12-01',
    end_date: '2026-12-31',
    status: 'active',
    project_code: 'PRJ-01',
    project_name: 'Jembatan Tol',
    project_timezone: 'Asia/Jakarta',
    site_lat: -6.2,
    site_lng: 106.8,
    geofence_radius_m: 250,
    company_code: 'NKP',
    company_name: 'PT NKP',
    employee_name: 'Budi Pekerja',
    employee_position: 'Teknisi Lapangan',
    employee_username: 'budi_ta',
    ...overrides,
  };
}

function makeIdentity(overrides: Partial<FieldUserIdentity> = {}): FieldUserIdentity {
  return {
    username: 'op_nkp',
    role: 'user',
    namaLengkap: 'Operator NKP',
    employeeId: 10,
    employeeName: 'Operator NKP',
    employeePosition: 'Operator Komputer',
    isSupervisor: false,
    isFieldOperator: true,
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
    verification_flags: [],
    attendance_method: 'traditional',
    attendance_source: 'operator_proposal',
    review_status: 'rejected',
    revision_no: 1,
    review_reason: 'Jam masuk salah baca sheet',
    reviewed_by: 'sup_nkp',
    reviewed_at: '2026-12-08T03:00:00.000Z',
    source_reference: 'Buku Hadir Hal 1',
    recorded_by: 'op_nkp',
    employee_name: 'Budi Pekerja',
    employee_position: 'Teknisi',
    project_id: 101,
    ...overrides,
  };
}

describe('FE-2 — Operator Komputer Traditional Proposal & Resubmit', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    tokenStore.clear();
    tokenStore.setSession({
      accessToken: 'tok_operator_fe2',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      user: { username: 'op_nkp', role: 'user', namaLengkap: 'Operator NKP' },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    tokenStore.clear();
    resetRefreshCoordinatorForTests();
    resetCachedDeviceIdForTests();
  });

  it('parses recorded_by, employee_name, employee_position, project_id and excludes self assignments', () => {
    const parsed = parseAttendanceRecord({
      id: 'att-op-1',
      client_event_id: 'ev-op-1',
      company_id: 'nkp',
      employee_id: 22,
      assignment_id: 'asn-1',
      work_date: '2026-12-08',
      attendance_type: 'check_in',
      client_timestamp: '2026-12-08T01:00:00.000Z',
      attendance_source: 'operator_proposal',
      review_status: 'rejected',
      recorded_by: 'op_nkp',
      employee_name: 'Budi Pekerja',
      employee_position: 'Teknisi',
      project_id: 101,
      revision_no: 2,
    });
    assert.ok(parsed);
    assert.equal(parsed.recorded_by, 'op_nkp');
    assert.equal(parsed.employee_name, 'Budi Pekerja');
    assert.equal(parsed.employee_position, 'Teknisi');
    assert.equal(parsed.project_id, 101);
    assert.equal(parsed.revision_no, 2);

    const list = [
      makeAssignment({ id: 'self-id', employee_id: 10, status: 'active' }),
      makeAssignment({ id: 'ended-id', employee_id: 21, status: 'ended' }),
      makeAssignment({ id: 'other-id', employee_id: 22, status: 'active' }),
    ];
    const filtered = filterTeamAssignmentsForEntry(list, 10);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.id, 'other-id');
  });

  it('builds clean /traditional payload (0 authoritative fields) with Idempotency-Key', async () => {
    assert.throws(
      () =>
        buildTraditionalAttendancePayload({
          clientEventId: '33333333-3333-4333-8333-333333333333',
          assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          targetEmployeeId: 22,
          attendanceType: 'check_in',
          clientTimestamp: '2026-12-08T01:00:00.000Z',
          sourceReference: '   ',
        }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'VALIDATION_ERROR',
    );

    let capturedBody: Record<string, unknown> | null = null;
    let capturedIdemKey: string | null = null;

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      assert.equal(url, FIELD_ATTENDANCES_TRADITIONAL_PATH);
      const headers = new Headers(init?.headers);
      capturedIdemKey = headers.get('Idempotency-Key');
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        ok: true,
        status: 'applied',
        targetEntityId: 'new-att-id',
        record: makeRecord({ id: 'new-att-id', review_status: 'pending' }),
      }, 201);
    };

    const result = await submitTraditionalAttendance({
      clientEventId: '33333333-3333-4333-8333-333333333333',
      assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      targetEmployeeId: 22,
      attendanceType: 'check_in',
      clientTimestamp: '2026-12-08T01:00:00.000Z',
      sourceReference: 'Buku Hadir #12',
    });

    assert.equal(result.ok, true);
    assert.equal(result.targetEntityId, 'new-att-id');
    assert.equal(capturedIdemKey, '33333333-3333-4333-8333-333333333333');
    assert.ok(capturedBody);
    for (const forbidden of [
      'attendanceMethod',
      'attendance_method',
      'attendanceSource',
      'attendance_source',
      'verificationLevel',
      'verification_level',
      'reviewStatus',
      'review_status',
      'companyId',
      'company_id',
      'recordedBy',
      'recorded_by',
      'revisionNo',
      'revision_no',
    ]) {
      assert.equal(Object.hasOwn(capturedBody, forbidden), false);
    }

    assert.equal(
      resolveEffectiveTraditionalRoleLabel(makeIdentity({ isSupervisor: true })).sourceLabel,
      'Supervisor Entry',
    );
    assert.equal(
      resolveEffectiveTraditionalRoleLabel(makeIdentity({ isOfficeAdmin: true })).sourceLabel,
      'Admin Reconciliation',
    );
    assert.equal(
      resolveEffectiveTraditionalRoleLabel(makeIdentity()).sourceLabel,
      'Proposal Operator Komputer',
    );
  });

  it('validates & submits operator_resubmit with expectedRevisionNo and maps 409/422 errors', async () => {
    assert.throws(
      () =>
        buildOperatorResubmitPayload({
          attendanceId: 'att-1',
          expectedRevisionNo: 1,
          reason: 'Perbaikan jam',
        }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'NO_EFFECTIVE_CHANGE',
    );

    assert.throws(
      () =>
        buildOperatorResubmitPayload({
          attendanceId: 'att-1',
          expectedRevisionNo: 1,
          reason: '   ',
          sourceReference: 'Sheet 2',
        }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'VALIDATION_ERROR',
    );

    let callIndex = 0;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      assert.equal(url, FIELD_ATTENDANCES_CORRECT_PATH);
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      callIndex += 1;
      if (callIndex === 1) {
        assert.equal(sent['mode'], 'operator_resubmit');
        assert.equal(sent['expectedRevisionNo'], 2);
        return jsonResponse({
          ok: true,
          record: makeRecord({ review_status: 'pending', revision_no: 3 }),
        });
      }
      return jsonResponse(
        {
          ok: false,
          code: 'STALE_REVISION_CONFLICT',
          error: 'Konflik revisi: expectedRevisionNo (2) tidak cocok dengan revisi terbaru (3).',
        },
        409,
      );
    };

    const okRes = await resubmitOperatorProposal({
      attendanceId: '11111111-1111-4111-8111-111111111111',
      expectedRevisionNo: 2,
      reason: 'Perbaikan referensi buku hadir',
      sourceReference: 'Buku Hadir Hal 1 Rev 2',
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.record?.review_status, 'pending');
    assert.equal(okRes.record?.revision_no, 3);

    await assert.rejects(
      () =>
        resubmitOperatorProposal({
          attendanceId: '11111111-1111-4111-8111-111111111111',
          expectedRevisionNo: 2,
          reason: 'Coba lagi',
          sourceReference: 'Buku Hadir Hal 1 Rev 3',
        }),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 409 &&
        err.code === 'STALE_REVISION_CONFLICT',
    );
  });

  it('enforces case-insensitive proposal ownership and scoped /attendances fetching', async () => {
    assert.equal(
      isOwnRejectedOperatorProposal(makeRecord({ recorded_by: 'OP_NKP' }), 'op_nkp'),
      true,
    );
    assert.equal(
      isOwnRejectedOperatorProposal(makeRecord({ recorded_by: 'other_op' }), 'op_nkp'),
      false,
    );
    assert.equal(
      isOwnRejectedOperatorProposal(makeRecord({ review_status: 'approved' }), 'op_nkp'),
      false,
    );
    assert.equal(
      isOwnRejectedOperatorProposal(
        makeRecord({ attendance_source: 'field_pwa_offline_sync' }),
        'op_nkp',
      ),
      false,
    );

    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      assert.match(url, /\/api\/v1\/field\/attendances\?/);
      assert.match(url, /reviewStatus=rejected/);
      return jsonResponse({
        ok: true,
        items: [makeRecord({ employee_id: 22 }), makeRecord({ id: 'att-other', employee_id: 23 })],
      });
    };

    const rows = await fetchScopedAttendances({
      reviewStatus: 'rejected',
      attendanceSource: 'operator_proposal',
    });
    assert.equal(rows.length, 2);
  });

  it('enforces OOD-FE-3 Opsi A nav visibility & project-timezone datetime helpers', () => {
    const employeeNav = resolveFieldNavItems(
      makeIdentity({ isFieldOperator: false, isSupervisor: false, isOfficeAdmin: false }),
    );
    assert.deepEqual(employeeNav, FIELD_NAV_ITEMS);
    assert.equal(employeeNav.length, 3);

    const operatorNav = resolveFieldNavItems(makeIdentity({ isFieldOperator: true }));
    assert.equal(operatorNav.length, 4);
    assert.equal(operatorNav.some((item) => item.href === FIELD_ROUTES.teamEntry), true);

    assert.equal(resolveFieldRoute('/field/team-entry').id, 'team-entry');

    const localMakassar = formatDatetimeLocalInProjectTz('2026-12-08T01:30:00.000Z', 'Asia/Makassar');
    assert.equal(localMakassar, '2026-12-08T09:30');
    assert.equal(
      parseDatetimeLocalInProjectTz('2026-12-08T09:30', 'Asia/Makassar'),
      '2026-12-08T01:30:00.000Z',
    );
  });
});
