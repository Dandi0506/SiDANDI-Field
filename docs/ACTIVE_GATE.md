# SiDANDI Field Active Gate & Blueprint Pointer

> **Single Source of Truth untuk sesi multi-agent dinamis pada `D:\DANDI2\SiDANDI-Field`.**
> Setiap sesi wajib membaca file ini terlebih dahulu sebelum menyusun rencana, menulis kode, atau mereview perubahan.

```yaml
active_phase: "Enterprise Security & Reliability Audit / Gate AUD-2, AUD-4B, AUD-5B"
active_blueprint: "docs/FE_ATTENDANCE_BLUEPRINT.md"
blueprint_status: "APPROVED BY OWNER (OOD-FE-1..3 & OOD-FIELD-* LOCKED)"
implementation_authorization: "FE-1..FE-4 serta Gate AUD-2, AUD-4B, AUD-5B lengkap & terverifikasi non-live; E2E Live-DB tetap BLOCKED oleh OOD-3.2-5 Sub-Keputusan 2"
upstream_backend_repo: "../SiDANDI"
upstream_backend_gate_ref: "../SiDANDI/docs/ACTIVE_GATE.md"

completed_baseline_gates:
  - "Phase 0 — Initial PWA Foundation & Strict CSP Shell (VERIFIED — docs/ARCHITECTURE.md)"
  - "Phase 3 Gate 2 — InMemoryTokenStore, DeviceId, HTTP Client, Single-Flight Refresh, AuthService (VERIFIED)"
  - "Phase 3 Gate 3 — History API Router (/field/*), Auth Bootstrap, Guards, Login & 2FA Flows (VERIFIED)"
  - "Phase 3 Gate 4 — Identity (/me), Multi-Tenant NKP/PHL Assignments, InMemoryFieldContextStore (VERIFIED)"
  - "Attendance MVP v1 — Online/Offline Check-In/Out, IndexedDB Queue, Batch Sync, History Grouping (VERIFIED)"
  - "P0 + P1 + P2 Field Hardening — Offline pending_sync filter & 503 fallback, Cross-Tab navigator.locks + deviceToken + requires2faSetup notice, Review metadata & rejection reason UI (VERIFIED @ commit 182c3de, 43/43 tests + typecheck + lint + build PASS)"
  - "FE-1 (PASS — ensureFreshAccessToken pre-flight for POST /media, src/domain/fieldErrors.ts 1-to-1 error mapper, 409 DUPLICATE_ATTENDANCE -> sync_rejected, FallbackPanel assignment metadata; 45/45 tests + typecheck + lint + build + QA PASS)"
  - "FE-2 (PASS — src/services/fieldWorkflowService.ts, src/pages/TeamEntryPage.tsx /field/team-entry, recorded_by/employee_name/project_id parser, OOD-FE-3 Opsi A nav, tests/gate6-operator.test.ts; 50/50 tests + typecheck + lint + build + QA PASS)"
  - "FE-3 (PASS — SupervisorReviewPage /field/review, SupervisorReviewCard, SupervisorCorrectionCard, .field-nav conditional responsive layout, OOD-3.2-1 & OOD-3.2-2 Option A contracts, tests/gate7-supervisor.test.ts; 55/55 tests + typecheck + lint + build + QA PASS)"
  - "Gate AUD-2 (PASS — OOD-FIELD-SCROLL-MODEL = Option A, >=44px touch targets, 360px nav layout, OfflineQueueFallbackPanel on FieldHomePage, CheckInPage 503 recovery, sw.js MODELS_CACHE_NAME retention, logout biometric cache & BroadcastChannel isolation, idempotency retry lock, tests/gate-aud2-field.test.ts)"
  - "Gate AUD-4B & FE-4 (PASS — src/offline/syncCoordinator.ts cross-tab navigator.locks + BroadcastChannel sync, ensureFreshAccessToken on biometric & workflow mutations, JPEG/WebP magic-byte upload guard, X-Company-Id propagation, TwoFactorSetupGate untuk scope=2fa_setup_only, expanded Strict CSP static check, AdminHrPage /field/admin /reopen & /summary dengan pemisahan D3 legacy vs recognized, tests/gate-aud4b-field.test.ts)"
  - "Gate AUD-5B (SiDANDI-Field — hapus 4 file mati Phase 0, sinkronisasi broadcast removal FieldHomePage, sinkronisasi ACTIVE_GATE/ARCHITECTURE/FE_ATTENDANCE_BLUEPRINT, tests/gate-aud5b-field.test.ts)"

next_subgate: "Sinkronisasi commit & SHA Docker pin dengan upstream SiDANDI / FE Live-DB E2E (BLOCKED oleh OOD-3.2-5 Sub-Keputusan 2)"

open_owner_decisions:
  - id: "OOD-FE-1"
    status: "LOCKED — Opsi A (2026-12-08)"
    blocker_for: "RESOLVED untuk FE-1"
    topic: "Aksi user pada item sync_conflict / sync_rejected: Pertahankan Hapus dari Antrean + panduan kontekstual kode error backend"
  - id: "OOD-FE-2"
    status: "LOCKED — Opsi A (2026-12-08)"
    blocker_for: "RESOLVED untuk FE-4"
    topic: "Penempatan UI Admin/HR (reopen, data_correction siklus reopen, & /summary attendanceBreakdown): Disediakan di SiDANDI-Field khusus isOfficeAdmin === true"
  - id: "OOD-FE-3"
    status: "LOCKED — Opsi A (2026-12-08)"
    blocker_for: "RESOLVED untuk FE-2, FE-3 & FE-4"
    topic: "Navigasi role-based di PWA: Tab/rute kondisional khusus Operator/Supervisor/Admin HR, menjaga 4 tab bersih untuk Employee biasa"
  - id: "OOD-FIELD-SCROLL-MODEL"
    status: "LOCKED — Option A (Gate AUD-2)"
    blocker_for: "RESOLVED untuk seluruh halaman PWA"
    topic: "Scroll vertikal standar pada .field-shell__main untuk halaman multi-card; pertahankan 100dvh terkunci khusus CheckInPage"
  - id: "OOD-FIELD-OFFLINE-SYNC"
    status: "LOCKED — Option B (Gate AUD-2 & AUD-4B)"
    blocker_for: "RESOLVED untuk AttendanceSection & syncCoordinator"
    topic: "Sync manual saja tanpa auto-sync background, dengan koordinasi navigator.locks + localStorage lease + BroadcastChannel lintas-tab"
  - id: "OOD-FIELD-TENANT-HEADER"
    status: "LOCKED (Gate AUD-4B)"
    blocker_for: "RESOLVED untuk httpClient & Admin/HR FE-4"
    topic: "Header X-Company-Id dikirim konsisten via src/api/httpClient.ts untuk seluruh endpoint Field tenant-scoped"
```

