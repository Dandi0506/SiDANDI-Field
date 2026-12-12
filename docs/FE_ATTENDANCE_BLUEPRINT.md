# SiDANDI Field — Frontend Attendance & Hardening Blueprint (Gate FE)

> **Single Source of Truth untuk pengembangan lanjutan `D:\DANDI2\SiDANDI-Field`.**
> Seluruh kontrak endpoint, otorisasi, payload, status review, dan error code pada dokumen ini diturunkan 1-to-1 dari backend terverifikasi di `D:\DANDI2\SiDANDI` (`server/attendanceContract.mjs`, `server/routes/fieldAttendance.mjs`, `server/routes/field.mjs`, `server/fieldLogic.mjs`, `preview-server.mjs`, `server/routes/auth.mjs`) serta kode aktual `D:\DANDI2\SiDANDI-Field` pada commit `182c3de`.

**Tag Bukti (`Evidence Tags`):**
- `VERIFIED`: Sudah diimplementasikan dan terverifikasi pada source code & test/build commit `182c3de` atau langsung di kontrak backend `SiDANDI`.
- `LOCKED`: Keputusan desain/keamanan yang telah dikunci oleh Owner atau arsitektur backend Gate 3.2 / Gate 4.1.
- `OPEN`: Celah terkonfirmasi yang belum diimplementasikan di FE atau menunggu keputusan Owner.
- `RECOMMENDED`: Usulan desain yang disarankan untuk disetujui Owner sebelum eksekusi.
- `NOT VERIFIED`: Belum diverifikasi lewat eksekusi runtime / browser E2E live.
- `BLOCKED`: Tertahan oleh prasyarat upstream (mis. dedicated isolated PostgreSQL test DB `OOD-3.2-5` Sub-Keputusan 2).

---

## 1. Verified Current Architecture & Gap Audit

### 1.1 Peta File Aktual `SiDANDI-Field` (`Gate AUD-5B`, `VERIFIED`)

| Direktori | File Aktual (`VERIFIED`) | Tanggung Jawab Saat Ini |
| --- | --- | --- |
| `src/` | `main.tsx` | Entry point React mount ke `/field/` |
| `src/api/` | `httpClient.ts` | Boundary HTTP same-origin (`/api/*`), injeksi Bearer token in-memory, `X-Requested-With: SiDANDI-Field`, `X-Device-Id`, `X-Company-Id` (`OOD-FIELD-TENANT-HEADER`), single-flight refresh, koordinasi lintas-tab (`navigator.locks` + `BroadcastChannel` + JSON `localStorage` lease), logout broadcast, intersepsi `403 TWO_FA_SETUP_REQUIRED` |
| `src/app/` | `App.tsx`, `router.ts`, `navItems.ts` | Root shell, guard autentikasi & `TwoFactorSetupGate` untuk `scope=2fa_setup_only`, History API router ketat dalam namespace `/field/*` (termasuk `/field/check-in`, `/field/team-entry`, `/field/review`, `/field/admin`), bottom nav kondisional `Beranda` / `Absen` / `Proyek` / `Catat Tim` / `Review Tim` / `Admin HR` / `Profil` |
| `src/auth/` | `tokenStore.ts`, `trustedDevice.ts`, `deviceId.ts`, `loginErrors.ts`, `useAuthSession.ts` | Store akses token strictly in-memory (`scope: 'full' | '2fa_setup_only'`), penyimpanan `deviceToken` opaque di `localStorage` terisolasi per username (`Object.create(null)` + `Object.hasOwn`), UUID `deviceId`, pemetaan error login |
| `src/components/` | `AppHeader.tsx`, `AttendanceSection.tsx`, `BiometricEnrollmentCard.tsx`, `FieldIcons.tsx`, `FieldSkeletons.tsx`, `InstallPromptBanner.tsx`, `MobileNavShell.tsx`, `OfflineBanner.tsx`, `OfflineQueueFallbackPanel.tsx`, `StatusBadge.tsx`, `SupervisorCorrectionCard.tsx`, `SupervisorReviewCard.tsx`, `TwoFactorSetupGate.tsx` | Komponen UI mobile-first Strict CSP-compliant (`>= 44x44px` touch targets), kamera + biometrik wajah, antrean offline + tombol hapus conflict/rejected, riwayat absensi, kartu review/koreksi supervisor, serta gate setup TOTP 2FA |
| `src/domain/` | `attendanceState.ts`, `environment.ts`, `fieldErrors.ts` | State machine UI absensi harian, pengelompokan riwayat per `workDate`, `filterPendingOfflineQueue`, `evaluateOfflineDuplicateGuard`, `classifyOfflineSyncOutcome`, label `reviewStatus`, metadata timezone, dan 1-to-1 Indonesian error mapper (`fieldErrors.ts`) |
| `src/hooks/` | `useFieldContext.ts`, `useOnlineStatus.ts`, `usePwaInstall.ts`, `useServiceWorker.ts` | React bindings untuk konteks penugasan aktif, konektivitas, PWA install, dan SW |
| `src/lib/` | `basePath.ts`, `theme.ts` | Resolusi path terhadap `import.meta.env.BASE_URL` dan preferensi tema |
| `src/offline/` | `networkMonitor.ts`, `swProtocol.ts`, `syncCoordinator.ts` | Listener `online`/`offline`, protokol pesan ke SW, serta lock sinkronisasi manual lintas-tab (`navigator.locks` + `localStorage` lease + `BroadcastChannel`, `OOD-FIELD-OFFLINE-SYNC = Option B`) |
| `src/pages/` | `FieldHomePage.tsx`, `CheckInPage.tsx`, `ProjectsPage.tsx`, `TeamEntryPage.tsx`, `SupervisorReviewPage.tsx`, `AdminHrPage.tsx`, `ProfilePage.tsx`, `LoginPage.tsx`, `NotFoundPage.tsx` | Layar beranda (termasuk `OfflineQueueFallbackPanel` saat `503`/error), absen `100dvh` (`CheckInPage`), proyek, catat tim (`FE-2`), review & koreksi supervisor (`FE-3`), Admin/HR `/summary` & `/reopen` dengan pemisahan D3 `legacy` vs `recognized` (`FE-4`), profil & biometrik, login |
| `src/services/` | `attendanceService.ts`, `authService.ts`, `biometricFaceEngine.ts`, `biometricService.ts`, `fieldContextStore.ts`, `fieldDataService.ts`, `fieldWorkflowService.ts`, `pwaService.ts` | Klien API `POST /api/auth/login`, `/api/profile/2fa/*`, `/api/v1/field/auth/*`, `/me`, `/assignments`, `/media` (dengan validasi JPEG/WebP magic bytes + `ensureFreshAccessToken`), `/attendances`, `/traditional`, `/review`, `/correct`, `/reopen`, `/summary`, `/sync/batch`, dan biometrik (`@vladmandic/face-api` model lokal `/field/models/`) |
| `src/storage/` | `indexedDb.ts` | IndexedDB `sidandi_field_v1` schema v2 (`app_metadata`, `offline_attendance_queue`) |
| `src/styles/` | `tokens.css`, `global.css`, `field-shell.css` | Stylesheet eksternal penuh (`OOD-FIELD-SCROLL-MODEL = Option A`, Strict CSP: nol inline `style={{}}` / `<style>`) |
| `src/types/` | `attendance.ts`, `field.ts`, `pwa.ts`, `runtime.ts`, `storage.ts` | Kontrak TypeScript strict untuk record absensi, summary breakdown, identity, assignment, runtime snapshot |
| `tests/` | `auth-core.test.ts`, `gate3-shell.test.ts`, `gate4-context.test.ts`, `gate5-attendance.test.ts`, `gate6-operator.test.ts`, `gate7-supervisor.test.ts`, `gate-aud2-field.test.ts`, `gate-aud4b-field.test.ts`, `gate-aud5b-field.test.ts` | Suite unit, kontrak API, DOM/SSR, Strict CSP statis (`src/`, `index.html`, `public/offline.html`), & regresi Gate AUD-2..5B |

### 1.2 Audit Matriks Hasil `/api-sync` (P0, P1, P2, Prioritas 3, & Gate AUD-2/4B/5B)

