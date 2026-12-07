/**
 * Strict TypeScript contracts derived directly from D:\SiDANDI\server\routes\field.mjs:
 * - GET /api/v1/field/me
 * - GET /api/v1/field/assignments
 *
 * Unknown role values are preserved as strings and rendered safely without crashing.
 */

export type KnownFieldRole =
  | 'supervisor_engineer'
  | 'operator_komputer'
  | 'tenaga_ahli';

export type KnownAssignmentRole = 'primary' | 'replacement';

export interface FieldCompanyMembership {
  readonly companyId: string;
  readonly code: string;
  readonly name: string;
  readonly baseRole: string;
  readonly effectiveRole: string;
  readonly elevatedUntil: string | null;
}

export interface FieldUserIdentity {
  readonly username: string;
  readonly role: string;
  readonly namaLengkap: string;
  readonly employeeId: number | null;
  readonly employeeName: string | null;
  readonly employeePosition: string | null;
  readonly isSupervisor: boolean;
  readonly isFieldOperator: boolean;
  readonly isOfficeAdmin: boolean;
  readonly memberships: readonly FieldCompanyMembership[];
}

export interface FieldAssignment {
  readonly id: string;
  readonly company_id: string;
  readonly project_id: number;
  readonly employee_id: number;
  readonly assignment_role: string;
  readonly field_role: string;
  readonly replaced_employee_id: number | null;
  readonly replacement_reason: string;
  readonly supervisor_username: string | null;
  readonly start_date: string;
  readonly end_date: string;
  readonly status: string;
  readonly project_code: string;
  readonly project_name: string;
  readonly project_timezone: string;
  readonly site_lat: number | null;
  readonly site_lng: number | null;
  readonly geofence_radius_m: number | null;
  readonly company_code: string;
  readonly company_name: string;
  readonly employee_name: string | null;
  readonly employee_position: string | null;
  readonly employee_username: string | null;
}

export interface FieldMeResult {
  readonly user: FieldUserIdentity;
  readonly assignments: readonly FieldAssignment[];
}

const FIELD_ROLE_LABELS: Readonly<Record<KnownFieldRole, string>> = {
  supervisor_engineer: 'Supervisor Engineer',
  operator_komputer: 'Operator Komputer',
  tenaga_ahli: 'Tenaga Ahli',
};

const ASSIGNMENT_ROLE_LABELS: Readonly<Record<KnownAssignmentRole, string>> = {
  primary: 'Utama (Primary)',
  replacement: 'Pengganti (Replacement)',
};

export function formatFieldRoleLabel(role: string): string {
  const key = role.trim().toLowerCase() as KnownFieldRole;
  if (Object.prototype.hasOwnProperty.call(FIELD_ROLE_LABELS, key)) {
    return FIELD_ROLE_LABELS[key];
  }
  const clean = role.trim();
  return clean ? `Peran Tidak Dikenal (${clean})` : 'Peran Tidak Dikenal';
}

export function formatAssignmentRoleLabel(role: string): string {
  const key = role.trim().toLowerCase() as KnownAssignmentRole;
  if (Object.prototype.hasOwnProperty.call(ASSIGNMENT_ROLE_LABELS, key)) {
    return ASSIGNMENT_ROLE_LABELS[key];
  }
  const clean = role.trim();
  return clean ? `Tipe Tidak Dikenal (${clean})` : 'Tipe Tidak Dikenal';
}
