export type AuthBoundaryStatus =
  | 'idle'
  | 'bootstrapping'
  | 'authenticated'
  | 'unauthenticated'
  | 'network-error'
  | 'not-connected';

export interface AuthSessionUser {
  readonly username: string;
  readonly role: string;
  readonly namaLengkap: string;
}

export type AuthSessionScope = 'full' | '2fa_setup_only';

export interface AuthBoundarySnapshot {
  readonly status: AuthBoundaryStatus;
  readonly storageMode: 'in-memory-only';
  readonly hasAccessToken: boolean;
  readonly accessExpiresAt: string | null;
  readonly user: AuthSessionUser | null;
  readonly requires2faSetup?: boolean;
  readonly scope?: AuthSessionScope;
  readonly lastError: string | null;
}

export interface FeatureSlot {
  readonly id: 'attendance' | 'timesheet';
  readonly label: string;
  readonly phase: string;
  readonly status: 'planned';
  readonly description: string;
}
