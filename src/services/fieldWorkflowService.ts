import { ApiClientError, apiRequest, ensureFreshAccessToken } from '../api/httpClient.ts';
import {
  FIELD_ATTENDANCES_PATH,
  parseAttendanceRecord,
} from './attendanceService.ts';
import type {
  AttendanceRecord,
  DataCorrectionInput,
  FieldSummaryBucket,
  FieldSummarySnapshot,
  OperatorResubmitInput,
  ReopenAttendanceInput,
  SubmitAttendanceResult,
  SubmitAttendanceReviewInput,
  SubmitTraditionalAttendanceInput,
  WorkflowMutationResult,
} from '../types/attendance.ts';
import type { FieldAssignment, FieldUserIdentity } from '../types/field.ts';

export const FIELD_ATTENDANCES_TRADITIONAL_PATH = '/api/v1/field/attendances/traditional';
export const FIELD_ATTENDANCES_REVIEW_PATH = '/api/v1/field/attendances/review';
export const FIELD_ATTENDANCES_CORRECT_PATH = '/api/v1/field/attendances/correct';
export const FIELD_ATTENDANCES_REOPEN_PATH = '/api/v1/field/attendances/reopen';
export const FIELD_SUMMARY_PATH = '/api/v1/field/summary';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Excludes inactive assignments and the caller's own employee assignments to enforce
 * backend `SELF_APPROVAL_FORBIDDEN` guard before submitting `/traditional`.
 */
export function filterTeamAssignmentsForEntry(
  assignments: ReadonlyArray<FieldAssignment>,
  callerEmployeeId: number | null,
): ReadonlyArray<FieldAssignment> {
  return assignments.filter(
    (a) =>
      a.status === 'active' &&
      (callerEmployeeId === null || a.employee_id !== callerEmployeeId),
  );
}

/**
 * Checks whether an attendance record is eligible for `operator_resubmit`
 * (`attendance_source === 'operator_proposal'`, `review_status === 'rejected'`,
 * and case-insensitive `recorded_by` matching caller username).
 */
export function isOwnRejectedOperatorProposal(
  record: AttendanceRecord,
  callerUsername: string,
): boolean {
  const cleanCaller = callerUsername.trim().toLowerCase();
  const cleanRecordedBy = (record.recorded_by ?? '').trim().toLowerCase();
  return (
    Boolean(cleanCaller) &&
    cleanRecordedBy === cleanCaller &&
    record.attendance_source === 'operator_proposal' &&
    record.review_status === 'rejected'
  );
}

/**
 * Deterministic role precedence indicator matching `evaluateTraditionalRecordAuth`
 * (`supervisor_entry > admin_reconciliation > operator_proposal`).
 */
export function resolveEffectiveTraditionalRoleLabel(
  identity: Pick<FieldUserIdentity, 'isSupervisor' | 'isOfficeAdmin' | 'isFieldOperator'>,
): { readonly sourceLabel: string; readonly outcomeLabel: string } {
  if (identity.isSupervisor) {
    return {
      sourceLabel: 'Dicatat Supervisor',
      outcomeLabel: 'Langsung tercatat resmi',
    };
  }
  if (identity.isOfficeAdmin) {
    return {
      sourceLabel: 'Dicatat Admin',
      outcomeLabel: 'Langsung tercatat resmi',
    };
  }
  return {
    sourceLabel: 'Usulan Operator',
    outcomeLabel: 'Menunggu persetujuan Supervisor',
  };
}

/**
 * Builds an allowlisted payload for `POST /api/v1/field/attendances/traditional`
 * with ZERO server-authoritative classification or tenant-spoofing fields.
 */