| Item Audit | Kategori | Status Saat Ini | Lokasi / Bukti |
| --- | --- | --- | --- |
| **P0-1..P0-3:** Filter `pending_sync`, manajemen `sync_conflict`/`sync_rejected`, & `OfflineQueueFallbackPanel` saat `503` | P0 / Gate AUD-2 | `VERIFIED` | `src/domain/attendanceState.ts`, `src/components/AttendanceSection.tsx`, `src/components/OfflineQueueFallbackPanel.tsx`, `src/pages/FieldHomePage.tsx` |
| **P1-1..P1-3:** Refresh lock lintas-tab, `deviceToken`, & `TwoFactorSetupGate` (`2fa_setup_only`) | P1 / Gate AUD-4B | `VERIFIED` | `src/api/httpClient.ts`, `src/auth/trustedDevice.ts`, `src/auth/tokenStore.ts`, `src/components/TwoFactorSetupGate.tsx`, `src/app/App.tsx` |
| **P1-4:** Pre-flight `ensureFreshAccessToken()` + validasi MIME/magic-bytes (`image/jpeg`, `image/webp`) | P1 / FE-1 / AUD-4B | `VERIFIED` | `src/services/attendanceService.ts` (`validateAndNormalizeMediaBase64`, `uploadAttendancePhoto`), `src/services/biometricService.ts`, `src/services/fieldWorkflowService.ts` |
| **P2-1:** Metadata review, `attendance_method`, `review_reason`, `reviewed_by`, `source_reference` | P2 | `VERIFIED` | `src/types/attendance.ts`, `src/services/attendanceService.ts`, `src/domain/attendanceState.ts` |
| **P3-1 (`FE-2`):** UI & Service **Operator Komputer** (`operator_proposal` + `operator_resubmit`) | Prioritas 3 / FE-2 | `VERIFIED` | `src/services/fieldWorkflowService.ts`, `src/pages/TeamEntryPage.tsx` |
| **P3-2 (`FE-3`):** UI & Service **Supervisor** (`review` + `supervisor_entry` + `data_correction`) | Prioritas 3 / FE-3 | `VERIFIED` | `src/services/fieldWorkflowService.ts`, `src/pages/SupervisorReviewPage.tsx`, `SupervisorReviewCard.tsx`, `SupervisorCorrectionCard.tsx` |
| **P3-3 (`FE-4`):** UI & Service **Admin/HR** (`/reopen`, `/summary`, `isOfficeAdmin`, pemisahan D3 `legacy` vs `recognized`) | Prioritas 3 / FE-4 / AUD-4B | `VERIFIED` | `src/pages/AdminHrPage.tsx`, `src/services/fieldWorkflowService.ts` (`reopenAttendanceRecord`, `fetchFieldSummary`), `src/app/router.ts`, `src/app/navItems.ts` |
| **P3-4:** Pemetaan 1-to-1 error code backend ke UX terarah (termasuk `TWO_FA_SETUP_REQUIRED`, `REOPEN_ADMIN_ONLY`) | Prioritas 3 / FE-1 / AUD-4B | `VERIFIED` | `src/domain/fieldErrors.ts` (`mapFieldErrorToUx`) |
| **Gate AUD-2 / AUD-4B / AUD-5B:** Scroll model Option A, `>=44px` touch targets, `MODELS_CACHE_NAME` retention, logout biometric & BroadcastChannel isolation, cross-tab offline lock, `X-Company-Id`, Strict CSP statis, hapus dead Phase 0 files | Audit AUD-2..5B | `VERIFIED` | `src/offline/syncCoordinator.ts`, `public/sw.js`, `src/styles/field-shell.css`, `tests/gate-aud2-field.test.ts`, `tests/gate-aud4b-field.test.ts`, `tests/gate-aud5b-field.test.ts` |
| **E2E Live-DB & Multi-Browser Production Verification** | Lintas-repo | `BLOCKED` / `NOT VERIFIED` | Live-DB E2E backend `BLOCKED` oleh `OOD-3.2-5` Sub-Keputusan 2; perilaku runtime multi-tab browser nyata diverifikasi via mock unit/SSR (`navigator.locks`/`BroadcastChannel`) + visual `/preview-fe` standalone Vite (`360x800` & `1280x800`). |

---

## 2. Auth, 2FA, & Cross-Tab Refresh Contract

### 2.1 Kontrak Koordinasi Refresh Token Lintas-Tab (`VERIFIED`)

Backend `SiDANDI` merotasi refresh cookie `sidandi_field_rt` per request `POST /api/v1/field/auth/refresh` (`server/routes/field.mjs:700-723`). Jika dua tab mengirim cookie refresh lama bersamaan, rotasi token pada tab pertama membuat token lama tab kedua tidak valid dan memicu penghapusan cookie (`clearFieldRefreshCookie`, mitigasi H-10).

Kontrak FE pada `src/api/httpClient.ts` (terverifikasi):
1. **In-tab Single-Flight:** `inFlightRefresh` menggabungkan seluruh pemanggil `401` / `refreshAccessToken()` dalam tab yang sama menjadi satu promise aktif.
2. **Cross-tab Lock Primer (`navigator.locks`):** Jika `globalThis.navigator?.locks?.request` tersedia, refresh dieksekusi di dalam eksklusif lock `'sidandi_field_auth_refresh_lock'`.
3. **Fallback Lock Aman (Browsers tanpa `navigator.locks`):** Memakai lease JSON di `localStorage` key `'sidandi_field_auth_refresh_lock_v1'` dengan struktur `{ owner, expiresAt }` (`CROSS_TAB_LEASE_TTL_MS = 5000ms`), verifikasi kepemilikan ketat `parseLeaseRecord(raw)?.owner === owner` (bebas substring matching `.includes`), serta fixed polling `25ms` dengan batas tunggu `1500ms`.
4. **Broadcast & Post-Lock Freshness Check:** Tab yang menyelesaikan refresh mempublikasikan pesan `{ type: 'session_refreshed', accessToken, accessExpiresAt, user }` melalui `BroadcastChannel` `'sidandi_field_auth_sync_v1'` (strictly in-memory antar-tab, tidak menulis ke `localStorage`/IndexedDB). Setelah tab berikutnya memperoleh lock, tab tersebut **wajib** mengecek ulang `tokenStore.getAccessToken({ leewayMs: 60_000 })`:
   - Jika sudah ada token baru yang berbeda dan masih segar, **skip** HTTP `/api/v1/field/auth/refresh` (mencegah H-10 reset).
   - Jika token tetap kosong atau sama dan sudah kedaluwarsa, baru eksekusi HTTP refresh.
5. **Cleanup Pengujian:** `resetRefreshCoordinatorForTests()` menutup `BroadcastChannel` dan memanggil `.unref?.()` agar proses `node --test` berhenti deterministik.

### 2.2 Kontrak `deviceToken` & `requires2faSetup` (`VERIFIED`)

| Aspek | Kontrak Backend (`server/routes/auth.mjs`, `preview-server.mjs`) | Kontrak FE (`SiDANDI-Field`) |
| --- | --- | --- |
| **`deviceToken`** | `auth.mjs:757-835` membaca `body.deviceToken`; jika cocok dengan device tepercaya, tantangan TOTP dilewati. Saat `trustDevice: true` disetujui, server mengembalikan token opaque `dt_<random>` (`preview-server.mjs:568`). | `src/auth/trustedDevice.ts` menyimpan **hanya** `deviceToken` opaque pada `localStorage` (`sidandi_field_trusted_device_v1`), terisolasi per lowercase username (`normalizeUsernameKey`), memakai `Object.create(null)`, `Object.hasOwn`, dan menolak `__proto__`/`constructor`/`prototype`. `LoginPage.tsx` selalu menyisipkan `getTrustedDeviceToken` saat submit login dan memanggil `saveTrustedDeviceToken` jika `result.deviceToken` dikembalikan (login langsung atau verifikasi 2FA). |
| **`requires2faSetup`** | `auth.mjs:755, 819, 833` mengembalikan `requires2faSetup: boolean` (`true` bila kebijakan mewajibkan 2FA dan TOTP belum aktif). | `authService.loginField` meneruskan `requires2faSetup` ke `tokenStore.setSession(...)` (`authService.ts:162-169`). Karena route guard langsung memindahkan `/field/login` -> `/field/`, `App.tsx:120-146` menampilkan layar `"Pengaturan 2FA Wajib Diaktifkan"` **setelah redirect** sampai pengguna menekan `"Lanjutkan ke Beranda"` (`tokenStore.dismissRequires2faSetup()`). |
| **Larangan Storage** | — | `LOCKED`: Access token hanya di `InMemoryTokenStore`. Password dan kode TOTP **dilarang keras** masuk ke `localStorage`, `sessionStorage`, atau `IndexedDB`. |

### 2.3 `TRUST_PROXY` & Cookie Security Awareness (`VERIFIED` Backend / `LOCKED` Deployment)

