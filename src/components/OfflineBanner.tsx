interface OfflineBannerProps {
  readonly isOnline: boolean;
}

export function OfflineBanner({ isOnline }: OfflineBannerProps) {
  if (isOnline) return null;

  return (
    <div className="banner banner--warn" role="status" aria-live="polite">
      <span>
        Tanpa sinyal — absensi tersimpan aman di perangkat. Buka menu Absen dan tekan Kirim
        Catatan Tertunda saat sinyal kembali.
      </span>
    </div>
  );
}
