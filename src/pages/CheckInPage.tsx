import { useEffect, useState } from 'react';
import { FIELD_ROUTES } from '../app/router.ts';
import { AttendanceSection } from '../components/AttendanceSection.tsx';
import { CheckInPageSkeleton } from '../components/FieldSkeletons.tsx';
import { OfflineQueueFallbackPanel } from '../components/OfflineQueueFallbackPanel.tsx';
import { formatTimeInProjectTz, formatTimezoneLabel } from '../domain/attendanceState.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';

export interface CheckInPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
  readonly onRefresh?: () => void;
}

export function CheckInPage({
  fieldContext,
  isOnline,
  onNavigate,
  onRefresh,
}: CheckInPageProps) {
  const { phase, identity, assignments, selectedAssignment, error } = fieldContext;
  const [nowIso, setNowIso] = useState<string>(() => new Date().toISOString());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowIso(new Date().toISOString());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  if (phase === 'idle' || phase === 'loading') {
    return <CheckInPageSkeleton />;
  }

  if (phase === 'error' && error) {
    return (
      <div className="page-stack page-stack--scroll">
        <section className="card" role="alert">
          <h2 className="card__title">
            {error.kind === 'network'
              ? 'Koneksi terganggu'
              : error.kind === 'forbidden'
                ? 'Akses dibatasi'
                : 'Gagal memuat data'}
          </h2>
          <p className="card__desc">{error.message}</p>
          {onRefresh ? (
            <button type="button" className="btn btn--primary" onClick={onRefresh}>
              Coba Lagi
            </button>
          ) : null}
        </section>

        <OfflineQueueFallbackPanel
          employeeId={identity?.employeeId ?? null}
          assignmentId={selectedAssignment?.id ?? null}
          isOnline={isOnline}
        />
      </div>
    );
  }

  if (phase === 'unmapped' || !identity?.employeeId) {
    return (
      <div className="page-stack">
        <section className="card">
          <h2 className="card__title">Akun belum terhubung ke data pegawai</h2>
          <p className="card__desc">
            Hubungi admin kantor untuk menghubungkan akun Anda sebelum mencatat absensi.
          </p>
          {onRefresh ? (
            <div className="card__footer">
              <button type="button" className="btn btn--secondary" onClick={onRefresh}>
                Periksa Ulang
              </button>
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  if (!selectedAssignment) {
    return (
      <div className="page-stack">
        <section className="card">
          <h2 className="card__title">Pilih proyek terlebih dahulu</h2>
          <p className="card__desc">
            {assignments.length > 0
              ? 'Pilih salah satu proyek aktif Anda sebelum mencatat kehadiran.'
              : 'Belum ada penugasan proyek aktif untuk akun Anda.'}
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => onNavigate(FIELD_ROUTES.projects)}
          >
            Lihat Proyek
          </button>
        </section>
      </div>
    );
  }

  const tz = selectedAssignment.project_timezone || 'Asia/Jakarta';
  const tzLabel = formatTimezoneLabel(tz);
  const liveClock = formatTimeInProjectTz(nowIso, tz);

  return (
    <div className="page-stack">
      <section className="card card--compact" aria-labelledby="checkin-page-heading">
        <div className="checkin-hero__row">
          <h2 id="checkin-page-heading" className="card__title">
            {selectedAssignment.project_name}
          </h2>
          <span className="checkin-hero__clock mono" aria-label="Jam proyek">
            {liveClock} {tzLabel}
          </span>
        </div>
        <p className="checkin-hero__sub">
          <span>
            {selectedAssignment.company_code} · {selectedAssignment.project_code}
          </span>
          {assignments.length > 1 ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => onNavigate(FIELD_ROUTES.projects)}
            >
              Ganti Proyek
            </button>
          ) : null}
        </p>
      </section>

      <AttendanceSection
        key={selectedAssignment.id}
        assignment={selectedAssignment}
        employeeId={identity.employeeId}
        isOnline={isOnline}
        onNavigateProfile={() => onNavigate(FIELD_ROUTES.profile)}
      />
    </div>
  );
}
