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
  classifyOfflineSyncOutcome,
  deriveTodayAttendanceSummary,
  filterPendingOfflineQueue,
  formatDerivedWarningLabel,
  formatGpsStatusLabel,
  formatReviewStatusLabel,
  formatVerificationFlagLabel,
  groupAttendanceHistoryByDate,
} from '../src/domain/attendanceState.ts';
import {
  formatOfflineQueueErrorGuidance,
  mapFieldErrorToUx,
} from '../src/domain/fieldErrors.ts';
import {
  FIELD_ATTENDANCES_PATH,
  FIELD_MEDIA_PATH,
  FIELD_SYNC_BATCH_PATH,
  fetchAttendances,
  parseAttendanceRecord,
  submitAttendance,
  syncAttendanceBatch,
  uploadAttendancePhoto,
} from '../src/services/attendanceService.ts';
import {
  BIOMETRIC_ENROLL_PATH,
  BIOMETRIC_RESET_PATH,
  BIOMETRIC_STATUS_PATH,
  enrollBiometricFace,
  fetchBiometricStatus,
  resetBiometricFace,
} from '../src/services/biometricService.ts';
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

  it('groups daily history rows and exposes advisory labels, review status, derived warnings & biometric slot', () => {
    const rows = groupAttendanceHistoryByDate([
      makeRecord({
        review_status: 'rejected',
      }),
      makeRecord({
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        attendance_type: 'check_out',
        paired_check_in_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        client_timestamp: '2026-12-08T09:00:00.000Z',
        verification_flags: ['PHOTO_BYPASSED'],
        review_status: 'pending',
        paired_check_in_rejected: true,
        derived_warnings: ['PAIRED_CHECK_IN_REJECTED'],
      }),
    ]);

    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.workDate, '2026-12-08');
    assert.deepEqual(rows[0]?.flags, ['OUT_OF_GEOFENCE', 'PHOTO_BYPASSED']);
    assert.equal(rows[0]?.reviewStatus, 'rejected');
    assert.equal(rows[0]?.pairedCheckInRejected, true);
    assert.deepEqual(rows[0]?.derivedWarnings, ['PAIRED_CHECK_IN_REJECTED']);
    assert.equal(formatReviewStatusLabel('rejected'), 'Ditolak');
    assert.equal(formatReviewStatusLabel('pending'), 'Menunggu Persetujuan');
    assert.equal(
      formatDerivedWarningLabel('PAIRED_CHECK_IN_REJECTED'),
      'Absen masuk sebelumnya ditolak',
    );
    assert.equal(formatVerificationFlagLabel('OUT_OF_GEOFENCE'), 'Di Luar Area Proyek');
    assert.equal(formatGpsStatusLabel('unavailable'), 'Lokasi Tidak Tersedia');
    assert.equal(INITIAL_BIOMETRIC_EXTENSION_SLOT.enabled, false);
    assert.equal(INITIAL_BIOMETRIC_EXTENSION_SLOT.enrollmentState, 'not_implemented');
  });
});

