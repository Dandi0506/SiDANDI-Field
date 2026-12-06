# SiDANDI Field

Offline-first mobile PWA frontend for field personnel (**SiDANDI Field**), developed in a separate source repository and built to be served under `/field/*` on the main SiDANDI origin (**AD-01** / **D-2**).

> **Status:** Phase 0 — Repository Bootstrap & PWA Foundation.  
> Business features (attendance, daily timesheet, and backend auth integration) are intentionally excluded from Phase 0.

## Architectural Boundaries

- **Shared Origin Deployment:** Production artifacts in `dist/` use `base: '/field/'` and are intended to be served by the main SiDANDI origin at `/field/*`.
- **No Separate Backend / DB / Storage:** Reuses the main SiDANDI backend API, PostgreSQL database, identity system, and Cloudflare R2.
- **No Independent Production Deployment:** Do not configure standalone hosting or separate production domains without a new architecture decision.
- **Security (D-1):** Strict CSP compatible (no inline scripts/styles), access tokens stored **in-memory only** (`src/auth/tokenStore.ts`, never `localStorage`), and Service Worker strictly excludes `/api/*` and authenticated responses from caching.

## Scripts

```bash
npm run dev        # Run local development server at http://localhost:5173/field/
npm run typecheck  # Strict TypeScript check (tsc -b --noEmit)
npm run lint       # ESLint check across src/, vite.config.ts, eslint.config.js
npm run build      # TypeScript check + production build to dist/ (base: /field/)
npm run preview    # Serve production build locally at http://localhost:4173/field/
```

## Documentation

- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Folder responsibilities, PWA caching rules, IndexedDB foundation, and SiDANDI integration readiness.