export function buildTraditionalAttendancePayload(
  input: SubmitTraditionalAttendanceInput,
): Readonly<Record<string, unknown>> {
  const cleanSourceRef = input.sourceReference.trim();
  if (!cleanSourceRef) {
    throw new ApiClientError(
      'Referensi sumber pencatatan wajib diisi (mis. nomor buku hadir / sheet).',
      400,
      'VALIDATION_ERROR',
    );
  }
  const cleanClientEventId = input.clientEventId.trim();
  const cleanAssignmentId = input.assignmentId.trim();
  const cleanTs = input.clientTimestamp.trim();
  if (!cleanClientEventId || !cleanAssignmentId || !cleanTs) {
    throw new ApiClientError(
      'Data pegawai, penugasan proyek, dan waktu kehadiran wajib diisi.',
      400,
      'VALIDATION_ERROR',
    );
  }
  if (!Number.isInteger(input.targetEmployeeId) || input.targetEmployeeId <= 0) {
    throw new ApiClientError(
      'Pegawai target penugasan tidak valid.',
      400,
      'VALIDATION_ERROR',
    );
  }

  const body: Record<string, unknown> = {
    clientEventId: cleanClientEventId,
    assignmentId: cleanAssignmentId,
    targetEmployeeId: input.targetEmployeeId,
    attendanceType: input.attendanceType,
    clientTimestamp: cleanTs,
    sourceReference: cleanSourceRef,
  };

  if (input.pairedCheckInId && input.pairedCheckInId.trim()) {
    body['pairedCheckInId'] = input.pairedCheckInId.trim();
  }

  return body;
}

function buildCorrectionOrResubmitPayload(
  mode: 'operator_resubmit' | 'data_correction',
  input: OperatorResubmitInput | DataCorrectionInput,
): Readonly<Record<string, unknown>> {
  const attendanceId = input.attendanceId.trim();
  const reason = input.reason.trim();
  const nextTs = input.clientTimestamp?.trim() ?? '';
  const nextRef = input.sourceReference?.trim() ?? '';

  if (!attendanceId) {
    throw new ApiClientError('Pilih catatan kehadiran terlebih dahulu.', 400, 'VALIDATION_ERROR');
  }
  if (!Number.isInteger(input.expectedRevisionNo) || input.expectedRevisionNo < 1) {
    throw new ApiClientError(
      'Versi data tidak valid. Muat ulang halaman lalu coba lagi.',
      400,
      'VALIDATION_ERROR',
    );
  }
  if (!reason) {
    throw new ApiClientError(
      mode === 'operator_resubmit'
        ? 'Alasan perbaikan wajib diisi sebelum mengirim ulang.'
        : 'Alasan perbaikan wajib diisi.',
      400,
      'VALIDATION_ERROR',
    );
  }
  if (!nextTs && !nextRef) {
    throw new ApiClientError(
      'Ubah waktu absensi atau referensi sumber sebelum menyimpan.',
      400,
      'NO_EFFECTIVE_CHANGE',
    );
  }

  const body: Record<string, unknown> = {
    attendanceId,
    mode,
    expectedRevisionNo: input.expectedRevisionNo,
    reason,
  };

  if (nextTs) {
    body['clientTimestamp'] = nextTs;
  }
  if (nextRef) {
    body['sourceReference'] = nextRef;
  }

  return body;
}

/**
 * Builds an allowlisted payload for `POST /api/v1/field/attendances/correct`
 * with `mode: 'operator_resubmit'` (`expectedRevisionNo`, `reason`, and at least one
 * of `clientTimestamp` / `sourceReference` per `OOD-3.2-2` Option A).
 */
export function buildOperatorResubmitPayload(
  input: OperatorResubmitInput,
): Readonly<Record<string, unknown>> {
  return buildCorrectionOrResubmitPayload('operator_resubmit', input);
}

/**
 * Builds an allowlisted payload for `POST /api/v1/field/attendances/correct`
 * with `mode: 'data_correction'` (`expectedRevisionNo`, `reason`, `clientTimestamp?`,
 * `sourceReference?`).
 */
export function buildDataCorrectionPayload(
  input: DataCorrectionInput,
): Readonly<Record<string, unknown>> {
  return buildCorrectionOrResubmitPayload('data_correction', input);
}

/**
 * Builds a strict single-item allowlisted payload for `POST /api/v1/field/attendances/review`.
 * Rejects empty `reason` on `rejected` and emits zero batch or authoritative fields.
 */