Pada `preview-server.mjs:1113-1137`:
- Cookie `sidandi_field_rt` diset dengan `HttpOnly; SameSite=Lax; Path=/api/v1/field/auth`.
- Atribut `Secure` ditambahkan **hanya jika** `req.socket.encrypted === true` **atau** (`process.env.TRUST_PROXY === '1'` **dan** header `x-forwarded-proto` bernilai `https`).
- **Implikasi FE & Infrastruktur (`LOCKED`):**
  1. Di lingkungan HTTPS di balik reverse proxy (Cloudflare/Nginx/Render), server `SiDANDI` **wajib** memiliki `TRUST_PROXY=1` agar cookie `Secure` dikirim benar dan header `X-Forwarded-Proto: https` tepercaya.
  2. Jika `POST /api/v1/field/auth/refresh` mengembalikan `401` (mis. cookie hilang karena miskonfigurasi `Secure`/domain, H-10 reset, atau sesi dicabut admin), FE **wajib** membersihkan `tokenStore` dan mengarahkan pengguna ke `/field/login` tanpa loop retry.
  3. Di masa depan (`auth/login` vs `/field`), jangan pernah menambahkan mode non-cookie fallback untuk refresh token; tetap pakai `credentials: 'include'`.

### 2.4 Proteksi Upload Media saat Access Token Kedaluwarsa (`OPEN` -> Gate `FE-1` `RECOMMENDED`)

**Masalah Terverifikasi:**
- Endpoint `POST /api/v1/field/media` (`server/routes/field.mjs:1253-1334`) membutuhkan `requireIdentity(req, res)` (Bearer token valid) sebelum menerima base64 foto selfie (`<= 1 MB`, JPEG/WebP).
- Saat ini `uploadAttendancePhoto` (`src/services/attendanceService.ts:195-201`) memanggil `apiRequest` dengan `method: 'POST'` **tanpa** `idempotent: true` dan tanpa pre-flight freshness check.
- `httpClient.ts` secara sengaja memblokir auto-replay `POST` tanpa `Idempotency-Key` ketika menerima `401` agar tidak terjadi mutasi ganda. Akibatnya, jika petugas membuka kamera selama > masa hidup access token (atau resume PWA dari background) lalu menekan kirim, upload foto langsung gagal `401 UNAUTHORIZED` meski refresh cookie masih valid.

**Kontrak Perbaikan Gate `FE-1` (`RECOMMENDED`):**
1. Tambahkan helper `ensureFreshAccessToken(leewayMs = 60_000): Promise<void>` di `src/api/httpClient.ts`:
   - Memeriksa `tokenStore.getAccessToken({ leewayMs })`.
   - Jika `null` (tidak ada atau kedaluwarsa dalam 60 detik ke depan) sementara sesi terautentikasi masih aktif, jalankan `await refreshAccessToken()` melalui koordinator single-flight + `navigator.locks`.
   - Jika `refreshAccessToken()` melempar `401`, propagasikan error sesi berakhir agar UI mengarahkan pengguna ke login (atau menawarkan simpan offline tanpa foto + alasan bypass jika perangkat sedang putus koneksi — lihat aturan `503`/network).
2. `uploadAttendancePhoto` **wajib** memanggil `await ensureFreshAccessToken()` sebelum mengirim `POST /api/v1/field/media` (dan dapat memakai pre-flight check yang sama sebelum multipart/JSON besar lainnya), tanpa perlu menyematkan flag `idempotent: true` palsu pada endpoint media yang tidak memakai tabel idempotensi `sync_logs`.
3. Jika server tetap membalas `401` karena clock skew ekstrem atau pencabutan token tepat di jeda milidetik setelah pre-flight check, `httpClient.ts:545-560` menjalankan `refreshAccessToken()` dan bila refresh berhasil melempar `401 UNSAFE_RETRY_SKIPPED` (karena `/media` tidak memiliki `Idempotency-Key` dan tidak di-replay otomatis). UI `AttendanceSection` dan `fieldErrors.ts` (`FE-1`) wajib menangani `UNSAFE_RETRY_SKIPPED` dengan meminta user mengirim ulang foto (atau memilih simpan offline dengan bypass) tanpa membuang foto diam-diam.

---

## 3. Offline IndexedDB & Sync Queue State Machine

### 3.1 Diagram State Machine (`VERIFIED` + `OOD-FE-1` Opsi A `LOCKED`)

```mermaid
stateDiagram-v2
    [*] --> pending_sync : "Simpan Check-In/Out Offline (IndexedDB sidandi_field_v1)"

    pending_sync --> synced : "POST /sync/batch -> ok=true (applied / duplicate)"
    pending_sync --> pending_sync : "Jaringan gagal / HTTP >= 500 (tetap utuh) atau item retryable=true (TRANSIENT_DB_ERROR)"
    pending_sync --> sync_conflict : "HTTP 409 / status='conflict' (IDEMPOTENCY_CONFLICT / IDEMPOTENCY_KEY_PAYLOAD_MISMATCH / MEDIA_ALREADY_USED / saat ini jg 409 DUPLICATE_ATTENDANCE*)"
    pending_sync --> sync_rejected : "status='rejected' non-retryable (400 / 403 / 422; *target FE-1: pisahkan 409 DUPLICATE_ATTENDANCE)"

    sync_conflict --> removed : "Aksi User: Hapus dari Antrean (removeOfflineAttendance)"
    sync_rejected --> removed : "Aksi User: Hapus dari Antrean (removeOfflineAttendance)"

    synced --> [*] : "Hapus dari offline_attendance_queue & muat ulang riwayat server"
    removed --> [*] : "Dihapus permanen dari antrean lokal"
```

### 3.2 Invarian Antrean Offline & Fallback `503` (`VERIFIED`)

1. **Penyimpanan IndexedDB (`src/storage/indexedDb.ts`):**
   - Database `sidandi_field_v1` (versi `2`), object store `offline_attendance_queue` dengan `keyPath: 'clientEventId'`.
   - Isolasi pembacaan: `listOfflineAttendances(employeeId, assignmentId)` memfilter item agar hanya milik `(employeeId, assignmentId)` aktif. Pada panel darurat `503` (`FieldHomePage.tsx:94-129`), `listOfflineAttendances()` memuat seluruh antrean lokal dan saat ini menampilkan `attendanceType`, `clientTimestamp`, `localStatus`, serta `lastError` *(rekomendasi `FE-1`: tampilkan juga `assignmentId`/`companyId` agar konteks proyek tetap jelas saat `/assignments` gagal)*.
2. **Filter Ketat `pending_sync`-only saat Sync (`src/domain/attendanceState.ts:245-249`, `src/components/AttendanceSection.tsx:448-453`):**
   - `filterPendingOfflineQueue(offlineQueue)` hanya meneruskan item berstatus `localStatus === 'pending_sync'` ke `POST /api/v1/field/sync/batch` (maksimal `50` event per request sesuai batas `fieldAttendance.mjs:1587`).
   - Item `sync_conflict` dan `sync_rejected` **dilarang** dikirim ulang ke `/sync/batch` agar tidak membombardir server dengan kegagalan berulang. Tombol `"Sinkronkan Antrean"` dinonaktifkan ketika `pendingQueue.length === 0`.
3. **Pengurutan Server-Side (`fieldAttendance.mjs:334-362, 959-1024`):**
   - Backend mengelompokkan event per `(employeeId, assignmentId)` dan mengurutkan berdasarkan `clientTimestamp ASC` (tie-breaker: `check_in` sebelum `check_out`), memaksa `isOfflineSync = true` (`attendance_method = 'offline_fallback'`, `attendance_source = 'field_pwa_offline_sync'`, `review_status = 'pending'`), serta mengeksekusi tiap event dalam transaksi independen (partial success).
4. **Klasifikasi Hasil & Tampilan `lastError`:**
   - `classifyOfflineSyncOutcome` (`src/domain/attendanceState.ts:261-274`) memetakan hasil per event:
     - `ok: true` atau `status === 'duplicate'` -> `remove` (dihapus dari IndexedDB).
     - `retryable: true` (`503 TRANSIENT_DB_ERROR`) -> tetap `pending_sync`, menyimpan `lastError`. (Catatan: bila seluruh request `/sync/batch` gagal jaringan atau HTTP >= 500, `AttendanceSection.tsx:490-495` membiarkan seluruh item tetap `pending_sync` tanpa menimpanya).
     - `httpStatus === 409 || status === 'conflict'` -> saat ini mengembalikan `sync_conflict`, menyimpan `lastError` (termasuk `409 DUPLICATE_ATTENDANCE`, `status: 'rejected'` dari `fieldAttendance.mjs:274`). *(Peningkatan `FE-1` `RECOMMENDED`: evaluasi prioritas `status === 'rejected'` / `DUPLICATE_ATTENDANCE` agar terklasifikasi semantik ke `sync_rejected` sementara kode `409` lain tetap `sync_conflict`.)*
     - Selainnya -> `sync_rejected`, menyimpan `lastError`.
   - Item `sync_conflict` / `sync_rejected` dirender dengan badge (`Konflik` / `Ditolak`), teks `lastError`, dan tombol `"Hapus dari Antrean"`. *(Sesuai `OOD-FE-1 = Opsi A LOCKED`, ditambah panduan kontekstual per kode error backend pada `FE-1` tanpa tombol salin payload.)*
