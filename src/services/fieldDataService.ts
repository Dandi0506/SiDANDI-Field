import { ApiClientError, apiRequest } from '../api/httpClient.ts';
import type {
  FieldAssignment,
  FieldCompanyMembership,
  FieldMeResult,
  FieldUserIdentity,
} from '../types/field.ts';

export const FIELD_ME_PATH = '/api/v1/field/me';
export const FIELD_ASSIGNMENTS_PATH = '/api/v1/field/assignments';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function parseMembership(raw: unknown): FieldCompanyMembership | null {
  if (!isRecord(raw)) return null;
  const companyId = asNonEmptyString(raw['companyId']);
  const code = asNonEmptyString(raw['code']);
  const name = asNonEmptyString(raw['name']);
  if (!companyId || !code || !name) return null;

  return {
    companyId: companyId.toLowerCase(),
    code,
    name,
    baseRole: asNonEmptyString(raw['baseRole']) ?? 'user',
    effectiveRole: asNonEmptyString(raw['effectiveRole']) ?? 'user',
    elevatedUntil: asOptionalString(raw['elevatedUntil']),
  };
}

function parseAssignment(raw: unknown): FieldAssignment | null {
  if (!isRecord(raw)) return null;

  const id = asNonEmptyString(raw['id']);
  const companyId = asNonEmptyString(raw['company_id']);
  const projectId = asPositiveInt(raw['project_id']);
  const employeeId = asPositiveInt(raw['employee_id']);
  const assignmentRole = asNonEmptyString(raw['assignment_role']);
  const fieldRole = asNonEmptyString(raw['field_role']);
  const startDate = asNonEmptyString(raw['start_date']);
  const endDate = asNonEmptyString(raw['end_date']);
  const status = asNonEmptyString(raw['status']);
  const projectCode = asNonEmptyString(raw['project_code']);
  const projectName = asNonEmptyString(raw['project_name']);
  const companyCode = asNonEmptyString(raw['company_code']);
  const companyName = asNonEmptyString(raw['company_name']);

  if (
    !id ||
    !companyId ||
    projectId === null ||
    employeeId === null ||
    !assignmentRole ||
    !fieldRole ||
    !startDate ||
    !endDate ||
    !status ||
    !projectCode ||
    !projectName ||
    !companyCode ||
    !companyName
  ) {
    return null;
  }

  return {
    id,
    company_id: companyId.toLowerCase(),
    project_id: projectId,
    employee_id: employeeId,
    assignment_role: assignmentRole,
    field_role: fieldRole,
    replaced_employee_id: asPositiveInt(raw['replaced_employee_id']),
    replacement_reason:
      typeof raw['replacement_reason'] === 'string' ? raw['replacement_reason'] : '',
    supervisor_username: asOptionalString(raw['supervisor_username']),
    start_date: startDate,
    end_date: endDate,
    status,
    project_code: projectCode,
    project_name: projectName,
    project_timezone: asNonEmptyString(raw['project_timezone']) ?? 'Asia/Jakarta',
    site_lat: asNullableNumber(raw['site_lat']),
    site_lng: asNullableNumber(raw['site_lng']),
    geofence_radius_m: asNullableNumber(raw['geofence_radius_m']),
    company_code: companyCode,
    company_name: companyName,
    employee_name: asOptionalString(raw['employee_name']),
    employee_position: asOptionalString(raw['employee_position']),
    employee_username: asOptionalString(raw['employee_username']),
  };
}

function parseUserIdentity(raw: unknown): FieldUserIdentity | null {
  if (!isRecord(raw)) return null;
  const username = asNonEmptyString(raw['username']);
  const role = asNonEmptyString(raw['role']);
  if (!username || !role) return null;

  const rawEmpId = raw['employeeId'];
  let employeeId: number | null = null;
  if (rawEmpId !== null && rawEmpId !== undefined) {
    const parsedEmp = asPositiveInt(rawEmpId);
    if (parsedEmp === null) return null;
    employeeId = parsedEmp;
  }

  const rawMemberships = raw['memberships'];
  if (!Array.isArray(rawMemberships)) return null;
  const memberships: FieldCompanyMembership[] = [];
  for (const item of rawMemberships) {
    const parsed = parseMembership(item);
    if (!parsed) return null;
    memberships.push(parsed);
  }

  return {
    username,
    role,
    namaLengkap: typeof raw['namaLengkap'] === 'string' ? raw['namaLengkap'] : '',
    employeeId,
    employeeName: asOptionalString(raw['employeeName']),
    employeePosition: asOptionalString(raw['employeePosition']),
    isSupervisor: Boolean(raw['isSupervisor']),
    isFieldOperator: Boolean(raw['isFieldOperator']),
    isOfficeAdmin: Boolean(raw['isOfficeAdmin']),
    memberships,
  };
}

/**
 * Retrieves canonical authenticated identity, employee mapping, memberships,
 * and caller's active assignments from `GET /api/v1/field/me`.
 */
export async function fetchFieldMe(signal?: AbortSignal): Promise<FieldMeResult> {
  const data = await apiRequest<unknown>(FIELD_ME_PATH, {
    method: 'GET',
    ...(signal ? { signal } : {}),
  });

  if (!isRecord(data) || data['ok'] !== true) {
    throw new ApiClientError(
      'Respons identitas /api/v1/field/me tidak valid.',
      200,
      'INVALID_ME_RESPONSE',
    );
  }

  const user = parseUserIdentity(data['user']);
  const rawAssignments = data['assignments'];
  if (!user || !Array.isArray(rawAssignments)) {
    throw new ApiClientError(
      'Struktur data pengguna atau penugasan pada /api/v1/field/me tidak valid.',
      200,
      'INVALID_ME_RESPONSE',
    );
  }

  const assignments: FieldAssignment[] = [];
  for (const row of rawAssignments) {
    const parsed = parseAssignment(row);
    if (!parsed) {
      throw new ApiClientError(
        'Terdapat data penugasan tidak valid pada respons /api/v1/field/me.',
        200,
        'INVALID_ME_RESPONSE',
      );
    }
    assignments.push(parsed);
  }

  return { user, assignments };
}

/**
 * Retrieves authorized active project assignments from `GET /api/v1/field/assignments`.
 *
 * Security invariants:
 * - Never sends an arbitrary `companyId` override; backend enforces tenant scope.
 * - Requests active assignments only by default.
 */
export async function fetchFieldAssignments(
  signal?: AbortSignal,
): Promise<readonly FieldAssignment[]> {
  const data = await apiRequest<unknown>(FIELD_ASSIGNMENTS_PATH, {
    method: 'GET',
    ...(signal ? { signal } : {}),
  });

  if (!isRecord(data) || data['ok'] !== true || !Array.isArray(data['items'])) {
    throw new ApiClientError(
      'Respons /api/v1/field/assignments tidak valid.',
      200,
      'INVALID_ASSIGNMENTS_RESPONSE',
    );
  }

  const items: FieldAssignment[] = [];
  for (const row of data['items']) {
    const parsed = parseAssignment(row);
    if (!parsed) {
      throw new ApiClientError(
        'Terdapat entri penugasan tidak valid pada respons /api/v1/field/assignments.',
        200,
        'INVALID_ASSIGNMENTS_RESPONSE',
      );
    }
    items.push(parsed);
  }

  return items;
}
