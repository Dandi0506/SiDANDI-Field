import { ApiClientError, setActiveCompanyIdProvider } from '../api/httpClient.ts';
import {
  fetchFieldAssignments,
  fetchFieldMe,
} from './fieldDataService.ts';
import type {
  FieldAssignment,
  FieldMeResult,
  FieldUserIdentity,
} from '../types/field.ts';

export type FieldContextPhase =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'unmapped'
  | 'error';

export interface FieldContextError {
  readonly kind: 'auth' | 'forbidden' | 'network' | 'server';
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export interface FieldContextSnapshot {
  readonly phase: FieldContextPhase;
  readonly identity: FieldUserIdentity | null;
  readonly assignments: readonly FieldAssignment[];
  readonly selectedAssignmentId: string | null;
  readonly selectedAssignment: FieldAssignment | null;
  readonly selectionNotice: string | null;
  readonly error: FieldContextError | null;
}

export interface FieldContextDeps {
  readonly fetchMe: (signal?: AbortSignal) => Promise<FieldMeResult>;
  readonly fetchAssignments: (
    signal?: AbortSignal,
  ) => Promise<readonly FieldAssignment[]>;
}

type Listener = () => void;

function classifyError(err: unknown): FieldContextError {
  if (err instanceof ApiClientError) {
    if (err.isNetworkError || err.status === 0) {
      return {
        kind: 'network',
        status: 0,
        code: err.code,
        message: err.message,
      };
    }
    if (err.status === 401) {
      return {
        kind: 'auth',
        status: 401,
        code: err.code,
        message: err.message,
      };
    }
    if (err.status === 403) {
      return {
        kind: 'forbidden',
        status: 403,
        code: err.code,
        message: err.message,
      };
    }
    return {
      kind: 'server',
      status: err.status,
      code: err.code,
      message: err.message,
    };
  }
  return {
    kind: 'server',
    status: 500,
    code: 'UNKNOWN_ERROR',
    message: 'Terjadi kesalahan saat memuat data penugasan lapangan.',
  };
}

/**
 * Strictly in-memory Field identity & active project context store.
 *
 * Security & correctness invariants:
 * - No tokens or assignment IDs are persisted to localStorage/sessionStorage/IDB.
 * - Selected project context MUST originate from the latest authorized backend
 *   assignment list for the authenticated employee (`a.employee_id === identity.employeeId`).
 * - Single-flight deduplication prevents duplicate concurrent fetches under React StrictMode.
 * - Authorization failures (401/403) immediately clear stale assignments and selection.
 */
export class InMemoryFieldContextStore {
  private phase: FieldContextPhase = 'idle';
  private identity: FieldUserIdentity | null = null;
  private assignments: readonly FieldAssignment[] = [];
  private selectedAssignmentId: string | null = null;
  private selectionNotice: string | null = null;
  private error: FieldContextError | null = null;
  private inFlightLoad: Promise<FieldContextSnapshot> | null = null;
  private loadedOnce = false;
  private readonly listeners = new Set<Listener>();
  private snapshot: FieldContextSnapshot;
  private readonly deps: FieldContextDeps;

  constructor(
    deps: FieldContextDeps = {
      fetchMe: fetchFieldMe,
      fetchAssignments: fetchFieldAssignments,
    },
  ) {
    this.deps = deps;
    this.snapshot = this.buildSnapshot();
  }

  private buildSnapshot(): FieldContextSnapshot {
    const selectedAssignment =
      this.selectedAssignmentId !== null
        ? (this.assignments.find((a) => a.id === this.selectedAssignmentId) ?? null)
        : null;

    return {
      phase: this.phase,
      identity: this.identity,
      assignments: this.assignments,
      selectedAssignmentId: selectedAssignment ? selectedAssignment.id : null,
      selectedAssignment,
      selectionNotice: this.selectionNotice,
      error: this.error,
    };
  }

  private commit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): FieldContextSnapshot => this.snapshot;

  /**
   * Loads identity and active assignments once per authenticated session
   * (deduplicated across React StrictMode double-mounts).
   */
  ensureLoaded(): Promise<FieldContextSnapshot> {
    if (this.inFlightLoad) {
      return this.inFlightLoad;
    }
    if (this.loadedOnce && (this.phase === 'ready' || this.phase === 'unmapped')) {
      return Promise.resolve(this.snapshot);
    }
    return this.refresh();
  }

