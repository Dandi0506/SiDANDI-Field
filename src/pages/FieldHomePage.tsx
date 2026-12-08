import { useCallback, useEffect, useState } from 'react';
import { FIELD_ROUTES } from '../app/router.ts';
import { AttendanceSection } from '../components/AttendanceSection.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import {
  filterPendingOfflineQueue,
  formatTimeInProjectTz,
} from '../domain/attendanceState.ts';
import { formatOfflineQueueErrorGuidance } from '../domain/fieldErrors.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import {
  isIndexedDbSupported,
  listOfflineAttendances,
  removeOfflineAttendance,
} from '../storage/indexedDb.ts';
import type { OfflineAttendanceQueueItem } from '../types/attendance.ts';
import {
  formatAssignmentRoleLabel,
  formatFieldRoleLabel,
} from '../types/field.ts';

export interface FieldHomePageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
  readonly onRefresh: () => void;
}

function OfflineQueueFallbackPanel() {
  const idbSupported = isIndexedDbSupported();
  const [items, setItems] = useState<ReadonlyArray<OfflineAttendanceQueueItem>>([]);
  const [loaded, setLoaded] = useState(!idbSupported);

  const reloadLocalQueue = useCallback(async () => {
    if (!idbSupported) return;
    try {
      const list = await listOfflineAttendances();
      setItems(list);
    } catch {
      setItems([]);
    } finally {
      setLoaded(true);
    }
  }, [idbSupported]);

  useEffect(() => {
    if (!idbSupported) return;
    let active = true;
    listOfflineAttendances()
      .then((list) => {
        if (active) setItems(list);
      })
      .catch(() => {
        if (active) setItems([]);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [idbSupported]);

  const handleRemove = async (clientEventId: string) => {
    await removeOfflineAttendance(clientEventId).catch(() => {});
    await reloadLocalQueue();
  };

  const pendingItems = filterPendingOfflineQueue(items);
  const attentionItems = items.filter((item) => item.localStatus !== 'pending_sync');

  return (
    <section className="card" aria-labelledby="offline-fallback-heading">
      <div className="card__head-row">
        <div>
          <p className="card__eyebrow">Penyimpanan Perangkat (Offline)</p>
          <h3 id="offline-fallback-heading" className="card__title">
            Antrean Offline Lokal ({items.length})
          </h3>
        </div>
        <StatusBadge
          label={pendingItems.length > 0 ? `${pendingItems.length} Pending` : 'Tersedia'}
          tone={attentionItems.length > 0 ? 'err' : pendingItems.length > 0 ? 'warn' : 'info'}
        />
      </div>
      <p className="card__desc">
        {!loaded
          ? 'Memeriksa antrean absensi lokal di perangkat…'
          : items.length === 0
            ? 'Tidak ada catatan absensi offline yang tertunda di perangkat ini.'
            : `${pendingItems.length} catatan menunggu sinkronisasi, ${attentionItems.length} catatan konflik/ditolak tetap aman di IndexedDB hingga server pulih.`}
      </p>
      {items.length > 0 ? (
        <ul className="assignment-list attendance__spacer">
          {items.map((item) => {
            const guidance =
              item.localStatus !== 'pending_sync'
                ? formatOfflineQueueErrorGuidance(item.lastError)
                : null;
            return (
              <li key={item.clientEventId} className="assignment-item">
                <div className="assignment-item__head">
                  <div>
                    <span className="assignment-item__code mono">
                      {item.attendanceType === 'check_in' ? 'Check-In' : 'Check-Out'} •{' '}
                      {formatTimeInProjectTz(item.clientTimestamp, 'Asia/Jakarta')}
                    </span>
                    <div className="assignment-item__meta mono">
                      {item.companyId.toUpperCase()} • Penugasan #{item.assignmentId.slice(0, 8)}
                    </div>
                  </div>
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
                      onClick={() => void handleRemove(item.clientEventId)}
                    >
                      Hapus dari Antrean
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

export function FieldHomePage({
  fieldContext,
  isOnline,
  onNavigate,
  onRefresh,
}: FieldHomePageProps) {
  const { phase, identity, assignments, selectedAssignment, selectionNotice, error } =
    fieldContext;

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Beranda Operasional</p>
          <h2 className="card__title">Memuat Identitas & Penugasan…</h2>
          <p className="card__desc">
            Mengambil data pegawai dan daftar penugasan proyek aktif dari server SiDANDI.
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
        <OfflineQueueFallbackPanel />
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

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="home-welcome-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Identitas Personel</p>
            <h2 id="home-welcome-heading" className="card__title">
              {displayName}
            </h2>
          </div>
          <StatusBadge label="Terpetakan" tone="ok" />
        </div>

        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Username</span>
            <span className="kv-row__value mono">{identity?.username ?? '-'}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">ID Pegawai</span>
            <span className="kv-row__value mono">
              {identity?.employeeId !== null && identity?.employeeId !== undefined
                ? `#${identity.employeeId}`
                : '-'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Jabatan HR (Deskriptif)</span>
            <span className="kv-row__value">{identity?.employeePosition ?? '-'}</span>
          </li>
        </ul>
      </section>

      {selectionNotice ? (
        <div className="banner banner--warn" role="status">
          {selectionNotice}
        </div>
      ) : null}

      <section className="card" aria-labelledby="home-context-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Konteks Proyek Aktif</p>
            <h2 id="home-context-heading" className="card__title">
              {selectedAssignment
                ? selectedAssignment.project_name
                : assignments.length === 0
                  ? 'Belum Ada Penugasan Aktif'
                  : 'Pilih Proyek Aktif'}
            </h2>
          </div>
          {selectedAssignment ? (
            <StatusBadge label={selectedAssignment.company_code} tone="info" />
          ) : null}
        </div>

        {selectedAssignment ? (
          <>
            <ul className="kv-list">
              <li className="kv-row">
                <span className="kv-row__label">Kode Proyek</span>
                <span className="kv-row__value mono">
                  {selectedAssignment.project_code}
                </span>
              </li>
              <li className="kv-row">
                <span className="kv-row__label">Perusahaan</span>
                <span className="kv-row__value">
                  {selectedAssignment.company_name} ({selectedAssignment.company_code})
                </span>
              </li>
              <li className="kv-row">
                <span className="kv-row__label">Peran Lapangan</span>
                <span className="kv-row__value">
                  {formatFieldRoleLabel(selectedAssignment.field_role)}
                </span>
              </li>
              <li className="kv-row">
                <span className="kv-row__label">Tipe Penugasan</span>
                <span className="kv-row__value">
                  {formatAssignmentRoleLabel(selectedAssignment.assignment_role)}
                </span>
              </li>
              <li className="kv-row">
                <span className="kv-row__label">Zona Waktu Proyek</span>
                <span className="kv-row__value mono">
                  {selectedAssignment.project_timezone}
                </span>
              </li>
              <li className="kv-row">
                <span className="kv-row__label">Periode Penugasan</span>
                <span className="kv-row__value mono">
                  {selectedAssignment.start_date} s/d {selectedAssignment.end_date}
                </span>
              </li>
            </ul>

            <div className="action-grid">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onNavigate(FIELD_ROUTES.projects)}
              >
                {assignments.length > 1 ? 'Ganti Proyek Aktif' : 'Lihat Daftar Proyek'}
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => onNavigate(FIELD_ROUTES.profile)}
              >
                Profil & Sesi
              </button>
            </div>
          </>
        ) : assignments.length > 1 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__title">
              Anda memiliki {assignments.length} penugasan proyek aktif
            </p>
            <p className="empty-state__desc">
              Pilih satu proyek aktif pada halaman Proyek untuk menetapkan konteks operasional Anda.
            </p>
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onNavigate(FIELD_ROUTES.projects)}
              >
                Pilih Proyek Aktif
              </button>
            </div>
          </div>
        ) : (
          <div className="empty-state" role="status">
            <p className="empty-state__title">Tidak ada penugasan proyek aktif</p>
            <p className="empty-state__desc">
              Akun pegawai Anda saat ini belum memiliki penugasan proyek aktif. Hubungi admin proyek untuk penugasan.
            </p>
          </div>
        )}
      </section>

      <AttendanceSection
        key={selectedAssignment?.id ?? 'no-assignment'}
        assignment={selectedAssignment}
        employeeId={identity?.employeeId ?? null}
        isOnline={isOnline}
      />
    </div>
  );
}