5. **Akses Antrean Saat `/me` atau `/assignments` `503` (`src/pages/FieldHomePage.tsx:28-134, 159-181`):**
   - Ketika `fieldContext.phase === 'error'` (mis. PostgreSQL unavailable `503` pada `/api/v1/field/me` atau `/assignments`), `OfflineQueueFallbackPanel` dirender tepat di bawah kartu error sehingga petugas tetap dapat melihat status antrean offline dan menghapus item conflict/rejected yang tersimpan di IndexedDB.

---

## 4. Role-Based UI Matrix & Screen Contracts

### 4.1 Invarian Payload Bersih (`LOCKED` — Zero Server-Authoritative Fields)

Berdasarkan `validateRecordingPayload`, `validateReviewPayload`, `validateReopenPayload`, dan `validateCorrectionPayload` (`server/attendanceContract.mjs:528-567, 758-865, 1332-1342`), **client PWA dilarang keras** mengirimkan field berikut dalam payload request (karena server akan langsung menolak `400 VALIDATION_ERROR` / `400 IMMUTABLE_FIELD_FORBIDDEN` atau mengabaikannya secara eksplisit):
- Klasifikasi otoritatif: `attendanceMethod`, `attendance_method`, `attendanceSource`, `attendance_source`, `verificationLevel`, `verification_level`, `reviewStatus`, `review_status`
- Identitas / metadata sistem pada self-recording & koreksi: `companyId`, `company_id`, `employeeId`, `employee_id`, `assignmentId` (pada endpoint koreksi/reopen), `projectId`, `attendanceType`, `pairedCheckInId` (pada koreksi), `recordedBy`, `recorded_by`, `reviewedBy`, `reviewed_by`, `reviewedAt`, `reviewed_at`, `revisionNo`, `revision_no`, `clientEventId` (pada koreksi), `id`

### 4.2 Matriks Hak Akses per Peran (1-to-1 dengan `attendanceContract.mjs` & `field.mjs`)

| Fitur / Endpoint | Employee (`tenaga_ahli` / self) | Operator Komputer (`isFieldOperator` / `operator_komputer`) | Supervisor (`isSupervisor`, `OOD-3 BOTH`) | Admin / HR (`isOfficeAdmin`, `verified_explicit`) |
| --- | --- | --- | --- | --- |
| **Absensi Mandiri Online** (`POST /api/v1/field/attendances`) | Ya (penugasan milik sendiri) | Ya (untuk diri sendiri) | Ya (untuk diri sendiri) | Ya jika memiliki `employeeId` & penugasan aktif sendiri |
| **Offline Sync Batch** (`POST /api/v1/field/sync/batch`) | Ya (penugasan milik sendiri) | Ya (untuk diri sendiri) | Ya (untuk diri sendiri) | Ya jika memiliki penugasan aktif sendiri |
| **Upload Selfie** (`POST /api/v1/field/media`) | Ya (penugasan aktif perusahaan terkait) | Ya (penugasan aktif perusahaan terkait) | Ya (penugasan aktif perusahaan terkait) | Ya jika memiliki penugasan aktif |
| **Catat Absensi Tradisional Tim** (`POST /api/v1/field/attendances/traditional`) | Dilarang (`403 TENANT_ACCESS_DENIED`) | Ya -> hasil: **`operator_proposal`** (`review_status = 'pending'`) | Ya -> hasil: **`supervisor_entry`** (`review_status = 'recorded_by_authority'`) | Ya -> hasil: **`admin_reconciliation`** (`review_status = 'recorded_by_authority'`) |
| **Self-Authority Guard** (`/traditional` untuk diri sendiri) | Dilarang (`403 SELF_APPROVAL_FORBIDDEN`) | Dilarang (`403 SELF_APPROVAL_FORBIDDEN`) | Dilarang (`403 SELF_APPROVAL_FORBIDDEN`) | Dilarang (`403 SELF_APPROVAL_FORBIDDEN`) |
| **Review `field_pwa_offline_sync` (`pending`)** (`POST /api/v1/field/attendances/review`) | Dilarang | Dilarang | **Ya (Project Scope, non-self)** | **DILARANG (`403 OFFLINE_REVIEW_SUPERVISOR_ONLY`)** |
| **Review `operator_proposal` (`pending`)** (`OOD-3.2-1` Opsi A `LOCKED`) | Dilarang | Dilarang (dan non-self guard) | **Ya (Project Scope, non-self)** | **DILARANG (`403 FORBIDDEN`)** |
| **Resubmit Proposal Ditolak** (`POST /api/v1/field/attendances/correct`, `mode: 'operator_resubmit'`) | Dilarang | **Ya (HANYA pemilik `recorded_by === caller`, status `rejected`)** | Dilarang (`403 FORBIDDEN`) | Dilarang (`403 FORBIDDEN`) |
| **Koreksi `recorded_by_authority`** (`POST /api/v1/field/attendances/correct`, `mode: 'data_correction'`) | Dilarang | Dilarang (`403 TENANT_ACCESS_DENIED`) | **Ya (Project Scope)** | **DILARANG langsung (`403 ADMIN_CORRECTION_REQUIRES_REOPEN`)** |
| **Review Reopen (`approved` / `rejected` -> `pending`)** (`POST /api/v1/field/attendances/reopen`) | Dilarang | Dilarang (`403 REOPEN_ADMIN_ONLY`) | Dilarang (`403 REOPEN_ADMIN_ONLY`) | **Ya (`verified_explicit` admin tenant, boleh non-self maupun reopened record sendiri; `revision_no + 1`)** |
| **Koreksi Siklus Reopen Aktif (`pending` setelah `review_reopen`)** (`/correct`, `mode: 'data_correction'`) | Dilarang | Dilarang | Dilarang (`403 FORBIDDEN`) | **Ya (HANYA jika `hasActiveReopenCycle === true`)** |
| **Dashboard List & Summary Breakdown** (`GET /api/v1/field/attendances`, `GET /api/v1/field/summary`) | Milik sendiri (`employee_self`) | Proyek scoped (`operator_assignment`) | Proyek scoped (`supervisor_assignment`) | Tenant scoped (`tenant_admin`) |

> **Catatan Precedence Dual-Role (`attendanceContract.mjs:694-732` `LOCKED`):** Jika pengguna yang memanggil `POST /api/v1/field/attendances/traditional` memegang lebih dari satu peran pada penugasan target (selain dirinya sendiri), backend menetapkan urutan deterministik: `supervisor_entry` > `admin_reconciliation` > `operator_proposal`. FE wajib menampilkan badge peran efektif yang akan berlaku sebelum submit.

### 4.3 Kontrak Layar & Payload per Peran

#### A. Employee (Sudah Ada + Penguatan Gate `FE-1`)
- **`POST /api/v1/field/media`** (`uploadAttendancePhoto`): `{ companyId, dataBase64 }` (diproteksi `ensureFreshAccessToken()` di `FE-1`).
- **`POST /api/v1/field/attendances`** (`submitAttendance`): `{ clientEventId, assignmentId, attendanceType, clientTimestamp, lat, lng, accuracyM, gpsStatus, mediaId?, photoBypassReason?, pairedCheckInId? }` + header `Idempotency-Key: <clientEventId>`.
- **`POST /api/v1/field/sync/batch`** (`syncAttendanceBatch`): `{ events: [{ kind: 'attendance', clientEventId, payload: { clientEventId, assignmentId, attendanceType, clientTimestamp, lat, lng, accuracyM, gpsStatus, photoBypassReason?, mediaId?, pairedCheckInId? } }] }` (hanya item `pending_sync`, maks 50).
- **`GET /api/v1/field/attendances`**: Query `assignmentId`, `from?`, `to?` (plus opsional filter `reviewStatus`, `attendanceSource`, `attendanceMethod`, `projectId`, `employeeId` sesuai otoritas scope).

