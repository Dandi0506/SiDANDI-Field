import { useEffect, useState } from 'react';
import {
  getInitialOnlineState,
  subscribeNetworkStatus,
} from '@/offline/networkMonitor';

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(getInitialOnlineState);

  useEffect(() => {
    return subscribeNetworkStatus(setIsOnline);
  }, []);

  return isOnline;
}
