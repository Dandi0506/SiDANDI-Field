# SiDANDI Field

Offline-first mobile PWA frontend for field personnel (**SiDANDI Field**), developed in a separate source repository and built to be served under `/field/*` on the main SiDANDI origin (**AD-01** / **D-2**).

> **Status:** Production-Hardened (Gate AUD-2, AUD-4B, AUD-5B, AUDIT-1, AUDIT-4, AUDIT-6 **PASS**).  
> Mencakup autentikasi & 2FA gate, absensi biometrik + GPS geofencing, antrean offline IndexedDB v3 terisolasi per-user, pencatatan tim, review supervisor, dan panel Admin/HR (`FE-4`).

## Architectural Boundaries

- **Shared Origin Deployment:** Production artifacts in `dist/` use `base: '/field/'` and are served by the main SiDANDI origin at `/field/*`.
- **No Separate Backend / DB / Storage:** Reuses the main SiDANDI backend API, PostgreSQL database, identity system, and Cloudflare R2.
- **Security & Strict CSP (D-1):** Zero inline scripts/styles, access tokens stored **in-memory only** (`src/auth/tokenStore.ts`, never `localStorage`), `X-Company-Id` scoping (`OOD-FIELD-TENANT-HEADER-SCOPE`), dan Service Worker mengecualikan `/api/*` serta chunk berat `face-api` dari eager precache.
- **Offline State Machine (`OOD-FIELD-OFFLINE-STATE-MACHINE`):** IndexedDB v3 wajib memuat `username` (fail-closed di perangkat bersama), mendukung offline `check_in` -> `check_out` (<= 18 jam), sinkronisasi manual lintas-tab (`navigator.locks` + `BroadcastChannel`), dan chunking `/sync/batch` > 50 item.
- **Mobile Navigation (`OOD-FIELD-NAV-OVERFLOW`):** Bottom nav `< 768px` dibatasi maksimal 5 tab (hub **Kelola** untuk Catat/Review/Admin) dengan target sentuh >= `44x44px` dan kontras outdoor WCAG AA.

## Scripts

```bash
npm run dev        # Run local development server at http://localhost:5173/field/
npm test           # Run unit, DOM, IndexedDB, & Strict CSP test suites
npm run typecheck  # Strict TypeScript check (app + tsconfig.test.json)
npm run lint       # ESLint check across src/, tests/, vite.config.ts, eslint.config.js
npm run build      # TypeScript check + production build to dist/ (base: /field/)
npm run preview    # Serve production build locally at http://localhost:4173/field/
```

## Documentation

- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Folder responsibilities, PWA caching rules, IndexedDB v3 foundation, and SiDANDI integration readiness.
- [docs/FE_ATTENDANCE_BLUEPRINT.md](./docs/FE_ATTENDANCE_BLUEPRINT.md) — Attendance, Supervisor Review, and Admin/HR (`FE-4`) UI specification.
