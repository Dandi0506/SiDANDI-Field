interface OfflineBannerProps {
  readonly isOnline: boolean;
}

export function OfflineBanner({ isOnline }: OfflineBannerProps) {
  if (isOnline) return null;

  return (
    <div className="banner banner--warn" role="status" aria-live="polite">
      <span>
        Sedang offline — absensi tetap tersimpan di HP dan terkirim saat sinyal kembali.
      </span>
    </div>
  );
}
