import type {
  AttendanceRecord,
  AttendanceType,
  BiometricExtensionSlot,
  GpsStatus,
  OfflineAttendanceQueueItem,
  SyncBatchEventResult,
} from '../types/attendance.ts';
import type { FieldAssignment } from '../types/field.ts';

const TIMEZONE_OFFSET_MINUTES: Readonly<Record<string, number>> = {
  'Asia/Jakarta': 420,
  'Asia/Makassar': 480,
  'Asia/Jayapura': 540,
};

export type TodayAttendanceState = 'not_checked_in' | 'checked_in' | 'checked_out';

export interface TodayAttendanceSummary {
  readonly workDate: string;
  readonly state: TodayAttendanceState;
  readonly todayCheckIn: AttendanceRecord | null;
  readonly todayCheckOut: AttendanceRecord | null;
  readonly openCheckIn: AttendanceRecord | null;
  readonly allowedNextAction: AttendanceType | null;
}

export interface DailyAttendanceHistoryRow {
  readonly workDate: string;
  readonly checkIn: AttendanceRecord | null;
  readonly checkOut: AttendanceRecord | null;
  readonly flags: ReadonlyArray<string>;
  readonly distanceFromSiteM: number | null;
  readonly reviewStatus: string | null;
  readonly reviewReason: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly pairedCheckInRejected: boolean;
  readonly derivedWarnings: ReadonlyArray<string>;
}

const TIMEZONE_ISO_OFFSETS: Readonly<Record<string, string>> = {
  'Asia/Jakarta': '+07:00',
  'Asia/Makassar': '+08:00',
  'Asia/Jayapura': '+09:00',
};