#### B. Operator Komputer (`FE-2`)
1. **Layar / Panel Pengajuan Absensi Tradisional (`operator_proposal`):**
   - **Prasyarat Tampil:** `identity.isFieldOperator === true` atau memiliki penugasan/tim pada proyek di mana ia berstatus `operator_komputer`. Daftar pegawai target diambil dari `GET /api/v1/field/assignments?projectId=<id>` (yang mengembalikan anggota aktif proyek karena backend membuka scope `operatorProjectIds` di `field.mjs:843-847`), lalu FE menyaring keluar `target.employee_id === identity.employeeId` (mencegah self-recording sebelum klik, tetap tangani `403 SELF_APPROVAL_FORBIDDEN`).
   - **Endpoint:** `POST /api/v1/field/attendances/traditional`
   - **Payload Bersih:**
     ```json
     {
       "clientEventId": "<UUID v4 baru atau retryable>",
       "assignmentId": "<UUID penugasan pegawai target>",
       "targetEmployeeId": 123,
       "attendanceType": "check_in | check_out",
       "clientTimestamp": "2026-12-08T08:00:00.000Z",
       "sourceReference": "Buku Hadir Proyek #12 / Sheet-01",
       "pairedCheckInId": "<UUID opsional saat check_out>"
     }
     ```
   - **Hasil Server:** `201 Created` (atau `200 duplicate`), record dengan `attendance_method = 'traditional'`, `attendance_source = 'operator_proposal'`, `review_status = 'pending'`. UI memberi informasi bahwa entri menunggu persetujuan Supervisor proyek.
2. **Aksi Resubmit Proposal Ditolak (`operator_resubmit`):**
   - **Prasyarat Tampil:** Baris absensi berstatus `attendance_source === 'operator_proposal'`, `review_status === 'rejected'`, dan `recorded_by?.toLowerCase() === identity.username.toLowerCase()` (`attendanceContract.mjs:1225-1227`). UI menampilkan `review_reason` dari Supervisor agar Operator tahu apa yang harus diperbaiki. *(Catatan `FE-2`/`FE-3`: `AttendanceRecord` di `src/types/attendance.ts` & `parseAttendanceRecord` di `src/services/attendanceService.ts` wajib diperluas untuk mem-parse `recorded_by`, `employee_name`, `employee_position`, dan `project_id`.)*
   - **Endpoint:** `POST /api/v1/field/attendances/correct`
   - **Payload Bersih:**
     ```json
     {
       "attendanceId": "<UUID record>",
       "mode": "operator_resubmit",
       "expectedRevisionNo": 1,
       "reason": "Perbaikan jam check-in sesuai log buku hadir",
       "clientTimestamp": "2026-12-08T07:55:00.000Z",
       "sourceReference": "Buku Hadir #12 Rev-2"
     }
     ```
   - **Aturan UI Ketat (`OOD-3.2-2` Opsi A + Concurrency):**
     - Minimal salah satu dari `clientTimestamp` atau `sourceReference` harus berubah (`400 NO_EFFECTIVE_CHANGE`).
     - Wajib menyertakan `reason` tidak kosong dan `expectedRevisionNo` (diambil dari `record.revision_no`) untuk optimistic concurrency check (`409 STALE_REVISION_CONFLICT`).
     - Untuk `check_in`, perubahan jam dibatasi dalam `work_date` yang sama; untuk `check_out`, tidak boleh menggeser tanggal lokal `check_out`, harus > `check_in`, dan selisih <= 18 jam (`422 WORK_DATE_CHANGE_NOT_ALLOWED` / `INVALID_PAIRED_CHECK_IN`).

#### C. Supervisor (`FE-3`)
1. **Layar / Panel Antrean Review Supervisor:**
   - **Prasyarat Tampil:** `identity.isSupervisor === true` (`OOD-3 BOTH`: `supervisor_username` atau active `field_role === 'supervisor_engineer'`). *Catatan arsitektur:* Supervisor berbasis `supervisor_username` yang tidak memiliki `employee_id` (`identity.employeeId === null`) saat ini masuk ke `phase === 'unmapped'` di `InMemoryFieldContextStore` (`src/services/fieldContextStore.ts:212-221`), padahal backend tetap mengizinkannya mengakses `/attendances`, `/review`, dan `/traditional` (non-self). UI `FE-3` wajib tetap merender modul Supervisor meski `employeeId === null`.
   - **Sumber Data:** `GET /api/v1/field/attendances?reviewStatus=pending` (bisa difilter per `projectId`), menampilkan badge sumber (`Offline PWA` untuk `field_pwa_offline_sync`, `Proposal Operator` untuk `operator_proposal`), `verification_flags`, `gps_status`, `distance_from_site_m`, `source_reference`, `recorded_by`, dan warning `PAIRED_CHECK_IN_REJECTED` jika ada.
   - **Extended Dual Self-Approval Guard di UI (`LOCKED`):** Nonaktifkan tombol Approve/Reject dengan penjelasan eksplisit jika `record.employee_id === identity.employeeId` atau `record.recorded_by?.toLowerCase() === identity.username.toLowerCase()` (backend tetap menvalidasi ulang dan melempar `403 SELF_APPROVAL_FORBIDDEN`, termasuk terhadap aktor `data_correction` pada siklus reopen aktif).
   - **Endpoint Review (Single-Item Strict Allowlist):** `POST /api/v1/field/attendances/review`
   - **Payload Bersih:**
     ```json
     {
       "attendanceId": "<UUID record pending>",
       "decision": "approved | rejected",
       "reason": "<WAJIB diisi jika decision='rejected'; opsional jika approved>"
     }
     ```
     *Larangan keras (`attendanceContract.mjs:758-773`): Jangan pernah mengirim batch array (`items`, `attendanceIds`, `reviews`) atau field data lain.*
2. **Panel Pencatatan Langsung Supervisor (`supervisor_entry`) & Koreksi `recorded_by_authority`:**
   - Supervisor memakai form `/traditional` yang sama dengan Operator (server otomatis menghasilkan `supervisor_entry` / `recorded_by_authority`).
   - Pada record `recorded_by_authority` di scope proyeknya, Supervisor dapat memicu koreksi via `POST /api/v1/field/attendances/correct` (`mode: 'data_correction'`, menyertakan `expectedRevisionNo`, `reason`, serta `clientTimestamp` dan/atau `sourceReference` sesuai batas `OOD-3.2-2` Opsi A).

#### D. Admin / HR (`FE-4` — `OOD-FE-2` Opsi A `LOCKED`)
- **Prasyarat Tampil:** `identity.isOfficeAdmin === true` (backend telah memastikan hanya dihitung dari `account_companies` dengan `provenance_status = 'verified_explicit'`, `field.mjs:141-157`). Seperti Supervisor, Admin kantor berwenang penuh atas `/reopen`, `/correct`, `/traditional` (non-self), `/attendances`, dan `/summary` meski `identity.employeeId === null` (`phase === 'unmapped'`); modul Admin `FE-4` tidak boleh diblokir oleh status `unmapped`.
- **Aksi `review_reopen`:**
  - Tersedia pada record berstatus `approved` atau `rejected` di tenant `adminCompanyIds`.
  - **Endpoint:** `POST /api/v1/field/attendances/reopen`
  - **Payload Bersih:** `{ "attendanceId": "<UUID>", "reason": "<Alasan reopen wajib diisi>" }` -> mengembalikan status ke `pending` (`revision_no + 1`, membersihkan `reviewed_by`/`reviewed_at`/`review_reason` di row aktif sambil menyimpan riwayat ke `approvals` append-only).
- **Aksi `data_correction` Siklus Reopen Aktif:**
  - **Hanya** pada record `pending` yang memiliki siklus `review_reopen` aktif (setelah Admin memanggil `/reopen`). Karena `GET /api/v1/field/attendances` (`fieldAttendance.mjs:1730-1803`) tidak mengembalikan flag `has_active_reopen_cycle` (mis. membedakan `pending` pasca-`reopen` vs `operator_resubmit` dengan `revision_no >= 2`), `FE-4` melacak `attendanceId` yang baru di-reopen pada sesi aktif dan menangani `403 ADMIN_CORRECTION_REQUIRES_REOPEN` secara eksplisit.
  - **Endpoint:** `POST /api/v1/field/attendances/correct` (`mode: 'data_correction'`, `expectedRevisionNo`, `reason`, `clientTimestamp?`, `sourceReference?`).
  - **Guardrail UI Penting:** Admin/HR **tidak** ditampilkan tombol Approve/Reject untuk offline/operator proposal (`403 OFFLINE_REVIEW_SUPERVISOR_ONLY` / `403 FORBIDDEN` sesuai `OOD-3.2-1` Opsi A), dan **tidak** ditampilkan tombol direct edit pada `recorded_by_authority` tanpa `reopen` (`403 ADMIN_CORRECTION_REQUIRES_REOPEN`). Note: setelah siklus koreksi reopen selesai, **Supervisor** proyek melakukan review akhir (dan jika Admin sebelumnya mengoreksi dalam siklus itu, Admin tidak lolos self-approval; sementara `recorded_by_authority` tidak membutuhkan reopen/correct Admin kecuali diubah kebijakan di fase mendatang).
