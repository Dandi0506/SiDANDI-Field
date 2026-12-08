import { useCallback, useEffect, useState } from 'react';
import { FIELD_ROUTES } from '../app/router.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  deriveTodayAttendanceSummary,
  filterPendingOfflineQueue,
  formatTimeInProjectTz,
  groupAttendanceHistoryByDate,
} from '../domain/attendanceState.ts';
import { formatOfflineQueueErrorGuidance } from '../domain/fieldErrors.ts';
import { fetchAttendances } from '../services/attendanceService.ts';
import { fetchBiometricStatus } from '../services/biometricService.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import {
  isIndexedDbSupported,
  listOfflineAttendances,
  removeOfflineAttendance,
} from '../storage/indexedDb.ts';
import type {
  AttendanceRecord,
  BiometricStatusSnapshot,
  OfflineAttendanceQueueItem,
} from '../types/attendance.ts';

export interface FieldHomePageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
  readonly onRefresh: () => void;
}

export function FieldHomePage({
  fieldContext,
  isOnline,
  onNavigate,
  onRefresh,
}: FieldHomePageProps) {
  const { phase, identity, assignments, selectedAssignment, selectionNotice, error } =
    fieldContext;

  const [records, setRecords] = useState<ReadonlyArray<AttendanceRecord>>([]);
  const [offlineItems, setOfflineItems] = useState<ReadonlyArray<OfflineAttendanceQueueItem>>([]);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatusSnapshot | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  const employeeId = identity?.employeeId ?? null;
  const assignmentId = selectedAssignment?.id ?? null;

  const reloadLocalQueue = useCallback(async () => {
    if (!isIndexedDbSupported()) return;
    try {
      const list = await listOfflineAttendances(employeeId ?? undefined, assignmentId ?? undefined);
      setOfflineItems(list);
    } catch {
      setOfflineItems([]);
    }
  }, [employeeId, assignmentId]);

  useEffect(() => {
    if (!isIndexedDbSupported()) return;
    let active = true;
    listOfflineAttendances(employeeId ?? undefined, assignmentId ?? undefined)
      .then((list) => {
        if (active) setOfflineItems(list);
      })
      .catch(() => {
        if (active) setOfflineItems([]);
      });
    return () => {
      active = false;
    };
  }, [employeeId, assignmentId]);

  useEffect(() => {
    if (phase !== 'ready' || !selectedAssignment || !employeeId || !isOnline) return;
    let active = true;
    Promise.all([
      fetchAttendances({ assignmentId: selectedAssignment.id, employeeId }),
      fetchBiometricStatus().catch(() => null),
    ])
      .then(([attItems, bioSnap]) => {
        if (!active) return;
        setRecords(attItems);
        setBiometricStatus(bioSnap);
      })
      .catch(() => {
        // Keep last cached state
      })
      .finally(() => {
        if (active) setLoadingSummary(false);
      });
    return () => {
      active = false;
    };
  }, [phase, selectedAssignment, employeeId, isOnline]);

  const handleRemoveOffline = async (clientEventId: string) => {
    await removeOfflineAttendance(clientEventId).catch(() => {});
    await reloadLocalQueue();
  };

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Beranda</p>
          <h2 className="card__title">Memuat Konteks Lapangan…</h2>
          <p className="card__desc">
            Mengambil data pegawai dan penugasan proyek aktif Anda.
          </p>
        </section>
      </div>
    );
  }

  if (phase === 'error' && error) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <p className="card__eyebrow">Gagal Memuat Data</p>
          <h2 className="card__title">
            {error.kind === 'network'
              ? 'Koneksi Server Terganggu'
              : error.kind === 'forbidden'
                ? 'Akses Ditolak'
                : 'Gagal Mengambil Konteks Lapangan'}
          </h2>
          <p className="card__desc">{error.message}</p>
          <div className="card__footer">
            <button type="button" className="btn btn--primary" onClick={onRefresh}>
              Coba Lagi
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (phase === 'unmapped') {
    return (
      <div className="page-stack">
        <section className="card" aria-labelledby="home-unmapped-heading">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Pemetaan Akun Diperlukan</p>
              <h2 id="home-unmapped-heading" className="card__title">
                Akun Belum Terpetakan ke Pegawai
              </h2>
            </div>
            <StatusBadge label="Belum Terpetakan" tone="warn" />
          </div>
          <p className="card__desc">
            Akun <code className="mono">{identity?.username ?? '-'}</code> belum
            dihubungkan ke data pegawai di SiDANDI. Hubungi administrator sistem
            untuk menyelesaikan pemetaan akun agar Anda dapat mengakses proyek lapangan.
          </p>
          <div className="card__footer">
            <button type="button" className="btn btn--secondary" onClick={onRefresh}>
              Periksa Ulang Status
            </button>
          </div>
        </section>
      </div>
    );
  }

  const displayName =
    identity?.employeeName || identity?.namaLengkap || identity?.username || '-';
  const tz = selectedAssignment?.project_timezone || 'Asia/Jakarta';
  const summary = selectedAssignment
    ? deriveTodayAttendanceSummary(records, selectedAssignment)
    : null;
  const recentHistory = groupAttendanceHistoryByDate(records).slice(0, 4);
  const pendingOffline = filterPendingOfflineQueue(offlineItems);
  const attentionOffline = offlineItems.filter((item) => item.localStatus !== 'pending_sync');

  const todayStatusBadge =
    summary?.state === 'checked_out'
      ? { label: 'Lengkap', tone: 'ok' as const }
      : summary?.state === 'checked_in'
        ? { label: 'Sudah Check-In', tone: 'info' as const }
        : { label: 'Belum Absen', tone: 'warn' as const };

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="home-welcome-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Personel Lapangan</p>
            <h2 id="home-welcome-heading" className="card__title">
              {displayName}
            </h2>
          </div>
          {selectedAssignment ? (
            <StatusBadge label={selectedAssignment.company_code} tone="info" />
          ) : (
            <StatusBadge label="Tanpa Proyek" tone="warn" />
          )}
        </div>

        {selectedAssignment ? (
          <div className="home-project-strip">
            <div>
              <p className="home-project-strip__name">{selectedAssignment.project_name}</p>
              <p className="home-project-strip__meta mono">
                {selectedAssignment.project_code} • {selectedAssignment.start_date} s/d {selectedAssignment.end_date}
              </p>
            </div>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => onNavigate(FIELD_ROUTES.projects)}
            >
              {assignments.length > 1 ? 'Ganti Proyek' : 'Detail Proyek'}
            </button>
          </div>
        ) : (
          <div className="empty-state" role="status">
            <p className="empty-state__title">
              {assignments.length > 1
                ? `${assignments.length} Penugasan Proyek Aktif`
                : 'Belum Ada Penugasan Aktif'}
            </p>
            <p className="empty-state__desc">
              {assignments.length > 1
                ? 'Pilih satu proyek aktif agar Anda bisa mulai mencatat absensi.'
                : 'Hubungi Admin proyek agar akun Anda ditugaskan ke proyek aktif.'}
            </p>
            {assignments.length > 1 ? (
              <div className="card__footer">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => onNavigate(FIELD_ROUTES.projects)}
                >
                  Pilih Proyek Aktif
                </button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {selectionNotice ? (
        <div className="banner banner--warn" role="status">
          {selectionNotice}
        </div>
      ) : null}

      {selectedAssignment ? (
        <section className="card" aria-labelledby="home-today-heading">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Ringkasan Hari Ini ({summary?.workDate || '—'})</p>
              <h2 id="home-today-heading" className="card__title">
                Status Kehadiran
              </h2>
            </div>
            <StatusBadge label={todayStatusBadge.label} tone={todayStatusBadge.tone} />
          </div>

          <div className="today-kpi-grid">
            <div className="today-kpi">
              <span className="today-kpi__label">Check-In</span>
              <strong className="today-kpi__value mono">
                {formatTimeInProjectTz(summary?.todayCheckIn?.client_timestamp, tz)}
              </strong>
            </div>
            <div className="today-kpi">
              <span className="today-kpi__label">Check-Out</span>
              <strong className="today-kpi__value mono">
                {formatTimeInProjectTz(summary?.todayCheckOut?.client_timestamp, tz)}
              </strong>
            </div>
          </div>

          {isOnline ? (
            <div className="home-bio-row">
              <span className="kv-row__label">Verifikasi Wajah</span>
              {biometricStatus?.enrolled ? (
                <StatusBadge label="Wajah Terdaftar" tone="ok" />
              ) : (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => onNavigate(FIELD_ROUTES.profile)}
                >
                  Daftar Wajah di Profil →
                </button>
              )}
            </div>
          ) : null}

          <div className="card__footer">
            {summary?.allowedNextAction ? (
              <button
                type="button"
                className="btn btn--primary btn--block"
                onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
              >
                {summary.allowedNextAction === 'check_out'
                  ? 'Buka Halaman Check-Out →'
                  : 'Mulai Check-In Sekarang →'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--block"
                onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
              >
                Lihat Halaman Absen & Riwayat
              </button>
            )}
          </div>
        </section>
      ) : null}

      {offlineItems.length > 0 ? (
        <section className="card" aria-labelledby="offline-fallback-heading">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Penyimpanan Lokal</p>
              <h3 id="offline-fallback-heading" className="card__title">
                Antrean Offline ({offlineItems.length})
              </h3>
            </div>
            <StatusBadge
              label={pendingOffline.length > 0 ? `${pendingOffline.length} Pending` : 'Perlu Cek'}
              tone={attentionOffline.length > 0 ? 'err' : 'warn'}
            />
          </div>
          <p className="card__desc">
            {pendingOffline.length > 0
              ? `${pendingOffline.length} catatan menunggu sinkronisasi otomatis di halaman Absen.`
              : `${attentionOffline.length} catatan ditolak/konflik memerlukan perhatian.`}
          </p>
          <ul className="assignment-list">
            {offlineItems.map((item) => {
              const guidance =
                item.localStatus !== 'pending_sync'
                  ? formatOfflineQueueErrorGuidance(item.lastError)
                  : null;
              return (
                <li key={item.clientEventId} className="assignment-item">
                  <div className="assignment-item__head">
                    <span className="assignment-item__code mono">
                      {item.attendanceType === 'check_in' ? 'Check-In' : 'Check-Out'} •{' '}
                      {formatTimeInProjectTz(item.clientTimestamp, tz)}
                    </span>
                    <StatusBadge
                      label={
                        item.localStatus === 'pending_sync'
                          ? 'Pending Sync'
                          : item.localStatus === 'sync_conflict'
                            ? 'Konflik'
                            : 'Ditolak'
                      }
                      tone={item.localStatus === 'pending_sync' ? 'warn' : 'err'}
                    />
                  </div>
                  {item.lastError ? (
                    <p className="attendance__hint" role="alert">
                      {item.lastError}
                    </p>
                  ) : null}
                  {guidance ? <p className="attendance__hint">{guidance}</p> : null}
                  {item.localStatus !== 'pending_sync' ? (
                    <div className="card__footer">
                      <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => void handleRemoveOffline(item.clientEventId)}
                      >
                        Hapus dari Antrean
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <div className="card__footer">
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
            >
              Sinkronkan di Halaman Absen
            </button>
          </div>
        </section>
      ) : null}

      {selectedAssignment && recentHistory.length > 0 ? (
        <section className="card" aria-labelledby="home-history-heading">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Aktivitas Terakhir</p>
              <h2 id="home-history-heading" className="card__title">
                Riwayat Singkat
              </h2>
            </div>
            {loadingSummary ? <StatusBadge label="Memuat…" tone="info" /> : null}
          </div>
          <ul className="assignment-list">
            {recentHistory.map((row) => (
              <li key={row.workDate} className="assignment-item">
                <div className="assignment-item__head">
                  <div>
                    <span className="assignment-item__code mono">{row.workDate}</span>
                    <p className="assignment-item__title">
                      Masuk {formatTimeInProjectTz(row.checkIn?.client_timestamp, tz)} • Pulang{' '}
                      {formatTimeInProjectTz(row.checkOut?.client_timestamp, tz)}
                    </p>
                  </div>
                  <StatusBadge
                    label={row.checkOut ? 'Lengkap' : 'Check-In'}
                    tone={row.checkOut ? 'ok' : 'info'}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
