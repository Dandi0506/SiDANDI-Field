# SiDANDI Field — Production PWA Architecture (Gate AUD-5B)

## 1. Repository & Deployment Model (`AD-01` / `D-1` / `D-2`)

- **Source Repository:** `https://github.com/Dandi0506/SiDANDI-Field.git`
- **Runtime Origin:** Served under `/field/*` on the main SiDANDI origin (single deployment via multi-stage Docker build).
- **Backend / Database / Storage:** Shared with main SiDANDI (`PostgreSQL` + `Cloudflare R2` + auth/2FA endpoints). Zero independent backend or database server in this repository.

## 2. Directory Responsibilities (`src/`)

| Folder | Actual Files (`VERIFIED`) | Responsibility |
| --- | --- | --- |
| `src/app/` | `App.tsx`, `router.ts`, `navItems.ts` | Root shell, `2fa_setup_only` gate (`TwoFactorSetupGate`), strict `/field/*` History API router, conditional bottom nav (4..7 tabs depending on Operator / Supervisor / Office Admin roles). |
| `src/pages/` | `FieldHomePage.tsx`, `CheckInPage.tsx`, `ProjectsPage.tsx`, `TeamEntryPage.tsx`, `SupervisorReviewPage.tsx`, `AdminHrPage.tsx`, `ProfilePage.tsx`, `LoginPage.tsx`, `NotFoundPage.tsx` | Mobile-first views including biometric check-in (`100dvh` per `OOD-FIELD-SCROLL-MODEL = Option A`), team entry (`FE-2`), supervisor review (`FE-3`), Admin/HR `/summary` & `/reopen` (`FE-4`), and profile/biometric reset. |
| `src/components/` | `AppHeader.tsx`, `AttendanceSection.tsx`, `BiometricEnrollmentCard.tsx`, `FieldIcons.tsx`, `FieldSkeletons.tsx`, `InstallPromptBanner.tsx`, `MobileNavShell.tsx`, `OfflineBanner.tsx`, `OfflineQueueFallbackPanel.tsx`, `StatusBadge.tsx`, `SupervisorCorrectionCard.tsx`, `SupervisorReviewCard.tsx`, `TwoFactorSetupGate.tsx` | Reusable Strict-CSP UI components (`>= 44x44px` touch targets), camera/biometric capture, offline queue recovery panels, and mandatory 2FA TOTP enrollment gate. |
| `src/domain/` | `attendanceState.ts`, `environment.ts`, `fieldErrors.ts` | Pure state derivation, history grouping, duplicate-action offline guards, timezone helpers, and 1-to-1 Indonesian backend error UX mapping. |
| `src/services/` | `attendanceService.ts`, `authService.ts`, `biometricFaceEngine.ts`, `biometricService.ts`, `fieldContextStore.ts`, `fieldDataService.ts`, `fieldWorkflowService.ts`, `pwaService.ts` | Same-origin API clients with pre-flight `ensureFreshAccessToken()` on non-idempotent mutations, JPEG/WebP MIME + magic-byte validation (`validateAndNormalizeMediaBase64`), local `@vladmandic/face-api` models under `/field/models/`, and `/reopen` + `/summary` clients. |
| `src/api/` | `httpClient.ts` | Same-origin HTTP boundary (`credentials: 'include'`, `cache: 'no-store'`), `X-Client-Type`, `X-Device-Id`, `X-Requested-With: SiDANDI-Field`, consistent `X-Company-Id` (`OOD-FIELD-TENANT-HEADER`), single-flight cross-tab refresh, logout broadcast, and `403 TWO_FA_SETUP_REQUIRED` handling. |
| `src/auth/` | `tokenStore.ts`, `trustedDevice.ts`, `deviceId.ts`, `loginErrors.ts`, `useAuthSession.ts` | Strictly in-memory access token boundary (including `scope: 'full' | '2fa_setup_only'`), per-user isolated `deviceToken` helper, UUID `deviceId`. |
| `src/offline/` | `networkMonitor.ts`, `swProtocol.ts`, `syncCoordinator.ts` | Connectivity monitoring, SW messaging, and cross-tab manual offline sync lock (`navigator.locks` + `localStorage` lease fallback + `BroadcastChannel`, `OOD-FIELD-OFFLINE-SYNC = Option B`). |
| `src/storage/` | `indexedDb.ts` | Native IndexedDB `sidandi_field_v1` schema v2 (`app_metadata`, `offline_attendance_queue`). Never stores access tokens or raw facial images/templates. |
| `src/hooks/` | `useFieldContext.ts`, `useOnlineStatus.ts`, `usePwaInstall.ts`, `useServiceWorker.ts` | React hooks for field identity/assignment context, connectivity, PWA install, and Service Worker lifecycle. |
| `src/lib/` | `basePath.ts`, `theme.ts` | Base-path resolution (`import.meta.env.BASE_URL`) and light/dark theme persistence. |
| `src/styles/` | `tokens.css`, `global.css`, `field-shell.css` | Externalized design-system stylesheets complying with Strict CSP (zero inline styles). |
| `src/types/` | `attendance.ts`, `field.ts`, `pwa.ts`, `runtime.ts`, `storage.ts` | Strict TypeScript contracts aligned 1-to-1 with `SiDANDI` backend endpoints. |

## 3. PWA, Offline Sync & Service Worker Policy (`public/sw.js`)

- **Scope & Manifest:** `id: "/field/"`, `start_url: "/field/"`, `scope: "/field/"`, registered at `/field/sw.js`.
- **Biometric Model Cache Retention (`[FIELD-REL-H3]`):** Precache shell uses versioned cache `CACHE_VERSION`, while face detection models (~6.7 MB under `/field/models/`) are stored in dedicated `MODELS_CACHE_NAME` (`sidandi-field-models-v1`) and **preserved** across SW `activate` cleanup and `CLEAR_SHELL_CACHE`.
- **Offline Queue Policy (`OOD-FIELD-OFFLINE-SYNC = Option B`):** Sync is manual-only (triggered by `"Kirim Catatan Tertunda"`), serialized across tabs by `withOfflineSyncLock()` (`navigator.locks` + `localStorage` lease fallback) and synchronized via `BroadcastChannel` (`syncCoordinator.ts`).
- **Scroll Model (`OOD-FIELD-SCROLL-MODEL = Option A`):** `.field-shell__main` uses standard vertical scroll on all multi-card pages (`FieldHomePage`, `ProjectsPage`, `TeamEntryPage`, `SupervisorReviewPage`, `AdminHrPage`, `ProfilePage`), reserving `100dvh` (`overflow: hidden`) exclusively for `CheckInPage`.
- **Strict Exclusions from SW Cache:** `/api/*`, requests outside `/field/`, non-`GET` requests, requests carrying `Authorization`, and cross-origin requests.

## 4. Strict CSP & Security Guarantees

- Served by `SiDANDI` under `FIELD_STRICT_CSP`: `"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"`.
- Static test suite (`tests/gate3-shell.test.ts`) enforces zero `style={{}}`, `<style>`, `eval(`, `new Function(`, `dangerouslySetInnerHTML`, `.innerHTML`, `javascript:`, or inline scripts/event handlers across `src/`, `index.html`, and `public/offline.html`.
- Logout clears in-memory tokens, clears `cachedBiometricStatus` (`[FIELD-SEC-H1]`), broadcasts `session_logged_out` across tabs (`[FIELD-SEC-H2]`), and sends `X-Requested-With: SiDANDI-Field`.
