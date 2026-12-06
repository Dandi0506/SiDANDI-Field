import { useCallback, useEffect, useRef, useState } from 'react';
import {
  registerFieldServiceWorker,
  type SwRegistrationHandle,
} from '@/services/pwaService';
import type { ServiceWorkerState } from '@/types/pwa';

const INITIAL_SW_STATE: ServiceWorkerState = {
  status: 'registering',
  scope: null,
  errorMessage: null,
};

export function useServiceWorker(): {
  readonly swState: ServiceWorkerState;
  readonly applyUpdate: () => void;
} {
  const [swState, setSwState] = useState<ServiceWorkerState>(INITIAL_SW_STATE);
  const handleRef = useRef<SwRegistrationHandle | null>(null);

  useEffect(() => {
    const handle = registerFieldServiceWorker(setSwState);
    handleRef.current = handle;
    return () => {
      handle.unregisterObserver();
      handleRef.current = null;
    };
  }, []);

  const applyUpdate = useCallback(() => {
    handleRef.current?.activateUpdate();
  }, []);

  return { swState, applyUpdate };
}
