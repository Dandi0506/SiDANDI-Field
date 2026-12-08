import { useCallback, useEffect, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { canAccessSupervisorReview } from '../app/navItems.ts';
import { FIELD_ROUTES } from '../app/router.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { SupervisorCorrectionCard } from '../components/SupervisorCorrectionCard.tsx';
import { SupervisorReviewCard } from '../components/SupervisorReviewCard.tsx';
import { mapFieldErrorToUx, type FieldErrorUx } from '../domain/fieldErrors.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import { fetchFieldAssignments } from '../services/fieldDataService.ts';
import {
  fetchScopedAttendances,
  filterAuthorityCorrectionRecords,
  filterSupervisorReviewQueue,
  submitAttendanceReview,
  submitDataCorrection,
} from '../services/fieldWorkflowService.ts';
import type { AttendanceRecord } from '../types/attendance.ts';
import type { FieldAssignment } from '../types/field.ts';

export interface SupervisorReviewPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
}

type SourceFilterKind = 'all' | 'field_pwa_offline_sync' | 'operator_proposal';

interface ProjectOption {
  readonly projectId: number;
  readonly label: string;
}

function collectProjectOptions(
  assignments: ReadonlyArray<FieldAssignment>,
  records: ReadonlyArray<AttendanceRecord>,
  callerUsername: string,
  callerEmployeeId: number | null,
): ReadonlyArray<ProjectOption> {
  const map = new Map<number, string>();
  const cleanUser = callerUsername.trim().toLowerCase();

  for (const a of assignments) {
    if (a.status !== 'active') continue;
    const isSupByUsername =
      Boolean(cleanUser) && (a.supervisor_username ?? '').trim().toLowerCase() === cleanUser;
    const isSupByRole =
      callerEmployeeId !== null &&
      a.employee_id === callerEmployeeId &&
      a.field_role === 'supervisor_engineer';
    if ((isSupByUsername || isSupByRole) && !map.has(a.project_id)) {
      map.set(a.project_id, `${a.project_code} — ${a.project_name}`);
    }
  }

  for (const r of records) {
    if (r.project_id && !map.has(r.project_id)) {
      const label = r.project_code
        ? `${r.project_code}${r.project_name ? ` — ${r.project_name}` : ''}`
        : `Proyek #${r.project_id}`;
      map.set(r.project_id, label);
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([projectId, label]) => ({ projectId, label }));
}

export function SupervisorReviewPage({
  fieldContext,
  isOnline,
  onNavigate,
}: SupervisorReviewPageProps) {
  const { phase, identity } = fieldContext;
  const authorized = canAccessSupervisorReview(identity);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<FieldErrorUx | null>(null);
  const [assignments, setAssignments] = useState<ReadonlyArray<FieldAssignment>>([]);
  const [pendingRecords, setPendingRecords] = useState<ReadonlyArray<AttendanceRecord>>([]);
  const [authorityRecords, setAuthorityRecords] = useState<ReadonlyArray<AttendanceRecord>>([]);

  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilterKind>('all');

  const [busyReviewId, setBusyReviewId] = useState<string | null>(null);
  const [reviewErrors, setReviewErrors] = useState<Readonly<Record<string, FieldErrorUx>>>({});
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);

  const [busyCorrectionId, setBusyCorrectionId] = useState<string | null>(null);
  const [correctionErrors, setCorrectionErrors] = useState<
    Readonly<Record<string, FieldErrorUx>>
  >({});
  const [correctionSuccess, setCorrectionSuccess] = useState<string | null>(null);

  const selectedProjectNumeric =
    selectedProjectId !== 'all' && /^\d+$/.test(selectedProjectId)
      ? Number(selectedProjectId)
      : undefined;

  const applyFetchedData = useCallback(
    (
      asnRes: ReadonlyArray<FieldAssignment>,
      pendingRes: ReadonlyArray<AttendanceRecord>,
      authorityRes: ReadonlyArray<AttendanceRecord>,
    ) => {
      setAssignments(asnRes);
      setPendingRecords(filterSupervisorReviewQueue(pendingRes));
      setAuthorityRecords(filterAuthorityCorrectionRecords(authorityRes));
    },
    [],
  );

  const mapThrownError = (err: unknown, fallback: string): FieldErrorUx => {
    if (err instanceof ApiClientError) {
      return mapFieldErrorToUx({
        status: err.status,
        code: err.code,
        fallbackMessage: err.message,
      });
    }
    return mapFieldErrorToUx({ fallbackMessage: fallback });
  };

  const refreshAll = useCallback(
    async (projectIdOverride?: number) => {
      if (!authorized) return;
      const filterProj = projectIdOverride ?? selectedProjectNumeric;
      setLoading(true);
      setLoadError(null);
      try {
        const [asnRes, pendingRes, authorityRes] = await Promise.all([
          fetchFieldAssignments(),
          fetchScopedAttendances({
            reviewStatus: 'pending',
            ...(filterProj ? { projectId: filterProj } : {}),
          }),
          fetchScopedAttendances({
            reviewStatus: 'recorded_by_authority',
            ...(filterProj ? { projectId: filterProj } : {}),
          }),
        ]);
        applyFetchedData(asnRes, pendingRes, authorityRes);
      } catch (err) {
        setLoadError(
          mapThrownError(err, 'Gagal memuat antrean review dan koreksi absensi tim.'),
        );
      } finally {
        setLoading(false);
      }
    },
    [authorized, selectedProjectNumeric, applyFetchedData],
  );

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    Promise.all([
      fetchFieldAssignments(),
      fetchScopedAttendances({
        reviewStatus: 'pending',
        ...(selectedProjectNumeric ? { projectId: selectedProjectNumeric } : {}),
      }),
      fetchScopedAttendances({
        reviewStatus: 'recorded_by_authority',
        ...(selectedProjectNumeric ? { projectId: selectedProjectNumeric } : {}),
      }),
    ])
      .then(([asnRes, pendingRes, authorityRes]) => {
        if (!active) return;
        setLoadError(null);
        applyFetchedData(asnRes, pendingRes, authorityRes);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          mapThrownError(err, 'Gagal memuat antrean review dan koreksi absensi tim.'),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authorized, selectedProjectNumeric, applyFetchedData]);

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Supervisor Proyek</p>
          <h2 className="card__title">Memuat Identitas Supervisor…</h2>
          <p className="card__desc">
            Memeriksa otorisasi review & cakupan proyek Anda.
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
          <h2 className="card__title">Halaman Review Tim Khusus Supervisor Proyek</h2>
          <p className="card__desc">
            Sesuai kebijakan OOD-3.2-1 Opsi A, hanya Supervisor proyek terkait yang berwenang
            mereview absensi offline pekerja dan proposal Operator Komputer.
          </p>
          <div className="card__footer">
            <button
              type="button"
              className="btn btn--primary btn--block review-btn"
              onClick={() => onNavigate(FIELD_ROUTES.home)}
            >
              Kembali ke Beranda
            </button>
          </div>
        </section>
      </div>
    );
  }

  const projectOptions = collectProjectOptions(
    assignments,
    [...pendingRecords, ...authorityRecords],
    identity.username,
    identity.employeeId,
  );

  const offlineCount = pendingRecords.filter(
    (r) => r.attendance_source === 'field_pwa_offline_sync',
  ).length;
  const proposalCount = pendingRecords.filter(
    (r) => r.attendance_source === 'operator_proposal',
  ).length;

  const visiblePending =
    sourceFilter === 'all'
      ? pendingRecords
      : pendingRecords.filter((r) => r.attendance_source === sourceFilter);

  const handleReviewDecision = async (
    attendanceId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ) => {
    if (!isOnline || busyReviewId !== null) return;
    const target = pendingRecords.find((r) => r.id === attendanceId);
    const empName = target?.employee_name ?? `Pegawai #${target?.employee_id ?? ''}`;

    setBusyReviewId(attendanceId);
    setReviewSuccess(null);
    setReviewErrors((prev) => {
      const next = { ...prev };
      delete next[attendanceId];
      return next;
    });

    try {
      await submitAttendanceReview({
        attendanceId,
        decision,
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
      });
      setReviewSuccess(
        decision === 'approved'
          ? `Absensi ${empName} berhasil disetujui.`
          : `Absensi ${empName} berhasil ditolak dengan alasan tercatat.`,
      );
      await refreshAll();
    } catch (err) {
      const ux = mapThrownError(err, 'Gagal mengirim keputusan review absensi.');
      setReviewErrors((prev) => ({ ...prev, [attendanceId]: ux }));
    } finally {
      setBusyReviewId(null);
    }
  };

  const handleSubmitCorrection = async (input: {
    readonly attendanceId: string;
    readonly expectedRevisionNo: number;
    readonly reason: string;
    readonly clientTimestamp?: string;
    readonly sourceReference?: string;
  }): Promise<boolean> => {
    if (!isOnline || busyCorrectionId !== null) return false;
    const target = authorityRecords.find((r) => r.id === input.attendanceId);
    const empName = target?.employee_name ?? `Pegawai #${target?.employee_id ?? ''}`;

    setBusyCorrectionId(input.attendanceId);
    setCorrectionSuccess(null);
    setCorrectionErrors((prev) => {
      const next = { ...prev };
      delete next[input.attendanceId];
      return next;
    });

    try {
      const res = await submitDataCorrection(input);
      const nextRev = res.record?.revision_no ?? input.expectedRevisionNo + 1;
      setCorrectionSuccess(
        `Koreksi catatan otoritatif ${empName} berhasil disimpan (Rev ${nextRev}).`,
      );
      await refreshAll();
      return true;
    } catch (err) {
      const ux = mapThrownError(err, 'Gagal menyimpan koreksi catatan otoritatif.');
      setCorrectionErrors((prev) => ({ ...prev, [input.attendanceId]: ux }));
      return false;
    } finally {
      setBusyCorrectionId(null);
    }
  };

  const hasActiveFilter = selectedProjectId !== 'all' || sourceFilter !== 'all';

  return (
    <div className="page-stack">
      {!isOnline ? (
        <section className="banner banner--warn" role="alert">
          <div>
            <strong>Mode Offline:</strong> Keputusan review dan koreksi catatan otoritatif
            memerlukan koneksi server aktif. Antrean pribadi Anda tetap aman di halaman Beranda.
          </div>
          <button
            type="button"
            className="btn btn--secondary review-btn"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Buka Beranda
          </button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="supervisor-review-header">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Supervisor Proyek</p>
            <h1 id="supervisor-review-header" className="card__title">
              Review &amp; Koreksi Absensi Tim
            </h1>
          </div>
          <StatusBadge
            label={`${pendingRecords.length} Pending`}
            tone={pendingRecords.length > 0 ? 'warn' : 'ok'}
          />
        </div>

        <p className="card__desc">
          Tinjau catatan absensi offline pekerja serta proposal Operator Komputer satu per satu,
          atau koreksi catatan otoritatif dalam cakupan proyek Anda.
        </p>

        <div className="review-filter-bar attendance__spacer">
          <label className="form-field">
            <span className="form-label">Filter Proyek</span>
            <select
              className="attendance__select"
              value={selectedProjectId}
              disabled={loading || busyReviewId !== null || busyCorrectionId !== null}
              onChange={(e) => setSelectedProjectId(e.target.value)}
            >
              <option value="all">Semua Proyek dalam Cakupan</option>
              {projectOptions.map((opt) => (
                <option key={opt.projectId} value={String(opt.projectId)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <div className="form-field">
            <span className="form-label">Jenis Sumber Antrean</span>
            <div className="review-source-tabs" role="group" aria-label="Filter sumber review">
              <button
                type="button"
                className={
                  sourceFilter === 'all'
                    ? 'review-source-tab review-source-tab--active'
                    : 'review-source-tab'
                }
                onClick={() => setSourceFilter('all')}
              >
                Semua ({pendingRecords.length})
              </button>
              <button
                type="button"
                className={
                  sourceFilter === 'field_pwa_offline_sync'
                    ? 'review-source-tab review-source-tab--active'
                    : 'review-source-tab'
                }
                onClick={() => setSourceFilter('field_pwa_offline_sync')}
              >
                Offline PWA ({offlineCount})
              </button>
              <button
                type="button"
                className={
                  sourceFilter === 'operator_proposal'
                    ? 'review-source-tab review-source-tab--active'
                    : 'review-source-tab'
                }
                onClick={() => setSourceFilter('operator_proposal')}
              >
                Proposal Op ({proposalCount})
              </button>
            </div>
          </div>

          <div className="review-card__actions">
            <button
              type="button"
              className="btn btn--secondary review-btn"
              disabled={!isOnline || loading || busyReviewId !== null || busyCorrectionId !== null}
              onClick={() => void refreshAll()}
            >
              {loading ? 'Memuat…' : 'Muat Ulang'}
            </button>
            <button
              type="button"
              className="btn btn--secondary review-btn"
              onClick={() => onNavigate(FIELD_ROUTES.teamEntry)}
            >
              Catat Absensi Tim
            </button>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="review-queue-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Antrean Review Single-Item</p>
            <h2 id="review-queue-heading" className="card__title">
              Menunggu Persetujuan Supervisor
            </h2>
          </div>
          <StatusBadge
            label={`${visiblePending.length} Item`}
            tone={visiblePending.length > 0 ? 'warn' : 'ok'}
          />
        </div>

        {reviewSuccess ? (
          <div className="alert alert--ok attendance__spacer" role="status">
            {reviewSuccess}
          </div>
        ) : null}

        {loading ? (
          <div className="empty-state" role="status" aria-busy="true">
            <p className="empty-state__title">Memuat Antrean Review Tim…</p>
            <p className="empty-state__desc">Mengambil data absensi pending dari server.</p>
          </div>
        ) : loadError ? (
          <div className="alert alert--err" role="alert">
            <p>
              <strong>{loadError.title}:</strong> {loadError.message} {loadError.guidance}
            </p>
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary review-btn"
                disabled={!isOnline}
                onClick={() => void refreshAll()}
              >
                Coba Lagi
              </button>
            </div>
          </div>
        ) : visiblePending.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">
              {hasActiveFilter ? 'Tidak Ada Item pada Filter Ini' : 'Antrean Review Kosong'}
            </p>
            <p className="empty-state__desc">
              {hasActiveFilter
                ? 'Coba ubah filter proyek atau pilih "Semua" pada jenis sumber antrean.'
                : 'Semua catatan absensi offline dan proposal Operator pada proyek Anda sudah selesai direview.'}
            </p>
            {hasActiveFilter ? (
              <div className="card__footer">
                <button
                  type="button"
                  className="btn btn--secondary review-btn"
                  onClick={() => {
                    setSelectedProjectId('all');
                    setSourceFilter('all');
                  }}
                >
                  Tampilkan Semua Antrean
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <ul className="assignment-list">
            {visiblePending.map((rec) => (
              <SupervisorReviewCard
                key={rec.id}
                record={rec}
                callerIdentity={identity}
                isOnline={isOnline}
                isBusy={busyReviewId === rec.id}
                anyBusy={busyReviewId !== null || busyCorrectionId !== null}
                itemError={reviewErrors[rec.id] ?? null}
                onApprove={(id, note) => handleReviewDecision(id, 'approved', note)}
                onReject={(id, reason) => handleReviewDecision(id, 'rejected', reason)}
                onReloadLatest={() => refreshAll()}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="authority-correction-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Koreksi Data Otoritas</p>
            <h2 id="authority-correction-heading" className="card__title">
              Catatan Otoritatif Proyek
            </h2>
          </div>
          <StatusBadge label={`${authorityRecords.length} Tercatat`} tone="info" />
        </div>

        <p className="card__desc">
          Koreksi hanya dapat mengubah jam absensi (tetap pada tanggal lokal yang sama, maks. 18
          jam pasangan) atau referensi sumber dengan menyertakan alasan wajib.
        </p>

        {correctionSuccess ? (
          <div className="alert alert--ok attendance__spacer" role="status">
            {correctionSuccess}
          </div>
        ) : null}

        {loading ? (
          <div className="empty-state" role="status" aria-busy="true">
            <p className="empty-state__title">Memuat Catatan Otoritatif…</p>
          </div>
        ) : loadError ? null : authorityRecords.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">Belum Ada Catatan Otoritatif untuk Dikoreksi</p>
            <p className="empty-state__desc">
              Pencatatan baru Supervisor (`supervisor_entry`) dapat dibuat melalui halaman Catat
              Tim.
            </p>
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--secondary review-btn"
                onClick={() => onNavigate(FIELD_ROUTES.teamEntry)}
              >
                Catat Absensi Tim
              </button>
            </div>
          </div>
        ) : (
          <ul className="assignment-list">
            {authorityRecords.map((rec) => (
              <SupervisorCorrectionCard
                key={rec.id}
                record={rec}
                isOnline={isOnline}
                isBusy={busyCorrectionId === rec.id}
                anyBusy={busyReviewId !== null || busyCorrectionId !== null}
                itemError={correctionErrors[rec.id] ?? null}
                onSubmitCorrection={handleSubmitCorrection}
                onReloadLatest={() => refreshAll()}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
