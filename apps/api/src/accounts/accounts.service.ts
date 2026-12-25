import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthResponse, MergeResponse } from '@chordially/contracts';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { TokenService } from '../auth/token.service';
import type { CommerceStore } from '../commerce/commerce.store';
import type { Clock } from '../common/clock';
import { CLOCK, COMMERCE_STORE, CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { DUMMY_HASH, hashPassword, randomToken, sha256, verifyPassword } from '../platform/crypto';
import { ProgressService } from '../progress/progress.service';
import type { AccountRecord, SessionRecord, Store } from '../store/store';

export interface IssuedSession {
  body: AuthResponse;
  /** The refresh token for the HttpOnly cookie. It is never in the response body. */
  refreshToken: string;
}

const DAY = 86_400_000;
const generic = () => new UnauthorizedException('Invalid credentials');

/** A short, printable description of the client for the session list. Never used to decide anything. */
const labelOf = (ua: string | undefined) =>
  // eslint-disable-next-line no-control-regex
  ua ? ua.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80) : null;

/** The presented token belongs to a session that is over for good, so the browser may drop its cookie. */
export class SessionEnded extends UnauthorizedException {
  constructor() {
    super('Invalid session');
  }
}

@Injectable()
export class AccountsService {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ProgressService) private readonly progress: ProgressService,
    @Inject(COMMERCE_STORE) private readonly commerce: CommerceStore,
  ) {}

  private sessionExpiry() {
    return new Date(this.clock.now().getTime() + this.config.ACCOUNT_SESSION_DAYS * DAY);
  }

  private async open(
    account: AccountRecord,
    userAgent: string | undefined,
  ): Promise<IssuedSession> {
    const now = this.clock.now();
    const refreshToken = randomToken(32);
    const session: SessionRecord = {
      id: randomUUID(),
      accountId: account.id,
      refreshHash: sha256(refreshToken),
      retiredHashes: [],
      rotatedAt: null,
      createdAt: now,
      lastUsedAt: now,
      expiresAt: this.sessionExpiry(),
      revokedAt: null,
      label: labelOf(userAgent),
    };
    await this.store.createSession(session);
    return { body: this.body(account, session.id), refreshToken };
  }

  private body(account: AccountRecord, sessionId: string): AuthResponse {
    const { token, expiresAt } = this.tokens.issue(account.profileId, {
      sessionId,
      ttlMs: this.config.ACCOUNT_ACCESS_MINUTES * 60_000,
    });
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      profileId: account.profileId,
      account: { id: account.id, email: account.email },
    };
  }

  async register(
    email: string,
    password: string,
    guestToken: string | undefined,
    userAgent: string | undefined,
  ): Promise<IssuedSession> {
    // A guest profile is linked only on proof: a token this server signed, for a live guest credential.
    let guestProfileId: string | undefined;
    if (guestToken !== undefined) {
      const guest = await this.auth.resolve(guestToken).catch(() => null);
      if (!guest || guest.accountId)
        throw new UnauthorizedException('Guest credential is not valid');
      guestProfileId = guest.profileId;
    }
    const account: Omit<AccountRecord, 'profileId'> = {
      id: randomUUID(),
      email,
      passwordHash: await hashPassword(password),
      failedLogins: 0,
      lockedUntil: null,
      createdAt: this.clock.now(),
    };
    const result = await this.store.createAccount(
      account,
      guestProfileId ? { guestProfileId } : { newProfileId: randomUUID() },
    );
    if (result === 'email_taken') {
      await this.audit.record({
        actorType: 'anonymous',
        actorId: null,
        action: 'account.registration_refused',
        targetType: 'email',
        targetId: sha256(email).slice(0, 16),
        metadata: { reason: 'email_taken' },
      });
      // The caller learns that these details cannot be used, which is unavoidable without email verification (D-07).
      throw new ConflictException('Registration could not be completed');
    }
    if (result === 'profile_unavailable')
      throw new ConflictException('Guest profile cannot be linked to a new account');
    const stored = await this.store.findAccount(account.id);
    if (!stored) throw new Error('Account vanished after creation');
    await this.audit.record({
      actorType: 'learner',
      actorId: stored.id,
      action: 'account.registered',
      targetType: 'account',
      targetId: stored.id,
      metadata: { guestLinked: guestProfileId !== undefined },
    });
    return this.open(stored, userAgent);
  }

  async login(
    email: string,
    password: string,
    userAgent: string | undefined,
  ): Promise<IssuedSession> {
    const account = await this.store.findAccountByEmail(email);
    const now = this.clock.now();
    // The same work happens whether or not the account exists, so timing does not reveal it.
    const ok = await verifyPassword(password, account?.passwordHash ?? DUMMY_HASH);
    const locked = !!account?.lockedUntil && account.lockedUntil > now;
    if (!account || locked || !ok) {
      if (account && !locked)
        await this.store.recordLoginFailure(
          account.id,
          this.config.ACCOUNT_MAX_FAILED_LOGINS,
          new Date(now.getTime() + this.config.ACCOUNT_LOCKOUT_MINUTES * 60_000),
          now,
        );
      await this.audit.record({
        actorType: 'anonymous',
        actorId: null,
        action: 'account.login_failed',
        targetType: 'email',
        targetId: sha256(email).slice(0, 16),
        metadata: { locked },
      });
      throw generic();
    }
    await this.store.clearLoginFailures(account.id);
    await this.audit.record({
      actorType: 'learner',
      actorId: account.id,
      action: 'account.login',
      targetType: 'account',
      targetId: account.id,
    });
    return this.open(account, userAgent);
  }

  /** Rotates the refresh token. A rotated token shown again after the grace period is theft: the session is revoked. */
  async refresh(refreshToken: string | undefined): Promise<IssuedSession> {
    if (!refreshToken) throw new UnauthorizedException('Invalid session');
    const hash = sha256(refreshToken);
    const now = this.clock.now();
    const session = await this.store.findSessionByRefreshHash(hash);
    // A token this server never issued is refused and left alone: cookies are shared by every port of a host, so it
    // may be the live cookie of another server there, which clearing it would sign out.
    if (!session) throw new UnauthorizedException('Invalid session');
    if (session.revokedAt || session.expiresAt <= now) throw new SessionEnded();
    if (session.refreshHash !== hash) {
      // The newest retired token, shown soon after rotating, is a lost response. Any other retired token is reuse.
      const withinGrace =
        session.retiredHashes[session.retiredHashes.length - 1] === hash &&
        session.rotatedAt !== null &&
        now.getTime() - session.rotatedAt.getTime() <=
          this.config.REFRESH_REUSE_GRACE_SECONDS * 1000;
      if (!withinGrace) {
        await this.store.revokeSession(session.accountId, session.id, now);
        await this.audit.record({
          actorType: 'learner',
          actorId: session.accountId,
          action: 'session.reuse_detected',
          targetType: 'session',
          targetId: session.id,
        });
        throw new SessionEnded();
      }
      // Just rotated: the browser already holds, or is about to receive, the replacement cookie.
      throw new UnauthorizedException('Invalid session');
    }
    const account = await this.store.findAccount(session.accountId);
    if (!account) throw new SessionEnded();
    const next = randomToken(32);
    const rotated = await this.store.rotateSession(
      session.id,
      hash,
      sha256(next),
      now,
      this.sessionExpiry(),
    );
    // A concurrent refresh with the same token won; this one must retry with the cookie the winner set.
    if (rotated === 'lost_race') throw new UnauthorizedException('Invalid session');
    return { body: this.body(account, session.id), refreshToken: next };
  }

  /** Ends the session the cookie or the access token names. Always succeeds from the caller's point of view. */
  async logout(refreshToken: string | undefined, accountId?: string, sessionId?: string) {
    const now = this.clock.now();
    let target: { accountId: string; id: string } | undefined;
    if (accountId && sessionId) target = { accountId, id: sessionId };
    else if (refreshToken) {
      const s = await this.store.findSessionByRefreshHash(sha256(refreshToken));
      if (s) target = { accountId: s.accountId, id: s.id };
    }
    if (target && (await this.store.revokeSession(target.accountId, target.id, now)))
      await this.audit.record({
        actorType: 'learner',
        actorId: target.accountId,
        action: 'session.logout',
        targetType: 'session',
        targetId: target.id,
      });
  }

  /**
   * Attaches the guest profile the caller proves control of to the signed-in account (SAD 15.3). The proof is a live
   * guest credential; no id in the request body is trusted. Repeating it is a no-op that still reconciles progress.
   */
  async mergeGuest(accountId: string, guestToken: string): Promise<MergeResponse> {
    const guest = await this.auth.resolve(guestToken).catch(() => null);
    if (!guest || guest.accountId) throw new UnauthorizedException('Guest credential is not valid');
    const result = await this.store.mergeGuest(accountId, guest.profileId, this.clock.now());
    if (result.status === 'refused') {
      await this.audit.record({
        actorType: 'learner',
        actorId: accountId,
        action: 'guest.merge_refused',
        targetType: 'profile',
        targetId: guest.profileId,
        metadata: { reason: result.reason },
      });
      throw new ConflictException('This guest data cannot be attached to this account');
    }
    // Progress is a replay of the union; record where each objective stands now. Safe to repeat after a failure.
    await this.progress.recordTransitions(result.canonicalProfileId, 'merge');
    if (result.status === 'merged')
      await this.audit.record({
        actorType: 'learner',
        actorId: accountId,
        action: 'guest.merged',
        targetType: 'profile',
        targetId: guest.profileId,
        metadata: { into: result.canonicalProfileId },
      });
    return { status: result.status, profileId: result.canonicalProfileId };
  }

  async account(accountId: string) {
    const a = await this.store.findAccount(accountId);
    if (!a) throw new NotFoundException('Account not found');
    return a;
  }

  async sessions(accountId: string, currentId: string) {
    const rows = await this.store.listSessions(accountId, this.clock.now());
    return rows.map((s) => ({
      id: s.id,
      label: s.label,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      current: s.id === currentId,
    }));
  }

  async revokeSession(accountId: string, sessionId: string) {
    // Not found and not yours look the same, so session ids cannot be probed.
    if (!(await this.store.revokeSession(accountId, sessionId, this.clock.now())))
      throw new NotFoundException('Session not found');
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'session.revoked',
      targetType: 'session',
      targetId: sessionId,
    });
  }

  async revokeOtherSessions(accountId: string, currentId: string) {
    const n = await this.store.revokeSessions(accountId, this.clock.now(), currentId);
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'session.revoked_others',
      targetType: 'account',
      targetId: accountId,
      metadata: { count: n },
    });
    return n;
  }

  async devices(profileId: string) {
    return (await this.store.listDevices(profileId)).map((d) => ({
      id: d.id,
      createdAt: d.createdAt.toISOString(),
      revokedAt: d.revokedAt?.toISOString() ?? null,
    }));
  }

  async revokeDevice(accountId: string, profileId: string, deviceId: string) {
    if (!(await this.store.revokeDevice(profileId, deviceId, this.clock.now())))
      throw new NotFoundException('Device not found');
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'device.revoked',
      targetType: 'device',
      targetId: deviceId,
    });
  }

  /** Step-up for export and deletion: the password is asked for again, with the same lockout as sign-in. */
  private async confirmPassword(account: AccountRecord, password: string) {
    const now = this.clock.now();
    const locked = !!account.lockedUntil && account.lockedUntil > now;
    const ok = await verifyPassword(password, account.passwordHash);
    if (locked || !ok) {
      if (!locked)
        await this.store.recordLoginFailure(
          account.id,
          this.config.ACCOUNT_MAX_FAILED_LOGINS,
          new Date(now.getTime() + this.config.ACCOUNT_LOCKOUT_MINUTES * 60_000),
          now,
        );
      throw new UnauthorizedException('Password confirmation failed');
    }
  }

  /** Everything held about the learner, in one document. Contains no hash, token or secret. */
  async exportData(accountId: string, password: string) {
    const account = await this.account(accountId);
    await this.confirmPassword(account, password);
    const profileId = account.profileId;
    const [evidence, progress, transitions, completions, devices, sessions] = await Promise.all([
      this.store.listEvidence(profileId),
      this.progress.forProfile(profileId),
      this.store.listTransitions(profileId),
      this.store.listCompletions(profileId),
      this.devices(profileId),
      this.store.listSessions(accountId, this.clock.now()),
    ]);
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'account.exported',
      targetType: 'account',
      targetId: accountId,
      metadata: { evidence: evidence.length },
    });
    return {
      exportedAt: this.clock.now().toISOString(),
      account: { id: account.id, email: account.email, createdAt: account.createdAt.toISOString() },
      profileId,
      devices,
      sessions: sessions.map((s) => ({
        id: s.id,
        label: s.label,
        createdAt: s.createdAt.toISOString(),
        lastUsedAt: s.lastUsedAt.toISOString(),
      })),
      wallet: (await this.commerce.getWallet(accountId)) ?? null,
      purchases: await this.commerce.listPurchases(accountId),
      evidence: evidence.map(({ batchId: _b, ...e }) => e),
      progress,
      transitions,
      lessonCompletions: completions.map((c) => ({
        lessonId: c.lessonId,
        releaseId: c.releaseId || null,
        completedAt: c.completedAt.toISOString(),
        stepsDone: c.stepsDone,
      })),
    };
  }

  /** Deletes the account and everything it owns. The audit trail keeps the account id and what happened, nothing else. */
  async erase(accountId: string, password: string) {
    const account = await this.account(accountId);
    await this.confirmPassword(account, password);
    // The wallet link, payment attempts and purchases belong to the account and go with it. The ledger keeps the
    // payment itself, which this platform cannot remove.
    await this.commerce.eraseAccount(accountId);
    const gone = await this.store.eraseAccount(accountId);
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'account.deleted',
      targetType: 'account',
      targetId: accountId,
      metadata: gone,
    });
    return gone;
  }
}
