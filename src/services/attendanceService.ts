import { ApiClientError, apiRequest, ensureFreshAccessToken } from '../api/httpClient.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import type { PendingAttendanceRetrySnapshot } from '../domain/attendanceState.ts';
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
    has_active_reopen_cycle: raw['has_active_reopen_cycle'] === true,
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
const ALLOWED_MEDIA_MIME_TYPES = new Set<'image/jpeg' | 'image/webp'>([
  'image/jpeg',
  'image/webp',
]);

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64HeaderBytes(base64Payload: string): Uint8Array {
  const cleanB64 = base64Payload.replace(/\s+/g, '');
  if (!cleanB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64) || cleanB64.length % 4 !== 0) {
    throw new ApiClientError(
      'Data foto tidak valid. Ambil ulang foto selfie Anda.',
      400,
      'INVALID_MEDIA_TYPE',
    );
  }
  // Decode only the first 24 chars (up to 18 bytes) to inspect magic bytes without allocating large buffers.
  const prefixSlice = cleanB64.slice(0, 24);
  const out: number[] = [];
  for (let i = 0; i < prefixSlice.length; i += 4) {
    const c1 = prefixSlice[i] ?? '';
    const c2 = prefixSlice[i + 1] ?? '';
    const c3 = prefixSlice[i + 2] ?? '';
    const c4 = prefixSlice[i + 3] ?? '';
    const n1 = BASE64_ALPHABET.indexOf(c1);
    const n2 = BASE64_ALPHABET.indexOf(c2);
    const n3 = c3 === '=' ? 0 : BASE64_ALPHABET.indexOf(c3);
    const n4 = c4 === '=' ? 0 : BASE64_ALPHABET.indexOf(c4);
    if (n1 < 0 || n2 < 0 || (c3 !== '=' && n3 < 0) || (c4 !== '=' && n4 < 0)) {
      throw new ApiClientError(
        'Data foto tidak valid. Ambil ulang foto selfie Anda.',
        400,
        'INVALID_MEDIA_TYPE',
      );
    }
    const triple = (n1 << 18) | (n2 << 12) | (n3 << 6) | n4;
    out.push((triple >> 16) & 0xff);
    if (c3 !== '=') out.push((triple >> 8) & 0xff);
    if (c4 !== '=') out.push(triple & 0xff);
  }
  return new Uint8Array(out);
}

function sniffImageMimeFromMagicBytes(bytes: Uint8Array): 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateAndNormalizeMediaBase64(dataUrlOrBase64: string): {
  readonly contentType: 'image/jpeg' | 'image/webp';
  readonly dataBase64: string;
} {
  const trimmed = dataUrlOrBase64.trim();
  const dataUrlMatch = /^data:([^;,]+)(?:;charset=[^;,]+)?;base64,(.+)$/is.exec(trimmed);
  let declaredMime: string | null = null;
  let stripped = trimmed;

  if (trimmed.toLowerCase().startsWith('data:')) {
    const rawMime = dataUrlMatch?.[1];
    const rawPayload = dataUrlMatch?.[2];
    if (!rawMime || !rawPayload) {
      throw new ApiClientError(
        'Format data foto tidak valid. Gunakan kamera JPEG atau WebP.',
        400,
        'INVALID_MEDIA_TYPE',
      );
    }
    declaredMime = rawMime.trim().toLowerCase();
    stripped = rawPayload.trim();
    if (!ALLOWED_MEDIA_MIME_TYPES.has(declaredMime as 'image/jpeg' | 'image/webp')) {
      throw new ApiClientError(
        'Format foto tidak didukung. Gunakan format JPEG atau WebP.',
        400,
        'INVALID_MEDIA_TYPE',
      );
    }
  }

  const headerBytes = decodeBase64HeaderBytes(stripped);
  const detectedMime = sniffImageMimeFromMagicBytes(headerBytes);
  if (!detectedMime) {
    throw new ApiClientError(
      'Berkas foto tidak dikenali sebagai JPEG atau WebP yang sah.',
      400,
      'INVALID_MEDIA_TYPE',
    );
  }
  if (declaredMime && declaredMime !== detectedMime) {
    throw new ApiClientError(
      'Jenis foto tidak sesuai dengan isi berkas yang diunggah.',
      400,
      'INVALID_MEDIA_TYPE',
    );
  }

  return {
    contentType: detectedMime,
    dataBase64: stripped.replace(/\s+/g, ''),
  };
}

