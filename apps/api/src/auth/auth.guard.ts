import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';

export interface AuthedRequest {
  headers: Record<string, string | undefined>;
  profileId?: string;
  accountId?: string;
  sessionId?: string;
  deviceId?: string;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers['authorization'];
    const match = header ? /^Bearer (\S+)$/.exec(header) : null;
    if (!match) throw new UnauthorizedException('Invalid or expired token');
    const principal = await this.auth.resolve(match[1] as string);
    req.profileId = principal.profileId;
    if (principal.accountId) req.accountId = principal.accountId;
    if (principal.sessionId) req.sessionId = principal.sessionId;
    if (principal.deviceId) req.deviceId = principal.deviceId;
    return true;
  }
}

/** Run after AuthGuard: the route is for a signed-in account, not a guest device credential. */
@Injectable()
export class AccountGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.accountId || !req.sessionId) throw new ForbiddenException('Sign in required');
    return true;
  }
}
