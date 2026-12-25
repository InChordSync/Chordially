/** Staff roles and permissions (SAD §16, FR-457). Scope is a subject id, or '*' for all subjects. */
export const ROLES = [
  'author',
  'reviewer',
  'sme',
  'editor',
  'support',
  'finance',
  'analyst',
  'platform_admin',
] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'content.read',
  'content.edit',
  'content.review',
  'content.publish',
  'staff.manage',
  'audit.read',
  'flags.manage',
  'support.read',
  'analytics.read',
  'billing.read',
  'billing.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  author: ['content.read', 'content.edit'],
  reviewer: ['content.read', 'content.review'],
  sme: ['content.read', 'content.review'],
  editor: ['content.read', 'content.edit', 'content.review', 'content.publish'],
  support: ['support.read'],
  finance: ['billing.read', 'billing.manage'],
  analyst: ['analytics.read'],
  platform_admin: ['staff.manage', 'audit.read', 'flags.manage', 'content.read'],
};

export interface Assignment {
  role: Role;
  /** A subject id, or '*' for every subject. */
  subjectId: string;
  /** Time-bound elevation: the assignment stops granting after this instant. */
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** Pure policy evaluation: does any live assignment grant this permission in this subject scope? */
export function can(
  assignments: Assignment[],
  permission: Permission,
  subjectId: string,
  now: Date,
): boolean {
  return assignments.some(
    (a) =>
      a.revokedAt === null &&
      (a.expiresAt === null || a.expiresAt.getTime() > now.getTime()) &&
      (a.subjectId === '*' || a.subjectId === subjectId) &&
      ROLE_PERMISSIONS[a.role].includes(permission),
  );
}

/** For routes without a subject in scope: does any live assignment grant the permission anywhere? */
export function canAny(assignments: Assignment[], permission: Permission, now: Date): boolean {
  return assignments.some(
    (a) =>
      a.revokedAt === null &&
      (a.expiresAt === null || a.expiresAt.getTime() > now.getTime()) &&
      ROLE_PERMISSIONS[a.role].includes(permission),
  );
}

/** Platform-wide actions (accounts, flags, unscoped audit) need the permission in the '*' scope, not just in one subject. */
export function canGlobally(assignments: Assignment[], permission: Permission, now: Date): boolean {
  return assignments.some(
    (a) =>
      a.revokedAt === null &&
      a.subjectId === '*' &&
      (a.expiresAt === null || a.expiresAt.getTime() > now.getTime()) &&
      ROLE_PERMISSIONS[a.role].includes(permission),
  );
}