- **Dashboard Ringkasan (`GET /api/v1/field/summary`):**
  - Query params opsional: `from=YYYY-MM-DD`, `to=YYYY-MM-DD`.
  - Kontrak respons terverifikasi (`field.mjs:1848-1860` & `attendanceContract.mjs:1616-1680`):
    - `summary.checkIns`, `summary.checkOuts` (legacy-compatible aggregate)
    - `summary.attendanceBreakdown`:
      - `recognized`: `{ total, checkIns, checkOuts }` (`recorded_direct`, `recorded_by_authority`, `auto_verified`, `approved`)
      - `pending`: `{ total, checkIns, checkOuts }`
      - `rejected`: `{ total, checkIns, checkOuts }`
      - `legacy`: `{ total, checkIns, checkOuts }` (`legacy_recorded` — **Owner Decision D3 `LOCKED`:** wajib ditampilkan terpisah sebagai kartu/baris tersendiri, **dilarang** digabung ke angka `recognized`).
      - `byReviewStatus`: rincian per-7 nilai enum `REVIEW_STATUSES`.
    - Serta counter timesheet (`timesheetsDraft`, `timesheetsSubmitted`, `timesheetsApproved`, `timesheetsRejected`, `totalMinutes`).

---

## 5. 1-to-1 Error Code & UX Action Table

Seluruh kode error pada tabel di bawah ini diverifikasi langsung dari `server/attendanceContract.mjs`, `server/routes/fieldAttendance.mjs`, `server/routes/field.mjs`, `server/fieldLogic.mjs`, dan `server/routes/auth.mjs`.

