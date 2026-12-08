import { ApiClientError, apiRequest, ensureFreshAccessToken } from '../api/httpClient.ts';
import type {
  AttendanceRecord,
  AttendanceType,
  GpsStatus,
  OfflineAttendanceQueueItem,
  SubmitAttendanceInput,
  SubmitAttendanceResult,
  SyncBatchEventResult,
  UploadedFieldMedia,
} from '../types/attendance.ts';

export const FIELD_ATTENDANCES_PATH = '/api/v1/field/attendances';
export const FIELD_MEDIA_PATH = '/api/v1/field/media';
export const FIELD_SYNC_BATCH_PATH = '/api/v1/field/sync/batch';
export const MAX_FIELD_MEDIA_BYTES = 1_048_576; // 1 MB — matches server FIELD_MAX_MEDIA_BYTES

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseGpsStatus(value: unknown): GpsStatus {
  if (value === 'ok' || value === 'denied' || value === 'unavailable' || value === 'low_accuracy') {
    return value;
  }
  return 'unavailable';
}

function parseAttendanceType(value: unknown): AttendanceType | null {
  if (value === 'check_in' || value === 'check_out') return value;
  return null;
}

export function parseAttendanceRecord(raw: unknown): AttendanceRecord | null {
  if (!isRecord(raw)) return null;
  const id = asNonEmptyString(raw['id']);
  const clientEventId = asNonEmptyString(raw['client_event_id']);
  const companyId = asNonEmptyString(raw['company_id']);
  const employeeId = asPositiveInt(raw['employee_id']);
  const assignmentId = asNonEmptyString(raw['assignment_id']);
  const workDate = asNonEmptyString(raw['work_date']);
  const attendanceType = parseAttendanceType(raw['attendance_type']);
  const clientTimestamp = asNonEmptyString(raw['client_timestamp']);
  const serverReceivedAt = asNonEmptyString(raw['server_received_at']) ?? clientTimestamp;

  if (
    !id ||
    !clientEventId ||
    !companyId ||
    employeeId === null ||
    !assignmentId ||
    !workDate ||
    !attendanceType ||
    !clientTimestamp ||
    !serverReceivedAt
  ) {
    return null;
  }

  const rawFlags = Array.isArray(raw['verification_flags']) ? raw['verification_flags'] : [];
  const verificationFlags = rawFlags.filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
  const rawWarnings = Array.isArray(raw['derived_warnings']) ? raw['derived_warnings'] : [];
  const derivedWarnings = rawWarnings.filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
  const pairedCheckInRejected = raw['paired_check_in_rejected'] === true;

  return {
    id,
    client_event_id: clientEventId,
    company_id: companyId.toLowerCase(),
    employee_id: employeeId,
    assignment_id: assignmentId,
    work_date: workDate,
    attendance_type: attendanceType,
    paired_check_in_id: asOptionalString(raw['paired_check_in_id']),
    client_timestamp: clientTimestamp,
    server_received_at: serverReceivedAt,
    timezone: asNonEmptyString(raw['timezone']) ?? 'Asia/Jakarta',
    lat: asNullableNumber(raw['lat']),
    lng: asNullableNumber(raw['lng']),
    accuracy_m: asNullableNumber(raw['accuracy_m']),
    gps_status: parseGpsStatus(raw['gps_status']),
    distance_from_site_m: asNullableNumber(raw['distance_from_site_m']),
    media_id: asOptionalString(raw['media_id']),
    photo_r2_key: asOptionalString(raw['photo_r2_key']),
    photo_bypass_reason:
      typeof raw['photo_bypass_reason'] === 'string' ? raw['photo_bypass_reason'] : '',
    verification_flags: verificationFlags,
    attendance_method: asOptionalString(raw['attendance_method']),
    attendance_source: asOptionalString(raw['attendance_source']),
    review_status: asOptionalString(raw['review_status']),
    revision_no: asPositiveInt(raw['revision_no']),
    review_reason: asOptionalString(raw['review_reason']),
    reviewed_by: asOptionalString(raw['reviewed_by']),
    reviewed_at: asOptionalString(raw['reviewed_at']),
    source_reference: asOptionalString(raw['source_reference']),
    paired_check_in_rejected: pairedCheckInRejected,
    derived_warnings: derivedWarnings,
    project_code: asOptionalString(raw['project_code']),
    project_name: asOptionalString(raw['project_name']),
    recorded_by: asOptionalString(raw['recorded_by']),
    employee_name: asOptionalString(raw['employee_name']),
    employee_position: asOptionalString(raw['employee_position']),
    project_id: asPositiveInt(raw['project_id']),
  };
}