export function buildReviewAttendancePayload(
  input: SubmitAttendanceReviewInput,
): Readonly<Record<string, unknown>> {
  const attendanceId = input.attendanceId.trim();
  if (!attendanceId) {
    throw new ApiClientError('Pilih catatan kehadiran yang akan diproses.', 400, 'VALIDATION_ERROR');
  }
  if (input.decision !== 'approved' && input.decision !== 'rejected') {
    throw new ApiClientError(
      'Pilih Setujui atau Tolak untuk memproses kehadiran.',
      400,
      'VALIDATION_ERROR',
    );
  }
  const cleanReason = input.reason?.trim() ?? '';
  if (input.decision === 'rejected' && !cleanReason) {
    throw new ApiClientError(
      'Alasan penolakan wajib diisi saat menolak kehadiran.',
      400,
      'VALIDATION_ERROR',
    );
  }

  return cleanReason
    ? { attendanceId, decision: input.decision, reason: cleanReason }
    : { attendanceId, decision: input.decision };
}

/**
 * Extended Dual Self-Approval Guard for UI locking: returns `true` when the caller
 * owns the attendance (`employee_id`) or recorded/submitted it (`recorded_by`, case-insensitive).
 */
export function isSelfApprovalBlockedForReview(
  record: Pick<AttendanceRecord, 'employee_id' | 'recorded_by'>,
  identity: Pick<FieldUserIdentity, 'employeeId' | 'username'>,
): boolean {
  if (identity.employeeId !== null && record.employee_id === identity.employeeId) {
    return true;
  }
  const cleanUser = identity.username.trim().toLowerCase();
  const cleanRecordedBy = (record.recorded_by ?? '').trim().toLowerCase();
  return Boolean(cleanUser && cleanRecordedBy && cleanUser === cleanRecordedBy);
}

/**
 * Filters `pending` attendance items eligible for Supervisor single-item review
 * (`field_pwa_offline_sync` & `operator_proposal` per `OOD-3.2-1` Option A).
 */
export function filterSupervisorReviewQueue(
  records: ReadonlyArray<AttendanceRecord>,
): ReadonlyArray<AttendanceRecord> {
  return records.filter(
    (rec) =>
      rec.review_status === 'pending' &&
      (rec.attendance_source === 'field_pwa_offline_sync' ||
        rec.attendance_source === 'operator_proposal'),
  );
}

/**
 * Filters `pending` attendance records belonging to an active `review_reopen` cycle
 * where Admin/HR is allowed to perform `data_correction` (`OOD-FE-2 = Option A`).
 */
export function filterAdminReopenedCorrectionRecords(
  records: ReadonlyArray<AttendanceRecord>,
): ReadonlyArray<AttendanceRecord> {
  return records.filter(
    (rec) => rec.review_status === 'pending' && rec.has_active_reopen_cycle === true,
  );
}

/**
 * Filters authoritative attendance records (`recorded_by_authority`) eligible for
 * Supervisor `data_correction` within `OOD-3.2-2` Option A bounds.
 */
export function filterAuthorityCorrectionRecords(
  records: ReadonlyArray<AttendanceRecord>,
): ReadonlyArray<AttendanceRecord> {
  return records.filter((rec) => rec.review_status === 'recorded_by_authority');
}

/**
 * Fetches scoped attendance records across authorized projects (`GET /api/v1/field/attendances`)
 * without stripping other employees' rows so Operators/Supervisors/Admins can manage team records.
 */
