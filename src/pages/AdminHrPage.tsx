import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { canAccessAdminPanel } from '../app/navItems.ts';
import { FIELD_ROUTES } from '../app/router.ts';
import { TeamListSkeleton } from '../components/FieldSkeletons.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  formatReadableDateId,
  formatReviewStatusLabel,
  formatTimeInProjectTz,
} from '../domain/attendanceState.ts';
import { mapFieldErrorToUx, type FieldErrorUx } from '../domain/fieldErrors.ts';
import { formatGlobalRoleLabel } from '../types/field.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import { SupervisorCorrectionCard } from '../components/SupervisorCorrectionCard.tsx';
import {
  fetchFieldSummary,
  fetchScopedAttendances,
  filterAdminReopenedCorrectionRecords,
  filterReopenableAttendances,
  reopenAttendanceRecord,
  submitDataCorrection,
} from '../services/fieldWorkflowService.ts';
import type { AttendanceRecord, FieldSummarySnapshot } from '../types/attendance.ts';

export interface AdminHrPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
  readonly initialSummary?: FieldSummarySnapshot | null;
  readonly initialAttendances?: ReadonlyArray<AttendanceRecord>;
  readonly loadSummary?: typeof fetchFieldSummary;
  readonly loadAttendances?: typeof fetchScopedAttendances;
  readonly submitReopen?: typeof reopenAttendanceRecord;
  readonly submitCorrection?: typeof submitDataCorrection;
}

type ReopenStatusFilter = 'all' | 'approved' | 'rejected';

function getTodayJakartaYmd(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getMonthStartYmd(ymd: string): string {
  return ymd.length >= 7 ? `${ymd.slice(0, 7)}-01` : ymd;
}

function formatTotalDuration(totalMinutes: number): string {
  const safeMins = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safeMins / 60);
  const mins = safeMins % 60;
  if (hours === 0) return `${mins} menit`;
  if (mins === 0) return `${hours} jam`;
  return `${hours} jam ${mins} menit`;
}

function mapAdminError(err: unknown, fallback: string): FieldErrorUx {
  if (err instanceof ApiClientError) {
    return mapFieldErrorToUx({
      status: err.status,
      code: err.code,
      fallbackMessage: err.message,
    });
  }
  return mapFieldErrorToUx({ fallbackMessage: fallback });
}

