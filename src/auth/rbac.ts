export type Role = 'patient' | 'doctor' | 'admin';
export const ROLES: Role[] = ['patient', 'doctor', 'admin'];

export type Permission =
  | 'appointments.book'
  | 'appointments.view_own'
  | 'appointments.cancel_own'
  | 'appointments.manage_schedule' // doctor: confirm/complete/cancel own schedule
  | 'availability.manage_own'
  | 'records.view_own'
  | 'records.view_patients' // doctor, only with a care relationship
  | 'records.write'
  | 'users.manage'
  | 'audit.view'
  | 'monitoring.test';

// Admins run the clinic but cannot read medical records (data minimisation).
const MATRIX: Record<Role, Permission[]> = {
  patient: ['appointments.book', 'appointments.view_own', 'appointments.cancel_own', 'records.view_own'],
  doctor: ['appointments.manage_schedule', 'availability.manage_own', 'records.view_patients', 'records.write'],
  admin: ['users.manage', 'audit.view', 'monitoring.test'],
};

export function can(role: Role | undefined, perm: Permission): boolean {
  return !!role && MATRIX[role].includes(perm);
}

export function permissionsFor(role: Role): Permission[] {
  return [...MATRIX[role]];
}