export async function uploadAttendancePhoto(input: {
  readonly companyId: string;
  readonly dataBase64: string;
}): Promise<UploadedFieldMedia> {
  const cleanCompany = input.companyId.trim().toLowerCase();
  const rawTrimmed = input.dataBase64.trim();
  const rawStripped = rawTrimmed.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!cleanCompany || !rawStripped) {
    throw new ApiClientError('Data foto kosong.', 400, 'VALIDATION_ERROR');
  }

  const approxBytes = Math.floor((rawStripped.length * 3) / 4);
  if (approxBytes > MAX_FIELD_MEDIA_BYTES) {
    throw new ApiClientError(
      'Ukuran foto melebihi batas maksimal 1 MB.',
      413,
      'PAYLOAD_TOO_LARGE',
    );
  }

  const validated = validateAndNormalizeMediaBase64(rawTrimmed);
  const stripped = validated.dataBase64;

  // Ensure access token is fresh before non-idempotent media upload so expired tokens
  // refresh cleanly via cross-tab lock without risking duplicate R2 objects.
  await ensureFreshAccessToken();

  const raw = await apiRequest<unknown>(FIELD_MEDIA_PATH, {
    method: 'POST',
    companyId: cleanCompany,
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
const SYNC_BATCH_CHUNK_SIZE = 50;

export async function syncAttendanceBatch(
  items: ReadonlyArray<OfflineAttendanceQueueItem>,
): Promise<ReadonlyArray<SyncBatchEventResult>> {
  if (items.length === 0) return [];

  const allResults: SyncBatchEventResult[] = [];
  for (let offset = 0; offset < items.length; offset += SYNC_BATCH_CHUNK_SIZE) {
    const chunk = items.slice(offset, offset + SYNC_BATCH_CHUNK_SIZE);
    const events = chunk.map((item) => ({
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

    const parsedChunk = raw['results']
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
        const status: SyncBatchEventResult['status'] =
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
    allResults.push(...parsedChunk);
  }
  return allResults;
}

export interface IdempotentAttendanceSubmitParams {
  readonly existingRetry: PendingAttendanceRetrySnapshot | null;
  readonly assignmentId: string;
  readonly companyId: string;
  readonly attendanceType: AttendanceType;
  readonly gps: {
    readonly lat: number | null;
    readonly lng: number | null;
    readonly accuracyM: number | null;
    readonly status: GpsStatus;
  };
  readonly proofMode: 'biometric' | 'photo' | 'bypass';
  readonly capturedPhotoDataUrl: string | null;
  readonly verifiedDescriptor: ReadonlyArray<number> | null;
  readonly bypassReason: string;
  readonly generateEventId?: () => string;
  readonly nowIso?: () => string;
  readonly uploadPhoto?: typeof uploadAttendancePhoto;
  readonly submit?: typeof submitAttendance;
}

export type IdempotentAttendanceSubmitOutcome =
  | { readonly ok: true; readonly result: SubmitAttendanceResult }
  | {
      readonly ok: false;
      readonly retrySnapshot: PendingAttendanceRetrySnapshot | null;
      readonly error: unknown;
    };

/**
 * Executes online attendance submission while freezing `{ clientEventId, clientTimestamp, mediaId }`
 * before `POST /api/v1/field/attendances` so transient network retries reuse the exact same
 * idempotency payload and staged media ID without triggering 409 or orphan R2 uploads.
 */
export async function executeIdempotentAttendanceSubmit(
  params: IdempotentAttendanceSubmitParams,
): Promise<IdempotentAttendanceSubmitOutcome> {
  const uploadPhotoFn = params.uploadPhoto ?? uploadAttendancePhoto;
  const submitFn = params.submit ?? submitAttendance;
  const genId = params.generateEventId ?? generateSecureUuidV4;
  const getNowIso = params.nowIso ?? (() => new Date().toISOString());

  let snapshot: PendingAttendanceRetrySnapshot;
  if (params.existingRetry) {
    let mediaId = params.existingRetry.mediaId;
    if (
      mediaId === null &&
      (params.proofMode === 'photo' || params.proofMode === 'biometric') &&
      params.capturedPhotoDataUrl &&
      !params.existingRetry.photoBypassReason
    ) {
      try {
        const uploaded = await uploadPhotoFn({
          companyId: params.companyId,
          dataBase64: params.capturedPhotoDataUrl,
        });
        mediaId = uploaded.id;
      } catch (err) {
        return { ok: false, retrySnapshot: params.existingRetry, error: err };
      }
    }
    snapshot = { ...params.existingRetry, mediaId };
  } else {
    const clientEventId = genId();
    const clientTimestamp = getNowIso();
    let mediaId: string | null = null;
    if (
      (params.proofMode === 'photo' || params.proofMode === 'biometric') &&
      params.capturedPhotoDataUrl
    ) {
      try {
        const uploaded = await uploadPhotoFn({
          companyId: params.companyId,
          dataBase64: params.capturedPhotoDataUrl,
        });
        mediaId = uploaded.id;
      } catch (err) {
        return { ok: false, retrySnapshot: null, error: err };
      }
    }

    const trimmedReason = params.bypassReason.trim();
    snapshot = {
      clientEventId,
      assignmentId: params.assignmentId,
      attendanceType: params.attendanceType,
      clientTimestamp,
      lat: params.gps.lat,
      lng: params.gps.lng,
      accuracyM: params.gps.accuracyM,
      gpsStatus: params.gps.status,
      mediaId,
      ...(mediaId ? {} : { photoBypassReason: trimmedReason }),
      ...(params.proofMode === 'biometric' && params.verifiedDescriptor
        ? { faceDescriptor: params.verifiedDescriptor, livenessPassed: true }
        : {}),
    };
  }

  try {
    const result = await submitFn(snapshot);
    return { ok: true, result };
  } catch (err) {
    // MED-FLD-03: pertahankan retrySnapshot pada gangguan jaringan, 502/503/504, dan UNSAFE_RETRY_SKIPPED
    const shouldPreserveRetry =
      err instanceof ApiClientError &&
      (err.isNetworkError ||
        err.status === 502 ||
        err.status === 503 ||
        err.status === 504 ||
        err.code === 'UNSAFE_RETRY_SKIPPED' ||
        err.code === 'SERVICE_UNAVAILABLE');
    return {
      ok: false,
      retrySnapshot: shouldPreserveRetry ? snapshot : null,
      error: err,
    };
  }
}