export function formatDatetimeLocalInProjectTz(
  isoTimestamp: string,
  projectTimezone: string,
): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return '';
  const offsetMinutes = TIMEZONE_OFFSET_MINUTES[projectTimezone] ?? 420;
  const shifted = new Date(ms + offsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

export function parseDatetimeLocalInProjectTz(
  localInput: string,
  projectTimezone: string,
): string | null {
  const clean = localInput.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(clean)) {
    return null;
  }
  const offset = TIMEZONE_ISO_OFFSETS[projectTimezone] ?? '+07:00';
  const withSeconds = clean.length === 16 ? `${clean}:00` : clean;
  const ms = Date.parse(`${withSeconds}${offset}`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export const INITIAL_BIOMETRIC_EXTENSION_SLOT: BiometricExtensionSlot = {
  enabled: false,
  biometricVerificationId: null,
  enrollmentState: 'not_implemented',
  livenessState: 'not_implemented',
};

export function getProjectOffsetMinutes(timeZone: string | null | undefined): number {
  const clean = (timeZone ?? '').trim();
  return TIMEZONE_OFFSET_MINUTES[clean] ?? 420;
}

/**
 * Formats a Date or ISO timestamp into YYYY-MM-DD in the project's Indonesian timezone
 * (matches backend server/fieldLogic.mjs getLocalDateInTimezone).
 */
export function getProjectLocalDateYmd(
  dateOrIso: Date | string,
  timeZone = 'Asia/Jakarta',
): string | null {
  const dt = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  if (Number.isNaN(dt.getTime())) return null;
  const offsetMs = getProjectOffsetMinutes(timeZone) * 60 * 1000;
  const shifted = new Date(dt.getTime() + offsetMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export function formatTimezoneLabel(timeZone: string | null | undefined): string {
  switch ((timeZone ?? '').trim()) {
    case 'Asia/Jakarta':
      return 'WIB';
    case 'Asia/Makassar':
      return 'WITA';
    case 'Asia/Jayapura':
      return 'WIT';
    default:
      return (timeZone ?? '').trim() || 'WIB';
  }
}

export function formatReadableDateId(ymd: string | null | undefined): string {
  const clean = (ymd ?? '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return clean || '—';
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const monthName = MONTHS_ID[monthIdx];
  if (!monthName || !Number.isFinite(day)) return clean;
  return `${day} ${monthName} ${year}`;
}

export function formatTimeInProjectTz(
  isoString: string | null | undefined,
  timeZone = 'Asia/Jakarta',
): string {
  if (!isoString) return '—';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '—';
  const offsetMs = getProjectOffsetMinutes(timeZone) * 60 * 1000;
  const shifted = new Date(dt.getTime() + offsetMs);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Derives today's operational attendance state strictly from server records.
 * Never fabricates pairing on the client: relies on `paired_check_in_id` from server.
 */
export function deriveTodayAttendanceSummary(
  records: ReadonlyArray<AttendanceRecord>,
  assignment: Pick<FieldAssignment, 'id' | 'project_timezone'>,
  now: Date = new Date(),
  offlineQueue: ReadonlyArray<OfflineAttendanceQueueItem> = [],
): TodayAttendanceSummary {
  const tz = assignment.project_timezone || 'Asia/Jakarta';
  const workDate = getProjectLocalDateYmd(now, tz) ?? '';

  const scoped = records.filter((r) => r.assignment_id === assignment.id);
  const pairedCheckInIds = new Set(
    scoped
      .filter((r) => r.attendance_type === 'check_out' && r.paired_check_in_id)
      .map((r) => r.paired_check_in_id as string),
  );

  // Check if there is an open check-in within the last 18 hours (supports overnight shifts)
  const cutoffMs = now.getTime() - 18 * 3600 * 1000;
  const openCheckIn =
    scoped
      .filter(
        (r) =>
          r.attendance_type === 'check_in' &&
          !pairedCheckInIds.has(r.id) &&
          Date.parse(r.client_timestamp) >= cutoffMs,
      )
      .sort((a, b) => Date.parse(b.client_timestamp) - Date.parse(a.client_timestamp))[0] ??
    null;

  const todayCheckIn =
    scoped.find((r) => r.work_date === workDate && r.attendance_type === 'check_in') ?? null;
  const todayCheckOut =
    scoped.find((r) => r.work_date === workDate && r.attendance_type === 'check_out') ?? null;

  // OOD-FIELD-OFFLINE-STATE-MACHINE (HIGH-FLD-04): dukung offline check_in -> check_out <= 18 jam
  const pendingOfflineForAssignment = offlineQueue.filter(
    (item) =>
      item.localStatus === 'pending_sync' &&
      item.assignmentId === assignment.id &&
      Date.parse(item.clientTimestamp) >= cutoffMs,
  );
  const latestOfflineCheckIn =
    pendingOfflineForAssignment
      .filter((item) => item.attendanceType === 'check_in')
      .sort((a, b) => Date.parse(b.clientTimestamp) - Date.parse(a.clientTimestamp))[0] ?? null;
  const latestOfflineCheckOut =
    pendingOfflineForAssignment
      .filter((item) => item.attendanceType === 'check_out')
      .sort((a, b) => Date.parse(b.clientTimestamp) - Date.parse(a.clientTimestamp))[0] ?? null;

  if (openCheckIn) {
    if (
      latestOfflineCheckOut &&
      Date.parse(latestOfflineCheckOut.clientTimestamp) >= Date.parse(openCheckIn.client_timestamp)
    ) {
      return {
        workDate,
        state: 'checked_out',
        todayCheckIn: todayCheckIn ?? openCheckIn,
        todayCheckOut: null,
        openCheckIn: null,
        allowedNextAction: null,
      };
    }
    return {
      workDate,
      state: 'checked_in',
      todayCheckIn: todayCheckIn ?? openCheckIn,
      todayCheckOut: null,
      openCheckIn,
      allowedNextAction: 'check_out',
    };
  }

  if (todayCheckIn && todayCheckOut) {
    return {
      workDate,
      state: 'checked_out',
      todayCheckIn,
      todayCheckOut,
      openCheckIn: null,
      allowedNextAction: null,
    };
  }

  if (latestOfflineCheckIn) {
    const hasPairedOfflineCheckOut =
      latestOfflineCheckOut !== null &&
      Date.parse(latestOfflineCheckOut.clientTimestamp) >=
        Date.parse(latestOfflineCheckIn.clientTimestamp);
    if (hasPairedOfflineCheckOut) {
      return {
        workDate,
        state: 'checked_out',
        todayCheckIn: null,
        todayCheckOut: null,
        openCheckIn: null,
        allowedNextAction: null,
      };
    }
    return {
      workDate,
      state: 'checked_in',
      todayCheckIn: null,
      todayCheckOut: null,
      openCheckIn: null,
      allowedNextAction: 'check_out',
    };
  }

  return {
    workDate,
    state: 'not_checked_in',
    todayCheckIn: null,
    todayCheckOut: null,
    openCheckIn: null,
    allowedNextAction: 'check_in',
  };
}

export function groupAttendanceHistoryByDate(
  records: ReadonlyArray<AttendanceRecord>,
): ReadonlyArray<DailyAttendanceHistoryRow> {
  const map = new Map<string, { checkIn: AttendanceRecord | null; checkOut: AttendanceRecord | null }>();

  for (const rec of records) {
    const entry = map.get(rec.work_date) ?? { checkIn: null, checkOut: null };
    if (rec.attendance_type === 'check_in' && !entry.checkIn) {
      entry.checkIn = rec;
    } else if (rec.attendance_type === 'check_out' && !entry.checkOut) {
      entry.checkOut = rec;
    }
    map.set(rec.work_date, entry);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([workDate, pair]) => {
      const flagSet = new Set<string>();
      for (const f of pair.checkIn?.verification_flags ?? []) flagSet.add(f);
      for (const f of pair.checkOut?.verification_flags ?? []) flagSet.add(f);
      const distanceFromSiteM =
        pair.checkIn?.distance_from_site_m ?? pair.checkOut?.distance_from_site_m ?? null;

      const warningSet = new Set<string>();
      for (const w of pair.checkIn?.derived_warnings ?? []) warningSet.add(w);
      for (const w of pair.checkOut?.derived_warnings ?? []) warningSet.add(w);
      const pairedCheckInRejected =
        Boolean(pair.checkOut?.paired_check_in_rejected) ||
        Boolean(pair.checkIn?.paired_check_in_rejected) ||
        warningSet.has('PAIRED_CHECK_IN_REJECTED');
      if (pairedCheckInRejected) {
        warningSet.add('PAIRED_CHECK_IN_REJECTED');
      }

      const inStatus = pair.checkIn?.review_status ?? null;
      const outStatus = pair.checkOut?.review_status ?? null;
      const reviewStatus =
        inStatus === 'rejected' || outStatus === 'rejected'
          ? 'rejected'
          : inStatus === 'pending' || outStatus === 'pending'
            ? 'pending'
            : (outStatus ?? inStatus);

      const primaryReviewRecord =
        pair.checkIn?.review_status === 'rejected'
          ? pair.checkIn
          : pair.checkOut?.review_status === 'rejected'
            ? pair.checkOut
            : (pair.checkOut ?? pair.checkIn);

      return {
        workDate,
        checkIn: pair.checkIn,
        checkOut: pair.checkOut,
        flags: Array.from(flagSet),
        distanceFromSiteM,
        reviewStatus,
        reviewReason: primaryReviewRecord?.review_reason ?? null,
        reviewedBy: primaryReviewRecord?.reviewed_by ?? null,
        reviewedAt: primaryReviewRecord?.reviewed_at ?? null,
        pairedCheckInRejected,
        derivedWarnings: Array.from(warningSet),
      };
    });
}

export function formatVerificationFlagLabel(flag: string): string {
  switch (flag) {
    case 'OUT_OF_GEOFENCE':
      return 'Di Luar Area Proyek';
    case 'PHOTO_BYPASSED':
      return 'Absen Tanpa Foto';
    case 'BIOMETRIC_FACE_VERIFIED':
      return 'Wajah Terverifikasi';
    case 'GPS_UNAVAILABLE':
      return 'Lokasi Tidak Tersedia';
    default:
      return flag;
  }
}

export function formatGpsStatusLabel(status: string): string {
  switch (status) {
    case 'ok':
      return 'Lokasi Ditemukan';
    case 'denied':
      return 'Izin Lokasi Belum Aktif';
    case 'low_accuracy':
      return 'Sinyal Lokasi Kurang Akurat';
    default:
      return 'Lokasi Tidak Tersedia';
  }
}

export interface PendingAttendanceRetrySnapshot {
  readonly clientEventId: string;
  readonly assignmentId: string;
  readonly attendanceType: AttendanceType;
  readonly clientTimestamp: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly accuracyM: number | null;
  readonly gpsStatus: GpsStatus;
  readonly mediaId: string | null;
  readonly photoBypassReason?: string;
  readonly faceDescriptor?: ReadonlyArray<number> | null;
  readonly livenessPassed?: boolean;
}

export function hasPendingOfflineAction(
  queue: ReadonlyArray<OfflineAttendanceQueueItem>,
  attendanceType: AttendanceType,
  assignmentId?: string,
): boolean {
  return queue.some(
    (item) =>
      item.localStatus === 'pending_sync' &&
      item.attendanceType === attendanceType &&
      (assignmentId === undefined || item.assignmentId === assignmentId),
  );
}

export function evaluateOfflineDuplicateGuard(options: {
  readonly nextAction: AttendanceType | null;
  readonly offlineQueue: ReadonlyArray<OfflineAttendanceQueueItem>;
  readonly assignmentId?: string;
}): { readonly blocked: boolean; readonly reason: string | null } {
  if (!options.nextAction) {
    return { blocked: false, reason: null };
  }
  if (hasPendingOfflineAction(options.offlineQueue, options.nextAction, options.assignmentId)) {
    const actionLabel = options.nextAction === 'check_in' ? 'Absen Masuk' : 'Absen Pulang';
    return {
      blocked: true,
      reason: `${actionLabel} sudah tersimpan di antrean offline. Kirim catatan tertunda terlebih dahulu saat sinyal kembali.`,
    };
  }
  return { blocked: false, reason: null };
}

export function filterPendingOfflineQueue(
  items: ReadonlyArray<OfflineAttendanceQueueItem>,
): ReadonlyArray<OfflineAttendanceQueueItem> {
  return items.filter((item) => item.localStatus === 'pending_sync');
}

export type OfflineSyncQueueDisposition =
  | 'remove'
  | 'pending_sync'
  | 'sync_conflict'
  | 'sync_rejected';

/**
 * Classifies a POST /api/v1/field/sync/batch item result strictly using backend
 * `ok`, string `status`, numeric `httpStatus`, and `retryable` flag.
 */
export function classifyOfflineSyncOutcome(
  result: Pick<SyncBatchEventResult, 'ok' | 'status' | 'httpStatus' | 'code' | 'retryable'>,
): OfflineSyncQueueDisposition {
  if (result.ok || result.status === 'duplicate' || result.code === 'duplicate') {
    return 'remove';
  }
  if (result.retryable) {
    return 'pending_sync';
  }
  if (result.status === 'rejected') {
    return 'sync_rejected';
  }
  if (result.httpStatus === 409 || result.status === 'conflict') {
    return 'sync_conflict';
  }
  return 'sync_rejected';
}

export function formatReviewStatusLabel(status: string | null | undefined): string {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'recorded_direct':
      return 'Tercatat';
    case 'recorded_by_authority':
      return 'Dicatat Langsung';
    case 'approved':
      return 'Disetujui';
    case 'auto_verified':
      return 'Terverifikasi Otomatis';
    case 'pending':
      return 'Menunggu Persetujuan';
    case 'rejected':
      return 'Ditolak';
    case 'legacy_recorded':
      return 'Catatan Sebelumnya';
    default:
      return '';
  }
}

export function formatDerivedWarningLabel(warning: string): string {
  switch (warning.trim()) {
    case 'PAIRED_CHECK_IN_REJECTED':
      return 'Absen masuk sebelumnya ditolak';
    default:
      return warning;
  }
}