/**
 * Fetches attendance history for the authenticated employee's active assignment.
 * Applies client-side defense-in-depth filtering by employeeId and assignmentId.
 */
export async function fetchAttendances(options: {
  readonly assignmentId: string;
  readonly employeeId: number;
  readonly from?: string;
  readonly to?: string;
}): Promise<ReadonlyArray<AttendanceRecord>> {
  const params = new URLSearchParams();
  params.set('assignmentId', options.assignmentId);
  if (options.from) params.set('from', options.from);
  if (options.to) params.set('to', options.to);

  const raw = await apiRequest<unknown>(`${FIELD_ATTENDANCES_PATH}?${params.toString()}`, {
    method: 'GET',
  });

  if (!isRecord(raw) || raw['ok'] !== true || !Array.isArray(raw['items'])) {
    throw new ApiClientError(
      'Respons /api/v1/field/attendances tidak valid.',
      502,
      'INVALID_ATTENDANCE_RESPONSE',
    );
  }

  return raw['items']
    .map(parseAttendanceRecord)
    .filter(
      (item): item is AttendanceRecord =>
        item !== null &&
        item.employee_id === options.employeeId &&
        item.assignment_id === options.assignmentId,
    );
}

/**
 * Uploads a JPEG/WebP selfie (<= 1 MB) to POST /api/v1/field/media.
 * Returns staged media metadata with `id` to attach to POST /api/v1/field/attendances.
 */
export async function uploadAttendancePhoto(input: {
  readonly companyId: string;
  readonly dataBase64: string;
}): Promise<UploadedFieldMedia> {
  const cleanCompany = input.companyId.trim().toLowerCase();
  const stripped = input.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!stripped) {
    throw new ApiClientError('Data foto kosong.', 400, 'VALIDATION_ERROR');
  }

  const approxBytes = Math.floor((stripped.length * 3) / 4);
  if (approxBytes > MAX_FIELD_MEDIA_BYTES) {
    throw new ApiClientError(
      'Ukuran foto melebihi batas maksimal 1 MB.',
      413,
      'PAYLOAD_TOO_LARGE',
    );
  }

  // Ensure access token is fresh before non-idempotent media upload so expired tokens
  // refresh cleanly via cross-tab lock without risking duplicate R2 objects.
  await ensureFreshAccessToken();

  const raw = await apiRequest<unknown>(FIELD_MEDIA_PATH, {
    method: 'POST',
    body: {
      companyId: cleanCompany,
      dataBase64: stripped,
    },
  });

  if (!isRecord(raw) || raw['ok'] !== true || !isRecord(raw['media'])) {
    throw new ApiClientError(
      'Respons upload media tidak valid.',
      502,
      'INVALID_MEDIA_RESPONSE',
    );
  }

  const media = raw['media'];
  const id = asNonEmptyString(media['id']);
  const r2Key = asNonEmptyString(media['r2_key']);
  const mimeType = media['mime_type'];
  const sizeBytes = asPositiveInt(media['size_bytes']);
  const employeeId = asPositiveInt(media['employee_id']);

  if (
    !id ||
    !r2Key ||
    (mimeType !== 'image/jpeg' && mimeType !== 'image/webp') ||
    sizeBytes === null ||
    employeeId === null
  ) {
    throw new ApiClientError(
      'Metadata media dari server tidak lengkap.',
      502,
      'INVALID_MEDIA_RESPONSE',
    );
  }

  return {
    id,
    company_id: asNonEmptyString(media['company_id']) ?? cleanCompany,
    employee_id: employeeId,
    r2_key: r2Key,
    mime_type: mimeType,
    size_bytes: sizeBytes,
    sha256: asNonEmptyString(media['sha256']) ?? '',
    status:
      media['status'] === 'attached' || media['status'] === 'deleted'
        ? media['status']
        : 'staged',
  };
}

/**
 * Submits Check-In or Check-Out to POST /api/v1/field/attendances with UUID idempotency.
 */
