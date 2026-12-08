import { useCallback, useEffect, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { canAccessTeamEntry } from '../app/navItems.ts';
import { FIELD_ROUTES } from '../app/router.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  formatDatetimeLocalInProjectTz,
  formatTimeInProjectTz,
  parseDatetimeLocalInProjectTz,
} from '../domain/attendanceState.ts';
import { mapFieldErrorToUx } from '../domain/fieldErrors.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import { fetchFieldAssignments } from '../services/fieldDataService.ts';
import {
  fetchScopedAttendances,
  filterTeamAssignmentsForEntry,
  isOwnRejectedOperatorProposal,
  resubmitOperatorProposal,
  resolveEffectiveTraditionalRoleLabel,
  submitTraditionalAttendance,
} from '../services/fieldWorkflowService.ts';
import type { AttendanceRecord, AttendanceType } from '../types/attendance.ts';
import { formatFieldRoleLabel, type FieldAssignment } from '../types/field.ts';

export interface TeamEntryPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
}

interface ResubmitDraft {
  readonly localDatetime: string;
  readonly sourceReference: string;
  readonly reason: string;
}

export function TeamEntryPage({
  fieldContext,
  isOnline,
  onNavigate,
}: TeamEntryPageProps) {
  const { phase, identity } = fieldContext;
  const authorized = canAccessTeamEntry(identity);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamAssignments, setTeamAssignments] = useState<ReadonlyArray<FieldAssignment>>([]);
  const [rejectedProposals, setRejectedProposals] = useState<ReadonlyArray<AttendanceRecord>>([]);

  // Traditional team entry form state
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [attendanceType, setAttendanceType] = useState<AttendanceType>('check_in');
  const [localDatetime, setLocalDatetime] = useState(() =>
    formatDatetimeLocalInProjectTz(new Date().toISOString(), 'Asia/Jakarta'),
  );
  const [sourceReference, setSourceReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Operator resubmit state keyed by attendance.id
  const [drafts, setDrafts] = useState<Readonly<Record<string, ResubmitDraft>>>({});
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [resubmitError, setResubmitError] = useState<string | null>(null);
  const [resubmitSuccess, setResubmitSuccess] = useState<string | null>(null);
  const [staleRevisionAlert, setStaleRevisionAlert] = useState(false);

  const callerEmployeeId = identity?.employeeId ?? null;
  const callerUsername = identity?.username ?? '';

  const applyLoadedData = useCallback(
    (
      rawAssignments: ReadonlyArray<FieldAssignment>,
      rawAttendances: ReadonlyArray<AttendanceRecord>,
    ) => {
      const team = filterTeamAssignmentsForEntry(rawAssignments, callerEmployeeId);
      setTeamAssignments(team);
      setSelectedAssignmentId((prev) =>
        team.some((a) => a.id === prev) ? prev : (team[0]?.id ?? ''),
      );

      const ownRejected = rawAttendances.filter((rec) =>
        isOwnRejectedOperatorProposal(rec, callerUsername),
      );
      setRejectedProposals(ownRejected);
    },
    [callerEmployeeId, callerUsername],
  );

  const refreshAll = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    setLoadError(null);
    setStaleRevisionAlert(false);
    try {
      const [assignmentsRes, rejectedRes] = await Promise.all([
        fetchFieldAssignments(),
        fetchScopedAttendances({
          reviewStatus: 'rejected',
          attendanceSource: 'operator_proposal',
        }),
      ]);
      applyLoadedData(assignmentsRes, rejectedRes);
    } catch (err) {
      if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setLoadError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setLoadError('Gagal memuat daftar penugasan tim dan proposal ditolak.');
      }
    } finally {
      setLoading(false);
    }
  }, [authorized, applyLoadedData]);

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    Promise.all([
      fetchFieldAssignments(),
      fetchScopedAttendances({
        reviewStatus: 'rejected',
        attendanceSource: 'operator_proposal',
      }),
    ])
      .then(([assignmentsRes, rejectedRes]) => {
        if (!active) return;
        setLoadError(null);
        applyLoadedData(assignmentsRes, rejectedRes);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError) {
          const ux = mapFieldErrorToUx({
            status: err.status,
            code: err.code,
            fallbackMessage: err.message,
          });
          setLoadError(`${ux.title}: ${ux.message} ${ux.guidance}`);
        } else {
          setLoadError('Gagal memuat daftar penugasan tim dan proposal ditolak.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authorized, applyLoadedData]);

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Catat Tim</p>
          <h2 className="card__title">Memuat Identitas Peran…</h2>
          <p className="card__desc">
            Memeriksa otorisasi Operator / Supervisor / Admin pada proyek Anda.
          </p>
        </section>
      </div>
    );
  }

  if (!identity || !authorized) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <p className="card__eyebrow">Akses Dibatasi</p>
          <h2 className="card__title">Halaman Catat Tim Hanya untuk Peran Proyek</h2>
          <p className="card__desc">
            Fitur pencatatan tradisional tim hanya tersedia bagi Operator Komputer,
            Supervisor proyek, atau Admin/HR perusahaan terverifikasi.
          </p>
          <div className="card__footer">
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => onNavigate(FIELD_ROUTES.home)}
            >
              Kembali ke Beranda
            </button>
          </div>
        </section>
      </div>
    );
  }

  const selectedAssignment =
    teamAssignments.find((a) => a.id === selectedAssignmentId) ?? teamAssignments[0] ?? null;
  const projectTz = selectedAssignment?.project_timezone ?? 'Asia/Jakarta';
  const roleInfo = resolveEffectiveTraditionalRoleLabel(identity);

  const handleTraditionalSubmit = async () => {
    if (!selectedAssignment || submitting || !isOnline) return;
    setSubmitError(null);
    setSubmitSuccess(null);

    const parsedIso = parseDatetimeLocalInProjectTz(localDatetime, projectTz);
    if (!parsedIso) {
      setSubmitError('Waktu absensi tidak valid. Pastikan format tanggal & jam terisi lengkap.');
      return;
    }

    setSubmitting(true);
    try {
      const clientEventId = generateSecureUuidV4();
      const result = await submitTraditionalAttendance({
        clientEventId,
        assignmentId: selectedAssignment.id,
        targetEmployeeId: selectedAssignment.employee_id,
        attendanceType,
        clientTimestamp: parsedIso,
        sourceReference,
      });

      const empName =
        selectedAssignment.employee_name ?? `Pegawai #${selectedAssignment.employee_id}`;
      setSubmitSuccess(
        result.status === 'duplicate'
          ? `Absensi tradisional untuk ${empName} sudah tercatat sebelumnya (idempotent).`
          : `Absensi tradisional ${empName} berhasil disimpan (${roleInfo.outcomeLabel}).`,
      );
      setSourceReference('');
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiClientError && err.isNetworkError) {
        setSubmitError(
          'Koneksi terputus saat mengirim pencatatan tradisional tim. Periksa daftar absensi proyek sebelum mencoba lagi.',
        );
      } else if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSubmitError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setSubmitError('Gagal mengirim pencatatan absensi tradisional tim.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const getDraftForRecord = (rec: AttendanceRecord): ResubmitDraft => {
    const existing = drafts[rec.id];
    if (existing) return existing;
    return {
      localDatetime: formatDatetimeLocalInProjectTz(rec.client_timestamp, rec.timezone),
      sourceReference: rec.source_reference ?? '',
      reason: '',
    };
  };

  const updateDraft = (id: string, rec: AttendanceRecord, patch: Partial<ResubmitDraft>) => {
    const base = getDraftForRecord(rec);
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...base, ...patch },
    }));
  };

  const handleResubmit = async (rec: AttendanceRecord) => {
    if (!isOnline || resubmittingId) return;
    setResubmitError(null);
    setResubmitSuccess(null);
    setStaleRevisionAlert(false);

    const draft = getDraftForRecord(rec);
    const nextIso = parseDatetimeLocalInProjectTz(draft.localDatetime, rec.timezone);
    const cleanRef = draft.sourceReference.trim();
    const oldIsoMs = Date.parse(rec.client_timestamp);
    const nextIsoMs = nextIso ? Date.parse(nextIso) : NaN;
    const tsChanged = Boolean(nextIso && Number.isFinite(nextIsoMs) && nextIsoMs !== oldIsoMs);
    const refChanged = cleanRef !== (rec.source_reference ?? '').trim();

    if (!tsChanged && !refChanged) {
      setResubmitError(
        'Ubah jam absensi atau referensi sumber terlebih dahulu sebelum mengajukan ulang.',
      );
      return;
    }

    setResubmittingId(rec.id);
    try {
      await resubmitOperatorProposal({
        attendanceId: rec.id,
        expectedRevisionNo: rec.revision_no ?? 1,
        reason: draft.reason,
        ...(tsChanged && nextIso ? { clientTimestamp: nextIso } : {}),
        ...(refChanged ? { sourceReference: cleanRef } : {}),
      });
      setResubmitSuccess(
        'Proposal berhasil diperbarui dan diajukan kembali untuk review Supervisor proyek.',
      );
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'STALE_REVISION_CONFLICT') {
          setStaleRevisionAlert(true);
        }
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setResubmitError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setResubmitError('Gagal mengajukan ulang proposal absensi.');
      }
    } finally {
      setResubmittingId(null);
    }
  };

  return (
    <div className="page-stack">
      {!isOnline ? (
        <section className="banner banner--warn" role="alert">
          <div>
            <strong>Mode Offline:</strong> Pencatatan tradisional tim & ajukan ulang proposal
            memerlukan koneksi server aktif. Antrean pribadi Anda tetap aman di halaman Beranda.
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Buka Beranda
          </button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="team-entry-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Pencatatan Tradisional Tim</p>
            <h2 id="team-entry-heading" className="card__title">
              Catat Absensi Anggota Proyek
            </h2>
          </div>
          <StatusBadge label={roleInfo.sourceLabel} tone="info" />
        </div>

        <p className="card__desc">
          Status hasil server: <strong>{roleInfo.outcomeLabel}</strong>. Pencatatan untuk diri
          sendiri otomatis disembunyikan sesuai kebijakan anti self-approval.
        </p>

        {loading ? (
          <div className="empty-state" role="status" aria-busy="true">
            <p className="empty-state__title">Memuat Daftar Anggota Proyek…</p>
            <p className="empty-state__desc">Mengambil penugasan aktif dari server.</p>
          </div>
        ) : loadError ? (
          <div className="alert alert--err" role="alert">
            <p>{loadError}</p>
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary"
                disabled={!isOnline}
                onClick={() => void refreshAll()}
              >
                Muat Ulang Data
              </button>
            </div>
          </div>
        ) : teamAssignments.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">Belum Ada Anggota Tim Aktif</p>
            <p className="empty-state__desc">
              Tidak ditemukan penugasan aktif milik pegawai lain di proyek Anda saat ini.
            </p>
          </div>
        ) : (
          <div className="auth-form">
            <label className="form-field">
              <span className="form-label">Pegawai & Proyek Target</span>
              <select
                className="attendance__select"
                value={selectedAssignment?.id ?? ''}
                disabled={submitting || !isOnline}
                onChange={(e) => setSelectedAssignmentId(e.target.value)}
              >
                {teamAssignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.employee_name ?? `Pegawai #${a.employee_id}`} — {a.project_code} (
                    {a.company_code}) [{formatFieldRoleLabel(a.field_role)}]
                  </option>
                ))}
              </select>
            </label>

            <label className="form-field">
              <span className="form-label">Jenis Absensi</span>
              <select
                className="attendance__select"
                value={attendanceType}
                disabled={submitting || !isOnline}
                onChange={(e) =>
                  setAttendanceType(e.target.value === 'check_out' ? 'check_out' : 'check_in')
                }
              >
                <option value="check_in">Check-In</option>
                <option value="check_out">Check-Out</option>
              </select>
            </label>

            <label className="form-field">
              <span className="form-label">Waktu Absensi ({projectTz})</span>
              <input
                type="datetime-local"
                className="form-input"
                value={localDatetime}
                disabled={submitting || !isOnline}
                onChange={(e) => setLocalDatetime(e.target.value)}
              />
            </label>

            <label className="form-field">
              <span className="form-label">Referensi Sumber Wajib (Buku Hadir / Sheet)</span>
              <input
                type="text"
                className="form-input"
                placeholder="Contoh: Buku Hadir Proyek #12 Hal. 3"
                value={sourceReference}
                maxLength={200}
                disabled={submitting || !isOnline}
                onChange={(e) => setSourceReference(e.target.value)}
              />
            </label>

            {submitError ? (
              <div className="alert alert--err" role="alert">
                {submitError}
              </div>
            ) : null}
            {submitSuccess ? (
              <div className="alert alert--ok" role="status">
                {submitSuccess}
              </div>
            ) : null}

            <button
              type="button"
              className="btn btn--primary btn--block"
              disabled={!isOnline || submitting}
              onClick={() => void handleTraditionalSubmit()}
            >
              {submitting ? 'Mengirim Pencatatan…' : 'Simpan Pencatatan Tradisional'}
            </button>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="rejected-proposals-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Operator Komputer (`operator_resubmit`)</p>
            <h2 id="rejected-proposals-heading" className="card__title">
              Proposal Ditolak Perlu Perbaikan
            </h2>
          </div>
          <StatusBadge
            label={`${rejectedProposals.length} Item`}
            tone={rejectedProposals.length > 0 ? 'warn' : 'ok'}
          />
        </div>

        {resubmitError ? (
          <div className="alert alert--err attendance__spacer" role="alert">
            <p>{resubmitError}</p>
            {staleRevisionAlert ? (
              <div className="card__footer">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={!isOnline || loading}
                  onClick={() => void refreshAll()}
                >
                  Muat Ulang Data Terbaru
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {resubmitSuccess ? (
          <div className="alert alert--ok attendance__spacer" role="status">
            {resubmitSuccess}
          </div>
        ) : null}

        {loading ? (
          <div className="empty-state" role="status" aria-busy="true">
            <p className="empty-state__title">Memeriksa Proposal Ditolak…</p>
          </div>
        ) : rejectedProposals.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">Tidak Ada Proposal Ditolak</p>
            <p className="empty-state__desc">
              Semua proposal yang Anda ajukan tidak ada yang berstatus ditolak saat ini.
            </p>
          </div>
        ) : (
          <ul className="assignment-list">
            {rejectedProposals.map((rec) => {
              const draft = getDraftForRecord(rec);
              const isBusy = resubmittingId === rec.id;
              return (
                <li key={rec.id} className="assignment-item">
                  <div className="assignment-item__head">
                    <div>
                      <strong className="assignment-item__name">
                        {rec.employee_name ?? `Pegawai #${rec.employee_id}`}
                      </strong>
                      <div className="assignment-item__code mono">
                        {rec.work_date} •{' '}
                        {rec.attendance_type === 'check_in' ? 'Check-In' : 'Check-Out'}{' '}
                        {formatTimeInProjectTz(rec.client_timestamp, rec.timezone)} (Rev{' '}
                        {rec.revision_no ?? 1})
                      </div>
                    </div>
                    <StatusBadge label="Ditolak" tone="err" />
                  </div>

                  {rec.review_reason ? (
                    <p className="attendance__hint" role="alert">
                      Alasan Penolakan: {rec.review_reason}
                      {rec.reviewed_by ? ` (oleh ${rec.reviewed_by})` : ''}
                    </p>
                  ) : null}

                  <div className="auth-form attendance__spacer">
                    <label className="form-field">
                      <span className="form-label">Perbaiki Jam ({rec.timezone})</span>
                      <input
                        type="datetime-local"
                        className="form-input"
                        value={draft.localDatetime}
                        disabled={!isOnline || isBusy}
                        onChange={(e) =>
                          updateDraft(rec.id, rec, { localDatetime: e.target.value })
                        }
                      />
                    </label>

                    <label className="form-field">
                      <span className="form-label">Perbaiki Referensi Sumber</span>
                      <input
                        type="text"
                        className="form-input"
                        value={draft.sourceReference}
                        maxLength={200}
                        disabled={!isOnline || isBusy}
                        onChange={(e) =>
                          updateDraft(rec.id, rec, { sourceReference: e.target.value })
                        }
                      />
                    </label>

                    <label className="form-field">
                      <span className="form-label">Alasan Pengajuan Ulang (Wajib)</span>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Jelaskan koreksi sesuai catatan Supervisor"
                        value={draft.reason}
                        maxLength={300}
                        disabled={!isOnline || isBusy}
                        onChange={(e) => updateDraft(rec.id, rec, { reason: e.target.value })}
                      />
                    </label>

                    <button
                      type="button"
                      className="btn btn--primary btn--block"
                      disabled={!isOnline || isBusy}
                      onClick={() => void handleResubmit(rec)}
                    >
                      {isBusy ? 'Mengajukan Ulang…' : 'Ajukan Ulang Proposal'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