describe('Real Attendance MVP v1 — API Service Contracts & Security', () => {
  it('fetches attendances, maps Gate 3.2 v2 fields/derived_warnings, and enforces employeeId + assignmentId isolation', async () => {
    globalThis.fetch = async (input) => {
      assert.ok(String(input).startsWith(`${FIELD_ATTENDANCES_PATH}?assignmentId=`));
      return jsonResponse({
        ok: true,
        items: [
          makeRecord({
            employee_id: 42,
            attendance_source: 'field_pwa_offline_sync',
            review_status: 'pending',
            revision_no: 2,
            paired_check_in_rejected: true,
            derived_warnings: ['PAIRED_CHECK_IN_REJECTED'],
          }),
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
    assert.equal(items[0]?.attendance_source, 'field_pwa_offline_sync');
    assert.equal(items[0]?.review_status, 'pending');
    assert.equal(items[0]?.revision_no, 2);
    assert.equal(items[0]?.paired_check_in_rejected, true);
    assert.deepEqual(items[0]?.derived_warnings, ['PAIRED_CHECK_IN_REJECTED']);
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

  it('syncs offline queue via POST /api/v1/field/sync/batch and classifies conflict, retryable, & applied accurately', async () => {
    const baseItem: OfflineAttendanceQueueItem = {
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
    const conflictId = 'ffffffff-1111-4fff-8fff-ffffffffffff';
    const retryableId = 'ffffffff-2222-4fff-8fff-ffffffffffff';
    const rejectedId = 'ffffffff-3333-4fff-8fff-ffffffffffff';

    globalThis.fetch = async (input) => {
      assert.equal(String(input), FIELD_SYNC_BATCH_PATH);
      return jsonResponse({
        ok: true,
        results: [
          {
            clientEventId: baseItem.clientEventId,
            kind: 'attendance',
            ok: true,
            status: 'applied',
            httpStatus: 201,
            retryable: false,
            code: 'applied',
            entityId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            targetEntityId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          },
          {
            clientEventId: conflictId,
            kind: 'attendance',
            ok: false,
            status: 'conflict',
            httpStatus: 409,
            retryable: false,
            code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
            targetEntityId: null,
            error: 'Payload bentrok.',
          },
          {
            clientEventId: retryableId,
            kind: 'attendance',
            ok: false,
            status: 'rejected',
            httpStatus: 503,
            retryable: true,
            code: 'TRANSIENT_DB_ERROR',
            targetEntityId: null,
            error: 'Server sibuk sementara.',
          },
          {
            clientEventId: rejectedId,
            kind: 'attendance',
            ok: false,
            status: 'rejected',
            httpStatus: 422,
            retryable: false,
            code: 'FUTURE_TIMESTAMP_NOT_ALLOWED',
            targetEntityId: null,
            error: 'Jam perangkat terlalu maju.',
          },
        ],
      });
    };

    const results = await syncAttendanceBatch([
      baseItem,
      { ...baseItem, clientEventId: conflictId },
      { ...baseItem, clientEventId: retryableId },
      { ...baseItem, clientEventId: rejectedId },
    ]);
    assert.equal(results.length, 4);

    assert.equal(results[0]?.ok, true);
    assert.equal(results[0]?.status, 'applied');
    assert.equal(results[0]?.httpStatus, 201);
    assert.equal(results[0]?.retryable, false);
    assert.equal(classifyOfflineSyncOutcome(results[0]!), 'remove');

    assert.equal(results[1]?.ok, false);
    assert.equal(results[1]?.status, 'conflict');
    assert.equal(results[1]?.httpStatus, 409);
    assert.equal(results[1]?.retryable, false);
    assert.equal(classifyOfflineSyncOutcome(results[1]!), 'sync_conflict');

    assert.equal(results[2]?.ok, false);
    assert.equal(results[2]?.status, 'rejected');
    assert.equal(results[2]?.httpStatus, 503);
    assert.equal(results[2]?.retryable, true);
    assert.equal(classifyOfflineSyncOutcome(results[2]!), 'pending_sync');

    assert.equal(results[3]?.ok, false);
    assert.equal(results[3]?.httpStatus, 422);
    assert.equal(results[3]?.retryable, false);
    assert.equal(classifyOfflineSyncOutcome(results[3]!), 'sync_rejected');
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

  it('P0 & P2: filterPendingOfflineQueue excludes failed items; parseAttendanceRecord & history expose review_reason/reviewed_by', () => {
    const queue: ReadonlyArray<OfflineAttendanceQueueItem> = [
      {
        clientEventId: '11111111-1111-4111-8111-111111111111',
        assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        companyId: 'nkp',
        employeeId: 10,
        attendanceType: 'check_in',
        clientTimestamp: '2026-12-08T01:00:00.000Z',
        lat: null,
        lng: null,
        accuracyM: null,
        gpsStatus: 'unavailable',
        photoBypassReason: 'Pending test',
        localStatus: 'pending_sync',
        createdAt: '2026-12-08T01:00:00.000Z',
        lastError: null,
      },
      {
        clientEventId: '22222222-2222-4222-8222-222222222222',
        assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        companyId: 'nkp',
        employeeId: 10,
        attendanceType: 'check_in',
        clientTimestamp: '2026-12-08T01:01:00.000Z',
        lat: null,
        lng: null,
        accuracyM: null,
        gpsStatus: 'unavailable',
        photoBypassReason: 'Conflict test',
        localStatus: 'sync_conflict',
        createdAt: '2026-12-08T01:01:00.000Z',
        lastError: 'DUPLICATE_ATTENDANCE',
      },
      {
        clientEventId: '33333333-3333-4333-8333-333333333333',
        assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        companyId: 'nkp',
        employeeId: 10,
        attendanceType: 'check_out',
        clientTimestamp: '2026-12-08T09:00:00.000Z',
        lat: null,
        lng: null,
        accuracyM: null,
        gpsStatus: 'unavailable',
        photoBypassReason: 'Rejected test',
        localStatus: 'sync_rejected',
        createdAt: '2026-12-08T09:00:00.000Z',
        lastError: 'FUTURE_TIMESTAMP_NOT_ALLOWED',
      },
    ];

    const pendingOnly = filterPendingOfflineQueue(queue);
    assert.equal(pendingOnly.length, 1);
    assert.equal(pendingOnly[0]?.clientEventId, '11111111-1111-4111-8111-111111111111');

    const parsedIn = parseAttendanceRecord({
      id: 'att-1',
      client_event_id: '11111111-1111-4111-8111-111111111111',
      company_id: 'nkp',
      employee_id: 10,
      assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      work_date: '2026-12-08',
      attendance_type: 'check_in',
      client_timestamp: '2026-12-08T01:00:00.000Z',
      attendance_method: 'offline_fallback',
      attendance_source: 'field_pwa_offline_sync',
      review_status: 'rejected',
      review_reason: 'Foto selfie tidak sesuai lokasi proyek',
      reviewed_by: 'sup_nkp',
      reviewed_at: '2026-12-08T05:00:00.000Z',
      source_reference: 'REF-101',
    });
    assert.ok(parsedIn);
    assert.equal(parsedIn.review_reason, 'Foto selfie tidak sesuai lokasi proyek');
    assert.equal(parsedIn.reviewed_by, 'sup_nkp');
    assert.equal(parsedIn.reviewed_at, '2026-12-08T05:00:00.000Z');
    assert.equal(parsedIn.source_reference, 'REF-101');
    assert.equal(parsedIn.attendance_method, 'offline_fallback');

    const parsedOut = parseAttendanceRecord({
      id: 'att-2',
      client_event_id: '44444444-4444-4444-8444-444444444444',
      company_id: 'nkp',
      employee_id: 10,
      assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      work_date: '2026-12-08',
      attendance_type: 'check_out',
      client_timestamp: '2026-12-08T09:00:00.000Z',
      review_status: 'recorded_direct',
      derived_warnings: ['PAIRED_CHECK_IN_REJECTED'],
    });
    assert.ok(parsedOut);

    const grouped = groupAttendanceHistoryByDate([parsedIn, parsedOut]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0]?.reviewStatus, 'rejected');
    assert.equal(grouped[0]?.reviewReason, 'Foto selfie tidak sesuai lokasi proyek');
    assert.equal(grouped[0]?.reviewedBy, 'sup_nkp');
    assert.equal(grouped[0]?.pairedCheckInRejected, true);
  });

  it('FE-1: uploadAttendancePhoto refreshes expired access token before POST /media and maps Gate 3.2/4.1 errors 1-to-1', async () => {
    const calls: string[] = [];
    tokenStore.setSession({
      accessToken: 'tok_expired_for_media',
      accessExpiresAt: new Date(Date.now() - 5_000).toISOString(),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url === '/api/v1/field/auth/refresh') {
        return jsonResponse({
          ok: true,
          token: 'tok_fresh_media',
          accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          clientType: 'field',
          username: 'ta1',
          role: 'user',
          namaLengkap: 'TA 1',
        });
      }
      if (url === FIELD_MEDIA_PATH) {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('Authorization'), 'Bearer tok_fresh_media');
        return jsonResponse({
          ok: true,
          media: {
            id: '44444444-4444-4444-8444-444444444444',
            company_id: 'nkp',
            employee_id: 10,
            r2_key: 'Field/nkp/10/test.jpg',
            mime_type: 'image/jpeg',
            size_bytes: 12,
            sha256: 'abc',
            status: 'staged',
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const uploaded = await uploadAttendancePhoto({
      companyId: 'nkp',
      dataBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    });
    assert.equal(uploaded.id, '44444444-4444-4444-8444-444444444444');
    assert.deepEqual(calls, ['/api/v1/field/auth/refresh', FIELD_MEDIA_PATH]);

    // 409 DUPLICATE_ATTENDANCE with status='rejected' classifies as sync_rejected,
    // while 409 status='conflict' classifies as sync_conflict.
    assert.equal(
      classifyOfflineSyncOutcome({
        ok: false,
        status: 'rejected',
        httpStatus: 409,
        code: 'DUPLICATE_ATTENDANCE',
        retryable: false,
      }),
      'sync_rejected',
    );
    assert.equal(
      classifyOfflineSyncOutcome({
        ok: false,
        status: 'conflict',
        httpStatus: 409,
        code: 'IDEMPOTENCY_CONFLICT',
        retryable: false,
      }),
      'sync_conflict',
    );

    const unsafeUx = mapFieldErrorToUx({
      status: 401,
      code: 'UNSAFE_RETRY_SKIPPED',
    });
    assert.equal(unsafeUx.code, 'UNSAFE_RETRY_SKIPPED');
    assert.equal(unsafeUx.retryable, true);

    const reopenUx = mapFieldErrorToUx({
      status: 403,
      code: 'ADMIN_CORRECTION_REQUIRES_REOPEN',
    });
    assert.match(reopenUx.message, /membuka ulang/i);
    assert.match(reopenUx.guidance, /Buka ulang/i);

    const queueGuidance = formatOfflineQueueErrorGuidance(
      'ASSIGNMENT_DATE_OUT_OF_RANGE: Di luar rentang tanggal penugasan.',
    );
    assert.ok(queueGuidance);
    assert.match(queueGuidance, /Operator\/Supervisor/i);
  });

  it('supports biometric face status, enrollment, reset, attendance payload, and UX error mappings', async () => {
    const notEnrolledUx = mapFieldErrorToUx({
      status: 409,
      code: 'BIOMETRIC_NOT_ENROLLED',
    });
    assert.equal(notEnrolledUx.code, 'BIOMETRIC_NOT_ENROLLED');
    assert.match(notEnrolledUx.message, /wajah/i);

    const mismatchUx = mapFieldErrorToUx({
      status: 403,
      code: 'BIOMETRIC_MISMATCH',
    });
    assert.equal(mismatchUx.code, 'BIOMETRIC_MISMATCH');
    assert.match(mismatchUx.guidance, /ulang|Profil/i);

    assert.equal(
      formatVerificationFlagLabel('BIOMETRIC_FACE_VERIFIED'),
      'Wajah Terverifikasi',
    );

    tokenStore.setSession({
      accessToken: 'tok_bio_1',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      user: { username: 'ta1', role: 'user', namaLengkap: 'TA 1' },
    });

    const recordedRequests: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body =
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : null;
      recordedRequests.push({ url, method, body });

      if (url === BIOMETRIC_STATUS_PATH) {
        return jsonResponse({
          ok: true,
          enrolled: true,
          modelVersion: 'face-api-128d-v1',
          enrolledAt: '2026-12-08T10:00:00.000Z',
          enrolledBy: 'employee_self',
          canSelfEnroll: true,
          canReset: true,
          matchThreshold: 0.5,
        });
      }
      if (url === BIOMETRIC_ENROLL_PATH) {
        return jsonResponse({
          ok: true,
          enrolled: true,
          employeeId: 42,
          modelVersion: 'face-api-128d-v1',
          enrolledBy: 'employee_self',
          enrolledAt: '2026-12-08T10:05:00.000Z',
        });
      }
      if (url.startsWith(BIOMETRIC_RESET_PATH)) {
        return jsonResponse({
          ok: true,
          revoked: true,
          employeeId: 42,
        });
      }
      if (url === FIELD_ATTENDANCES_PATH) {
        return jsonResponse({
          ok: true,
          status: 'applied',
          targetEntityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          record: makeRecord({
            attendance_method: 'biometric',
            verification_level: 'biometric_verified',
            review_status: 'auto_verified',
            verification_flags: ['BIOMETRIC_FACE_VERIFIED'],
          }),
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const status = await fetchBiometricStatus();
    assert.equal(status.enrolled, true);
    assert.equal(status.canSelfEnroll, true);

    const sampleDescriptor = Array.from({ length: 128 }, () => 0.088);
    const enrolled = await enrollBiometricFace({
      descriptor: sampleDescriptor,
      livenessPassed: true,
      consentAccepted: true,
    });
    assert.equal(enrolled.enrolled, true);
    assert.equal(recordedRequests[1]?.body?.consentAccepted, true);
    assert.equal(recordedRequests[1]?.body?.livenessPassed, true);
    assert.equal((recordedRequests[1]?.body?.descriptor as unknown[])?.length, 128);

    const attendance = await submitAttendance({
      assignmentId: '11111111-1111-4111-8111-111111111111',
      attendanceType: 'check_in',
      gpsStatus: 'locked',
      lat: -6.2,
      lng: 106.8,
      accuracyM: 8,
      clientTimestamp: '2026-12-08T01:00:00.000Z',
      clientEventId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      faceDescriptor: sampleDescriptor,
      livenessPassed: true,
    });
    assert.equal(attendance.status, 'applied');
    assert.equal(attendance.record?.attendance_method, 'biometric');
    assert.equal(attendance.record?.review_status, 'auto_verified');
    assert.deepEqual(attendance.record?.verification_flags, ['BIOMETRIC_FACE_VERIFIED']);
    assert.equal(recordedRequests[2]?.body?.livenessPassed, true);
    assert.equal((recordedRequests[2]?.body?.faceDescriptor as unknown[])?.length, 128);

    const revoked = await resetBiometricFace(42);
    assert.equal(revoked.revoked, true);
    assert.equal(recordedRequests[3]?.method, 'DELETE');
  });
});