export async function submitAttendance(
  input: SubmitAttendanceInput,
): Promise<SubmitAttendanceResult> {
  const body: Record<string, unknown> = {
    clientEventId: input.clientEventId,
    assignmentId: input.assignmentId,
    attendanceType: input.attendanceType,
    clientTimestamp: input.clientTimestamp,
    lat: input.lat,
    lng: input.lng,
    accuracyM: input.accuracyM,
    gpsStatus: input.gpsStatus,
  };

  if (input.mediaId) {
    body['mediaId'] = input.mediaId;
  }
  if (input.photoBypassReason && input.photoBypassReason.trim()) {
    body['photoBypassReason'] = input.photoBypassReason.trim();
  }
  if (input.faceDescriptor && input.faceDescriptor.length === 128) {
    body['faceDescriptor'] = Array.from(input.faceDescriptor);
    body['livenessPassed'] = input.livenessPassed === true;
  }

  const raw = await apiRequest<unknown>(FIELD_ATTENDANCES_PATH, {
    method: 'POST',
    body,
    headers: {
      'Idempotency-Key': input.clientEventId,
    },
    idempotent: true,
  });

  if (!isRecord(raw) || raw['ok'] !== true) {
    throw new ApiClientError(
      'Respons absensi dari server tidak valid.',
      502,
      'INVALID_ATTENDANCE_RESPONSE',
    );
  }

  const targetEntityId = asNonEmptyString(raw['targetEntityId']);
  if (!targetEntityId) {
    throw new ApiClientError(
      'Server tidak mengembalikan targetEntityId absensi.',
      502,
      'INVALID_ATTENDANCE_RESPONSE',
    );
  }

  return {
    ok: true,
    status: raw['status'] === 'duplicate' ? 'duplicate' : 'applied',
    targetEntityId,
    record: parseAttendanceRecord(raw['record']),
  };
}

/**
 * Synchronizes queued offline attendance items via POST /api/v1/field/sync/batch.
 * Uses each item's original `clientEventId` for idempotent deduplication.
 */
export async function syncAttendanceBatch(
  items: ReadonlyArray<OfflineAttendanceQueueItem>,
): Promise<ReadonlyArray<SyncBatchEventResult>> {
  if (items.length === 0) return [];

  const events = items.slice(0, 50).map((item) => ({
    kind: 'attendance',
    clientEventId: item.clientEventId,
    payload: {
      clientEventId: item.clientEventId,
      assignmentId: item.assignmentId,
      attendanceType: item.attendanceType,
      clientTimestamp: item.clientTimestamp,
      lat: item.lat,
      lng: item.lng,
      accuracyM: item.accuracyM,
      gpsStatus: item.gpsStatus,
      photoBypassReason: item.photoBypassReason,
    },
  }));

  const raw = await apiRequest<unknown>(FIELD_SYNC_BATCH_PATH, {
    method: 'POST',
    body: { events },
    idempotent: true,
  });

  if (!isRecord(raw) || raw['ok'] !== true || !Array.isArray(raw['results'])) {
    throw new ApiClientError(
      'Respons /api/v1/field/sync/batch tidak valid.',
      502,
      'INVALID_SYNC_RESPONSE',
    );
  }

  return raw['results']
    .filter(isRecord)
    .map((entry) => {
      const errorMsg = asOptionalString(entry['error']);
      const ok = entry['ok'] === true;
      const code = asNonEmptyString(entry['code']) ?? 'UNKNOWN';
      const httpStatus =
        typeof entry['httpStatus'] === 'number'
          ? entry['httpStatus']
          : typeof entry['status'] === 'number'
            ? entry['status']
            : ok
              ? 200
              : 500;
      const rawStatus = typeof entry['status'] === 'string' ? entry['status'].trim().toLowerCase() : '';
      const status =
        rawStatus === 'applied' ||
        rawStatus === 'duplicate' ||
        rawStatus === 'conflict' ||
        rawStatus === 'rejected'
          ? rawStatus
          : ok
            ? code === 'duplicate'
              ? 'duplicate'
              : 'applied'
            : httpStatus === 409
              ? 'conflict'
              : 'rejected';
      const retryable = entry['retryable'] === true;
      const targetEntityId =
        asOptionalString(entry['targetEntityId']) ?? asOptionalString(entry['entityId']);

      return {
        clientEventId: asNonEmptyString(entry['clientEventId']) ?? '',
        kind: asNonEmptyString(entry['kind']) ?? 'attendance',
        ok,
        status,
        httpStatus,
        retryable,
        code,
        targetEntityId,
        ...(errorMsg ? { error: errorMsg } : {}),
      };
    });
}