  /**
   * Explicitly reloads `/api/v1/field/me` and `/api/v1/field/assignments`
   * with single-flight coordination.
   */
  refresh(): Promise<FieldContextSnapshot> {
    if (this.inFlightLoad) {
      return this.inFlightLoad;
    }

    const previousSelectedId = this.selectedAssignmentId;
    this.phase = 'loading';
    this.error = null;
    this.commit();

    const run = this.executeLoad(previousSelectedId).finally(() => {
      if (this.inFlightLoad === run) {
        this.inFlightLoad = null;
      }
    });
    this.inFlightLoad = run;
    return run;
  }

  private async executeLoad(
    previousSelectedId: string | null,
  ): Promise<FieldContextSnapshot> {
    let me: FieldMeResult;
    try {
      me = await this.deps.fetchMe();
    } catch (err: unknown) {
      const classified = classifyError(err);
      if (classified.kind === 'auth' || classified.kind === 'forbidden') {
        this.identity = null;
        this.assignments = [];
        this.selectedAssignmentId = null;
        this.selectionNotice = null;
      }
      this.phase = 'error';
      this.error = classified;
      this.commit();
      return this.snapshot;
    }

    this.identity = me.user;

    // Unmapped employee: do NOT fabricate identity or fetch assignments
    if (me.user.employeeId === null) {
      this.loadedOnce = true;
      this.assignments = [];
      this.selectedAssignmentId = null;
      this.selectionNotice = null;
      this.error = null;
      this.phase = 'unmapped';
      this.commit();
      return this.snapshot;
    }

    let rawAssignments: readonly FieldAssignment[];
    try {
      rawAssignments = await this.deps.fetchAssignments();
    } catch (err: unknown) {
      const classified = classifyError(err);
      if (classified.kind === 'auth' || classified.kind === 'forbidden') {
        this.assignments = [];
        this.selectedAssignmentId = null;
        this.selectionNotice = null;
      }
      this.phase = 'error';
      this.error = classified;
      this.commit();
      return this.snapshot;
    }

    // Strict isolation: keep ONLY active assignments belonging to this authenticated employee
    const ownActive = rawAssignments.filter(
      (a) => a.employee_id === me.user.employeeId && a.status === 'active',
    );

    this.assignments = ownActive;
    this.loadedOnce = true;
    this.error = null;
    this.phase = 'ready';

    if (ownActive.length === 0) {
      this.selectedAssignmentId = null;
      this.selectionNotice = previousSelectedId
        ? 'Penugasan proyek yang dipilih sebelumnya sudah tidak tersedia.'
        : null;
    } else if (ownActive.length === 1) {
      const only = ownActive[0]!;
      this.selectedAssignmentId = only.id;
      this.selectionNotice =
        previousSelectedId && previousSelectedId !== only.id
          ? 'Penugasan proyek sebelumnya sudah tidak tersedia. Beralih ke penugasan aktif yang tersedia.'
          : null;
    } else if (
      previousSelectedId &&
      ownActive.some((a) => a.id === previousSelectedId)
    ) {
      this.selectedAssignmentId = previousSelectedId;
      this.selectionNotice = null;
    } else {
      this.selectedAssignmentId = null;
      this.selectionNotice = previousSelectedId
        ? 'Penugasan proyek yang dipilih sebelumnya sudah tidak tersedia. Silakan pilih proyek aktif lain.'
        : null;
    }

    this.commit();
    return this.snapshot;
  }

  /**
   * Selects a project context strictly from the current authorized assignment list.
   * Rejects any manually fabricated or unauthorized assignment ID.
   */
  selectAssignment(assignmentId: string): boolean {
    const match = this.assignments.find(
      (a) => a.id === assignmentId && a.status === 'active',
    );
    if (!match) {
      return false;
    }
    this.selectedAssignmentId = match.id;
    this.selectionNotice = null;
    this.commit();
    return true;
  }

  clearSelectionNotice(): void {
    if (this.selectionNotice === null) return;
    this.selectionNotice = null;
    this.commit();
  }

  reset(): void {
    this.phase = 'idle';
    this.identity = null;
    this.assignments = [];
    this.selectedAssignmentId = null;
    this.selectionNotice = null;
    this.error = null;
    this.inFlightLoad = null;
    this.loadedOnce = false;
    this.commit();
  }

  getActiveCompanyId(): string | null {
    if (this.selectedAssignmentId) {
      const selected = this.assignments.find((a) => a.id === this.selectedAssignmentId);
      if (selected?.company_id) {
        return selected.company_id;
      }
    }
    return this.identity?.memberships[0]?.companyId ?? null;
  }
}

export const fieldContextStore = new InMemoryFieldContextStore();

setActiveCompanyIdProvider(() => fieldContextStore.getActiveCompanyId());
