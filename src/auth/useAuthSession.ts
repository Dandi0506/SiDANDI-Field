import { useEffect, useSyncExternalStore } from 'react';
import { initCrossTabAuthSync } from '../api/httpClient.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import {
  type FieldBootstrapResult,
  bootstrapFieldSession,
} from '../services/authService.ts';
import type { AuthBoundarySnapshot } from '../types/runtime.ts';

let hasInitiatedBootstrap = false;
let inFlightBootstrap: Promise<FieldBootstrapResult> | null = null;

/**
 * Ensures startup bootstrap executes at most once across React StrictMode
 * double-mounts and concurrent renders.
 */
export function ensureBootstrapStarted(): Promise<FieldBootstrapResult> | null {
  if (hasInitiatedBootstrap) {
    return inFlightBootstrap;
  }
  hasInitiatedBootstrap = true;
  const run = bootstrapFieldSession().finally(() => {
    if (inFlightBootstrap === run) {
      inFlightBootstrap = null;
    }
  });
  inFlightBootstrap = run;
  return run;
}

/**
 * Explicit user-triggered retry after a recoverable bootstrap network error.
 */
export function retryBootstrapSession(): Promise<FieldBootstrapResult> {
  if (inFlightBootstrap) {
    return inFlightBootstrap;
  }
  hasInitiatedBootstrap = true;
  const run = bootstrapFieldSession().finally(() => {
    if (inFlightBootstrap === run) {
      inFlightBootstrap = null;
    }
  });
  inFlightBootstrap = run;
  return run;
}

export function resetBootstrapGuardForTests(): void {
  hasInitiatedBootstrap = false;
  inFlightBootstrap = null;
}

export function useAuthSnapshot(): AuthBoundarySnapshot {
  return useSyncExternalStore(
    tokenStore.subscribe,
    tokenStore.getSnapshot,
    tokenStore.getSnapshot,
  );
}

export function useAuthBootstrap(): AuthBoundarySnapshot {
  const snapshot = useAuthSnapshot();

  useEffect(() => {
    initCrossTabAuthSync();
    void ensureBootstrapStarted();
  }, []);

  return snapshot;
}
