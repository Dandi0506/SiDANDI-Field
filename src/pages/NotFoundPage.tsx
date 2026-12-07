import { FIELD_ROUTES } from '../app/router.ts';

export interface NotFoundPageProps {
  readonly path: string;
  readonly onNavigate: (to: string) => void;
}

export function NotFoundPage({ path, onNavigate }: NotFoundPageProps) {
  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="not-found-heading">
        <p className="card__eyebrow">404</p>
        <h2 id="not-found-heading" className="card__title">
          Halaman Tidak Ditemukan
        </h2>
        <p className="card__desc">
          Rute <code className="mono">{path}</code> tidak tersedia pada SiDANDI Field.
        </p>
        <div className="card__footer">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onNavigate(FIELD_ROUTES.home)}
          >
            Kembali ke Beranda
          </button>
        </div>
      </section>
    </div>
  );
}
