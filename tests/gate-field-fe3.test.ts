import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import type { FieldContextSnapshot } from '../src/services/fieldContextStore.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeContext(): FieldContextSnapshot {
  return {
    phase: 'ready',
    identity: {
      username: 'spv1',
      role: 'admin',
      namaLengkap: 'Supervisor Satu',
      employeeId: 10,
      employeeName: 'Supervisor Satu',
      employeePosition: 'Supervisor',
      isSupervisor: true,
      isFieldOperator: true,
      isOfficeAdmin: true,
      memberships: [
        {
          companyId: 'nkp',
          code: 'nkp',
          name: 'PT NKP',
          baseRole: 'admin',
          effectiveRole: 'admin',
          elevatedUntil: null,
        },
      ],
    },
    assignments: [],
    selectedAssignmentId: null,
    selectedAssignment: null,
    selectionNotice: null,
    error: null,
  };
}

describe('Gate FIELD-FE-3 — Layout 360px/Pendek, Navigasi Kelola, Kontras WCAG AA & A11y', () => {
  it('[HIGH-02, HIGH-08, MED-01..03, MED-08, LOW-01] CSS layout, kontras dark mode #94A3B8, scroll auth & offline palette valid', () => {
    const tokens = readFileSync(path.join(ROOT, 'src/styles/tokens.css'), 'utf8');
    assert.match(tokens, /:root\[data-theme='dark'\][\s\S]*--color-text-subtle:\s*#94A3B8/);

    const globalCss = readFileSync(path.join(ROOT, 'src/styles/global.css'), 'utf8');
    assert.doesNotMatch(globalCss, /\.card\s*\+\s*\.card/);

    const shellCss = readFileSync(path.join(ROOT, 'src/styles/field-shell.css'), 'utf8');
    assert.match(shellCss, /\.auth-layout,\s*\.state-screen\s*\{[\s\S]*overflow-y:\s*auto/);
    assert.match(shellCss, /\.field-shell--fixed\s+\.page-stack:has\(\[aria-busy='true'\]\)/);
    assert.match(shellCss, /\.field-shell--fixed\s+\.attendance__action-panel\s*>\s*\.attendance__bypass-box\s*\{[\s\S]*flex:\s*0 0 auto/);
    assert.match(shellCss, /\.field-nav\s*\{[\s\S]*z-index:\s*40/);
    assert.match(shellCss, /\.field-nav-hub-backdrop\s*\{[\s\S]*z-index:\s*35/);

    const offlineCss = readFileSync(path.join(ROOT, 'public/offline.css'), 'utf8');
    assert.match(offlineCss, /#F4F6FA/);
    assert.match(offlineCss, /prefers-color-scheme:\s*dark/);
    assert.doesNotMatch(offlineCss, /#00E2F2/i);
  });

  it('[HIGH-05] MobileNavShell menutup hub Kelola saat Escape dan saat activeRoute berubah', () => {
    const navSrc = readFileSync(path.join(ROOT, 'src/components/MobileNavShell.tsx'), 'utf8');
    assert.match(navSrc, /const manageHubOpen = manageHubRoute === activeRoute/);
    assert.match(navSrc, /event\.key === 'Escape'/);
  });

  it('[MED-11 & LOW-05] hanya 1 <h1> per halaman (SupervisorReviewPage & AdminHrPage), ARIA tabpanel/Arrow keys, dan aria-pressed aktif', async () => {
    const vite = await createServer({
      root: ROOT,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
    });

    try {
      const { MobileNavShell } = (await vite.ssrLoadModule(
        '/src/components/MobileNavShell.tsx',
      )) as { MobileNavShell: ComponentType<Record<string, unknown>> };
      const { SupervisorReviewPage } = (await vite.ssrLoadModule(
        '/src/pages/SupervisorReviewPage.tsx',
      )) as { SupervisorReviewPage: ComponentType<Record<string, unknown>> };
      const { AdminHrPage } = (await vite.ssrLoadModule('/src/pages/AdminHrPage.tsx')) as {
        AdminHrPage: ComponentType<Record<string, unknown>>;
      };

      const ctx = makeContext();
      for (const [route, Page] of [
        ['review', SupervisorReviewPage],
        ['admin', AdminHrPage],
      ] as const) {
        const html = renderToStaticMarkup(
          createElement(MobileNavShell, {
            activeRoute: route,
            isOnline: true,
            installStatus: 'unsupported',
            swState: { status: 'registered', scope: '/field/', errorMessage: null },
            onNavigate: () => {},
            onInstallPwa: () => {},
            onApplySwUpdate: () => {},
            children: createElement(Page, {
              fieldContext: ctx,
              isOnline: true,
              onNavigate: () => {},
            }),
          }),
        );
        const h1Count = (html.match(/<h1\b/gi) || []).length;
        assert.equal(h1Count, 1, `halaman ${route} wajib memiliki tepat 1 <h1>`);
        assert.match(html, /aria-pressed="true"/);
      }
    } finally {
      await vite.close();
    }

    const attSrc = readFileSync(path.join(ROOT, 'src/components/AttendanceSection.tsx'), 'utf8');
    assert.match(attSrc, /ArrowLeft/);
    assert.match(attSrc, /ArrowRight/);
    assert.match(attSrc, /role="tabpanel"/);
    assert.match(attSrc, /aria-controls="attendance-panel-biometric"/);

    const loginSrc = readFileSync(path.join(ROOT, 'src/pages/LoginPage.tsx'), 'utf8');
    assert.match(loginSrc, /aria-pressed=\{showPassword\}/);

    const projectsSrc = readFileSync(path.join(ROOT, 'src/pages/ProjectsPage.tsx'), 'utf8');
    assert.doesNotMatch(
      projectsSrc,
      /isSelected\s*\?\s*'btn btn--secondary btn--block'\s*:\s*'btn btn--secondary btn--block'/,
    );
  });
});
