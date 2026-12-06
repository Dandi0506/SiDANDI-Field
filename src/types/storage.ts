export type StorageHealthStatus = 'checking' | 'ready' | 'unavailable' | 'error';

export interface StorageHealthReport {
  readonly status: StorageHealthStatus;
  readonly dbName: string;
  readonly schemaVersion: number;
  readonly stores: ReadonlyArray<string>;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly errorMessage: string | null;
}

export interface MetadataRecord {
  readonly key: string;
  readonly value: string;
  readonly updatedAt: string;
}
