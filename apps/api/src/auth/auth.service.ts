import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Clock } from '../common/clock';
import { CLOCK, STORE } from '../common/tokens';
import type { Store } from '../store/store';
import { TokenService } from './token.service';

/** Who a request speaks for. Always derived from a signed token and the server's own rows, never from the request body. */
export interface Principal {
  /** The profile whose data the request may read and write. */
  profileId: string;
  /** Set only for a signed-in account session. */
  accountId: string | null;
  sessionId: string | null;
  /** Set for a device credential (a guest or account-linked device's long-lived token). */
  deviceId: string | null;
}

const refuse = (why: string) => new UnauthorizedException(why);

@Injectable()
export class AuthService {
  constructor(
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(STORE) private readonly store: Store,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Resolves a bearer token to a principal, or throws 401. Revocation is checked here on every request. */
  async resolve(token: string): Promise<Principal> {
    const claims = this.tokens.verifyClaims(token);
    if (!claims || claims.expired) throw refuse('Invalid or expired token');

    if (claims.sid) {
      const session = await this.store.findSession(claims.sid);
      if (!session || session.revokedAt || session.expiresAt <= this.clock.now())
        throw refuse('Invalid or expired token');
      const account = await this.store.findAccount(session.accountId);
      if (!account) throw refuse('Invalid or expired token');
      return {
        profileId: account.profileId,
        accountId: account.id,
        sessionId: session.id,
        deviceId: null,
      };
    }

    let profileId = claims.pid;
    if (claims.did) {
      const device = await this.store.getDevice(claims.did);
      if (!device || device.revokedAt) throw refuse('Invalid or expired token');
      // A device credential speaks for the profile the device was registered to, and for no other.
      if (device.profileId !== claims.pid) throw refuse('Invalid or expired token');
      profileId = device.profileId;
    }
    const standing = await this.store.profileStanding(profileId);
    if (standing.kind === 'missing') throw refuse('Invalid or expired token');
    if (standing.kind === 'alias') throw refuse('Profile was merged into an account: sign in');
    // A token that predates device credentials cannot be revoked per device, so once the profile belongs to an account
    // the device must renew into a revocable credential.
    if (standing.accountId && !claims.did) throw refuse('Device credential must be renewed');
    return { profileId, accountId: null, sessionId: null, deviceId: claims.did ?? null };
  }
}