| HTTP | Backend `code` | Sumber Terverifikasi | Kondisi Pemicu | Aksi UX FE Deterministik (`FE-1`..`FE-4`) |
| --- | --- | --- | --- | --- |
| `400` | `VALIDATION_ERROR` | `attendanceContract.mjs`, `fieldAttendance.mjs`, `field.mjs` | Format UUID/timestamp/base64/MIME tidak valid, batch > 50 / kosong, `reason` kosong saat reject/reopen/correct, field larangan dikirim, atau username/password kosong pada login. | Tampilkan error inline pada form / field terkait; jangan retry otomatis; pada `/sync/batch` pindahkan item ke `sync_rejected` + `lastError`. |
| `400` | `UNSUPPORTED_ATTENDANCE_SOURCE` | `attendanceContract.mjs:523` | Client mengirim `paper_sheet_import`. | Tolak sebagai bug/guardrail; pindahkan item sync ke `sync_rejected` + pesan bahwa sumber tidak didukung. |
| `400` | `IMMUTABLE_FIELD_FORBIDDEN` | `attendanceContract.mjs:1338` | Payload koreksi menyertakan field immutable (`employeeId`, `assignmentId`, `attendanceType`, `reviewStatus`, dll; lihat `CORRECTION_IMMUTABLE_FIELDS`). | Cegah secara tipe payload FE (`CORRECTION_ALLOWED_FIELDS` only); jika tetap terjadi, tampilkan alert error skema tanpa retry. |
| `400` | `NO_EFFECTIVE_CHANGE` | `attendanceContract.mjs:1503` | Koreksi/resubmit tidak mengubah `clientTimestamp` maupun `sourceReference`. | Validasi di form sebelum submit (disable tombol Simpan jika nilai sama); jika returned `400`, fokuskan kembali ke field edit. |
| `400` | `SELF_SUPERVISOR_NOT_ALLOWED` | `field.mjs:1212` | Admin menetapkan supervisor ke diri sendiri pada `/assignments`. | Tampilkan error inline di form admin assignment (bila digunakan). |
| `401` | `UNAUTHORIZED` | `field.mjs:703, 710`, `auth.mjs:745` | Bearer token invalid/expired (dan tidak ter-recover refresh), refresh cookie hilang/invalid, atau kredensial login salah. | Pada login: tampilkan pesan kredensial salah. Pada API terproteksi setelah refresh gagal `401`: bersihkan `tokenStore` & `fieldContextStore`, arahkan ke `/field/login` dengan pesan sesi berakhir. Pada offline queue: pertahankan item lokal (`pending_sync`), jangan dihapus. |
| `401` | `UNSAFE_RETRY_SKIPPED` | `httpClient.ts:555` *(FE safeguard)* | Request `POST` non-idempoten (seperti `POST /api/v1/field/media`) menerima `401`, refresh token berhasil, namun auto-replay diblokir agar tidak menggandakan mutasi. | Pertahankan foto/draft form yang ada dan minta pengguna menekan Kirim/Upload ulang (sekarang dengan access token baru). |
| `403` | `TENANT_ACCESS_DENIED` | `field.mjs:119`, `attendanceContract.mjs:669, 737, 896, 923, 1041, 1096, 1163, 1197, 1268` | Header `X-Company-Id` tidak sah, record absensi/penugasan di luar tenant/scope (anti-enumeration), atau belum dipetakan. | Tampilkan banner penolakan akses tenant/scope; untuk `/sync/batch` tandai `sync_rejected`; untuk panel list/detail refresh konteks `/me` dan tutup item yang tidak lagi dapat diakses. |
| `403` | `FORBIDDEN` | `fieldAttendance.mjs:422, 540, 560`, `field.mjs:695, 888, 1255, 1279`, `attendanceContract.mjs:955, 1231, 1295` | Akun tanpa `employee_id`, origin/CSRF salah, media/assignment bukan milik caller, Admin mencoba review `operator_proposal` (`OOD-3.2-1`), bukan owner `operator_proposal` saat resubmit, atau non-Admin koreksi record `pending`. | Nonaktifkan tombol aksi terlarang berdasarkan role; jika muncul dari server: tampilkan pesan alasan otorisasi spesifik (mis. proposal operator hanya dapat direview Supervisor proyek) dan pada `/sync/batch` pindahkan ke `sync_rejected`. |
| `403` | `SELF_APPROVAL_FORBIDDEN` | `attendanceContract.mjs:660, 989` | User mencoba mencatat `/traditional` untuk diri sendiri atau mereview absensi milik sendiri / yang ia catat / yang ia koreksi pada siklus reopen aktif. | Tampilkan pesan kebijakan anti self-approval dengan instruksi bahwa rekan Supervisor lain yang berwenang harus memproses item ini; tutup aksi pada baris tersebut. |
| `403` | `OFFLINE_REVIEW_SUPERVISOR_ONLY` | `attendanceContract.mjs:945` | Admin/HR mencoba mereview `field_pwa_offline_sync`. | Sembunyikan tombol Approve/Reject offline bagi non-Supervisor; jika tetap terpicu, tampilkan banner `"Hanya Supervisor proyek terkait yang boleh mereview absensi offline."` |
| `403` | `REOPEN_ADMIN_ONLY` | `attendanceContract.mjs:1104` | Non-Admin (Supervisor/Operator/Employee) mencoba `POST /attendances/reopen`. | Sembunyikan tombol Reopen bagi non-Admin; jika muncul, beri tahu hanya Admin/HR tenant terverifikasi yang berwenang. |
| `403` | `ADMIN_CORRECTION_REQUIRES_REOPEN` | `attendanceContract.mjs:1261, 1279` | Admin/HR mencoba koreksi `recorded_by_authority` langsung atau `pending` tanpa siklus `review_reopen` aktif. | Arahkan Admin di UI untuk membuka status ke `pending` via `/reopen` terlebih dahulu (untuk `approved`/`rejected`) atau berkoordinasi dengan Supervisor (untuk `recorded_by_authority`). |
| `404` | `NOT_FOUND` | `field.mjs:1121, 1352, 1407, 1867` | Media/assignment/endpoint tidak ditemukan. | Tampilkan status kosong/tidak ditemukan dan tawarkan muat ulang daftar terbaru. |
| `405` | `METHOD_NOT_ALLOWED` | `field.mjs:687, 728`, `fieldAttendance.mjs:1506, 1527, 1543, 1559` | HTTP method tidak cocok dengan route. | Kesalahan integrasi internal; tampilkan error teknis generik & log diagnostik. |
| `409` | `DUPLICATE_ATTENDANCE` | `fieldAttendance.mjs:238, 275` | Sudah check-in/out pada `work_date` & tipe yang sama, atau `check_in` sudah berpasangan (`status: 'rejected'` pada `/sync/batch`). | Pada online submit: muat ulang riwayat & perbarui tombol status hari ini. Pada `/sync/batch`: saat ini `attendanceState.ts:270` mengklasifikasikan HTTP `409` ke **`sync_conflict`** *(target `FE-1`: periksa `status === 'rejected'` agar terkelompok ke `sync_rejected`)* dengan `lastError` jelas dan tombol hapus. |
| `409` | `IDEMPOTENCY_CONFLICT` | `fieldAttendance.mjs:321, 498, 788` | Konflik `clientEventId` lintas pengguna atau duplikasi constraint idempotensi. | Pada `/sync/batch`: pindahkan ke **`sync_conflict`** + `lastError` + tombol `"Hapus dari Antrean"`. Pada form online/traditional: generate UUID v4 baru hanya jika user memulai entri baru yang sah (bukan replay payload beda). |
| `409` | `IDEMPOTENCY_KEY_PAYLOAD_MISMATCH` | `fieldAttendance.mjs:307, 506, 792` | `clientEventId` sama dipakai ulang dengan payload berbeda. | Pindahkan ke **`sync_conflict`** + `lastError`; paksa tombol hapus / buat event baru jika user ingin mengirim koreksi data baru. |
| `409` | `MEDIA_ALREADY_USED` | `fieldAttendance.mjs:564` | `mediaId` berstatus selain `staged` (sudah terpasang di catatan lain). | Pindahkan ke **`sync_conflict`** (atau reset foto pada form online dan minta ambil foto ulang / pakai alasan bypass). |
| `409` | `INVALID_REVIEW_STATE` | `attendanceContract.mjs:933, 963` | Review dipanggil pada record selain `pending` atau bukan sumber `field_pwa_offline_sync` / `operator_proposal`. | Tampilkan banner bahwa status record sudah berubah di server, lalu auto-refresh daftar review & riwayat. |
| `409` | `INVALID_REOPEN_STATE` | `attendanceContract.mjs:1114` | Reopen dipanggil pada record selain `approved` / `rejected`. | Refresh detail record di UI dan nonaktifkan tombol Reopen. |
| `409` | `UNSUPPORTED_CORRECTION_STATE` | `attendanceContract.mjs:1207, 1221, 1303` | Koreksi dipanggil pada `recorded_direct`/`legacy_recorded`, atau `operator_resubmit` bukan pada `operator_proposal` `rejected`, atau `data_correction` pada status tak valid. | Tampilkan alasan keterbatasan Gate 3.2 (`recorded_direct`/`legacy_recorded` tidak dapat dikoreksi) & sinkronkan ulang data record. |
| `409` | `STALE_REVISION_CONFLICT` | `attendanceContract.mjs:1370` | `expectedRevisionNo` tidak sama dengan `revision_no` terbaru di DB. | Tampilkan banner konflik revisi + tombol **"Muat Ulang Data Terbaru"** untuk mengambil `revision_no` terkini sebelum user mengulang koreksi. |
| `409` | `TIMESHEET_LOCKED` | `field.mjs:457, 1588, 1705` | Mutasi timesheet pada status terkunci (referensi modul timesheet berikutnya). | Tandai timesheet read-only dan muat ulang daftar. |
| `413` | `PAYLOAD_TOO_LARGE` | `field.mjs:1285`, `attendanceService.ts:191` | Ukuran foto > `1 MB` (`1.048.576` bytes). | Validasi awal di klien sebelum kirim; minta user kompres/ulang foto atau isi `photoBypassReason`. |
| `422` | `FUTURE_TIMESTAMP_NOT_ALLOWED` | `attendanceContract.mjs:466` | `clientTimestamp > serverNow + 5 menit`. | Cek skew jam perangkat di pesan error; pada `/sync/batch` pindahkan ke **`sync_rejected`**. |
| `422` | `ASSIGNMENT_DATE_OUT_OF_RANGE` | `attendanceContract.mjs:480, 1487` | `work_date` di luar rentang `start_date..end_date` penugasan. | Pada `/sync/batch` -> **`sync_rejected`** dengan `lastError` menyarankan cek tanggal penugasan / ajukan lewat Supervisor atau Admin; pada form traditional/koreksi -> tampilkan rentang tanggal aktif penugasan. |
| `422` | `ASSIGNMENT_INACTIVE` | `fieldAttendance.mjs:544, 826` | Status `project_assignments` bukan `'active'`. | Pada `/sync/batch` -> **`sync_rejected`** + refresh `/me` / `/assignments`; nonaktifkan input untuk penugasan yang telah berakhir. |
| `422` | `WORK_DATE_CHANGE_NOT_ALLOWED` | `attendanceContract.mjs:1422, 1455` | Koreksi `check_in` menggeser `work_date` atau `check_out` menggeser tanggal lokal `check_out` (`OOD-3.2-2` Opsi A). | Tampilkan penjelasan eksplisit bahwa koreksi jam wajib tetap pada tanggal lokal yang sama (koreksi lintas tanggal tidak didukung Gate 3.2). |
| `422` | `INVALID_PAIRED_CHECK_IN` | `attendanceContract.mjs:1442, 1475, 1543, 1574` | `pairedCheckInId` tidak valid atau durasi pasangan > 18 jam (`FIELD_OPEN_CHECKIN_MAX_HOURS`). | Tampilkan batas maksimum jendela pairing 18 jam dan arahkan verifikasi pasangan check-in/out; pada `/sync/batch` -> **`sync_rejected`**. |
| `422` | `NO_OPEN_CHECK_IN` | `attendanceContract.mjs:1543` | Check-out tanpa check-in terbuka dalam jendela 18 jam. | Pada `/sync/batch` -> **`sync_rejected`** (sering terjadi jika check-in sebelumnya gagal sync/terhapus); pada online checkout -> refresh state absensi hari ini. |
| `429` | *(rate-limit login)* | `auth.mjs:730` | Terlalu banyak percobaan login gagal (`Terlalu banyak percobaan gagal.`). | Kunci tombol login sementara dengan timer instruksi agar user menunggu beberapa menit. |
| `503` | `SERVICE_UNAVAILABLE` | `field.mjs:752, 1862`, `fieldAttendance.mjs:65, 116, 1808, 1875` | Database tidak aktif (`!dbPool`) atau gagal koneksi DB. | Pertahankan sesi & izinkan fallback offline check-in/out serta `OfflineQueueFallbackPanel`; retry batch tetap `pending_sync`. |
| `503` | `TRANSIENT_DB_ERROR` | `fieldAttendance.mjs:259, 394` | Error konkurensi PostgreSQL `40P01`/`55P03`/`40001`. | Pada `/sync/batch`: `retryable: true` -> item **tetap `pending_sync`** + pesan sementara. Pada endpoint non-idempotent (`review`/`reopen`/`correct`): **jangan auto-retry**, tampilkan tombol coba lagi manual. |
| `503` | `MEDIA_STORAGE_UNAVAILABLE` | `field.mjs:1331, 1397` | Storage R2 / lokal gagal menulis atau membaca foto. | Tawarkan pengguna mengulang upload atau memakai bypass alasan foto bila mendesak. |

---

## 6. Test Matrix, Sub-Gate Plan (`FE-1` s/d `FE-5`), & Open Owner Decisions

### 6.1 Rencana Sub-Gate Bertahap (`FE-1` s/d `FE-5`)

Seluruh implementasi kode pada sub-gate di bawah ini **BELUM DIOTORISASI** dan hanya boleh dieksekusi bertahap per gate setelah blueprint & keputusan terbuka disetujui Owner.