## Ringkasan Keputusan Upstream Terkunci (`LOCKED` dari Backend `SiDANDI`)

FE **wajib** menghormati seluruh kontrak berikut secara ketat (tidak dapat diubah dari sisi klien):

1. **Zero Client Classification (`LOCKED`):** Klien dilarang mengirim `attendance_method`, `attendance_source`, `verification_level`, `review_status`, `company_id` (self-recording), `recorded_by`, `reviewed_by`, `reviewed_at`, atau `revision_no`.
2. **`OOD-3.2-1` Option A (`LOCKED`):** Review `field_pwa_offline_sync` maupun `operator_proposal` berstatus `pending` **hanya** oleh Supervisor proyek (`OOD-3 BOTH`); Admin/HR ditolak (`403 OFFLINE_REVIEW_SUPERVISOR_ONLY` / `403 FORBIDDEN`).
3. **`OOD-3.2-2` Option A (`LOCKED`):** Koreksi (`/attendances/correct`) hanya untuk `clientTimestamp` dan `sourceReference` dengan `expectedRevisionNo` & `reason`, tanpa menggeser tanggal kerja / tanggal lokal check-out (`422 WORK_DATE_CHANGE_NOT_ALLOWED`).
4. **Extended Dual Self-Approval Guard (`LOCKED`):** Berlaku pada `/attendances/traditional` (`targetEmployeeId === callerEmployeeId`) dan `/attendances/review` (termasuk korektor pada siklus `review_reopen` aktif), namun tidak memblokir `review_reopen`.
5. **Owner Decision D3 (`LOCKED`):** Pada `GET /api/v1/field/summary`, metrik `legacy` (`legacy_recorded`) **wajib** ditampilkan terpisah dari metrik `recognized`.
6. **Live-DB E2E (`BLOCKED`):** Pengujian integrasi terhadap database live PostgreSQL di luar suite unit/mock tetap `BLOCKED` oleh `OOD-3.2-5` Sub-Keputusan 2 (`../SiDANDI/docs/ACTIVE_GATE.md`).
