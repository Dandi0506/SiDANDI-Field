import { useEffect, useState } from 'react';
import { FIELD_ROUTES } from '../app/router.ts';
import { AttendanceSection } from '../components/AttendanceSection.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { formatTimeInProjectTz } from '../domain/attendanceState.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';

export interface CheckInPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline: boolean;
  readonly onNavigate: (to: string) => void;
}

export function CheckInPage({
  fieldContext,
  isOnline,
  onNavigate,
}: CheckInPageProps) {
  const { phase, identity, assignments, selectedAssignment } = fieldContext;
  const [nowIso, setNowIso] = useState<string>(() => new Date().toISOString());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowIso(new Date().toISOString());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  if (phase === 'idle' || phase === 'loading') {
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Halaman Absensi</p>
          <h2 className="card__title">Mempersiapkan Absensi…</h2>
          <p className="card__desc">Memuat penugasan aktif dan status kehadiran Anda.</p>
        </section>
      </div>
    );
  }

  if (phase === 'unmapped' || !identity?.employeeId) {
    return (
      <div className="page-stack">
        <section className="card">
          <p className="card__eyebrow">Halaman Absensi</p>
          <h2 className="card__title">Akun Belum Terpetakan ke Pegawai</h2>
          <p className="card__desc">
            Hubungi Admin untuk memetakan akun Anda ke data pegawai sebelum mencatat absensi.
          </p>
        </section>
      </div>
    );
  }

  if (!selectedAssignment) {
    return (
      <div className="page-stack">
        <section className="card">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Halaman Absensi</p>
              <h2 className="card__title">Pilih Proyek Aktif Terlebih Dahulu</h2>
            </div>
            <StatusBadge label="Menunggu Proyek" tone="warn" />
          </div>
          <p className="card__desc">
            {assignments.length > 0
              ? 'Pilih salah satu proyek aktif pada menu Proyek sebelum melakukan Check-In.'
              : 'Belum ada penugasan proyek aktif untuk akun Anda.'}
          </p>
          <div className="card__footer">
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => onNavigate(FIELD_ROUTES.projects)}
            >
              Buka Daftar Proyek
            </button>
          </div>
        </section>
      </div>
    );
  }

  const tz = selectedAssignment.project_timezone || 'Asia/Jakarta';
  const liveClock = formatTimeInProjectTz(nowIso, tz);

  return (
    <div className="page-stack">
      <section className="card checkin-hero" aria-labelledby="checkin-page-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">
              {selectedAssignment.company_code} • {selectedAssignment.project_code}
            </p>
            <h2 id="checkin-page-heading" className="card__title">
              {selectedAssignment.project_name}
            </h2>
          </div>
          <div className="checkin-hero__clock mono" aria-label="Jam proyek aktif">
            {liveClock}
          </div>
        </div>
        <div className="checkin-hero__meta">
          <span className="attendance__hint">Zona waktu: {tz}</span>
          {assignments.length > 1 ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => onNavigate(FIELD_ROUTES.projects)}
            >
              Ganti Proyek →
            </button>
          ) : null}
        </div>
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
