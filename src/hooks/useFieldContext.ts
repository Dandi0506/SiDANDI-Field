import { useEffect, useSyncExternalStore } from 'react';
import { clearCachedBiometricStatus } from '../services/biometricService.ts';
import {
  type FieldContextSnapshot,
  fieldContextStore,
} from '../services/fieldContextStore.ts';
import type { AuthBoundaryStatus } from '../types/runtime.ts';

export function useFieldContext(
  authStatus: AuthBoundaryStatus,
): FieldContextSnapshot {
  const snapshot = useSyncExternalStore(
    fieldContextStore.subscribe,
    fieldContextStore.getSnapshot,
    fieldContextStore.getSnapshot,
  );

  useEffect(() => {
    if (authStatus === 'authenticated') {
      void fieldContextStore.ensureLoaded();
    } else if (
      authStatus === 'unauthenticated' ||
      authStatus === 'idle' ||
      authStatus === 'not-connected'
    ) {
      clearCachedBiometricStatus();
      fieldContextStore.reset();
    }
  }, [authStatus]);

  return snapshot;
}
