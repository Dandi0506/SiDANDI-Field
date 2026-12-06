interface OfflineBannerProps {
  readonly isOnline: boolean;
}

export function OfflineBanner({ isOnline }: OfflineBannerProps) {
  if (isOnline) return null;

  return (
    <div className="banner banner--warn" role="status" aria-live="polite">
      <span>
        Perangkat sedang offline. App shell SiDANDI Field tetap berjalan dari
        cache lokal.
      </span>
    </div>
  );
}
