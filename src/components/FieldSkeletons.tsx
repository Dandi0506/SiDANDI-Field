/* Reusable humanized shimmer skeletons matching Open-Canvas layout (Strict CSP safe). */

export function HomeHeroSkeleton() {
  return (
    <section className="card" aria-busy="true" aria-label="Memuat profil dan beranda">
      <div className="hero-greeting">
        <div className="skeleton skeleton--circle" aria-hidden="true" />
        <div className="skeleton-col" aria-hidden="true">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--subtitle" />
        </div>
      </div>
    </section>
  );
}

export function HistoryListSkeleton({ count = 3 }: { readonly count?: number }) {
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label="Memuat riwayat">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="history-row" aria-hidden="true">
          <div className="history-row__main">
            <div className="skeleton skeleton--short" />
            <div className="skeleton skeleton--text" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function HomeTodaySkeleton() {
  return (
    <>
      <section className="card" aria-busy="true" aria-label="Memuat kehadiran hari ini">
        <div className="section-head" aria-hidden="true">
          <div className="skeleton skeleton--subtitle" />
          <div className="skeleton skeleton--pill" />
        </div>
        <div className="today-kpi-grid" aria-hidden="true">
          <div className="today-kpi">
            <div className="skeleton skeleton--short" />
            <div className="skeleton skeleton--kpi" />
          </div>
          <div className="today-kpi">
            <div className="skeleton skeleton--short" />
            <div className="skeleton skeleton--kpi" />
          </div>
        </div>
        <div className="skeleton skeleton--btn" aria-hidden="true" />
      </section>

      <section className="card" aria-busy="true" aria-label="Memuat riwayat terbaru">
        <div className="section-head" aria-hidden="true">
          <div className="skeleton skeleton--subtitle" />
        </div>
        <HistoryListSkeleton count={3} />
      </section>
    </>
  );
}

export function AttendanceBodySkeleton() {
  return (
    <div className="page-stack" aria-busy="true" aria-label="Memuat status dan riwayat absensi">
      <section className="card">
        <div className="today-kpi-grid" aria-hidden="true">
          <div className="today-kpi">
            <div className="skeleton skeleton--short" />
            <div className="skeleton skeleton--kpi" />
          </div>
          <div className="today-kpi">
            <div className="skeleton skeleton--short" />
            <div className="skeleton skeleton--kpi" />
          </div>
        </div>

        <div className="gps-strip" aria-hidden="true">
          <div className="skeleton skeleton--subtitle" />
          <div className="skeleton skeleton--short" />
        </div>

        <div className="attendance__action-panel" aria-hidden="true">
          <div className="skeleton-tabs">
            <div className="skeleton skeleton--tab" />
            <div className="skeleton skeleton--tab" />
            <div className="skeleton skeleton--tab" />
          </div>
          <div className="skeleton skeleton--stage" />
          <div className="skeleton skeleton--btn" />
        </div>
      </section>

      <section className="card">
        <div className="section-head" aria-hidden="true">
          <div className="skeleton skeleton--short" />
        </div>
        <HistoryListSkeleton count={3} />
      </section>
    </div>
  );
}

export function CheckInPageSkeleton() {
  return (
    <div className="page-stack" aria-busy="true" aria-label="Menyiapkan halaman absen">
      <section className="card">
        <div className="checkin-hero__row" aria-hidden="true">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--short" />
        </div>
        <div className="skeleton skeleton--subtitle" aria-hidden="true" />
      </section>
      <AttendanceBodySkeleton />
    </div>
  );
}

export function ProjectsListSkeleton() {
  return (
    <div className="page-stack" aria-busy="true" aria-label="Memuat daftar proyek">
      <section className="card">
        <div className="section-head" aria-hidden="true">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--short" />
        </div>
        <div className="assignment-list" aria-hidden="true">
          {[0, 1].map((idx) => (
            <div key={idx} className="assignment-item">
              <div className="skeleton skeleton--short" />
              <div className="skeleton skeleton--title" />
              <div className="skeleton skeleton--subtitle" />
              <div className="skeleton skeleton--row" />
              <div className="skeleton skeleton--btn" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function TeamListSkeleton({ count = 2 }: { readonly count?: number }) {
  return (
    <div className="assignment-list" aria-busy="true" aria-label="Memuat daftar tim">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="assignment-item" aria-hidden="true">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--subtitle" />
          <div className="skeleton skeleton--row" />
        </div>
      ))}
    </div>
  );
}