export function AdminHrPage({
  fieldContext,
  isOnline,
  onNavigate,
  initialSummary,
  initialAttendances,
  loadSummary = fetchFieldSummary,
  loadAttendances = fetchScopedAttendances,
  submitReopen = reopenAttendanceRecord,
  submitCorrection = submitDataCorrection,
}: AdminHrPageProps) {
  const { phase, identity, selectedAssignment } = fieldContext;
  const authorized = canAccessAdminPanel(identity);

  const todayYmd = getTodayJakartaYmd();
  const [fromDate, setFromDate] = useState<string>(() => getMonthStartYmd(todayYmd));
  const [toDate, setToDate] = useState<string>(todayYmd);

  const membershipCompanies = identity?.memberships ?? [];
  const adminMembershipCompanies = membershipCompanies.filter((m) => {
    const eff = m.effectiveRole.trim().toLowerCase();
    return eff === 'admin' || eff === 'dev';
  });
  const selectableCompanies =
    adminMembershipCompanies.length > 0 ? adminMembershipCompanies : [];
  const assignmentCompanyIsAdmin =
    selectedAssignment !== null &&
    selectableCompanies.some((m) => m.companyId === selectedAssignment.company_id);
  const defaultCompany =
    (assignmentCompanyIsAdmin && selectedAssignment ? selectedAssignment.company_id : '') ||
    selectableCompanies[0]?.companyId ||
    '';
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(defaultCompany);

  const activeCompanyId = selectableCompanies.some((m) => m.companyId === selectedCompanyId)
    ? selectedCompanyId
    : defaultCompany;
  const activeCompanyMeta =
    selectableCompanies.find((m) => m.companyId === activeCompanyId) ?? null;

  const hasInitialData = initialSummary !== undefined || initialAttendances !== undefined;
  const [loading, setLoading] = useState<boolean>(() => !hasInitialData && isOnline);
  const [loadError, setLoadError] = useState<FieldErrorUx | null>(null);
  const [summary, setSummary] = useState<FieldSummarySnapshot | null>(initialSummary ?? null);
  const [reopenableRecords, setReopenableRecords] = useState<ReadonlyArray<AttendanceRecord>>(
    () => (initialAttendances ? filterReopenableAttendances(initialAttendances) : []),
  );
  const [reopenedCorrectionRecords, setReopenedCorrectionRecords] = useState<
    ReadonlyArray<AttendanceRecord>
  >(() => (initialAttendances ? filterAdminReopenedCorrectionRecords(initialAttendances) : []));

  const [statusFilter, setStatusFilter] = useState<ReopenStatusFilter>('all');
  const [activeReopenId, setActiveReopenId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState<string>('');
  const [busyReopenId, setBusyReopenId] = useState<string | null>(null);
  const [reopenErrors, setReopenErrors] = useState<Readonly<Record<string, FieldErrorUx>>>({});
  const [reopenSuccess, setReopenSuccess] = useState<string | null>(null);
  const [busyCorrectionId, setBusyCorrectionId] = useState<string | null>(null);
  const [correctionErrors, setCorrectionErrors] = useState<Readonly<Record<string, FieldErrorUx>>>(
    {},
  );
  const [correctionSuccess, setCorrectionSuccess] = useState<string | null>(null);

  const refreshAdminData = useCallback(async () => {
    if (!authorized || !isOnline) return;
    setLoading(true);
    setLoadError(null);
    try {
      const companyOpt = activeCompanyId || undefined;
      const [summaryRes, attendancesRes] = await Promise.all([
        loadSummary({
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          ...(companyOpt ? { companyId: companyOpt } : {}),
        }),
        loadAttendances({
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          ...(companyOpt ? { companyId: companyOpt } : {}),
        }),
      ]);
      setSummary(summaryRes);
      setReopenableRecords(filterReopenableAttendances(attendancesRes));
      setReopenedCorrectionRecords(filterAdminReopenedCorrectionRecords(attendancesRes));
    } catch (err) {
      setLoadError(mapAdminError(err, 'Gagal memuat ringkasan Admin/HR.'));
    } finally {
      setLoading(false);
    }
  }, [authorized, isOnline, activeCompanyId, fromDate, toDate, loadSummary, loadAttendances]);

  useEffect(() => {
    if (!authorized || hasInitialData || !isOnline) return;
    let active = true;
    const companyOpt = activeCompanyId || undefined;
    Promise.all([
      loadSummary({
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
        ...(companyOpt ? { companyId: companyOpt } : {}),
      }),
      loadAttendances({
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
        ...(companyOpt ? { companyId: companyOpt } : {}),
      }),
    ])
      .then(([summaryRes, attendancesRes]) => {
        if (!active) return;
        setLoadError(null);
        setSummary(summaryRes);
        setReopenableRecords(filterReopenableAttendances(attendancesRes));
        setReopenedCorrectionRecords(filterAdminReopenedCorrectionRecords(attendancesRes));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(mapAdminError(err, 'Gagal memuat ringkasan Admin/HR.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    authorized,
    hasInitialData,
    isOnline,
    activeCompanyId,
    fromDate,
    toDate,
    loadSummary,
    loadAttendances,
  ]);

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" aria-label="Memuat panel Admin HR">
          <TeamListSkeleton count={2} />
        </section>
      </div>
    );
  }

  if (phase === 'error' && !identity) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <h2 className="card__title">Gagal Memuat Identitas Admin</h2>
          <p className="card__desc">
            {fieldContext.error?.message ?? 'Koneksi bermasalah saat memuat profil akun Anda.'}
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block review-btn"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  // Note: An office admin with phase === 'unmapped' (employeeId === null) still has access here.
  if (!identity || !authorized) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <h2 className="card__title">Halaman Khusus Admin / HR</h2>
          <p className="card__desc">
            Menu ini khusus bagi Admin atau HR perusahaan untuk melihat rekapitulasi absensi dan
            membuka kembali catatan kehadiran berstatus final.
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block review-btn"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  const handleOpenReopenForm = (attendanceId: string) => {
    setActiveReopenId(attendanceId);
    setReopenReason('');
    setReopenSuccess(null);
    setReopenErrors((prev) => {
      const next = { ...prev };
      delete next[attendanceId];
      return next;
    });
  };

  const handleCancelReopenForm = () => {
    if (busyReopenId !== null) return;
    setActiveReopenId(null);
    setReopenReason('');
  };

  const handleSubmitReopen = async (
    event: FormEvent<HTMLFormElement>,
    record: AttendanceRecord,
  ) => {
    event.preventDefault();
    if (!isOnline || busyReopenId !== null) return;
    const cleanReason = reopenReason.trim();
    if (!cleanReason) {
      setReopenErrors((prev) => ({
        ...prev,
        [record.id]: {
          code: 'VALIDATION_ERROR',
          title: 'Alasan Wajib Diisi',
          message: 'Tuliskan alasan membuka kembali status absensi ini.',
          guidance: 'Contoh: Salah pilih keputusan oleh Supervisor atau perlu verifikasi ulang.',
          retryable: false,
        },
      }));
      return;
    }

    setBusyReopenId(record.id);
    setReopenSuccess(null);
    setReopenErrors((prev) => {
      const next = { ...prev };
      delete next[record.id];
      return next;
    });

    try {
      await submitReopen({
        attendanceId: record.id,
        reason: cleanReason,
        ...(activeCompanyId ? { companyId: activeCompanyId } : {}),
      });
      const targetName = record.employee_name ?? `Pegawai #${record.employee_id}`;
      setReopenSuccess(`Status kehadiran ${targetName} berhasil dibuka kembali menjadi Menunggu Review.`);
      setActiveReopenId(null);
      setReopenReason('');
      await refreshAdminData();
    } catch (err) {
      const ux = mapAdminError(err, 'Gagal membuka kembali catatan kehadiran.');
      setReopenErrors((prev) => ({ ...prev, [record.id]: ux }));
    } finally {
      setBusyReopenId(null);
    }
  };

  const handleSubmitReopenCorrection = async (input: {
    readonly attendanceId: string;
    readonly expectedRevisionNo: number;
    readonly reason: string;
    readonly clientTimestamp?: string;
    readonly sourceReference?: string;
  }): Promise<boolean> => {
    if (!isOnline || busyCorrectionId !== null) return false;
    setBusyCorrectionId(input.attendanceId);
    setCorrectionSuccess(null);
    setCorrectionErrors((prev) => {
      const next = { ...prev };
      delete next[input.attendanceId];
      return next;
    });
    try {
      await submitCorrection({
        ...input,
        ...(activeCompanyId ? { companyId: activeCompanyId } : {}),
      });
      setCorrectionSuccess('Koreksi data kehadiran pada siklus buka ulang berhasil disimpan.');
      await refreshAdminData();
      return true;
    } catch (err) {
      const ux = mapAdminError(err, 'Gagal menyimpan koreksi data kehadiran.');
      setCorrectionErrors((prev) => ({ ...prev, [input.attendanceId]: ux }));
      return false;
    } finally {
      setBusyCorrectionId(null);
    }
  };

  const approvedCount = reopenableRecords.filter((r) => r.review_status === 'approved').length;
  const rejectedCount = reopenableRecords.filter((r) => r.review_status === 'rejected').length;
  const visibleRecords =
    statusFilter === 'all'
      ? reopenableRecords
      : reopenableRecords.filter((r) => r.review_status === statusFilter);

  const summaryIsZero =
    summary !== null &&
    summary.checkIns === 0 &&
    summary.checkOuts === 0 &&
    summary.attendanceBreakdown.recognized.total === 0 &&
    summary.attendanceBreakdown.pending.total === 0 &&
    summary.attendanceBreakdown.rejected.total === 0 &&
    summary.attendanceBreakdown.legacy.total === 0 &&
    summary.timesheetsDraft === 0 &&
    summary.timesheetsSubmitted === 0 &&
    summary.timesheetsApproved === 0 &&
    summary.timesheetsRejected === 0;

  return (
    <div className="page-stack">
      {!isOnline ? (
        <section className="banner banner--warn" role="alert">
          <span>
            Panel Admin HR memerlukan koneksi internet aktif untuk memuat rekap dan membuka ulang
            status absensi.
          </span>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Beranda
          </button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="admin-hr-heading">
        <div className="section-head">
          <div>
            <h1 id="admin-hr-heading" className="card__title">
              Panel Admin &amp; HR
            </h1>
            <p className="card__desc">
              Rekapitulasi kehadiran, timesheet lapangan, dan buka ulang status final.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            disabled={!isOnline || loading || busyReopenId !== null}
            onClick={() => void refreshAdminData()}
          >
            {loading ? 'Memuat…' : 'Muat Ulang'}
          </button>
        </div>

        <div className="admin-filter-grid">
          {selectableCompanies.length > 1 ? (
            <label className="form-field">
              <span className="form-label">Perusahaan</span>
              <select
                className="attendance__select"
                value={activeCompanyId}
                disabled={loading || busyReopenId !== null || busyCorrectionId !== null}
                onChange={(e) => setSelectedCompanyId(e.target.value)}
              >
                {selectableCompanies.map((m) => (
                  <option key={m.companyId} value={m.companyId}>
                    {m.code.toUpperCase()} — {m.name} ({formatGlobalRoleLabel(m.effectiveRole)})
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="form-field">
            <span className="form-label">Dari Tanggal</span>
            <input
              type="date"
              className="form-input"
              value={fromDate}
              disabled={loading || busyReopenId !== null}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span className="form-label">Sampai Tanggal</span>
            <input
              type="date"
              className="form-input"
              value={toDate}
              disabled={loading || busyReopenId !== null}
              onChange={(e) => setToDate(e.target.value)}
            />
          </label>
        </div>
      </section>

      {loadError ? (
        <section className="card" role="alert">
          <div className="alert alert--err">
            <strong>{loadError.title}:</strong> {loadError.message} {loadError.guidance}
          </div>
          <button
            type="button"
            className="btn btn--primary btn--block review-btn"
            disabled={!isOnline || loading}
            onClick={() => void refreshAdminData()}
          >
            Coba Lagi
          </button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="admin-summary-heading">
        <div className="section-head">
          <h2 id="admin-summary-heading" className="card__title">
            Rekapitulasi Kehadiran &amp; Timesheet
          </h2>
          {activeCompanyMeta || activeCompanyId ? (
            <StatusBadge
              label={(activeCompanyMeta?.code || activeCompanyId).toUpperCase()}
              tone="info"
            />
          ) : null}
        </div>

        {loading && !summary ? (
          <div aria-busy="true" aria-label="Memuat rekap absensi">
            <TeamListSkeleton count={2} />
          </div>
        ) : !isOnline && !summary ? (
          <p className="empty-state__desc" role="status">
            Rekapitulasi tidak tersedia saat perangkat offline. Hubungkan ke internet lalu ketuk
            Muat Ulang.
          </p>
        ) : !summary || summaryIsZero ? (
          <p className="empty-state__desc" role="status">
            Belum ada catatan kehadiran atau timesheet pada rentang tanggal yang dipilih.
          </p>
        ) : (
          <>
            <div className="admin-kpi-grid" aria-label="Ringkasan status kehadiran">
              <div className="admin-kpi-card">
                <span className="admin-kpi-card__label">Diakui</span>
                <strong className="admin-kpi-card__value">
                  {summary.attendanceBreakdown.recognized.total}
                </strong>
                <span className="admin-kpi-card__hint">
                  {summary.attendanceBreakdown.recognized.checkIns} masuk ·{' '}
                  {summary.attendanceBreakdown.recognized.checkOuts} pulang
                </span>
              </div>
              <div className="admin-kpi-card">
                <span className="admin-kpi-card__label">Menunggu Review</span>
                <strong className="admin-kpi-card__value">
                  {summary.attendanceBreakdown.pending.total}
                </strong>
                <span className="admin-kpi-card__hint">
                  {summary.attendanceBreakdown.pending.checkIns} masuk ·{' '}
                  {summary.attendanceBreakdown.pending.checkOuts} pulang (perlu Supervisor)
                </span>
              </div>
              <div className="admin-kpi-card">
                <span className="admin-kpi-card__label">Ditolak</span>
                <strong className="admin-kpi-card__value">
                  {summary.attendanceBreakdown.rejected.total}
                </strong>
                <span className="admin-kpi-card__hint">
                  {summary.attendanceBreakdown.rejected.checkIns} masuk ·{' '}
                  {summary.attendanceBreakdown.rejected.checkOuts} pulang
                </span>
              </div>
              <div
                className="admin-kpi-card admin-kpi-card--legacy"
                data-testid="admin-summary-legacy-card"
              >
                <span className="admin-kpi-card__label">Data Lama (Terpisah)</span>
                <strong className="admin-kpi-card__value">
                  {summary.attendanceBreakdown.legacy.total}
                </strong>
                <span className="admin-kpi-card__hint">
                  Dipisah dari Diakui ({summary.attendanceBreakdown.legacy.checkIns} masuk ·{' '}
                  {summary.attendanceBreakdown.legacy.checkOuts} pulang)
                </span>
              </div>
            </div>

            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-row__key">Absen Masuk / Pulang</span>
                <span className="kv-row__value">
                  {summary.checkIns} masuk · {summary.checkOuts} pulang
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-row__key">Timesheet (Draft / Diajukan)</span>
                <span className="kv-row__value">
                  {summary.timesheetsDraft} draft · {summary.timesheetsSubmitted} diajukan
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-row__key">Timesheet (Disetujui / Ditolak)</span>
                <span className="kv-row__value">
                  {summary.timesheetsApproved} disetujui · {summary.timesheetsRejected} ditolak
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-row__key">Akumulasi Jam Kerja Timesheet</span>
                <span className="kv-row__value">
                  {formatTotalDuration(summary.totalMinutes)}
                </span>
              </div>
            </div>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="admin-reopen-heading">
        <div className="section-head">
          <h2 id="admin-reopen-heading" className="card__title">
            Buka Ulang Absensi Final ({reopenableRecords.length})
          </h2>
          <StatusBadge label="Khusus Admin / HR" tone="warn" />
        </div>
        <p className="card__desc">
          Mengembalikan status absensi yang sudah <strong>Disetujui</strong> atau{' '}
          <strong>Ditolak</strong> menjadi <strong>Menunggu Review</strong> agar dapat diperbaiki
          Supervisor.
        </p>

        {reopenSuccess ? (
          <div className="alert alert--ok" role="status">
            {reopenSuccess}
          </div>
        ) : null}

        <div className="review-source-tabs" role="group" aria-label="Filter status final absensi">
          <button
            type="button"
            aria-pressed={statusFilter === 'all'}
            className={
              statusFilter === 'all'
                ? 'review-source-tab review-source-tab--active'
                : 'review-source-tab'
            }
            onClick={() => setStatusFilter('all')}
          >
            Semua ({reopenableRecords.length})
          </button>
          <button
            type="button"
            aria-pressed={statusFilter === 'approved'}
            className={
              statusFilter === 'approved'
                ? 'review-source-tab review-source-tab--active'
                : 'review-source-tab'
            }
            onClick={() => setStatusFilter('approved')}
          >
            Disetujui ({approvedCount})
          </button>
          <button
            type="button"
            aria-pressed={statusFilter === 'rejected'}
            className={
              statusFilter === 'rejected'
                ? 'review-source-tab review-source-tab--active'
                : 'review-source-tab'
            }
            onClick={() => setStatusFilter('rejected')}
          >
            Ditolak ({rejectedCount})
          </button>
        </div>

        {loading && reopenableRecords.length === 0 ? (
          <div aria-busy="true" aria-label="Memuat daftar absensi final">
            <TeamListSkeleton count={2} />
          </div>
        ) : !isOnline && reopenableRecords.length === 0 ? (
          <p className="empty-state__desc" role="status">
            Daftar absensi final tidak tersedia saat perangkat offline. Hubungkan ke internet lalu
            ketuk Muat Ulang.
          </p>
        ) : visibleRecords.length === 0 ? (
          <p className="empty-state__desc" role="status">
            Tidak ada catatan absensi berstatus disetujui atau ditolak pada rentang tanggal ini.
          </p>
        ) : (
          <ul className="assignment-list admin-reopen-list">
            {visibleRecords.map((rec) => {
              const isOpen = activeReopenId === rec.id;
              const isBusy = busyReopenId === rec.id;
              const itemErr = reopenErrors[rec.id];
              const empLabel = rec.employee_name ?? `Pegawai #${rec.employee_id}`;
              const projectLabel = rec.project_code
                ? `${rec.project_code}${rec.project_name ? ` — ${rec.project_name}` : ''}`
                : 'Proyek Lapangan';
              const statusTone = rec.review_status === 'approved' ? 'ok' : 'err';

              return (
                <li key={rec.id} className="assignment-item">
                  <div className="assignment-item__head">
                    <div>
                      <span className="assignment-item__code">
                        {projectLabel} ·{' '}
                        {rec.attendance_type === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'}
                      </span>
                      <span className="assignment-item__name">{empLabel}</span>
                    </div>
                    <StatusBadge
                      label={formatReviewStatusLabel(rec.review_status)}
                      tone={statusTone}
                    />
                  </div>

                  <p className="card__meta">
                    {formatReadableDateId(rec.work_date)} ·{' '}
                    {formatTimeInProjectTz(rec.client_timestamp, rec.timezone)}
                    {rec.reviewed_by ? ` · Diproses oleh ${rec.reviewed_by}` : ''}
                  </p>
                  {rec.review_reason ? (
                    <p className="attendance__hint">Catatan review: {rec.review_reason}</p>
                  ) : null}

                  {itemErr ? (
                    <div className="alert alert--err" role="alert">
                      <strong>{itemErr.title}:</strong> {itemErr.message} {itemErr.guidance}
                    </div>
                  ) : null}

                  {!isOpen ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--block review-btn"
                      disabled={!isOnline || busyReopenId !== null}
                      onClick={() => handleOpenReopenForm(rec.id)}
                    >
                      Buka Ulang Status
                    </button>
                  ) : (
                    <form
                      className="review-inline-form"
                      onSubmit={(e) => void handleSubmitReopen(e, rec)}
                    >
                      <label className="form-field">
                        <span className="form-label">Alasan Buka Ulang (Wajib)</span>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Tuliskan alasan membuka kembali status final"
                          value={reopenReason}
                          disabled={isBusy}
                          onChange={(e) => setReopenReason(e.target.value)}
                        />
                      </label>
                      <div className="auth-form__actions">
                        <button
                          type="button"
                          className="btn btn--secondary review-btn"
                          disabled={isBusy}
                          onClick={handleCancelReopenForm}
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          className="btn btn--primary review-btn"
                          disabled={!isOnline || isBusy}
                        >
                          {isBusy ? 'Memproses…' : 'Konfirmasi Buka Ulang'}
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="admin-reopen-correction-heading">
        <div className="section-head">
          <h2 id="admin-reopen-correction-heading" className="card__title">
            Koreksi Data Siklus Buka Ulang ({reopenedCorrectionRecords.length})
          </h2>
          <StatusBadge label="Buka Ulang Aktif" tone="info" />
        </div>
        <p className="card__desc">
          Catatan berstatus <strong>Menunggu Review</strong> dari siklus <strong>Buka Ulang</strong>{' '}
          aktif yang dapat dikoreksi jam atau referensi buku hadirnya oleh Admin/HR.
        </p>

        {correctionSuccess ? (
          <div className="alert alert--ok" role="status">
            {correctionSuccess}
          </div>
        ) : null}

        {loading && reopenedCorrectionRecords.length === 0 ? (
          <div aria-busy="true" aria-label="Memuat daftar koreksi siklus buka ulang">
            <TeamListSkeleton count={1} />
          </div>
        ) : !isOnline && reopenedCorrectionRecords.length === 0 ? (
          <p className="empty-state__desc" role="status">
            Daftar koreksi siklus buka ulang tidak tersedia saat perangkat offline. Hubungkan ke
            internet lalu ketuk Muat Ulang.
          </p>
        ) : reopenedCorrectionRecords.length === 0 ? (
          <p className="empty-state__desc" role="status">
            Tidak ada catatan absensi dalam siklus buka ulang aktif pada rentang tanggal ini.
          </p>
        ) : (
          <ul className="assignment-list">
            {reopenedCorrectionRecords.map((rec) => (
              <SupervisorCorrectionCard
                key={rec.id}
                record={rec}
                isOnline={isOnline}
                isBusy={busyCorrectionId === rec.id}
                anyBusy={busyCorrectionId !== null || busyReopenId !== null}
                itemError={correctionErrors[rec.id] ?? null}
                onSubmitCorrection={handleSubmitReopenCorrection}
                onReloadLatest={refreshAdminData}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
