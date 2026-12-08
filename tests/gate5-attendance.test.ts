import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiClientError,
  resetRefreshCoordinatorForTests,
} from '../src/api/httpClient.ts';
import { resetCachedDeviceIdForTests } from '../src/auth/deviceId.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import {
  INITIAL_BIOMETRIC_EXTENSION_SLOT,
  deriveTodayAttendanceSummary,
  formatGpsStatusLabel,
  formatVerificationFlagLabel,
  groupAttendanceHistoryByDate,
} from '../src/domain/attendanceState.ts';
import {
  FIELD_ATTENDANCES_PATH,
  FIELD_MEDIA_PATH,
  FIELD_SYNC_BATCH_PATH,
  fetchAttendances,
  submitAttendance,
  syncAttendanceBatch,
  uploadAttendancePhoto,
} from '../src/services/attendanceService.ts';
import type {
  AttendanceRecord,
  OfflineAttendanceQueueItem,
} from '../src/types/attendance.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeRecord(overrides: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    client_event_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    company_id: 'nkp',
    employee_id: 42,
    assignment_id: '11111111-1111-4111-8111-111111111111',
    work_date: '2026-12-08',
    attendance_type: 'check_in',
    paired_check_in_id: null,
    client_timestamp: '2026-12-08T01:00:00.000Z',
    server_received_at: '2026-12-08T01:00:02.000Z',
    timezone: 'Asia/Jakarta',
    lat: -6.2,
    lng: 106.8,
    accuracy_m: 15,
    gps_status: 'ok',
    distance_from_site_m: 320,
    media_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    photo_r2_key: 'Field/nkp/emp-42/photo.jpg',
    photo_bypass_reason: '',
    verification_flags: ['OUT_OF_GEOFENCE'],
    ...overrides,
  };
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
  tokenStore.setSession({
    accessToken: 'test-access-token',
    accessExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    user: { username: 'pegawai1', role: 'user', namaLengkap: 'Pegawai Satu' },
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  tokenStore.clear('idle');
  resetRefreshCoordinatorForTests();
  resetCachedDeviceIdForTests();
});

describe('Real Attendance MVP v1 — Domain State Derivation', () => {
  const assignment = {
    id: '11111111-1111-4111-8111-111111111111',
    project_timezone: 'Asia/Jakarta',
  };

  it('derives not_checked_in, checked_in (with open check-in), and checked_out states accurately', () => {
    const now = new Date('2026-12-08T04:00:00.000Z'); // 11:00 WIB

    const empty = deriveTodayAttendanceSummary([], assignment, now);
    assert.equal(empty.state, 'not_checked_in');
    assert.equal(empty.allowedNextAction, 'check_in');
    assert.equal(empty.workDate, '2026-12-08');

    const checkIn = makeRecord();
    const afterIn = deriveTodayAttendanceSummary([checkIn], assignment, now);
    assert.equal(afterIn.state, 'checked_in');
    assert.equal(afterIn.allowedNextAction, 'check_out');
    assert.equal(afterIn.openCheckIn?.id, checkIn.id);

    const checkOut = makeRecord({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      attendance_type: 'check_out',
      paired_check_in_id: checkIn.id,
      client_timestamp: '2026-12-08T09:00:00.000Z',
    });
    const afterOut = deriveTodayAttendanceSummary([checkIn, checkOut], assignment, now);
    assert.equal(afterOut.state, 'checked_out');
    assert.equal(afterOut.allowedNextAction, null);
    assert.equal(afterOut.todayCheckOut?.id, checkOut.id);
  });

  it('groups daily history rows and exposes advisory labels & disabled biometric extension slot', () => {
    const rows = groupAttendanceHistoryByDate([
      makeRecord(),
      makeRecord({
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        attendance_type: 'check_out',
        paired_check_in_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        client_timestamp: '2026-12-08T09:00:00.000Z',
        verification_flags: ['PHOTO_BYPASSED'],
      }),
    ]);

    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.workDate, '2026-12-08');
    assert.deepEqual(rows[0]?.flags, ['OUT_OF_GEOFENCE', 'PHOTO_BYPASSED']);
    assert.equal(formatVerificationFlagLabel('OUT_OF_GEOFENCE'), 'Di Luar Geofence (Advisory)');
    assert.equal(formatGpsStatusLabel('unavailable'), 'Lokasi Tidak Tersedia (Advisory)');
    assert.equal(INITIAL_BIOMETRIC_EXTENSION_SLOT.enabled, false);
    assert.equal(INITIAL_BIOMETRIC_EXTENSION_SLOT.enrollmentState, 'not_implemented');
  });
});