| Sub-Gate | Judul & Scope | Target File Utama (Rencana) | Kriteria Penerimaan & Verifikasi |
| --- | --- | --- | --- |
| **`FE-1`** | **Media Token Pre-Flight, Queue Polish, & 1-to-1 Error Mapper** | `src/api/httpClient.ts`, `src/services/attendanceService.ts`, `src/domain/fieldErrors.ts` (baru), `src/domain/attendanceState.ts`, `src/pages/FieldHomePage.tsx`, `tests/auth-core.test.ts`, `tests/gate5-attendance.test.ts` | 1. `ensureFreshAccessToken(60_000)` dipanggil sebelum `POST /api/v1/field/media` dan dites menyegarkan token kadaluwarsa lewat koordinator lock.<br>2. Helper `mapFieldErrorToUx(status, code, fallbackMessage)` memetakan seluruh kode pada Bagian 5 1-to-1 (termasuk `UNSAFE_RETRY_SKIPPED`).<br>3. Evaluasi pemisahan `status === 'rejected'` (`DUPLICATE_ATTENDANCE`) di `classifyOfflineSyncOutcome` serta tampilkan `assignmentId`/`companyId` pada `OfflineQueueFallbackPanel`.<br>4. Lulus unit test + `typecheck` + `lint` + `build`. |
| **`FE-2`** | **Operator Komputer (`operator_proposal` & `operator_resubmit`)** | `src/types/attendance.ts`, `src/services/attendanceService.ts` / `fieldWorkflowService.ts` (baru), `src/components/TeamTraditionalEntrySection.tsx` (baru), `src/components/AttendanceSection.tsx`, unit test baru `tests/gate6-operator.test.ts` | 1. Perluas `AttendanceRecord` & `parseAttendanceRecord` dengan `recorded_by`, `employee_name`, `employee_position`, `project_id`.<br>2. Operator dapat memilih penugasan anggota proyek non-self dan mengirim payload bersih ke `POST /api/v1/field/attendances/traditional`.<br>3. Operator pemilik (`recorded_by?.toLowerCase() === username.toLowerCase()`) dapat melakukan `operator_resubmit` pada item `rejected` dengan `expectedRevisionNo` & `reason`.<br>4. Nol field otoritatif dikirim ke server; `409 STALE_REVISION_CONFLICT` dan `422 WORK_DATE_CHANGE_NOT_ALLOWED` tertangani bersih. |
| **`FE-3`** | **Supervisor Review Queue & Authority Entry/Correction** | `src/types/attendance.ts`, `src/services/attendanceService.ts` / `fieldWorkflowService.ts`, `src/components/SupervisorReviewSection.tsx` (baru), `src/pages/FieldHomePage.tsx` / `ProjectsPage.tsx`, `tests/gate7-supervisor.test.ts` | 1. Supervisor melihat item `pending` (`field_pwa_offline_sync` & `operator_proposal`) sesuai `OOD-3.2-1` Opsi A (tetap render meski `employeeId === null`).<br>2. Approve/Reject strictly single-item (`POST /attendances/review`), mewajibkan `reason` saat Reject, memblokir self-approval di UI, serta menangani `403 SELF_APPROVAL_FORBIDDEN` & `403 OFFLINE_REVIEW_SUPERVISOR_ONLY`.<br>3. Supervisor dapat membuat `supervisor_entry` dan mengoreksi `recorded_by_authority` (`data_correction` + `expectedRevisionNo`). |
| **`FE-4`** | **Admin/HR Reopen, Reopen-Cycle Correction, & `/summary` Breakdown** *(`OOD-FE-2` = Opsi A `LOCKED`)* | `src/services/fieldDataService.ts`, `src/components/AdminAttendanceSection.tsx`, `src/components/SummaryBreakdownCard.tsx`, `tests/gate8-admin-summary.test.ts` | 1. Sesuai `OOD-FE-2 = Opsi A LOCKED`: UI khusus `isOfficeAdmin` di `SiDANDI-Field` untuk `POST /attendances/reopen`, `data_correction` siklus reopen aktif (melarang koreksi langsung `recorded_by_authority`), dan kartu `GET /api/v1/field/summary` dengan pemisahan ketat `recognized` vs `legacy` (D3).<br>2. Tetap fungsional penuh meski `identity.employeeId === null` (`phase === 'unmapped'`). |
| **`FE-5`** | **Final Integration, Strict CSP, & Build Gate** | Seluruh `src/**`, `tests/*.test.ts` | 1. Seluruh suite `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`, dan `npm.cmd run build` hijau (0 fail, 0 skip).<br>2. Static scan CSP memastikan nol `style={{}}`, `<style>`, `eval`, `dangerouslySetInnerHTML`, serta nol token rahasia di storage persisten.<br>3. Audit final `qa-reviewer` -> `PASS`. |

### 6.2 Matriks Pengujian Wajib (`Test Matrix`)

| Lapisan Test | Target Verifikasi | Tooling (`SiDANDI-Field`) | Status Saat Ini |
| --- | --- | --- | --- |
| Auth & Cross-Tab Lock | `tokenStore`, `trustedDevice`, `deviceId`, `navigator.locks` + JSON lease fallback, `ensureFreshAccessToken` (FE-1) | `node --test tests/auth-core.test.ts` | Baseline `VERIFIED` (`19` test di `auth-core.test.ts` bagian suite total); perlu tambahan untuk `ensureFreshAccessToken` pada `FE-1` |
| Router & Shell CSP Guard | Route boundary `/field/*`, guard `requires2faSetup`, nav items role-based, static scan zero inline CSS/script | `node --test tests/gate3-shell.test.ts` | `VERIFIED` pada baseline |
| Identity & Multi-Tenant Context | `/me`, `/assignments` NKP & PHL, penolakan ID fabrikasi, state error `503` vs unmapped | `node --test tests/gate4-context.test.ts` | `VERIFIED` pada baseline |
| Attendance, Offline Queue, & Errors | `filterPendingOfflineQueue`, `classifyOfflineSyncOutcome`, `parseAttendanceRecord` v2 fields, `mapFieldErrorToUx` (FE-1) | `node --test tests/gate5-attendance.test.ts` | Baseline `VERIFIED`; perlu tambahan error mapper & media pre-flight |
| Operator / Supervisor / Admin Contracts | Payload allowlist check (0 server-authoritative fields), `OOD-3.2-1`/`OOD-3.2-2`, `expectedRevisionNo` `409`, `D3` `legacy` separation | `tests/gate6..8-*.test.ts` (`OPEN`) | Menunggu eksekusi `FE-2`..`FE-4` |
| Type Safety, Lint, & Production Bundle | Zero TypeScript error (`strict`), ESLint + React Compiler rules, Vite bundle + PWA manifest/SW build | `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build` | `VERIFIED` pada `182c3de`; wajib dijalankan ulang di setiap sub-gate |
| Live-DB E2E & Real Browser Multi-Tab QA | Alur penuh FE PWA -> SiDANDI -> PostgreSQL test DB & 2 tab browser nyata | Belum tersedia harness isolated test DB | `BLOCKED` oleh `OOD-3.2-5` Sub-2 / `NOT VERIFIED` |

---

### 6.3 Register of Owner Decisions (`OOD-FE-1..3` — `LOCKED`)

Keputusan UX/arsitektur berikut telah dikunci oleh Owner pada **2026-12-08**:

1. **`OOD-FE-1` — Tindakan User pada Item `sync_conflict` / `sync_rejected` di Antrean Offline (`LOCKED — Opsi A`, 2026-12-08):**
   - **Dipilih — Opsi A (`LOCKED`):** Pertahankan aksi **hapus satu item** (`"Hapus dari Antrean"`) + tampilkan banner panduan kontekstual berdasarkan kode error backend (mis. bila ditolak `ASSIGNMENT_DATE_OUT_OF_RANGE` / `NO_OPEN_CHECK_IN` / `DUPLICATE_ATTENDANCE`, sarankan hapus item macet dan hubungi Operator/Supervisor atau cek riwayat server agar payload idempoten tidak pernah dimanipulasi menjadi data baru yang menipu timestamp asli).
   - ~~Opsi B: Tombol `"Salin ke Form Pencatatan / Ajukan Ulang"`~~ *(Ditolak).*

2. **`OOD-FE-2` — Penempatan UI Admin/HR (`reopen`, `data_correction` Siklus Reopen, & `/summary` Breakdown) (`LOCKED — Opsi A`, 2026-12-08):**
   - **Dipilih — Opsi A (`LOCKED`):** Sediakan kartu `/summary` `attendanceBreakdown` (read-only dengan pemisahan `recognized` vs `legacy` D3) serta panel `reopen` & `data_correction` di `SiDANDI-Field` khusus untuk pengguna `isOfficeAdmin === true`, sehingga Admin yang memantau dari ponsel tetap fungsional penuh dalam kontrak API Gate 3.2/4.1.
   - ~~Opsi B: Web Admin `SiDANDI` saja~~ *(Ditolak).*

3. **`OOD-FE-3` — Tata Letak Navigasi Role-Based di `MobileNavShell.tsx` (`LOCKED — Opsi A`, 2026-12-08):**
   - **Dipilih — Opsi A (`LOCKED`):** Tambahkan tab/rute kondisional khusus peran di navigasi/halaman utama (mis. tab/sub-panel `"Review Tim"` saat `isSupervisor`, dan `"Catat Tim"` saat `isFieldOperator || isSupervisor || isOfficeAdmin`), sambil mempertahankan 3 tab bersih (`Beranda`, `Proyek`, `Profil`) untuk Employee lapangan biasa agar antarmuka lapangan tetap ringkas.
   - ~~Opsi B: Seluruh fitur role-based di dalam halaman `ProjectsPage` / `FieldHomePage` tanpa tab kondisional~~ *(Ditolak).*
