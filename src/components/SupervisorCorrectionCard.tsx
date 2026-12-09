import { useState } from 'react';
import {
  formatDatetimeLocalInProjectTz,
  formatReadableDateId,
  formatTimeInProjectTz,
  formatTimezoneLabel,
  parseDatetimeLocalInProjectTz,
} from '../domain/attendanceState.ts';
import type { FieldErrorUx } from '../domain/fieldErrors.ts';
import type { AttendanceRecord } from '../types/attendance.ts';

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
    record.attendance_source === 'admin_reconciliation' ? 'Dicatat Admin' : 'Dicatat Supervisor';
  const employeeTitle = record.employee_name ?? 'Pegawai';
  const tzLabel = formatTimezoneLabel(record.timezone);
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
      setLocalValidationError('Pastikan tanggal dan jam terisi lengkap.');
      return;
    }
    if (!tsChanged && !refChanged) {
      setLocalValidationError('Ubah jam atau catatan buku hadir terlebih dahulu.');
      return;
    }
    if (!reason.trim()) {
      setLocalValidationError('Alasan perbaikan wajib diisi.');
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
          <div className="assignment-item__code">
            {formatReadableDateId(record.work_date)} ·{' '}
            {record.attendance_type === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'}{' '}
            {formatTimeInProjectTz(record.client_timestamp, record.timezone)} {tzLabel}
          </div>
          <div className="assignment-item__meta">
            {sourceLabel}
            {record.source_reference ? ` · ${record.source_reference}` : ''}
          </div>
        </div>
        {!expanded ? (
          <button
            type="button"
            className="link-btn"
            disabled={!isOnline || anyBusy || correctionLocked}
            onClick={handleOpen}
          >
            Ubah
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div className="review-inline-form">
          <label className="form-field">
            <span className="form-label">Jam Kehadiran ({tzLabel})</span>
            <input
              type="datetime-local"
              className="form-input"
              value={localDatetime}
              disabled={!isOnline || anyBusy}
              onChange={(e) => setLocalDatetime(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span className="form-label">Catatan Buku Hadir</span>
            <input
              type="text"
              className="form-input"
              placeholder="Contoh: Buku Hadir Hal. 4"
              value={sourceReference}
              maxLength={200}
              disabled={!isOnline || anyBusy}
              onChange={(e) => setSourceReference(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span className="form-label">Alasan Perbaikan</span>
            <input
              type="text"
              className="form-input"
              placeholder="Jelaskan alasan perubahan"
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
              {isBusy ? 'Menyimpan…' : 'Simpan'}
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
      ) : null}
    </li>
  );
}
