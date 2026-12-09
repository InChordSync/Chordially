import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { STORE } from '../common/tokens';
import type { Store } from '../store/store';
import { TokenService } from './token.service';

export interface AuthedRequest {
  headers: Record<string, string | undefined>;
  profileId?: string;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(STORE) private readonly store: Store,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers['authorization'];
    const match = header ? /^Bearer (\S+)$/.exec(header) : null;
    const profileId = match ? this.tokens.verify(match[1] as string) : null;
    if (!profileId || !(await this.store.profileExists(profileId)))
      throw new UnauthorizedException('Invalid or expired token');
    req.profileId = profileId;
    return true;
  }
}
