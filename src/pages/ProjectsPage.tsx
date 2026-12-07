import { StatusBadge } from '../components/StatusBadge.tsx';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import {
  formatAssignmentRoleLabel,
  formatFieldRoleLabel,
} from '../types/field.ts';

export interface ProjectsPageProps {
  readonly fieldContext: FieldContextSnapshot;
  readonly onSelectAssignment: (assignmentId: string) => void;
  readonly onRefresh: () => void;
}

export function ProjectsPage({
  fieldContext,
  onSelectAssignment,
  onRefresh,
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
    return (
      <div className="page-stack">
        <section className="card" aria-busy="true" role="status">
          <p className="card__eyebrow">Proyek Lapangan</p>
          <h2 className="card__title">Memuat Daftar Penugasan…</h2>
          <p className="card__desc">
            Mengambil seluruh penugasan proyek aktif lintas perusahaan Anda.
          </p>
        </section>
      </div>
    );
  }

  if (phase === 'error' && error) {
    return (
      <div className="page-stack">
        <section className="card" role="alert">
          <p className="card__eyebrow">Gagal Memuat Penugasan</p>
          <h2 className="card__title">
            {error.kind === 'network'
              ? 'Tidak Dapat Terhubung ke Server'
              : error.kind === 'forbidden'
                ? 'Akses Penugasan Ditolak'
                : 'Gagal Mengambil Daftar Proyek'}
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
        <section className="card" aria-labelledby="projects-unmapped-heading">
          <div className="card__head-row">
            <div>
              <p className="card__eyebrow">Proyek Lapangan</p>
              <h2 id="projects-unmapped-heading" className="card__title">
                Akun Belum Terpetakan ke Pegawai
              </h2>
            </div>
            <StatusBadge label="Belum Terpetakan" tone="warn" />
          </div>
          <p className="card__desc">
            Pemetaan akun <code className="mono">{identity?.username ?? '-'}</code> ke
            pegawai diperlukan sebelum daftar proyek lapangan dapat diakses.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="projects-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Penugasan Aktif (Lintas Perusahaan)</p>
            <h2 id="projects-heading" className="card__title">
              Proyek Anda ({assignments.length})
            </h2>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            onClick={onRefresh}
          >
            Muat Ulang
          </button>
        </div>

        {selectionNotice ? (
          <div className="banner banner--warn" role="status">
            {selectionNotice}
          </div>
        ) : null}

        {assignments.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__title">Belum ada penugasan proyek aktif</p>
            <p className="empty-state__desc">
              Saat ini tidak ada penugasan aktif untuk pegawai Anda pada perusahaan mana pun.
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
                      <span className="assignment-item__code mono">
                        {asn.project_code} · {asn.company_code}
                      </span>
                      <h3 className="assignment-item__title">{asn.project_name}</h3>
                      <p className="assignment-item__company">{asn.company_name}</p>
                    </div>
                    {isSelected ? (
                      <StatusBadge label="Aktif Dipilih" tone="ok" />
                    ) : (
                      <StatusBadge label={asn.company_code} tone="info" />
                    )}
                  </div>

                  <dl className="assignment-meta">
                    <div className="assignment-meta__row">
                      <dt>Peran Lapangan</dt>
                      <dd>{formatFieldRoleLabel(asn.field_role)}</dd>
                    </div>
                    <div className="assignment-meta__row">
                      <dt>Tipe Penugasan</dt>
                      <dd>{formatAssignmentRoleLabel(asn.assignment_role)}</dd>
                    </div>
                    <div className="assignment-meta__row">
                      <dt>Zona Waktu</dt>
                      <dd className="mono">{asn.project_timezone}</dd>
                    </div>
                    <div className="assignment-meta__row">
                      <dt>Periode</dt>
                      <dd className="mono">
                        {asn.start_date} s/d {asn.end_date}
                      </dd>
                    </div>
                    <div className="assignment-meta__row">
                      <dt>Geofence</dt>
                      <dd>
                        {hasGeofence
                          ? `Radius ${asn.geofence_radius_m} m`
                          : 'Lokasi belum diatur'}
                      </dd>
                    </div>
                  </dl>

                  <div className="assignment-item__actions">
                    <button
                      type="button"
                      className={
                        isSelected ? 'btn btn--secondary btn--block' : 'btn btn--primary btn--block'
                      }
                      disabled={isSelected}
                      onClick={() => onSelectAssignment(asn.id)}
                    >
                      {isSelected ? 'Konteks Proyek Aktif' : 'Pilih Proyek Ini'}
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
