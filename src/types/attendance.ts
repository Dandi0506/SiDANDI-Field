export type AttendanceType = 'check_in' | 'check_out';

export type GpsStatus = 'ok' | 'denied' | 'unavailable' | 'low_accuracy';

export type AttendanceMethodKind =
  | 'legacy_unknown'
  | 'biometric'
  | 'digital_non_biometric'
  | 'offline_fallback'
  | 'traditional';

export type AttendanceSourceKind =
  | 'legacy_unknown'
  | 'field_pwa_online'
  | 'field_pwa_offline_sync'
  | 'supervisor_entry'
  | 'admin_reconciliation'
  | 'operator_proposal'
  | 'paper_sheet_import';

export type AttendanceReviewStatus =
  | 'legacy_recorded'
  | 'recorded_direct'
  | 'auto_verified'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'recorded_by_authority';

export type SyncBatchResultStatus = 'applied' | 'duplicate' | 'conflict' | 'rejected';

/**
 * Conceptual extension point for future Face Recognition Biometric integration (Gates 1-5).
 * Not implemented in Real Attendance MVP v1; kept decoupled so UI does not require rewrite.
 */
export interface BiometricExtensionSlot {
  readonly enabled: boolean;
  readonly biometricVerificationId: string | null;
  readonly enrollmentState: 'not_implemented' | 'none' | 'pending_approval' | 'active' | 'revoked';
  readonly livenessState: 'not_implemented' | 'idle' | 'passed' | 'failed';
}

export interface BiometricStatusSnapshot {
  readonly ok: boolean;
  readonly employeeId: number;
  readonly enrolled: boolean;
  readonly modelVersion: string;
  readonly enrolledBy: string | null;
  readonly enrolledAt: string | null;
  readonly threshold: number;
}

export interface AttendanceRecord {
  readonly id: string;
  readonly client_event_id: string;
  readonly company_id: string;
  readonly employee_id: number;
  readonly assignment_id: string;
  readonly work_date: string;
  readonly attendance_type: AttendanceType;
  readonly paired_check_in_id: string | null;
  readonly client_timestamp: string;
  readonly server_received_at: string;
  readonly timezone: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly accuracy_m: number | null;
  readonly gps_status: GpsStatus;
  readonly distance_from_site_m: number | null;
  readonly media_id: string | null;
  readonly photo_r2_key: string | null;
  readonly photo_bypass_reason: string;
  readonly verification_flags: ReadonlyArray<string>;
  readonly attendance_method?: AttendanceMethodKind | (string & {}) | null;
  readonly attendance_source?: AttendanceSourceKind | (string & {}) | null;
  readonly review_status?: AttendanceReviewStatus | (string & {}) | null;
  readonly revision_no?: number | null;
  readonly review_reason?: string | null;
  readonly reviewed_by?: string | null;
  readonly reviewed_at?: string | null;
  readonly source_reference?: string | null;
  readonly paired_check_in_rejected?: boolean;
  readonly derived_warnings?: ReadonlyArray<string>;
  readonly has_active_reopen_cycle?: boolean | null;
  readonly project_code?: string | null;
  readonly project_name?: string | null;
  readonly recorded_by?: string | null;
  readonly employee_name?: string | null;
  readonly employee_position?: string | null;
  readonly project_id?: number | null;
}

export interface UploadedFieldMedia {
  readonly id: string;
  readonly company_id: string;
  readonly employee_id: number;
  readonly r2_key: string;
  readonly mime_type: 'image/jpeg' | 'image/webp';
  readonly size_bytes: number;
  readonly sha256: string;
  readonly status: 'staged' | 'attached' | 'deleted';
}

export interface SubmitAttendanceInput {
  readonly clientEventId: string;
  readonly assignmentId: string;
  readonly attendanceType: AttendanceType;
  readonly clientTimestamp: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly accuracyM: number | null;
  readonly gpsStatus: GpsStatus;
  readonly mediaId?: string | null;
  readonly photoBypassReason?: string;
  readonly faceDescriptor?: ReadonlyArray<number> | null;
  readonly livenessPassed?: boolean;
}

export interface SubmitAttendanceResult {
  readonly ok: true;
  readonly status: 'applied' | 'duplicate';
  readonly targetEntityId: string;
  readonly record: AttendanceRecord | null;
}

export interface SubmitTraditionalAttendanceInput {
  readonly clientEventId: string;
  readonly assignmentId: string;
  readonly targetEmployeeId: number;
  readonly attendanceType: AttendanceType;
  readonly clientTimestamp: string;
  readonly sourceReference: string;
  readonly pairedCheckInId?: string | null;
}

export interface OperatorResubmitInput {
  readonly attendanceId: string;
  readonly expectedRevisionNo: number;
  readonly reason: string;
  readonly clientTimestamp?: string;
  readonly sourceReference?: string;
}

export type ReviewAttendanceDecision = 'approved' | 'rejected';

export interface SubmitAttendanceReviewInput {
  readonly attendanceId: string;
  readonly decision: ReviewAttendanceDecision;
  readonly reason?: string;
}

export interface DataCorrectionInput {
  readonly attendanceId: string;
  readonly expectedRevisionNo: number;
  readonly reason: string;
  readonly clientTimestamp?: string;
  readonly sourceReference?: string;
  readonly companyId?: string;
}

export interface WorkflowMutationResult {
  readonly ok: true;
  readonly record: AttendanceRecord | null;
}

export interface ReopenAttendanceInput {
  readonly attendanceId: string;
  readonly reason: string;
  readonly companyId?: string;
}

export interface FieldSummaryBucket {
  readonly total: number;
  readonly checkIns: number;
  readonly checkOuts: number;
}

export interface FieldSummaryAttendanceBreakdown {
  readonly recognized: FieldSummaryBucket;
  readonly pending: FieldSummaryBucket;
  readonly rejected: FieldSummaryBucket;
  readonly legacy: FieldSummaryBucket;
  readonly byReviewStatus: Readonly<Record<string, number>>;
}

export interface FieldSummarySnapshot {
  readonly checkIns: number;
  readonly checkOuts: number;
  readonly attendanceBreakdown: FieldSummaryAttendanceBreakdown;
  readonly timesheetsDraft: number;
  readonly timesheetsSubmitted: number;
  readonly timesheetsApproved: number;
  readonly timesheetsRejected: number;
  readonly totalMinutes: number;
}

export type OfflineQueueItemStatus = 'pending_sync' | 'sync_conflict' | 'sync_rejected';

/**
 * Non-biometric offline attendance event queued in IndexedDB.
 * Security invariant: NEVER stores raw face images or biometric templates.
 */
export interface OfflineAttendanceQueueItem {
  readonly clientEventId: string;
  readonly username?: string;
  readonly assignmentId: string;
  readonly companyId: string;
  readonly employeeId: number;
  readonly attendanceType: AttendanceType;
  readonly clientTimestamp: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly accuracyM: number | null;
  readonly gpsStatus: GpsStatus;
  readonly photoBypassReason: string;
  readonly localStatus: OfflineQueueItemStatus;
  readonly lastError: string | null;
  readonly createdAt: string;
}

export interface SyncBatchEventResult {
  readonly clientEventId: string;
  readonly kind: string;
  readonly ok: boolean;
  readonly status: SyncBatchResultStatus;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly code: string;
  readonly targetEntityId: string | null;
  readonly error?: string;
}
