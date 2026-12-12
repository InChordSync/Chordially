import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PRE_MFA_KEY, REQUIRES_KEY } from '../access/decorators';
import { can, canAny } from '../access/permissions';
import type { Permission } from '../access/permissions';
import { CLOCK } from '../common/tokens';
import type { Clock } from '../common/clock';
import { StaffService } from './staff.service';
import type { StaffContext } from './staff.service';

export interface StaffRequest {
  headers: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  query?: Record<string, unknown>;
  body?: unknown;
  staff?: StaffContext;
}

/**
 * Authenticates a staff session, enforces MFA, and checks the route's permission in the right subject scope.
 * Missing, expired or revoked sessions are 401; a session without MFA, or without the permission, is 403.
 */
@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    @Inject(StaffService) private readonly staff: StaffService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<StaffRequest>();
    const match = /^Bearer (\S+)$/.exec(req.headers['authorization'] ?? '');
    const ctx = match ? await this.staff.resolve(match[1] as string) : null;
    if (!ctx) throw new UnauthorizedException('Invalid or expired session');
    req.staff = ctx;

    const targets = [context.getHandler(), context.getClass()];
    const preMfa = this.reflector.getAllAndOverride<boolean>(PRE_MFA_KEY, targets) === true;
    if (!preMfa && !ctx.session.mfaVerified && !(await this.staff.mfaWaived()))
      throw new ForbiddenException('mfa_required');

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      REQUIRES_KEY,
      targets,
    );
    if (permission) {
      const subject = [
        req.params?.['subjectId'],
        req.query?.['subjectId'],
        (req.body as { subjectId?: unknown } | undefined)?.subjectId,
      ].find((v): v is string => typeof v === 'string');
      const now = this.clock.now();
      const allowed = subject
        ? can(ctx.assignments, permission, subject, now)
        : canAny(ctx.assignments, permission, now);
      if (!allowed) throw new ForbiddenException('forbidden');
    }
    return true;
  }
}
