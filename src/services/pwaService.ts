import { getBasePath, resolveFieldAssetUrl } from '@/lib/basePath';
import { postMessageToServiceWorker } from '@/offline/swProtocol';
import type { ServiceWorkerState } from '@/types/pwa';

export interface SwRegistrationHandle {
  readonly activateUpdate: () => void;
  readonly unregisterObserver: () => void;
}

export function registerFieldServiceWorker(
  onStateChange: (state: ServiceWorkerState) => void,
): SwRegistrationHandle {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    onStateChange({
      status: 'unsupported',
      scope: null,
      errorMessage: 'Browser tidak mendukung Service Worker.',
    });
    return {
      activateUpdate: () => {},
      unregisterObserver: () => {},
    };
  }

  let registration: ServiceWorkerRegistration | null = null;
  let disposed = false;

  const swUrl = resolveFieldAssetUrl('sw.js');
  const scope = getBasePath();

  onStateChange({
    status: 'registering',
    scope,
    errorMessage: null,
  });

  const handleControllerChange = () => {
    if (!disposed) {
      window.location.reload();
    }
  };

  navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

  void navigator.serviceWorker
    .register(swUrl, { scope })
    .then((reg) => {
      if (disposed) return;
      registration = reg;

      const emitRegistered = () => {
        if (disposed) return;
        onStateChange({
          status: reg.waiting ? 'update-available' : 'registered',
          scope: reg.scope,
          errorMessage: null,
        });
      };

      emitRegistered();

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (disposed) return;
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            onStateChange({
              status: 'update-available',
              scope: reg.scope,
              errorMessage: null,
            });
          }
        });
      });
    })
    .catch((err: unknown) => {
      if (disposed) return;
      const message = err instanceof Error ? err.message : 'Registrasi Service Worker gagal.';
      onStateChange({
        status: 'error',
        scope,
        errorMessage: message,
      });
    });

  return {
    activateUpdate: () => {
      postMessageToServiceWorker(registration?.waiting, { type: 'SKIP_WAITING' });
    },
    unregisterObserver: () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    },
  };
}
