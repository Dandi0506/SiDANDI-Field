export type ServiceWorkerStatus =
  | 'unsupported'
  | 'registering'
  | 'registered'
  | 'update-available'
  | 'error';

export interface ServiceWorkerState {
  readonly status: ServiceWorkerStatus;
  readonly scope: string | null;
  readonly errorMessage: string | null;
}

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: ReadonlyArray<string>;
  readonly userChoice: Promise<{
    readonly outcome: 'accepted' | 'dismissed';
    readonly platform: string;
  }>;
  prompt(): Promise<void>;
}

export type PwaInstallStatus =
  | 'unsupported'
  | 'available'
  | 'installed'
  | 'dismissed';