export async function fetchScopedAttendances(options?: {
  readonly companyId?: string;
  readonly projectId?: number;
  readonly reviewStatus?: string;
  readonly attendanceSource?: string;
  readonly from?: string;
  readonly to?: string;
}): Promise<ReadonlyArray<AttendanceRecord>> {
  const params = new URLSearchParams();
  if (options?.companyId?.trim()) params.set('companyId', options.companyId.trim().toLowerCase());
  if (options?.projectId !== undefined && options.projectId > 0) {
    params.set('projectId', String(options.projectId));
  }
  if (options?.reviewStatus) params.set('reviewStatus', options.reviewStatus);
  if (options?.attendanceSource) params.set('attendanceSource', options.attendanceSource);
  if (options?.from) params.set('from', options.from);
  if (options?.to) params.set('to', options.to);

  const query = params.toString();
  const path = query ? `${FIELD_ATTENDANCES_PATH}?${query}` : FIELD_ATTENDANCES_PATH;

  const raw = await apiRequest<unknown>(path, {
    method: 'GET',
    ...(options?.companyId ? { companyId: options.companyId } : {}),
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
    .filter((item): item is AttendanceRecord => item !== null);
}

/**
 * Submits a team traditional attendance entry (`operator_proposal` / `supervisor_entry` / `admin_reconciliation`).
 */
export async function submitTraditionalAttendance(
  input: SubmitTraditionalAttendanceInput,
): Promise<SubmitAttendanceResult> {
  const body = buildTraditionalAttendancePayload(input);
  const raw = await apiRequest<unknown>(FIELD_ATTENDANCES_TRADITIONAL_PATH, {
    method: 'POST',
    body,
    headers: {
      'Idempotency-Key': input.clientEventId.trim(),
    },
    idempotent: true,
  });

  if (!isRecord(raw) || raw['ok'] !== true) {
    throw new ApiClientError(
      'Respons pencatatan tradisional dari server tidak valid.',
      502,
      'INVALID_ATTENDANCE_RESPONSE',
    );
  }

  const targetEntityId = asNonEmptyString(raw['targetEntityId']);
  if (!targetEntityId) {
    throw new ApiClientError(
      'Server tidak mengembalikan targetEntityId absensi tradisional.',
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

async function executeWorkflowMutation(
  path: string,
  body: Readonly<Record<string, unknown>>,
  invalidMessage: string,
  options?: { readonly companyId?: string | null },
): Promise<WorkflowMutationResult> {
  await ensureFreshAccessToken();
  const raw = await apiRequest<unknown>(path, {
    method: 'POST',
    body,
    ...(options?.companyId ? { companyId: options.companyId } : {}),
  });

  if (!isRecord(raw) || raw['ok'] !== true) {
    throw new ApiClientError(invalidMessage, 502, 'INVALID_ATTENDANCE_RESPONSE');
  }

  return {
    ok: true,
    record: parseAttendanceRecord(raw['record']),
  };
}

/**
 * Resubmits an Operator Komputer's rejected proposal (`mode: 'operator_resubmit'`).
 */
export function resubmitOperatorProposal(
  input: OperatorResubmitInput,
): Promise<WorkflowMutationResult> {
  return executeWorkflowMutation(
    FIELD_ATTENDANCES_CORRECT_PATH,
    buildOperatorResubmitPayload(input),
    'Respons resubmit proposal dari server tidak valid.',
  );
}

/**
 * Submits a Supervisor single-item review (`POST /api/v1/field/attendances/review`).
 * Strictly non-idempotent: caller handles `503 TRANSIENT_DB_ERROR` manually without auto-retry.
 */
export function submitAttendanceReview(
  input: SubmitAttendanceReviewInput,
): Promise<WorkflowMutationResult> {
  return executeWorkflowMutation(
    FIELD_ATTENDANCES_REVIEW_PATH,
    buildReviewAttendancePayload(input),
    'Respons review absensi dari server tidak valid.',
  );
}

/**
 * Submits a Supervisor/Admin `data_correction` (`POST /api/v1/field/attendances/correct`).
 * Strictly non-idempotent with `expectedRevisionNo` optimistic concurrency.
 */
export function submitDataCorrection(
  input: DataCorrectionInput,
): Promise<WorkflowMutationResult> {
  return executeWorkflowMutation(
    FIELD_ATTENDANCES_CORRECT_PATH,
    buildDataCorrectionPayload(input),
    'Respons koreksi absensi dari server tidak valid.',
    input.companyId ? { companyId: input.companyId } : undefined,
  );
}

/**
 * Filters finalized attendance records (`approved` or `rejected`) that an
 * Admin/HR (`isOfficeAdmin`) can reopen back to `pending` via `/reopen`.
 */
export function filterReopenableAttendances(
  records: ReadonlyArray<AttendanceRecord>,
): ReadonlyArray<AttendanceRecord> {
  return records.filter(
    (rec) => rec.review_status === 'approved' || rec.review_status === 'rejected',
  );
}

/**
 * Reopens a finalized (`approved` or `rejected`) attendance record (`POST /api/v1/field/attendances/reopen`)
 * for Admin/HR governance, strictly enforcing pre-flight token refresh and `X-Company-Id`.
 */
export function reopenAttendanceRecord(
  input: ReopenAttendanceInput,
): Promise<WorkflowMutationResult> {
  const attendanceId = input.attendanceId.trim();
  const reason = input.reason.trim();
  if (!attendanceId) {
    return Promise.reject(
      new ApiClientError('ID absensi wajib tersedia untuk membuka ulang.', 400, 'VALIDATION_ERROR'),
    );
  }
  if (!reason) {
    return Promise.reject(
      new ApiClientError('Alasan buka ulang status wajib diisi.', 400, 'VALIDATION_ERROR'),
    );
  }
  return executeWorkflowMutation(
    FIELD_ATTENDANCES_REOPEN_PATH,
    { attendanceId, reason },
    'Respons buka ulang absensi dari server tidak valid.',
    input.companyId ? { companyId: input.companyId } : undefined,
  );
}

function asNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

function parseSummaryBucket(value: unknown): FieldSummaryBucket {
  if (isRecord(value)) {
    return {
      total: asNonNegativeInt(value['total']),
      checkIns: asNonNegativeInt(value['checkIns']),
      checkOuts: asNonNegativeInt(value['checkOuts']),
    };
  }
  const n = asNonNegativeInt(value);
  return { total: n, checkIns: 0, checkOuts: 0 };
}

/**
 * Fetches Admin/HR attendance & timesheet summary (`GET /api/v1/field/summary`),
 * preserving Owner Decision D3 separation between `recognized` and `legacy`.
 */
export async function fetchFieldSummary(options?: {
  readonly from?: string;
  readonly to?: string;
  readonly companyId?: string;
}): Promise<FieldSummarySnapshot> {
  const params = new URLSearchParams();
  if (options?.companyId?.trim()) params.set('companyId', options.companyId.trim().toLowerCase());
  if (options?.from) params.set('from', options.from.trim());
  if (options?.to) params.set('to', options.to.trim());
  const query = params.toString();
  const path = query ? `${FIELD_SUMMARY_PATH}?${query}` : FIELD_SUMMARY_PATH;

  const raw = await apiRequest<unknown>(path, {
    method: 'GET',
    ...(options?.companyId ? { companyId: options.companyId } : {}),
  });

  if (!isRecord(raw) || raw['ok'] !== true || !isRecord(raw['summary'])) {
    throw new ApiClientError(
      'Respons /api/v1/field/summary tidak valid.',
      502,
      'INVALID_SUMMARY_RESPONSE',
    );
  }

  const s = raw['summary'];
  const rawBreakdown = isRecord(s['attendanceBreakdown']) ? s['attendanceBreakdown'] : {};
  const rawByStatus = isRecord(rawBreakdown['byReviewStatus'])
    ? rawBreakdown['byReviewStatus']
    : {};
  const byReviewStatus: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawByStatus)) {
    byReviewStatus[k] = asNonNegativeInt(v);
  }

  return {
    checkIns: asNonNegativeInt(s['checkIns']),
    checkOuts: asNonNegativeInt(s['checkOuts']),
    attendanceBreakdown: {
      recognized: parseSummaryBucket(rawBreakdown['recognized']),
      pending: parseSummaryBucket(rawBreakdown['pending']),
      rejected: parseSummaryBucket(rawBreakdown['rejected']),
      legacy: parseSummaryBucket(rawBreakdown['legacy']),
      byReviewStatus,
    },
    timesheetsDraft: asNonNegativeInt(s['timesheetsDraft']),
    timesheetsSubmitted: asNonNegativeInt(s['timesheetsSubmitted']),
    timesheetsApproved: asNonNegativeInt(s['timesheetsApproved']),
    timesheetsRejected: asNonNegativeInt(s['timesheetsRejected']),
    totalMinutes: asNonNegativeInt(s['totalMinutes']),
  };
}
