import { useState } from 'react';
import {
  formatDerivedWarningLabel,
  formatGpsStatusLabel,
  formatReadableDateId,
  formatTimeInProjectTz,
  formatTimezoneLabel,
  formatVerificationFlagLabel,
} from '../domain/attendanceState.ts';
import type { FieldErrorUx } from '../domain/fieldErrors.ts';
import { isSelfApprovalBlockedForReview } from '../services/fieldWorkflowService.ts';
import type { AttendanceRecord } from '../types/attendance.ts';
import type { FieldUserIdentity } from '../types/field.ts';
import { IconCheck, IconClose } from './FieldIcons.tsx';
import { StatusBadge } from './StatusBadge.tsx';

export interface SupervisorReviewCardProps {
  readonly record: AttendanceRecord;
  readonly callerIdentity: Pick<FieldUserIdentity, 'employeeId' | 'username'>;
  readonly isOnline: boolean;
  readonly isBusy: boolean;
  readonly anyBusy: boolean;
  readonly itemError: FieldErrorUx | null;
  readonly onApprove: (attendanceId: string, reason?: string) => Promise<void>;
  readonly onReject: (attendanceId: string, reason: string) => Promise<void>;
  readonly onReloadLatest: () => Promise<void>;
}

export function SupervisorReviewCard({
  record,
  callerIdentity,
  isOnline,
  isBusy,
  anyBusy,
  itemError,
  onApprove,
  onReject,
  onReloadLatest,
}: SupervisorReviewCardProps) {
  const [approvalNote, setApprovalNote] = useState('');
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const selfBlocked = isSelfApprovalBlockedForReview(record, callerIdentity);
  const stateLocked = itemError?.code === 'INVALID_REVIEW_STATE';
  const actionsDisabled = !isOnline || anyBusy || selfBlocked || stateLocked;

  const isOfflineSource = record.attendance_source === 'field_pwa_offline_sync';
  const hasPairedRejectedWarning =
    record.paired_check_in_rejected === true ||
    Boolean(record.derived_warnings?.includes('PAIRED_CHECK_IN_REJECTED'));
  const employeeTitle = record.employee_name ?? 'Pegawai';
  const projectLabel = record.project_code
    ? `${record.project_code}${record.project_name ? ` — ${record.project_name}` : ''}`
    : 'Proyek Aktif';

  return (
    <li className="assignment-item">
      <div className="assignment-item__head">
        <div>
          <strong className="assignment-item__name">{employeeTitle}</strong>
          <div className="assignment-item__code">
            {formatReadableDateId(record.work_date)} ·{' '}
            {record.attendance_type === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'}{' '}
            {formatTimeInProjectTz(record.client_timestamp, record.timezone)}{' '}
            {formatTimezoneLabel(record.timezone)}
          </div>
        </div>
        <StatusBadge
          label={isOfflineSource ? 'Offline' : 'Usulan Operator'}
          tone={isOfflineSource ? 'warn' : 'info'}
        />
      </div>

      {hasPairedRejectedWarning ? (
        <div className="alert alert--warn" role="alert">
          {formatDerivedWarningLabel('PAIRED_CHECK_IN_REJECTED')}. Periksa catatan hari kerja ini
          sebelum menyetujui.
        </div>
      ) : null}

      {record.verification_flags.length > 0 ? (
        <div className="review-card__flags">
          {record.verification_flags.map((flag) => (
            <span key={flag} className="review-flag">
              {formatVerificationFlagLabel(flag)}
            </span>
          ))}
        </div>
      ) : null}

      <ul className="kv-list">
        <li className="kv-row">
          <span className="kv-row__label">Proyek</span>
          <span className="kv-row__value kv-row__value--wrap">{projectLabel}</span>
        </li>
        <li className="kv-row">
          <span className="kv-row__label">Lokasi</span>
          <span className="kv-row__value kv-row__value--wrap">
            {formatGpsStatusLabel(record.gps_status)}
            {record.distance_from_site_m !== null && record.distance_from_site_m !== undefined
              ? ` (${record.distance_from_site_m} m)`
              : ''}
          </span>
        </li>
        {record.source_reference ? (
          <li className="kv-row">
            <span className="kv-row__label">Buku Hadir</span>
            <span className="kv-row__value kv-row__value--wrap">{record.source_reference}</span>
          </li>
        ) : null}
        {record.recorded_by ? (
          <li className="kv-row">
            <span className="kv-row__label">Dicatat Oleh</span>
            <span className="kv-row__value mono">{record.recorded_by}</span>
          </li>
        ) : null}
        {record.photo_bypass_reason ? (
          <li className="kv-row">
            <span className="kv-row__label">Alasan Tanpa Foto</span>
            <span className="kv-row__value kv-row__value--wrap">{record.photo_bypass_reason}</span>
          </li>
        ) : null}
      </ul>

      {selfBlocked ? (
        <div className="alert alert--warn" role="alert">
          Anda tidak dapat memproses catatan milik sendiri. Minta rekan Supervisor lain di proyek
          ini.
        </div>
      ) : null}

      {itemError ? (
        <div className="alert alert--err" role="alert">
          <p>
            <strong>{itemError.title}:</strong> {itemError.message} {itemError.guidance}
          </p>
          {itemError.code === 'INVALID_REVIEW_STATE' ? (
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary btn--compact"
                disabled={!isOnline || anyBusy}
                onClick={() => void onReloadLatest()}
              >
                Muat Ulang
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!rejectMode ? (
        <div className="review-inline-form">
          <input
            type="text"
            className="form-input"
            aria-label="Catatan persetujuan (opsional)"
            placeholder="Catatan tambahan (opsional)"
            value={approvalNote}
            maxLength={300}
            disabled={actionsDisabled}
            onChange={(e) => setApprovalNote(e.target.value)}
          />
          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--primary review-btn"
              disabled={actionsDisabled}
              onClick={() => void onApprove(record.id, approvalNote)}
            >
              <IconCheck size={15} />
              <span>{isBusy ? 'Menyetujui…' : 'Setujui'}</span>
            </button>
            <button
              type="button"
              className="btn btn--danger review-btn"
              disabled={actionsDisabled}
              onClick={() => setRejectMode(true)}
            >
              <IconClose size={15} />
              <span>Tolak</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="review-inline-form">
          <label className="form-field">
            <span className="form-label">Alasan Penolakan</span>
            <input
              type="text"
              className="form-input"
              placeholder="Contoh: Jam masuk belum sesuai"
              value={rejectReason}
              maxLength={300}
              disabled={actionsDisabled}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </label>
          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--danger-solid review-btn"
              disabled={actionsDisabled || rejectReason.trim() === ''}
              onClick={() => void onReject(record.id, rejectReason)}
            >
              {isBusy ? 'Mengirim…' : 'Kirim Penolakan'}
            </button>
            <button
              type="button"
              className="btn btn--secondary review-btn"
              disabled={isBusy}
              onClick={() => setRejectMode(false)}
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
