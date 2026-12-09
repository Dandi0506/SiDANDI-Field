import type { PwaInstallStatus } from '../types/pwa.ts';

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
    <div className="banner banner--info" role="region" aria-label="Pasang aplikasi">
      <span>Pasang di layar utama HP agar lebih cepat dibuka.</span>
      <button type="button" className="btn btn--primary btn--compact" onClick={onInstall}>
        Pasang
      </button>
    </div>
  );
}
