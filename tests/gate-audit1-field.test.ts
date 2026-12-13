// Gate AUDIT-1 — P0 Cross-Repo Blocker Regression Tests for SiDANDI-Field
// Covers: CRIT-04 (real attendanceBreakdown buckets), CRIT-06 (2FA mints token + accessExpiresAt),
// HIGH-FLD-02 (admin-only company selector), HIGH-FLD-01 (reopen-cycle data_correction in AdminHrPage), Strict CSP.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { setActiveCompanyIdProvider } from '../src/api/httpClient.ts';
import { tokenStore } from '../src/auth/tokenStore.ts';
import { parseAttendanceRecord } from '../src/services/attendanceService.ts';
import { verifyTwoFactorSetup } from '../src/services/authService.ts';
import {
  FIELD_ATTENDANCES_CORRECT_PATH,
  FIELD_SUMMARY_PATH,
  fetchFieldSummary,
  filterAdminReopenedCorrectionRecords,
  submitDataCorrection,
} from '../src/services/fieldWorkflowService.ts';
import type { AttendanceRecord, FieldSummarySnapshot } from '../src/types/attendance.ts';
import type { FieldUserIdentity } from '../src/types/field.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  setActiveCompanyIdProvider(() => null);
  tokenStore.clear('idle');
});

