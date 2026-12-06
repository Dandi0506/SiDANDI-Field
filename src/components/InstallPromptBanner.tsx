import type { PwaInstallStatus } from '@/types/pwa';

interface InstallPromptBannerProps {
  readonly installStatus: PwaInstallStatus;
  readonly onInstall: () => void;
}

export function InstallPromptBanner({
  installStatus,
  onInstall,
}: InstallPromptBannerProps) {
  if (installStatus !== 'available') return null;

  return (
    <div className="banner banner--info" role="region" aria-label="Install PWA">
      <span>Pasang SiDANDI Field di layar utama untuk akses cepat lapangan.</span>
      <button type="button" className="btn btn--primary" onClick={onInstall}>
        Pasang
      </button>
    </div>
  );
}
