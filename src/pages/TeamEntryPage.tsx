import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { canAccessTeamEntry } from '../app/navItems.ts';
import { FIELD_ROUTES } from '../app/router.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import { TeamListSkeleton } from '../components/FieldSkeletons.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  formatDatetimeLocalInProjectTz,
  formatReadableDateId,
  formatTimeInProjectTz,
  formatTimezoneLabel,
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

  const initialTz = fieldContext.selectedAssignment?.project_timezone || 'Asia/Jakarta';
  const [loading, setLoading] = useState<boolean>(() => isOnline);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamAssignments, setTeamAssignments] = useState<ReadonlyArray<FieldAssignment>>([]);
  const [rejectedProposals, setRejectedProposals] = useState<ReadonlyArray<AttendanceRecord>>([]);

  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const selectedAssignmentIdRef = useRef('');
  const [attendanceType, setAttendanceType] = useState<AttendanceType>('check_in');
  const [localDatetime, setLocalDatetime] = useState(() =>
    formatDatetimeLocalInProjectTz(new Date().toISOString(), initialTz),
  );
  const userEditedDatetimeRef = useRef(false);
  const [sourceReference, setSourceReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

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
      const matched = team.find((a) => a.id === selectedAssignmentIdRef.current) ?? team[0];
      const nextId = matched?.id ?? '';
      selectedAssignmentIdRef.current = nextId;
      setSelectedAssignmentId(nextId);
      if (!userEditedDatetimeRef.current && matched?.project_timezone) {
        setLocalDatetime(
          formatDatetimeLocalInProjectTz(new Date().toISOString(), matched.project_timezone),
        );
      }

      const ownRejected = rawAttendances.filter((rec) =>
        isOwnRejectedOperatorProposal(rec, callerUsername),
      );
      setRejectedProposals(ownRejected);
    },
    [callerEmployeeId, callerUsername],
  );

  const refreshAll = useCallback(async () => {
    if (!authorized || !isOnline) return;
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
        setLoadError('Gagal memuat daftar anggota proyek.');
      }
    } finally {
      setLoading(false);
    }
  }, [authorized, isOnline, applyLoadedData]);

  useEffect(() => {
    if (!authorized || !isOnline) return;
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
          setLoadError('Gagal memuat daftar anggota proyek.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authorized, isOnline, applyLoadedData]);

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" aria-label="Mempersiapkan pencatatan tim">
          <TeamListSkeleton count={2} />
        </section>
      </div>
    );
  }

  if (!identity || !authorized) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <h2 className="card__title">Halaman Khusus Petugas Proyek</h2>
          <p className="card__desc">
            Menu ini tersedia untuk Operator Komputer, Supervisor proyek, atau Admin perusahaan
            terkait.
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  const selectedAssignment =
    teamAssignments.find((a) => a.id === selectedAssignmentId) ?? teamAssignments[0] ?? null;
  const projectTz = selectedAssignment?.project_timezone ?? 'Asia/Jakarta';
  const tzLabel = formatTimezoneLabel(projectTz);
  const roleInfo = resolveEffectiveTraditionalRoleLabel(identity);

  const handleTraditionalSubmit = async () => {
    if (!selectedAssignment || submitting || !isOnline) return;
    setSubmitError(null);
    setSubmitSuccess(null);

    const parsedIso = parseDatetimeLocalInProjectTz(localDatetime, projectTz);
    if (!parsedIso) {
      setSubmitError('Pastikan tanggal dan jam terisi lengkap.');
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

      const empName = selectedAssignment.employee_name ?? 'Pegawai terpilih';
      setSubmitSuccess(
        result.status === 'duplicate'
          ? `Kehadiran untuk ${empName} sudah tercatat sebelumnya.`
          : `Kehadiran ${empName} tersimpan (${roleInfo.outcomeLabel}).`,
      );
      setSourceReference('');
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiClientError && err.isNetworkError) {
        setSubmitError(
          'Koneksi terputus saat mengirim data. Periksa riwayat proyek sebelum mencoba lagi.',
        );
      } else if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSubmitError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setSubmitError('Gagal menyimpan catatan kehadiran tim.');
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
        'Ubah jam kehadiran atau catatan buku hadir sebelum mengirim ulang.',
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
        'Perbaikan dikirim ulang untuk diperiksa Supervisor.',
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
        setResubmitError('Gagal mengirim ulang perbaikan.');
      }
    } finally {
      setResubmittingId(null);
    }
  };

  return (
    <div className="page-stack">
      {!isOnline ? (
        <section className="banner banner--warn" role="alert">
          <span>Pencatatan anggota tim membutuhkan koneksi internet aktif.</span>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Beranda
          </button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="team-entry-heading">
        <div className="section-head">
          <h2 id="team-entry-heading" className="card__title">
            Catat Kehadiran Tim
          </h2>
          <StatusBadge label={roleInfo.sourceLabel} tone="info" />
        </div>

        <p className="card__desc">
          {roleInfo.outcomeLabel}. Catatan untuk akun Anda sendiri dikelola di menu Absen.
        </p>

        {loading && isOnline ? (
          <TeamListSkeleton count={1} />
        ) : loadError ? (
          <div className="alert alert--err" role="alert">
            <p>{loadError}</p>
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary btn--compact"
                disabled={!isOnline}
                onClick={() => void refreshAll()}
              >
                Muat Ulang
              </button>
            </div>
          </div>
        ) : !isOnline && teamAssignments.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__desc" role="status">
              Daftar anggota tim tidak tersedia saat perangkat offline. Hubungkan ke internet lalu
              muat ulang.
            </p>
          </div>
        ) : teamAssignments.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__desc">
              Belum ada rekan tim aktif di proyek Anda saat ini.
            </p>
          </div>
        ) : (
          <div className="auth-form">
            <label className="form-field">
              <span className="form-label">Pegawai &amp; Proyek</span>
              <select
                className="attendance__select"
                value={selectedAssignment?.id ?? ''}
                disabled={submitting || !isOnline}
                onChange={(e) => {
                  const nextId = e.target.value;
                  selectedAssignmentIdRef.current = nextId;
                  setSelectedAssignmentId(nextId);
                  if (!userEditedDatetimeRef.current) {
                    const nextAsn = teamAssignments.find((a) => a.id === nextId);
                    if (nextAsn?.project_timezone) {
                      setLocalDatetime(
                        formatDatetimeLocalInProjectTz(
                          new Date().toISOString(),
                          nextAsn.project_timezone,
                        ),
                      );
                    }
                  }
                }}
              >
                {teamAssignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.employee_name ?? 'Pegawai'} — {a.project_code} ({a.company_code}) [
                    {formatFieldRoleLabel(a.field_role)}]
                  </option>
                ))}
              </select>
            </label>

            <label className="form-field">
              <span className="form-label">Jenis Kehadiran</span>
              <select
                className="attendance__select"
                value={attendanceType}
                disabled={submitting || !isOnline}
                onChange={(e) =>
                  setAttendanceType(e.target.value === 'check_out' ? 'check_out' : 'check_in')
                }
              >
                <option value="check_in">Absen Masuk</option>
                <option value="check_out">Absen Pulang</option>
              </select>
            </label>

            <label className="form-field">
              <span className="form-label">Waktu ({tzLabel})</span>
              <input
                type="datetime-local"
                className="form-input"
                value={localDatetime}
                disabled={submitting || !isOnline}
                onChange={(e) => {
                  userEditedDatetimeRef.current = true;
                  setLocalDatetime(e.target.value);
                }}
              />
            </label>

            <label className="form-field">
              <span className="form-label">Catatan Buku Hadir / Referensi</span>
              <input
                type="text"
                className="form-input"
                placeholder="Contoh: Buku Hadir Hal. 3"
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
              {submitting ? 'Menyimpan…' : 'Simpan Kehadiran Tim'}
            </button>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="rejected-proposals-heading">
        <div className="section-head">
          <h2 id="rejected-proposals-heading" className="card__title">
            Perlu Diperbaiki ({rejectedProposals.length})
          </h2>
        </div>

        {resubmitError ? (
          <div className="alert alert--err attendance__spacer" role="alert">
            <p>{resubmitError}</p>
            {staleRevisionAlert ? (
              <div className="card__footer">
                <button
                  type="button"
                  className="btn btn--secondary btn--compact"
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

        {loading && isOnline ? (
          <TeamListSkeleton count={1} />
        ) : !isOnline && rejectedProposals.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__desc" role="status">
              Daftar catatan yang perlu diperbaiki tidak tersedia saat perangkat offline.
            </p>
          </div>
        ) : rejectedProposals.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__desc">
              Tidak ada catatan yang perlu diperbaiki saat ini.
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
                        {rec.employee_name ?? 'Pegawai'}
                      </strong>
                      <div className="assignment-item__code">
                        {formatReadableDateId(rec.work_date)} ·{' '}
                        {rec.attendance_type === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'}{' '}
                        {formatTimeInProjectTz(rec.client_timestamp, rec.timezone)}
                      </div>
                    </div>
                    <StatusBadge label="Ditolak" tone="err" />
                  </div>

                  {rec.review_reason ? (
                    <p className="attendance__hint" role="alert">
                      Alasan: {rec.review_reason}
                      {rec.reviewed_by ? ` (${rec.reviewed_by})` : ''}
                    </p>
                  ) : null}

                  <div className="auth-form attendance__spacer">
                    <label className="form-field">
                      <span className="form-label">
                        Jam ({formatTimezoneLabel(rec.timezone)})
                      </span>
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
                      <span className="form-label">Catatan Buku Hadir</span>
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
                      <span className="form-label">Keterangan Perbaikan</span>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Jelaskan perbaikan Anda"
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
                      {isBusy ? 'Mengirim…' : 'Kirim Ulang'}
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
