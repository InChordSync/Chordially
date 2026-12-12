import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS as API_PERMISSIONS,
  ROLE_PERMISSIONS as API_ROLES,
} from '../../api/src/access/permissions';
import { can, canAny, PERMISSIONS, ROLE_PERMISSIONS, studioSubjects } from '../src/lib/permissions';
import { landingPath, visibleItems } from '../src/shell/nav';

const grant = (role: string, subjectId = 'mathematics', expiresAt: string | null = null) => ({
  role,
  subjectId,
  expiresAt,
});

describe('the client permission table', () => {
  it('is identical to the API table, so the UI never offers what the server refuses', () => {
    expect([...PERMISSIONS]).toEqual([...API_PERMISSIONS]);
    expect(ROLE_PERMISSIONS).toEqual(API_ROLES);
  });
});

describe('can / canAny', () => {
  it('grants by role in the subject scope, and "*" covers every subject', () => {
    expect(can([grant('author')], 'content.edit', 'mathematics')).toBe(true);
    expect(can([grant('author')], 'content.edit', 'physics')).toBe(false);
    expect(can([grant('editor', '*')], 'content.publish', 'physics')).toBe(true);
  });
  it('does not let one role borrow another role’s permission', () => {
    expect(can([grant('author')], 'content.review')).toBe(false);
    expect(can([grant('reviewer')], 'content.edit')).toBe(false);
    expect(can([grant('author')], 'staff.manage')).toBe(false);
  });
  it('stops granting once a time-bound elevation expires', () => {
    const now = Date.parse('2026-12-09T12:00:00Z');
    expect(
      can(
        [grant('editor', 'mathematics', '2026-12-09T13:00:00Z')],
        'content.publish',
        'mathematics',
        now,
      ),
    ).toBe(true);
    expect(
      can(
        [grant('editor', 'mathematics', '2026-12-09T11:00:00Z')],
        'content.publish',
        'mathematics',
        now,
      ),
    ).toBe(false);
  });
  it('canAny matches any of several permissions', () => {
    expect(canAny([grant('platform_admin', '*')], ['audit.read', 'billing.read'])).toBe(true);
    expect(canAny([grant('author')], ['audit.read', 'billing.read'])).toBe(false);
  });
});

describe('studioSubjects', () => {
  it('lists readable subjects, substituting the default for "*", skipping roles without content.read', () => {
    expect(
      studioSubjects(
        [grant('author', 'a'), grant('support', 'b'), grant('editor', '*')],
        'mathematics',
      ),
    ).toEqual(['a', 'mathematics']);
  });

  it('lets "*" reach every subject the deployment lists, without repeating one already assigned', () => {
    expect(
      studioSubjects(
        [grant('editor', '*'), grant('author', 'chemistry')],
        ['mathematics', 'chemistry'],
      ),
    ).toEqual(['mathematics', 'chemistry']);
  });
});

describe('navigation model', () => {
  const labels = (area: 'studio' | 'console', roles: ReturnType<typeof grant>[]) =>
    visibleItems(area, roles).map((i) => i.label);
  it('shows each role only its own Studio destinations', () => {
    expect(labels('studio', [grant('author')])).toEqual(['Overview', 'Authoring', 'Releases']);
    expect(labels('studio', [grant('reviewer')])).toEqual(['Overview', 'Review', 'Releases']);
    expect(labels('studio', [grant('editor')])).toEqual([
      'Overview',
      'Authoring',
      'Review',
      'Releases',
    ]);
  });
  it('shows Console destinations by administrative permission', () => {
    expect(labels('console', [grant('platform_admin', '*')])).toEqual([
      'Overview',
      'Staff and roles',
      'Audit log',
      'Feature flags',
      'Content releases',
    ]);
    expect(labels('console', [grant('author')])).toEqual([]);
  });
  it('lands people in the first area they can use, or nowhere', () => {
    expect(landingPath([grant('author')])).toBe('/studio');
    expect(landingPath([grant('platform_admin', '*')])).toBe('/studio');
    expect(landingPath([grant('support')])).toBeNull();
    expect(landingPath([])).toBeNull();
  });
});
