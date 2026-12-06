import { AppHeader } from '@/components/AppHeader';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { useServiceWorker } from '@/hooks/useServiceWorker';
import { useStorageHealth } from '@/hooks/useStorageHealth';
import { FoundationHomePage } from '@/pages/FoundationHomePage';

export function App() {
  const isOnline = useOnlineStatus();
  const { swState, applyUpdate } = useServiceWorker();
  const { installStatus, promptInstall } = usePwaInstall();
  const storageReport = useStorageHealth();

  const handleInstall = () => {
    void promptInstall();
  };

  return (
    <div className="app-shell">
      <AppHeader isOnline={isOnline} />
      <FoundationHomePage
        isOnline={isOnline}
        swState={swState}
        installStatus={installStatus}
        storageReport={storageReport}
        onApplySwUpdate={applyUpdate}
        onInstallPwa={handleInstall}
      />
    </div>
  );
}
