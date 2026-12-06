export type AuthBoundaryStatus = 'unauthenticated' | 'not-connected';

export interface AuthBoundarySnapshot {
  readonly status: AuthBoundaryStatus;
  readonly storageMode: 'in-memory-only';
  readonly hasAccessToken: boolean;
}

export interface FeatureSlot {
  readonly id: 'attendance' | 'timesheet';
  readonly label: string;
  readonly phase: string;
  readonly status: 'planned';
  readonly description: string;
}
