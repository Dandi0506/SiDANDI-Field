import { useCallback, useEffect, useState } from 'react';
import { FIELD_ROUTES } from '../app/router.ts';
import { HomeHeroSkeleton, HomeTodaySkeleton } from '../components/FieldSkeletons.tsx';
import { OfflineQueueFallbackPanel } from '../components/OfflineQueueFallbackPanel.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  deriveTodayAttendanceSummary,
  filterPendingOfflineQueue,
  formatReadableDateId,
  formatTimeInProjectTz,
  formatTimezoneLabel,
  groupAttendanceHistoryByDate,
} from '../domain/attendanceState.ts';
import { formatOfflineQueueErrorGuidance } from '../domain/fieldErrors.ts';
import { fetchAttendances } from '../services/attendanceService.ts';
import { fetchBiometricStatus } from '../services/biometricService.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import {
  broadcastOfflineQueueChanged,
  subscribeOfflineQueueChanged,
} from '../offline/syncCoordinator.ts';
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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SF';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function getGreetingPrefix(): string {
  const h = new Date().getHours();
  if (h < 11) return 'Selamat pagi';
  if (h < 15) return 'Selamat siang';
  if (h < 18) return 'Selamat sore';
  return 'Selamat malam';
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
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [attendanceLoadError, setAttendanceLoadError] = useState<string | null>(null);
  const [attendanceRetrySeq, setAttendanceRetrySeq] = useState<number>(0);
  const [offlineItems, setOfflineItems] = useState<ReadonlyArray<OfflineAttendanceQueueItem>>([]);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatusSnapshot | null>(null);

  const employeeId = identity?.employeeId ?? null;
  const assignmentId = selectedAssignment?.id ?? null;
  const targetKey =
    phase === 'ready' && selectedAssignment && employeeId && isOnline
      ? `${selectedAssignment.id}:${employeeId}`
      : null;
  const summaryReady = targetKey === null || loadedKey === targetKey;

  const activeUsername = (
    identity?.username ??
    tokenStore.getSnapshot().user?.username ??
    ''
  )
    .trim()
    .toLowerCase();

  const reloadLocalQueue = useCallback(async () => {
    if (!isIndexedDbSupported() || !activeUsername) {
      setOfflineItems([]);
      return;
    }
    try {
      const list = await listOfflineAttendances(
        employeeId ?? undefined,
        assignmentId ?? undefined,
        activeUsername,
      );
      setOfflineItems(list);
    } catch {
      setOfflineItems([]);
    }
  }, [employeeId, assignmentId, activeUsername]);

  useEffect(() => {
    if (!isIndexedDbSupported() || !activeUsername) return;
    let active = true;
    listOfflineAttendances(employeeId ?? undefined, assignmentId ?? undefined, activeUsername)
      .then((list) => {
        if (active) setOfflineItems(list);
      })
      .catch(() => {
        if (active) setOfflineItems([]);
      });
    const unsubscribeQueue = subscribeOfflineQueueChanged(() => {
      if (active) {
        void reloadLocalQueue();
      }
    });
    return () => {
      active = false;
      unsubscribeQueue();
    };
  }, [employeeId, assignmentId, activeUsername, reloadLocalQueue]);

  useEffect(() => {
    if (!targetKey || !selectedAssignment || !employeeId) return;
    let active = true;
    Promise.all([
      fetchAttendances({ assignmentId: selectedAssignment.id, employeeId }),
      fetchBiometricStatus().catch(() => null),
    ])
      .then(([attItems, bioSnap]) => {
        if (!active) return;
        setRecords(attItems);
        setBiometricStatus(bioSnap);
        setAttendanceLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setAttendanceLoadError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat ringkasan kehadiran hari ini.',
        );
      })
      .finally(() => {
        if (active) setLoadedKey(targetKey);
      });
    return () => {
      active = false;
    };
  }, [targetKey, selectedAssignment, employeeId, attendanceRetrySeq]);

  const handleRemoveOffline = async (clientEventId: string) => {
    if (!activeUsername) return;
    await removeOfflineAttendance(clientEventId, activeUsername).catch(() => {});
    broadcastOfflineQueueChanged('removed');
    await reloadLocalQueue();
  };

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <HomeHeroSkeleton />
        <HomeTodaySkeleton />
      </div>
    );
  }

  if (phase === 'error' && error) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <h2 className="card__title">
            {error.kind === 'network'
              ? 'Koneksi terganggu'
              : error.kind === 'forbidden'
                ? 'Akses dibatasi'
                : 'Gagal memuat data'}
          </h2>
          <p className="card__desc">{error.message}</p>
          <button type="button" className="btn btn--primary" onClick={onRefresh}>
            Coba Lagi
          </button>
        </section>

        <OfflineQueueFallbackPanel
          employeeId={identity?.employeeId ?? null}
          assignmentId={selectedAssignment?.id ?? null}
          isOnline={isOnline}
        />
      </div>
    );
  }

  if (phase === 'unmapped') {
    return (
      <div className="page-stack">
        <section className="card" aria-labelledby="home-unmapped-heading">
          <h2 id="home-unmapped-heading" className="card__title">
            Akun belum terhubung ke data pegawai
          </h2>
          <p className="card__desc">
            Hubungi admin kantor agar akun <strong>{identity?.username ?? '-'}</strong> dihubungkan
            ke data pegawai Anda sebelum mulai bekerja di proyek.
          </p>
          <button type="button" className="btn btn--secondary" onClick={onRefresh}>
            Periksa Ulang
          </button>
        </section>
      </div>
    );
  }

  const displayName =
    identity?.employeeName || identity?.namaLengkap || identity?.username || '-';
  const tz = selectedAssignment?.project_timezone || 'Asia/Jakarta';
  const tzLabel = formatTimezoneLabel(tz);
  const summary = selectedAssignment
    ? deriveTodayAttendanceSummary(records, selectedAssignment, new Date(), offlineItems)
    : null;
  const recentHistory = groupAttendanceHistoryByDate(records).slice(0, 4);
  const pendingOffline = filterPendingOfflineQueue(offlineItems);
  const attentionOffline = offlineItems.filter((item) => item.localStatus !== 'pending_sync');

  const todayStatus =
    summary?.state === 'checked_out'
      ? { label: 'Lengkap', dot: 'status-dot--ok' }
      : summary?.state === 'checked_in'
        ? { label: 'Sudah masuk', dot: 'status-dot--info' }
        : { label: 'Belum absen', dot: 'status-dot--warn' };

  return (
    <div className="page-stack">
      <section className="card card--compact" aria-labelledby="home-welcome-heading">
        <div className="hero-greeting">
          <div className="profile-avatar" aria-hidden="true">
            {getInitials(displayName)}
          </div>
          <div className="hero-greeting__meta">
            <h2 id="home-welcome-heading" className="hero-greeting__name">
              {getGreetingPrefix()}, {displayName}
            </h2>
            {selectedAssignment ? (
              <p className="hero-greeting__sub">
                <span>
                  {selectedAssignment.project_name} · {selectedAssignment.company_code}
                </span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => onNavigate(FIELD_ROUTES.projects)}
                >
                  {assignments.length > 1 ? 'Ganti' : 'Detail'}
                </button>
              </p>
            ) : (
              <p className="hero-greeting__sub">Belum ada proyek aktif yang dipilih</p>
            )}
          </div>
        </div>

        {!selectedAssignment ? (
          <div className="empty-state">
            <p className="empty-state__desc">
              {assignments.length > 1
                ? 'Pilih salah satu proyek aktif Anda untuk mulai mencatat kehadiran.'
                : 'Belum ada penugasan proyek aktif untuk akun Anda.'}
            </p>
            {assignments.length > 1 ? (
              <div className="card__footer">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => onNavigate(FIELD_ROUTES.projects)}
                >
                  Pilih Proyek
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {selectionNotice ? (
        <div className="banner banner--warn" role="status">
          {selectionNotice}
        </div>
      ) : null}

      {selectedAssignment && !summaryReady ? (
        <HomeTodaySkeleton />
      ) : selectedAssignment ? (
        <section className="card card--primary" aria-labelledby="home-today-heading">
          <div className="section-head">
            <h2 id="home-today-heading" className="card__title">
              Hari Ini · {summary?.workDate ? formatReadableDateId(summary.workDate) : '—'}
            </h2>
            <span className="inline-status">
              <span
                className={`status-dot ${attendanceLoadError ? 'status-dot--err' : todayStatus.dot}`}
                aria-hidden="true"
              />
              {attendanceLoadError ? 'Gagal memuat' : todayStatus.label}
            </span>
          </div>

          {attendanceLoadError ? (
            <div className="banner banner--warn" role="alert">
              <span>{attendanceLoadError}</span>
              <button
                type="button"
                className="btn btn--secondary btn--compact"
                onClick={() => {
                  setLoadedKey(null);
                  setAttendanceLoadError(null);
                  setAttendanceRetrySeq((n) => n + 1);
                }}
              >
                Coba Lagi
              </button>
            </div>
          ) : (
            <div className="today-kpi-grid">
              <div className="today-kpi">
                <span className="today-kpi__label">Masuk ({tzLabel})</span>
                <strong className="today-kpi__value mono">
                  {formatTimeInProjectTz(summary?.todayCheckIn?.client_timestamp, tz)}
                </strong>
              </div>
              <div className="today-kpi">
                <span className="today-kpi__label">Pulang ({tzLabel})</span>
                <strong className="today-kpi__value mono">
                  {formatTimeInProjectTz(summary?.todayCheckOut?.client_timestamp, tz)}
                </strong>
              </div>
            </div>
          )}

          {summary?.allowedNextAction ? (
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
            >
              {summary.allowedNextAction === 'check_out' ? 'Absen Pulang' : 'Absen Masuk'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--secondary btn--block"
              onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
            >
              Lihat Halaman Absen
            </button>
          )}

          {isOnline && biometricStatus && !biometricStatus.enrolled ? (
            <div className="inline-meta-row">
              <span className="card__eyebrow">Verifikasi wajah belum diaktifkan</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => onNavigate(FIELD_ROUTES.profile)}
              >
                Aktifkan di Profil
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {offlineItems.length > 0 ? (
        <section className="card" aria-labelledby="offline-fallback-heading">
          <div className="section-head">
            <h3 id="offline-fallback-heading" className="card__title">
              Belum Terkirim ({offlineItems.length})
            </h3>
            <StatusBadge
              label={pendingOffline.length > 0 ? `${pendingOffline.length} Menunggu` : 'Perlu Dicek'}
              tone={attentionOffline.length > 0 ? 'err' : 'warn'}
            />
          </div>
          <ul className="assignment-list">
            {offlineItems.map((item) => {
              const guidance =
                item.localStatus !== 'pending_sync'
                  ? formatOfflineQueueErrorGuidance(item.lastError)
                  : null;
              return (
                <li key={item.clientEventId} className="assignment-item">
                  <div className="assignment-item__head">
                    <span className="assignment-item__code">
                      {item.attendanceType === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'} ·{' '}
                      {formatTimeInProjectTz(item.clientTimestamp, tz)} {tzLabel}
                    </span>
                    <StatusBadge
                      label={
                        item.localStatus === 'pending_sync'
                          ? 'Menunggu'
                          : item.localStatus === 'sync_conflict'
                            ? 'Sudah Tercatat'
                            : 'Perlu Dicek'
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
                    <div>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => void handleRemoveOffline(item.clientEventId)}
                      >
                        Hapus catatan ini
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
              Kirim Sekarang
            </button>
          </div>
        </section>
      ) : null}

      {selectedAssignment && summaryReady && recentHistory.length > 0 ? (
        <section className="card card--tail" aria-labelledby="home-history-heading">
          <div className="section-head">
            <h2 id="home-history-heading" className="card__title">
              Riwayat Terbaru
            </h2>
            <button
              type="button"
              className="link-btn"
              onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
            >
              Selengkapnya
            </button>
          </div>
          <div>
            {recentHistory.map((row) => (
              <div key={row.workDate} className="history-row">
                <div className="history-row__main">
                  <span className="history-row__date">{formatReadableDateId(row.workDate)}</span>
                  <span className="history-row__times mono">
                    {formatTimeInProjectTz(row.checkIn?.client_timestamp, tz)} –{' '}
                    {formatTimeInProjectTz(row.checkOut?.client_timestamp, tz)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
