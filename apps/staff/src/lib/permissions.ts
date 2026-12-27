/**
 * Client-side mirror of the API's role table (apps/api/src/access/permissions.ts). It only decides what to show:
 * the server enforces every permission on every request. A test keeps this table identical to the API's.
 */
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

export const ROLE_PERMISSIONS: Record<string, readonly Permission[]> = {
  author: ['content.read', 'content.edit'],
  reviewer: ['content.read', 'content.review'],
  sme: ['content.read', 'content.review'],
  editor: ['content.read', 'content.edit', 'content.review', 'content.publish'],
  support: ['support.read'],
  finance: ['billing.read', 'billing.manage'],
  analyst: ['analytics.read'],
  platform_admin: ['staff.manage', 'audit.read', 'flags.manage', 'content.read'],
};

export const ROLE_LABELS: Record<string, string> = {
  author: 'Author',
  reviewer: 'Reviewer',
  sme: 'Subject expert',
  editor: 'Editor',
  support: 'Support',
  finance: 'Finance',
  analyst: 'Analyst',
  platform_admin: 'Administrator',
};

export interface GrantedRole {
  role: string;
  subjectId: string;
  expiresAt: string | null;
}

const live = (a: GrantedRole, now: number) => a.expiresAt === null || Date.parse(a.expiresAt) > now;

/** Does a live assignment grant the permission, in this subject when given (or '*'), else anywhere? */
export function can(
  assignments: readonly GrantedRole[],
  permission: Permission,
  subjectId?: string,
  now = Date.now(),
): boolean {
  return assignments.some(
    (a) =>
      live(a, now) &&
      (subjectId === undefined || a.subjectId === '*' || a.subjectId === subjectId) &&
      (ROLE_PERMISSIONS[a.role] ?? []).includes(permission),
  );
}

export const canAny = (
  assignments: readonly GrantedRole[],
  permissions: readonly Permission[],
  now = Date.now(),
) => permissions.some((p) => can(assignments, p, undefined, now));

/**
 * Subjects in which the person can read Studio content. '*' means every subject: the platform has no subject catalogue
 * yet, so it stands for the subjects this deployment lists (one default, or several).
 */
export function studioSubjects(
  assignments: readonly GrantedRole[],
  fallback: string | readonly string[],
  now = Date.now(),
): string[] {
  const out = new Set<string>();
  for (const a of assignments) {
    if (!live(a, now) || !(ROLE_PERMISSIONS[a.role] ?? []).includes('content.read')) continue;
    if (a.subjectId === '*')
      for (const f of typeof fallback === 'string' ? [fallback] : fallback) out.add(f);
    else out.add(a.subjectId);
  }
  return [...out];
}
