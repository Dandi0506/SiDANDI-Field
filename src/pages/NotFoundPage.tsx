import { FIELD_ROUTES } from '../app/router.ts';

export interface NotFoundPageProps {
  readonly path: string;
  readonly onNavigate: (to: string) => void;
}

export function NotFoundPage({ path, onNavigate }: NotFoundPageProps) {
  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="not-found-heading" data-path={path}>
        <p className="card__eyebrow">Informasi</p>
        <h2 id="not-found-heading" className="card__title">
          Halaman Tidak Ditemukan
        </h2>
        <p className="card__desc">
          Halaman yang Anda buka tidak tersedia di SiDANDI Field.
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
