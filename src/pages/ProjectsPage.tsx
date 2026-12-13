import { FIELD_ROUTES } from '../app/router.ts';
import { ProjectsListSkeleton } from '../components/FieldSkeletons.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { formatReadableDateId, formatTimezoneLabel } from '../domain/attendanceState.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import {
  formatAssignmentRoleLabel,
  formatFieldRoleLabel,
} from '../types/field.ts';

export interface ProjectsPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly onSelectAssignment: (assignmentId: string) => void;
  readonly onRefresh: () => void;
  readonly onNavigate?: (to: string) => void;
}

export function ProjectsPage({
  fieldContext,
  onSelectAssignment,
  onRefresh,
  onNavigate,
}: ProjectsPageProps) {
  const {
    phase,
    identity,
    assignments,
    selectedAssignmentId,
    selectionNotice,
    error,
  } = fieldContext;

  if (phase === 'idle' || phase === 'loading') {
    return <ProjectsListSkeleton />;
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
                : 'Gagal memuat proyek'}
          </h2>
          <p className="card__desc">{error.message}</p>
          <button type="button" className="btn btn--primary" onClick={onRefresh}>
            Coba Lagi
          </button>
        </section>
      </div>
    );
  }

  if (phase === 'unmapped') {
    return (
      <div className="page-stack">
        <section className="card" aria-labelledby="projects-unmapped-heading">
          <h2 id="projects-unmapped-heading" className="card__title">
            Akun belum terhubung ke data pegawai
          </h2>
          <p className="card__desc">
            Hubungi admin kantor agar akun <strong>{identity?.username ?? '-'}</strong> dihubungkan
            ke data pegawai Anda.
          </p>
          <div className="card__footer">
            <button type="button" className="btn btn--secondary" onClick={onRefresh}>
              Periksa Ulang
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <section className="card card--primary" aria-labelledby="projects-heading">
        <div className="section-head">
          <h2 id="projects-heading" className="card__title">
            Proyek Aktif ({assignments.length})
          </h2>
          <button
            type="button"
            className="link-btn"
            onClick={onRefresh}
          >
            Muat Ulang
          </button>
        </div>

        {selectionNotice ? (
          <div className="banner banner--warn attendance__spacer" role="status">
            {selectionNotice}
          </div>
        ) : null}

        {assignments.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__desc">
              Saat ini belum ada proyek aktif yang ditugaskan untuk Anda.
            </p>
          </div>
        ) : (
          <ul className="assignment-list">
            {assignments.map((asn) => {
              const isSelected = asn.id === selectedAssignmentId;
              const hasGeofence =
                asn.site_lat !== null &&
                asn.site_lng !== null &&
                asn.geofence_radius_m !== null;

              return (
                <li
                  key={asn.id}
                  className={
                    isSelected
                      ? 'assignment-item assignment-item--selected'
                      : 'assignment-item'
                  }
                >
                  <div className="assignment-item__head">
                    <div>
                      <span className="assignment-item__code">
                        {asn.project_code} · {asn.company_code}
                      </span>
                      <h3 className="assignment-item__title">{asn.project_name}</h3>
                      <p className="assignment-item__company">{asn.company_name}</p>
                    </div>
                    {isSelected ? (
                      <StatusBadge label="Aktif" tone="ok" />
                    ) : null}
                  </div>

                  <dl className="assignment-meta">
                    <div className="assignment-meta__row">
                      <dt>Peran</dt>
                      <dd>
                        {formatFieldRoleLabel(asn.field_role)} ({formatAssignmentRoleLabel(asn.assignment_role)})
                      </dd>
                    </div>
                    <div className="assignment-meta__row">
                      <dt>Periode</dt>
                      <dd>
                        {formatReadableDateId(asn.start_date)} –{' '}
                        {formatReadableDateId(asn.end_date)} ({formatTimezoneLabel(asn.project_timezone)})
                      </dd>
                    </div>
                    {hasGeofence ? (
                      <div className="assignment-meta__row">
                        <dt>Area Lokasi</dt>
                        <dd>Radius {asn.geofence_radius_m} m</dd>
                      </div>
                    ) : null}
                  </dl>

                  <div className="assignment-item__actions">
                    {isSelected && onNavigate ? (
                      <button
                        type="button"
                        className="btn btn--primary btn--block"
                        onClick={() => onNavigate(FIELD_ROUTES.checkIn)}
                      >
                        Buka Halaman Absen
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--secondary btn--block"
                        disabled={isSelected}
                        onClick={() => onSelectAssignment(asn.id)}
                      >
                        {isSelected ? 'Sedang Aktif' : 'Pilih Proyek Ini'}
                      </button>
                    )}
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