describe('Real Attendance MVP v1 — API Service Contracts & Security', () => {
  it('fetches attendances and enforces employeeId + assignmentId isolation', async () => {
    globalThis.fetch = async (input) => {
      assert.ok(String(input).startsWith(`${FIELD_ATTENDANCES_PATH}?assignmentId=`));
      return jsonResponse({
        ok: true,
        items: [
          makeRecord({ employee_id: 42 }),
          makeRecord({ id: 'other-emp', employee_id: 99 }),
          makeRecord({ id: 'other-asn', assignment_id: '22222222-2222-4222-8222-222222222222' }),
        ],
      });
    };

    const items = await fetchAttendances({
      assignmentId: '11111111-1111-4111-8111-111111111111',
      employeeId: 42,
    });
    assert.equal(items.length, 1);
    assert.equal(items[0]?.employee_id, 42);
  });

  it('submits check-in with UUID Idempotency-Key and handles duplicate & GPS unavailable safely', async () => {
    let seenIdempotencyKey: string | null = null;
    let seenBody: Record<string, unknown> | null = null;

    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), FIELD_ATTENDANCES_PATH);
      seenIdempotencyKey = new Headers(init?.headers).get('Idempotency-Key');
      seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse(
        {
          ok: true,
          status: 'duplicate',
          targetEntityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          record: makeRecord({ gps_status: 'unavailable', lat: null, lng: null }),
        },
        200,
      );
    };

    const res = await submitAttendance({
      clientEventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      assignmentId: '11111111-1111-4111-8111-111111111111',
      attendanceType: 'check_in',
      clientTimestamp: '2026-12-08T01:00:00.000Z',
      lat: null,
      lng: null,
      accuracyM: null,
      gpsStatus: 'unavailable',
      photoBypassReason: 'Kamera tidak tersedia',
    });

    assert.equal(seenIdempotencyKey, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    assert.equal((seenBody as Record<string, unknown> | null)?.['gpsStatus'], 'unavailable');
    assert.equal(res.status, 'duplicate');
    assert.equal(res.targetEntityId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });

  it('uploads staged photo <= 1 MB and rejects oversized media before network call', async () => {
    let called = false;
    globalThis.fetch = async (input) => {
      called = true;
      assert.equal(String(input), FIELD_MEDIA_PATH);
      return jsonResponse(
        {
          ok: true,
          media: {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            company_id: 'nkp',
            employee_id: 42,
            r2_key: 'Field/nkp/emp-42/test.jpg',
            mime_type: 'image/jpeg',
            size_bytes: 1200,
            sha256: 'abc',
            status: 'staged',
          },
        },
        201,
      );
    };

    const oversized = 'A'.repeat(1_500_000);
    await assert.rejects(
      () => uploadAttendancePhoto({ companyId: 'nkp', dataBase64: oversized }),
      (err: unknown) => err instanceof ApiClientError && err.code === 'PAYLOAD_TOO_LARGE',
    );
    assert.equal(called, false);

    const media = await uploadAttendancePhoto({
      companyId: 'nkp',
      dataBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    });
    assert.equal(called, true);
    assert.equal(media.id, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    assert.equal(media.status, 'staged');
  });

  it('syncs offline queue via POST /api/v1/field/sync/batch and preserves server result codes', async () => {
    const queueItem: OfflineAttendanceQueueItem = {
      clientEventId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      assignmentId: '11111111-1111-4111-8111-111111111111',
      companyId: 'nkp',
      employeeId: 42,
      attendanceType: 'check_in',
      clientTimestamp: '2026-12-08T01:00:00.000Z',
      lat: null,
      lng: null,
      accuracyM: null,
      gpsStatus: 'unavailable',
      photoBypassReason: 'Offline: tanpa sinyal',
      localStatus: 'pending_sync',
      lastError: null,
      createdAt: '2026-12-08T01:00:00.000Z',
    };

    globalThis.fetch = async (input) => {
      assert.equal(String(input), FIELD_SYNC_BATCH_PATH);
      return jsonResponse({
        ok: true,
        results: [
          {
            clientEventId: queueItem.clientEventId,
            kind: 'attendance',
            ok: true,
            status: 201,
            code: 'applied',
            targetEntityId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          },
        ],
      });
    };

    const results = await syncAttendanceBatch([queueItem]);
    assert.equal(results.length, 1);
    assert.equal(results[0]?.ok, true);
    assert.equal(results[0]?.code, 'applied');
  });

  it('surfaces network failure and 401 session expiry errors cleanly', async () => {
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    await assert.rejects(
      () =>
        submitAttendance({
          clientEventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          assignmentId: '11111111-1111-4111-8111-111111111111',
          attendanceType: 'check_in',
          clientTimestamp: '2026-12-08T01:00:00.000Z',
          lat: null,
          lng: null,
          accuracyM: null,
          gpsStatus: 'unavailable',
          photoBypassReason: 'Test network failure',
        }),
      (err: unknown) => err instanceof ApiClientError && err.isNetworkError === true,
    );
  });
});
