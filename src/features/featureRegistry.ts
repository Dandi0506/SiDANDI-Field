import type { FeatureSlot } from '@/types/runtime';

/**
 * Declares planned business feature boundaries without implementing them in Phase 0.
 * Attendance and Daily Timesheet modules will be mounted here starting in Phase 3+.
 */
export const PLANNED_FEATURE_SLOTS: ReadonlyArray<FeatureSlot> = [
  {
    id: 'attendance',
    label: 'Absensi Lapangan',
    phase: 'Phase 3–4 (Planned)',
    status: 'planned',
    description:
      'Check-in / check-out GPS & selfie dengan kebijakan 1 sesi per hari per penugasan proyek.',
  },
  {
    id: 'timesheet',
    label: 'Daily Timesheet',
    phase: 'Phase 5–6 (Planned)',
    status: 'planned',
    description:
      'Pencatatan aktivitas harian lapangan, pengajuan batch, dan alur review berjenjang.',
  },
];
