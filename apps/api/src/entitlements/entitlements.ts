import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthedRequest } from '../auth/auth.guard';

/** R0 has a single entitlement. Paid plans (R2) add entries here without touching the gated paths. */
export const ENTITLEMENTS = ['free'] as const;
export type Entitlement = (typeof ENTITLEMENTS)[number];

/** Every learner profile holds "free". Called from one place so plans can later change the answer. */
export function entitlementsFor(_profileId: string): readonly Entitlement[] {
  return ['free'];
}

const KEY = 'requires-entitlement';
export const RequiresEntitlement = (e: Entitlement) => SetMetadata(KEY, e);

/** Run after AuthGuard. A gated path without the entitlement is refused with 403. */
@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const needed = this.reflector.getAllAndOverride<Entitlement | undefined>(KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!needed) return true;
    const profileId = context.switchToHttp().getRequest<AuthedRequest>().profileId;
    if (!profileId || !entitlementsFor(profileId).includes(needed))
      throw new ForbiddenException('entitlement_required');
    return true;
  }
}
