import { useState } from 'react';
import {
  formatDatetimeLocalInProjectTz,
  formatTimeInProjectTz,
  parseDatetimeLocalInProjectTz,
} from '../domain/attendanceState.ts';
import type { FieldErrorUx } from '../domain/fieldErrors.ts';
import type { AttendanceRecord } from '../types/attendance.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface SupervisorCorrectionCardProps {
  readonly record: AttendanceRecord;
  readonly isOnline: boolean;
  readonly isBusy: boolean;
  readonly anyBusy: boolean;
  readonly itemError: FieldErrorUx | null;
  readonly onSubmitCorrection: (input: {
    readonly attendanceId: string;
    readonly expectedRevisionNo: number;
    readonly reason: string;
    readonly clientTimestamp?: string;
    readonly sourceReference?: string;
  }) => Promise<boolean>;
  readonly onReloadLatest: () => Promise<void>;
}

export function SupervisorCorrectionCard({
  record,
  isOnline,
  isBusy,
  anyBusy,
  itemError,
  onSubmitCorrection,
  onReloadLatest,
}: SupervisorCorrectionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [localDatetime, setLocalDatetime] = useState(() =>
    formatDatetimeLocalInProjectTz(record.client_timestamp, record.timezone),
  );
  const [sourceReference, setSourceReference] = useState(
    () => record.source_reference ?? '',
  );
  const [reason, setReason] = useState('');
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  const nextIso = parseDatetimeLocalInProjectTz(localDatetime, record.timezone);
  const cleanRef = sourceReference.trim();
  const oldIsoMs = Date.parse(record.client_timestamp);
  const nextIsoMs = nextIso ? Date.parse(nextIso) : NaN;
  const tsChanged = Boolean(nextIso && Number.isFinite(nextIsoMs) && nextIsoMs !== oldIsoMs);
  const refChanged = cleanRef !== (record.source_reference ?? '').trim();

  const currentRevision = record.revision_no ?? 1;
  const sourceLabel =
    record.attendance_source === 'admin_reconciliation'
      ? 'Admin Reconciliation'
      : 'Supervisor Entry';
  const employeeTitle = record.employee_name ?? `Pegawai #${record.employee_id}`;
  const staleConflict = itemError?.code === 'STALE_REVISION_CONFLICT';
  const correctionLocked = itemError?.code === 'UNSUPPORTED_CORRECTION_STATE';

  const handleOpen = () => {
    setLocalDatetime(
      formatDatetimeLocalInProjectTz(record.client_timestamp, record.timezone),
    );
    setSourceReference(record.source_reference ?? '');
    setLocalValidationError(null);
    setExpanded(true);
  };

  const handleSave = async () => {
    setLocalValidationError(null);
    if (!nextIso) {
      setLocalValidationError('Waktu absensi tidak valid. Pastikan tanggal & jam terisi lengkap.');
      return;
    }
    if (!tsChanged && !refChanged) {
      setLocalValidationError(
        'Ubah waktu absensi atau referensi sumber terlebih dahulu sebelum menyimpan koreksi.',
      );
      return;
    }
    if (!reason.trim()) {
      setLocalValidationError('Alasan koreksi wajib diisi.');
      return;
    }

    const ok = await onSubmitCorrection({
      attendanceId: record.id,
      expectedRevisionNo: currentRevision,
      reason,
      ...(tsChanged ? { clientTimestamp: nextIso } : {}),
      ...(refChanged ? { sourceReference: cleanRef } : {}),
    });
    if (ok) {
      setReason('');
      setExpanded(false);
    }
  };

  return (
    <li className="assignment-item">
      <div className="assignment-item__head">
        <div>
          <strong className="assignment-item__name">{employeeTitle}</strong>
          <div className="assignment-item__code mono">
            {record.work_date} •{' '}
            {record.attendance_type === 'check_in' ? 'Check-In' : 'Check-Out'}{' '}
            {formatTimeInProjectTz(record.client_timestamp, record.timezone)} ({record.timezone}) •
            Rev {currentRevision}
          </div>
          <div className="assignment-item__meta">
            {sourceLabel}
            {record.source_reference ? ` • ${record.source_reference}` : ''}
          </div>
        </div>
        <StatusBadge label="Tercatat (Otoritas)" tone="info" />
      </div>

      {!expanded ? (
        <div className="card__footer">
          <button
            type="button"
            className="btn btn--secondary btn--block review-btn"
            disabled={!isOnline || anyBusy || correctionLocked}
            onClick={handleOpen}
          >
            Koreksi Data
          </button>
        </div>
      ) : (
        <div className="review-inline-form">
          <p className="attendance__hint">
            Koreksi hanya untuk jam pada tanggal lokal yang sama (maks. 18 jam pasangan) dan
            referensi sumber. Revisi aktif: <strong>Rev {currentRevision}</strong>.
          </p>

          <label className="form-field">
            <span className="form-label">Waktu Absensi ({record.timezone})</span>
            <input
              type="datetime-local"
              className="form-input"
              value={localDatetime}
              disabled={!isOnline || anyBusy}
              onChange={(e) => setLocalDatetime(e.target.value)}
            />
            <span className="attendance__hint">
              Tidak boleh menggeser tanggal kerja Check-In atau tanggal lokal Check-Out.
            </span>
          </label>

          <label className="form-field">
            <span className="form-label">Referensi Sumber</span>
            <input
              type="text"
              className="form-input"
              placeholder="Contoh: Buku Hadir Proyek #12 Hal. 4"
              value={sourceReference}
              maxLength={200}
              disabled={!isOnline || anyBusy}
              onChange={(e) => setSourceReference(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span className="form-label">Alasan Koreksi (Wajib)</span>
            <input
              type="text"
              className="form-input"
              placeholder="Jelaskan alasan koreksi jam atau referensi sumber"
              value={reason}
              maxLength={300}
              disabled={!isOnline || anyBusy}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          {localValidationError ? (
            <div className="alert alert--err" role="alert">
              {localValidationError}
            </div>
          ) : null}

          {itemError ? (
            <div className="alert alert--err" role="alert">
              <p>
                <strong>{itemError.title}:</strong> {itemError.message} {itemError.guidance}
              </p>
              {staleConflict || correctionLocked ? (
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

          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--primary review-btn"
              disabled={
                !isOnline ||
                anyBusy ||
                correctionLocked ||
                (!tsChanged && !refChanged) ||
                reason.trim() === ''
              }
              onClick={() => void handleSave()}
            >
              {isBusy ? 'Menyimpan Koreksi…' : 'Simpan Koreksi'}
            </button>
            <button
              type="button"
              className="btn btn--secondary review-btn"
              disabled={isBusy}
              onClick={() => setExpanded(false)}
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
