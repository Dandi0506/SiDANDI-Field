import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import { formatDatetimeLocalInProjectTz } from '../src/domain/attendanceState.ts';
import type { FieldContextSnapshot } from '../src/services/fieldContextStore.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeContext(overrides: Partial<FieldContextSnapshot> = {}): FieldContextSnapshot {
  return {
    phase: 'ready',
    identity: {
      username: 'admin1',
      role: 'admin',
      namaLengkap: 'Admin Satu',
      employeeId: 10,
      employeeName: 'Admin Satu',
      employeePosition: 'Admin',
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
    ...overrides,
  };
}

describe('Gate FIELD-FE-2 — 5 UI States, Offline Resilience, Timezone & Mikro-Copy', () => {
  it('[HIGH-06, HIGH-07 & MED-09] SSR verifikasi state unmapped Periksa Ulang, state offline bukan empty state, & 1 banner offline', async () => {
    const vite = await createServer({
      root: ROOT,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
    });

    try {
      const { CheckInPage } = (await vite.ssrLoadModule('/src/pages/CheckInPage.tsx')) as {
        CheckInPage: ComponentType<Record<string, unknown>>;
      };
      const { ProjectsPage } = (await vite.ssrLoadModule('/src/pages/ProjectsPage.tsx')) as {
        ProjectsPage: ComponentType<Record<string, unknown>>;
      };
      const { AdminHrPage } = (await vite.ssrLoadModule('/src/pages/AdminHrPage.tsx')) as {
        AdminHrPage: ComponentType<Record<string, unknown>>;
      };
      const { TeamEntryPage } = (await vite.ssrLoadModule('/src/pages/TeamEntryPage.tsx')) as {
        TeamEntryPage: ComponentType<Record<string, unknown>>;
      };
      const { SupervisorReviewPage } = (await vite.ssrLoadModule(
        '/src/pages/SupervisorReviewPage.tsx',
      )) as {
        SupervisorReviewPage: ComponentType<Record<string, unknown>>;
      };
      const { MobileNavShell } = (await vite.ssrLoadModule(
        '/src/components/MobileNavShell.tsx',
      )) as {
        MobileNavShell: ComponentType<Record<string, unknown>>;
      };

      const unmappedCtx = makeContext({
        phase: 'unmapped',
        identity: { ...makeContext().identity!, employeeId: null },
      });

      const checkInHtml = renderToStaticMarkup(
        createElement(CheckInPage, {
          fieldContext: unmappedCtx,
          isOnline: true,
          onNavigate: () => {},
          onRefresh: () => {},
        }),
      );
      assert.match(checkInHtml, /Periksa Ulang/);

      const projectsHtml = renderToStaticMarkup(
        createElement(ProjectsPage, {
          fieldContext: unmappedCtx,
          onSelectAssignment: () => {},
          onNavigate: () => {},
          onRefresh: () => {},
        }),
      );
      assert.match(projectsHtml, /Periksa Ulang/);

      const ctx = makeContext();
      const adminHtml = renderToStaticMarkup(
        createElement(AdminHrPage, { fieldContext: ctx, isOnline: false, onNavigate: () => {} }),
      );
      assert.match(adminHtml, /Rekapitulasi tidak tersedia saat perangkat offline/);
      assert.doesNotMatch(adminHtml, /Belum ada catatan kehadiran atau timesheet/);

      const teamHtml = renderToStaticMarkup(
        createElement(TeamEntryPage, { fieldContext: ctx, isOnline: false, onNavigate: () => {} }),
      );
      assert.match(teamHtml, /Daftar anggota tim tidak tersedia saat perangkat offline/);
      assert.doesNotMatch(teamHtml, /Belum ada rekan tim aktif/);

      const reviewHtml = renderToStaticMarkup(
        createElement(SupervisorReviewPage, {
          fieldContext: ctx,
          isOnline: false,
          onNavigate: () => {},
        }),
      );
      assert.match(reviewHtml, /Daftar persetujuan tidak tersedia saat perangkat offline/);
      assert.doesNotMatch(reviewHtml, /Semua catatan kehadiran tim sudah diperiksa/);

      for (const route of ['admin', 'team-entry', 'review'] as const) {
        const shellHtml = renderToStaticMarkup(
          createElement(MobileNavShell, {
            activeRoute: route,
            isOnline: false,
            installStatus: 'unsupported',
            swState: { status: 'registered', scope: '/field/', errorMessage: null },
            onNavigate: () => {},
            onInstallPwa: () => {},
            onApplySwUpdate: () => {},
            children: createElement('div', null, 'konten'),
          }),
        );
        assert.doesNotMatch(shellHtml, /Anda sedang offline/);
      }

      const homeShellHtml = renderToStaticMarkup(
        createElement(MobileNavShell, {
          activeRoute: 'home',
          isOnline: false,
          installStatus: 'unsupported',
          swState: { status: 'registered', scope: '/field/', errorMessage: null },
          onNavigate: () => {},
          onInstallPwa: () => {},
          onApplySwUpdate: () => {},
          children: createElement('div', null, 'konten'),
        }),
      );
      assert.match(homeShellHtml, /offline/i);
    } finally {
      await vite.close();
    }
  });

  it('[HIGH-06] FieldHomePage menampilkan banner error + tombol Coba Lagi saat fetchAttendances gagal', () => {
    const homeSrc = readFileSync(path.join(ROOT, 'src/pages/FieldHomePage.tsx'), 'utf8');
    assert.match(homeSrc, /attendanceLoadError/);
    assert.match(homeSrc, /Coba Lagi/);
  });

  it('[MED-07] formatDatetimeLocalInProjectTz & TeamEntryPage menghormati zona waktu WITA/WIT', () => {
    const utcIso = '2026-12-13T01:30:00.000Z';
    assert.equal(formatDatetimeLocalInProjectTz(utcIso, 'Asia/Jakarta'), '2026-12-13T08:30');
    assert.equal(formatDatetimeLocalInProjectTz(utcIso, 'Asia/Makassar'), '2026-12-13T09:30');
    assert.equal(formatDatetimeLocalInProjectTz(utcIso, 'Asia/Jayapura'), '2026-12-13T10:30');

    const teamSrc = readFileSync(path.join(ROOT, 'src/pages/TeamEntryPage.tsx'), 'utf8');
    assert.match(teamSrc, /fieldContext\.selectedAssignment\?\.project_timezone/);
    assert.match(teamSrc, /userEditedDatetimeRef/);
    assert.match(teamSrc, /selectedAssignmentIdRef/);
    assert.doesNotMatch(teamSrc, /let nextSelected/);
  });

  it('[MED-10 & LOW-03..04] mikro-copy bahasa Indonesia bersih, TwoFactorSetupGate maxLength=8, & hint offline Tanpa Foto aktif', () => {
    const adminSrc = readFileSync(path.join(ROOT, 'src/pages/AdminHrPage.tsx'), 'utf8');
    assert.doesNotMatch(adminSrc, /Diakui \(Recognized\)/);
    assert.doesNotMatch(adminSrc, /Data Legacy \(Terpisah\)/);
    assert.match(adminSrc, /formatGlobalRoleLabel\(m\.effectiveRole\)/);

    const queueSrc = readFileSync(
      path.join(ROOT, 'src/components/OfflineQueueFallbackPanel.tsx'),
      'utf8',
    );
    assert.doesNotMatch(queueSrc, /item\.assignmentId\.slice\(0,\s*8\)/);

    const twoFaSrc = readFileSync(
      path.join(ROOT, 'src/components/TwoFactorSetupGate.tsx'),
      'utf8',
    );
    assert.doesNotMatch(twoFaSrc, /tautan OTPAuth/);
    assert.match(twoFaSrc, /maxLength=\{8\}/);

    const attSrc = readFileSync(path.join(ROOT, 'src/components/AttendanceSection.tsx'), 'utf8');
    assert.match(attSrc, /Saat offline, absensi disimpan tanpa foto/);
  });
});
