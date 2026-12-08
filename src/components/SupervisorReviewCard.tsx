import { useState } from 'react';
import {
  formatDerivedWarningLabel,
  formatGpsStatusLabel,
  formatTimeInProjectTz,
  formatVerificationFlagLabel,
} from '../domain/attendanceState.ts';
import type { FieldErrorUx } from '../domain/fieldErrors.ts';
import { isSelfApprovalBlockedForReview } from '../services/fieldWorkflowService.ts';
import type { AttendanceRecord } from '../types/attendance.ts';
import type { FieldUserIdentity } from '../types/field.ts';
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
  const actionsDisabled =
    !isOnline || anyBusy || selfBlocked || stateLocked;

  const isOfflineSource = record.attendance_source === 'field_pwa_offline_sync';
  const hasPairedRejectedWarning =
    record.paired_check_in_rejected === true ||
    Boolean(record.derived_warnings?.includes('PAIRED_CHECK_IN_REJECTED'));
  const employeeTitle = record.employee_name ?? `Pegawai #${record.employee_id}`;
  const projectLabel = record.project_code
    ? `${record.project_code}${record.project_name ? ` — ${record.project_name}` : ''}`
    : record.project_id
      ? `Proyek #${record.project_id}`
      : '—';

  return (
    <li className="assignment-item">
      <div className="assignment-item__head">
        <div>
          <strong className="assignment-item__name">{employeeTitle}</strong>
          {record.employee_position ? (
            <div className="assignment-item__meta">{record.employee_position}</div>
          ) : null}
          <div className="assignment-item__code mono">
            {record.work_date} •{' '}
            {record.attendance_type === 'check_in' ? 'Check-In' : 'Check-Out'}{' '}
            {formatTimeInProjectTz(record.client_timestamp, record.timezone)} ({record.timezone})
          </div>
        </div>
        <StatusBadge
          label={isOfflineSource ? 'Offline PWA' : 'Proposal Operator'}
          tone={isOfflineSource ? 'warn' : 'info'}
        />
      </div>

      {hasPairedRejectedWarning ? (
        <div className="alert alert--warn attendance__spacer" role="alert">
          {formatDerivedWarningLabel('PAIRED_CHECK_IN_REJECTED')}: Periksa riwayat hari kerja
          terkait sebelum menyetujui.
        </div>
      ) : null}

      {record.verification_flags.length > 0 ? (
        <div className="review-card__flags attendance__spacer">
          {record.verification_flags.map((flag) => (
            <span key={flag} className="review-flag">
              {formatVerificationFlagLabel(flag)}
            </span>
          ))}
        </div>
      ) : null}

      <ul className="kv-list attendance__spacer">
        <li className="kv-row">
          <span className="kv-row__label">Proyek</span>
          <span className="kv-row__value kv-row__value--wrap">{projectLabel}</span>
        </li>
        <li className="kv-row">
          <span className="kv-row__label">Status GPS</span>
          <span className="kv-row__value kv-row__value--wrap">
            {formatGpsStatusLabel(record.gps_status)}
            {record.distance_from_site_m !== null && record.distance_from_site_m !== undefined
              ? ` (${record.distance_from_site_m} m dari lokasi)`
              : ''}
          </span>
        </li>
        {record.source_reference ? (
          <li className="kv-row">
            <span className="kv-row__label">Referensi Sumber</span>
            <span className="kv-row__value kv-row__value--wrap">
              {record.source_reference}
            </span>
          </li>
        ) : null}
        <li className="kv-row">
          <span className="kv-row__label">Dicatat Oleh</span>
          <span className="kv-row__value mono">{record.recorded_by ?? '—'}</span>
        </li>
        {record.photo_bypass_reason ? (
          <li className="kv-row">
            <span className="kv-row__label">Alasan Tanpa Foto</span>
            <span className="kv-row__value kv-row__value--wrap">
              {record.photo_bypass_reason}
            </span>
          </li>
        ) : null}
      </ul>

      {selfBlocked ? (
        <div className="alert alert--warn attendance__spacer" role="alert">
          <strong>Aksi Review Dikunci (Anti Self-Approval):</strong> Anda tidak dapat menyetujui
          atau menolak catatan absensi milik sendiri maupun yang Anda catat. Minta rekan Supervisor
          lain yang berwenang di proyek ini untuk memprosesnya.
        </div>
      ) : null}

      {itemError ? (
        <div className="alert alert--err attendance__spacer" role="alert">
          <p>
            <strong>{itemError.title}:</strong> {itemError.message} {itemError.guidance}
          </p>
          {itemError.code === 'INVALID_REVIEW_STATE' ? (
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary review-btn"
                disabled={!isOnline || anyBusy}
                onClick={() => void onReloadLatest()}
              >
                Muat Ulang Data Terbaru
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!rejectMode ? (
        <div className="review-inline-form">
          <label className="form-field">
            <span className="form-label">Catatan Persetujuan (Opsional)</span>
            <input
              type="text"
              className="form-input"
              placeholder="Catatan tambahan untuk riwayat review (opsional)"
              value={approvalNote}
              maxLength={300}
              disabled={actionsDisabled}
              onChange={(e) => setApprovalNote(e.target.value)}
            />
          </label>
          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--primary review-btn"
              disabled={actionsDisabled}
              onClick={() => void onApprove(record.id, approvalNote)}
            >
              {isBusy ? 'Menyetujui…' : 'Setujui'}
            </button>
            <button
              type="button"
              className="btn btn--danger review-btn"
              disabled={actionsDisabled}
              onClick={() => setRejectMode(true)}
            >
              Tolak
            </button>
          </div>
        </div>
      ) : (
        <div className="review-inline-form">
          <label className="form-field">
            <span className="form-label">Alasan Penolakan (Wajib)</span>
            <input
              type="text"
              className="form-input"
              placeholder="Contoh: Jam masuk tidak sesuai log lapangan / foto tidak jelas"
              value={rejectReason}
              maxLength={300}
              disabled={actionsDisabled}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <span className="attendance__hint">
              Alasan wajib diisi agar pekerja atau Operator mengetahui perbaikan yang diperlukan.
            </span>
          </label>
          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--danger review-btn"
              disabled={actionsDisabled || rejectReason.trim() === ''}
              onClick={() => void onReject(record.id, rejectReason)}
            >
              {isBusy ? 'Mengirim Penolakan…' : 'Kirim Penolakan'}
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
