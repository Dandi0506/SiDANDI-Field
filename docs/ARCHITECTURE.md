# SiDANDI Field — Initial Architecture (Phase 0)

## 1. Repository & Deployment Model (`AD-01` / `D-1` / `D-2`)

- **Source Repository:** `D:\SiDANDI-Field` (`https://github.com/Dandi0506/SiDANDI-Field.git`)
- **Runtime Origin:** Served under `/field/*` on the main SiDANDI origin (single deployment).
- **Backend / Database / Storage:** Shared with main SiDANDI (`PostgreSQL` + `Cloudflare R2` + existing auth). Zero independent backend, database, or deployment configuration in this repository.

## 2. Directory Responsibilities (`src/`)

| Folder | Responsibility |
| --- | --- |
| `src/app/` | Root application shell (`App.tsx`) composing hooks, layout, and pages. |
| `src/components/` | Pure, reusable mobile-first UI primitives (`AppHeader`, `StatusBadge`, `OfflineBanner`, `InstallPromptBanner`). |
| `src/pages/` | Top-level screens (`FoundationHomePage`). |
| `src/features/` | Feature module boundary (`featureRegistry.ts` declares planned slots for `attendance` and `timesheet` without implementing them in Phase 0). |
| `src/domain/` | Domain constants and value types (`FIELD_APP_INFO`, supported Indonesian timezones `Asia/Jakarta`, `Asia/Makassar`, `Asia/Jayapura`). |
| `src/services/` | Application-level runtime orchestration (`pwaService.ts`, `storageHealthService.ts`). |
| `src/api/` | Same-origin HTTP boundary (`httpClient.ts`) using `credentials: 'include'`, `cache: 'no-store'`, and in-memory Bearer token injection. No hardcoded/unapproved endpoints. |
| `src/auth/` | Strictly in-memory access token boundary (`tokenStore.ts`). Never writes tokens to `localStorage`, `sessionStorage`, or IndexedDB. |
| `src/offline/` | Connectivity monitoring (`networkMonitor.ts`) and typed Service Worker client messaging (`swProtocol.ts`). |
| `src/storage/` | Native IndexedDB foundation (`indexedDb.ts`, database `sidandi_field_v1`, store `app_metadata`). No business sync queue in Phase 0. |
| `src/hooks/` | React state/effect bindings for connectivity, SW lifecycle, PWA install prompt, and IndexedDB health. |
| `src/lib/` | Pure low-level helpers (`basePath.ts` resolving assets safely against `import.meta.env.BASE_URL`). |
| `src/styles/` | Mobile-first CSS design tokens (`tokens.css`) and global styles (`global.css`), externalized for strict CSP compatibility. |
| `src/types/` | Shared TypeScript interfaces (`pwa.ts`, `storage.ts`, `runtime.ts`). |

## 3. PWA & Service Worker Policy (`public/sw.js`)

- **Scope & Manifest:**
  - `manifest.webmanifest` defines `id: "/field/"`, `start_url: "/field/"`, `scope: "/field/"`, `display: "standalone"`, and valid PNG icons (`192x192`, `512x512`, `maskable 512x512`).
  - Service Worker is registered at `/field/sw.js` with `{ scope: '/field/' }`.
- **Build-Time Precache Injection (`vite.config.ts`):**
  - During `vite build`, `pwaPrecachePlugin` hashes all built static artifacts in `dist/` (excluding `sw.js` and source maps) and injects both `CACHE_VERSION` and `PRECACHE_URLS` into `dist/sw.js`.
  - Old `sidandi-field-*` caches are purged automatically on `activate`.
- **Caching Strategy:**
  - **Navigation (`/field/*`):** Network-first, falling back to cached `/field/index.html` app shell, and finally `/field/offline.html` + `/field/offline.css`.
  - **Static Assets (`/field/assets/*`, `/field/icons/*`, manifest, offline assets):** Cache-first for same-origin `basic` `200 OK` responses.
- **Strict Exclusions (NEVER Cached):**
  - Any request to `/api/*` or outside `/field/`.
  - Any non-`GET` request (`POST`, `PUT`, `PATCH`, `DELETE`).
  - Any request with an `Authorization` header.
  - Any cross-origin request.

## 4. Strict CSP & Security Readiness

- Zero inline `<script>` or `<style>` tags in `index.html` and `public/offline.html`.
- Zero `localStorage` usage for authentication tokens.
- Prepared for main SiDANDI origin serving `/field/*` with strict CSP headers (without `'unsafe-inline'`).

## 5. Integration Readiness with Main SiDANDI (`D:\SiDANDI`)

When integration is approved in a later phase:
1. Build artifacts from `npm run build` (`D:\SiDANDI-Field\dist\`) can be mounted directly at `/field/` on the main SiDANDI server.
2. Main SiDANDI SPA fallback must route `/field` and `/field/*` to `/field/index.html` while serving static files (`/field/sw.js`, `/field/manifest.webmanifest`, `/field/assets/*`, `/field/icons/*`) with appropriate `Content-Type` and `Cache-Control` headers (`no-cache` for `sw.js` and `index.html`, `immutable` for `/field/assets/*`).
3. Development proxy to the main SiDANDI backend can be added explicitly in `vite.config.ts` once Phase 2A `/api/v1/field/*` endpoints are finalized.