describe('Gate AUDIT-1 (SiDANDI-Field) — Summary Contract, 2FA Upgrade, Admin Company Filter & Reopen Correction', () => {
  it('[CRIT-04] fetchFieldSummary parses real { total, checkIns, checkOuts } buckets without NaN or zeroing', async () => {
    tokenStore.setSession({
      accessToken: 'tok-summary',
      accessExpiresAt: '2099-01-01T00:00:00.000Z',
      user: { username: 'admin.nkp', role: 'admin', namaLengkap: 'Admin NKP' },
      scope: 'full',
      requires2faSetup: false,
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      assert.equal(url, `${FIELD_SUMMARY_PATH}?companyId=nkp`);
      return jsonResponse({
        ok: true,
        summary: {
          checkIns: 11,
          checkOuts: 9,
          attendanceBreakdown: {
            recognized: { total: 14, checkIns: 8, checkOuts: 6 },
            pending: { total: 3, checkIns: 2, checkOuts: 1 },
            rejected: { total: 1, checkIns: 0, checkOuts: 1 },
            legacy: { total: 2, checkIns: 1, checkOuts: 1 },
            byReviewStatus: {
              recorded_direct: 5,
              recorded_by_authority: 3,
              auto_verified: 4,
              approved: 2,
              pending: 3,
              rejected: 1,
              legacy_recorded: 2,
            },
          },
          timesheetsDraft: 1,
          timesheetsSubmitted: 2,
          timesheetsApproved: 3,
          timesheetsRejected: 0,
          totalMinutes: 390,
        },
      });
    }) as typeof fetch;

    const summary = await fetchFieldSummary({ companyId: 'nkp' });
    assert.deepEqual(summary.attendanceBreakdown.recognized, { total: 14, checkIns: 8, checkOuts: 6 });
    assert.deepEqual(summary.attendanceBreakdown.pending, { total: 3, checkIns: 2, checkOuts: 1 });
    assert.deepEqual(summary.attendanceBreakdown.rejected, { total: 1, checkIns: 0, checkOuts: 1 });
    assert.deepEqual(summary.attendanceBreakdown.legacy, { total: 2, checkIns: 1, checkOuts: 1 });
  });

  it('[CRIT-06] verifyTwoFactorSetup consumes minted token & accessExpiresAt cleanly instead of 15m fallback', async () => {
    tokenStore.setSession({
      accessToken: 'setup-only-tok',
      accessExpiresAt: null,
      user: { username: 'field.u', role: 'user', namaLengkap: 'Petugas Field' },
      scope: '2fa_setup_only',
      requires2faSetup: true,
    });

    const serverExp = '2035-06-15T12:34:56.000Z';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), '/api/profile/2fa/verify');
      return jsonResponse({
        ok: true,
        enabled: true,
        scope: 'full',
        token: 'minted-full-tok-99',
        accessExpiresAt: serverExp,
      });
    }) as typeof fetch;

    await verifyTwoFactorSetup('654321');
    const snap = tokenStore.getSnapshot();
    assert.equal(snap.status, 'authenticated');
    assert.equal(snap.requires2faSetup, false);
    assert.equal(snap.scope, 'full');
    assert.equal(snap.accessExpiresAt, serverExp);
    assert.equal(tokenStore.getAccessToken(), 'minted-full-tok-99');
  });

  it('[CRIT-04, HIGH-FLD-02, HIGH-FLD-01] AdminHrPage filters admin-only companies, renders bucket hints, and exposes active reopen-cycle data_correction', async () => {
    const rawReopened = parseAttendanceRecord({
      id: 'att-reopened-1',
      client_event_id: 'evt-r-1',
      company_id: 'nkp',
      employee_id: 21,
      employee_name: 'Rina Buka Ulang',
      assignment_id: 'asg-1',
      work_date: '2026-12-10',
      attendance_type: 'check_in',
      paired_check_in_id: null,
      client_timestamp: '2026-12-10T01:00:00.000Z',
      server_received_at: '2026-12-10T01:00:05.000Z',
      timezone: 'Asia/Jakarta',
      gps_status: 'unavailable',
      photo_bypass_reason: '',
      verification_flags: [],
      attendance_source: 'admin_reconciliation',
      review_status: 'pending',
      revision_no: 2,
      has_active_reopen_cycle: true,
      source_reference: 'Buku Hadir Hal. 2',
    });
    const rawPlainPending = parseAttendanceRecord({
      id: 'att-plain-pending',
      client_event_id: 'evt-p-1',
      company_id: 'nkp',
      employee_id: 22,
      employee_name: 'Doni Biasa',
      assignment_id: 'asg-1',
      work_date: '2026-12-10',
      attendance_type: 'check_in',
      paired_check_in_id: null,
      client_timestamp: '2026-12-10T01:15:00.000Z',
      server_received_at: '2026-12-10T01:15:05.000Z',
      timezone: 'Asia/Jakarta',
      gps_status: 'unavailable',
      photo_bypass_reason: '',
      verification_flags: [],
      review_status: 'pending',
      revision_no: 1,
      has_active_reopen_cycle: false,
    });

    assert.ok(rawReopened);
    assert.ok(rawPlainPending);
    const records: AttendanceRecord[] = [rawReopened, rawPlainPending];
    const filteredReopen = filterAdminReopenedCorrectionRecords(records);
    assert.equal(filteredReopen.length, 1);
    assert.equal(filteredReopen[0]?.id, 'att-reopened-1');

    const summary: FieldSummarySnapshot = {
      checkIns: 8,
      checkOuts: 6,
      attendanceBreakdown: {
        recognized: { total: 10, checkIns: 5, checkOuts: 5 },
        pending: { total: 2, checkIns: 2, checkOuts: 0 },
        rejected: { total: 1, checkIns: 1, checkOuts: 0 },
        legacy: { total: 5, checkIns: 3, checkOuts: 2 },
        byReviewStatus: {},
      },
      timesheetsDraft: 0,
      timesheetsSubmitted: 1,
      timesheetsApproved: 2,
      timesheetsRejected: 0,
      totalMinutes: 120,
    };

    const multiRoleIdentity: FieldUserIdentity = {
      username: 'hr.hybrid',
      role: 'admin',
      namaLengkap: 'HR Hybrid',
      employeeId: null,
      employeeName: null,
      employeePosition: null,
      isSupervisor: false,
      isFieldOperator: false,
      isOfficeAdmin: true,
      memberships: [
        { companyId: 'nkp', code: 'NKP', name: 'PT NKP', baseRole: 'admin', effectiveRole: 'admin', elevatedUntil: null },
        { companyId: 'phl', code: 'PHL', name: 'PT PHL', baseRole: 'user', effectiveRole: 'user', elevatedUntil: null },
        { companyId: 'kso', code: 'KSO', name: 'KSO Tiga', baseRole: 'admin', effectiveRole: 'admin', elevatedUntil: null },
      ],
    };

    const vite: ViteDevServer = await createServer({
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
    });

    try {
      const mod = (await vite.ssrLoadModule('/src/pages/AdminHrPage.tsx')) as {
        AdminHrPage: typeof import('../src/pages/AdminHrPage.tsx').AdminHrPage;
      };
      const html = renderToStaticMarkup(
        createElement(mod.AdminHrPage, {
          isOnline: true,
          onNavigate: () => {},
          initialSummary: summary,
          initialAttendances: records,
          fieldContext: {
            phase: 'unmapped',
            identity: multiRoleIdentity,
            assignments: [],
            selectedAssignmentId: null,
            selectedAssignment: null,
            selectionNotice: null,
            error: null,
          },
        }),
      );

      assert.match(html, /Diakui \(Recognized\)<\/span><strong[^>]*>10<\/strong>/);
      assert.match(html, /5 masuk · 5 pulang/);
      assert.match(html, /Data Legacy \(Terpisah\)<\/span><strong[^>]*>5<\/strong>/);
      assert.match(html, /Koreksi Data Siklus Buka Ulang \(1\)/);
      assert.match(html, /Rina Buka Ulang/);
      assert.doesNotMatch(html, /Doni Biasa/);
      assert.match(html, /NKP — PT NKP \(admin\)/);
      assert.match(html, /KSO — KSO Tiga \(admin\)/);
      assert.doesNotMatch(html, /PHL — PT PHL/);
    } finally {
      await vite.close();
    }

    // Verify submitDataCorrection forwards companyId header & mode: 'data_correction'
    tokenStore.setSession({
      accessToken: 'tok-admin',
      accessExpiresAt: '2099-01-01T00:00:00.000Z',
      user: { username: 'hr.hybrid', role: 'admin', namaLengkap: 'HR Hybrid' },
      scope: 'full',
      requires2faSetup: false,
    });
    const captured: { companyHeader: string | null; body: Record<string, unknown> | null } = {
      companyHeader: null,
      body: null,
    };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), FIELD_ATTENDANCES_CORRECT_PATH);
      captured.companyHeader = new Headers(init?.headers).get('X-Company-Id');
      captured.body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return jsonResponse({ ok: true, record: null });
    }) as typeof fetch;

    await submitDataCorrection({
      attendanceId: 'att-reopened-1',
      expectedRevisionNo: 2,
      reason: 'Perbaiki jam sesuai buku hadir',
      sourceReference: 'Buku Hadir Hal. 3',
      companyId: 'nkp',
    });
    assert.equal(captured.companyHeader, 'nkp');
    assert.equal(captured.body?.mode, 'data_correction');
    assert.equal(captured.body?.expectedRevisionNo, 2);

    // Quick Strict CSP check on modified Field files
    const adminHrSrc = await fs.readFile(path.resolve(process.cwd(), 'src/pages/AdminHrPage.tsx'), 'utf8');
    assert.equal(adminHrSrc.includes('dangerouslySetInnerHTML'), false);
    assert.equal(/\bstyle=\{\{/.test(adminHrSrc), false);
  });
});
