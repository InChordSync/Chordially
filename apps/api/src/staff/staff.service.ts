import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Assignment, Role } from '../access/permissions';
import { FlagsService } from '../flags/flags.service';
import { AuditService } from '../audit/audit.service';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, PLATFORM_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import {
  DUMMY_HASH,
  hashPassword,
  randomToken,
  SecretBox,
  sha256,
  verifyPassword,
} from '../platform/crypto';
import type {
  AssignmentRecord,
  PlatformStore,
  SessionRecord,
  StaffRecord,
} from '../platform/platform.store';
import { newTotpSecret, otpauthUri, verifyTotp } from '../platform/totp';

/** The Console flag that waives staff MFA. Off, or never set, means MFA is required. */
export const MFA_WAIVER_FLAG = 'staff.mfa.waived';

export interface StaffContext {
  staff: StaffRecord;
  session: SessionRecord;
  assignments: Assignment[];
}

@Injectable()
export class StaffService implements OnModuleInit {
  private readonly box: SecretBox;
  constructor(
    @Inject(PLATFORM_STORE) private readonly store: PlatformStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FlagsService) private readonly flags: FlagsService,
  ) {
    this.box = new SecretBox(config.TOKEN_SECRET);
  }

  /**
   * Whether staff multi-factor authentication is switched off for everyone. Both must hold: the operator allows it in
   * configuration and an administrator turned the `staff.mfa.waived` flag on. Anything else, including an unset flag, a
   * flag that cannot be read, or `forbidden` configuration, keeps MFA mandatory.
   */
  async mfaWaived(): Promise<boolean> {
    if (this.config.STAFF_MFA_WAIVER !== 'allowed') return false;
    return this.flags.isEnabled(MFA_WAIVER_FLAG);
  }

  /** Seeds the first administrator from configuration, only when that account does not exist. */
  async onModuleInit() {
    const { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: password } = this.config;
    if (!email || !password || (await this.store.findStaffByEmail(email.toLowerCase()))) return;
    const staff = await this.create(email, password, null, 'bootstrap');
    await this.assign(staff.id, 'platform_admin', '*', null, null, 'bootstrap');
  }

  async create(
    email: string,
    password: string,
    actorId: string | null,
    reason: string,
  ): Promise<StaffRecord> {
    const normalised = email.trim().toLowerCase();
    if (await this.store.findStaffByEmail(normalised))
      throw new ConflictException('Staff account already exists');
    const rec: StaffRecord = {
      id: randomUUID(),
      email: normalised,
      passwordHash: await hashPassword(password),
      totpSecretEnc: null,
      totpLastCounter: null,
      mfaEnrolledAt: null,
      disabledAt: null,
      failedLogins: 0,
      lockedUntil: null,
      createdAt: this.clock.now(),
    };
    await this.store.transact(async (tx) => {
      await tx.createStaff(rec);
      await this.audit.recordIn(tx, {
        actorType: actorId ? 'staff' : 'system',
        actorId,
        action: 'staff.created',
        targetType: 'staff',
        targetId: rec.id,
        reason,
        metadata: { email: normalised },
      });
    });
    return rec;
  }

  async assign(
    staffId: string,
    role: Role,
    subjectId: string,
    expiresAt: Date | null,
    grantedBy: string | null,
    reason: string,
  ) {
    const target = await this.store.findStaff(staffId);
    if (!target) throw new NotFoundException('Staff account not found');
    if (target.disabledAt) throw new ConflictException('staff_disabled');
    const rec: AssignmentRecord = {
      id: randomUUID(),
      staffId,
      role,
      subjectId,
      expiresAt,
      grantedBy: grantedBy ?? 'system',
      reason,
      createdAt: this.clock.now(),
      revokedAt: null,
    };
    await this.store.transact(async (tx) => {
      await tx.addAssignment(rec);
      await this.audit.recordIn(tx, {
        actorType: grantedBy ? 'staff' : 'system',
        actorId: grantedBy,
        action: 'role.assigned',
        targetType: 'staff',
        targetId: staffId,
        reason,
        metadata: {
          assignmentId: rec.id,
          role,
          subjectId,
          expiresAt: expiresAt?.toISOString() ?? null,
        },
      });
    });
    return rec;
  }

  /**
   * True when the change removes the last enabled account with MFA that holds platform administration across every
   * subject. Used to refuse a revocation or disabling that would lock everyone out of the Console.
   */
  private async wouldOrphanAdministration(
    tx: PlatformStore,
    without: { assignmentId?: string; staffId?: string },
  ) {
    return (await this.administered(tx, {})) && !(await this.administered(tx, without));
  }

  private async administered(
    tx: PlatformStore,
    without: { assignmentId?: string; staffId?: string },
  ) {
    const now = this.clock.now();
    const staff = new Map((await tx.listStaff()).map((s) => [s.id, s]));
    return (await tx.listAssignments()).some((a) => {
      const holder = staff.get(a.staffId);
      return (
        a.role === 'platform_admin' &&
        a.subjectId === '*' &&
        !a.revokedAt &&
        (!a.expiresAt || a.expiresAt > now) &&
        a.id !== without.assignmentId &&
        a.staffId !== without.staffId &&
        !!holder &&
        !holder.disabledAt &&
        !!holder.mfaEnrolledAt
      );
    });
  }

  findAssignment(id: string) {
    return this.store.listAssignments().then((all) => all.find((a) => a.id === id));
  }

  async revokeAssignment(id: string, actorId: string, reason: string) {
    await this.store.transact(async (tx) => {
      if (await this.wouldOrphanAdministration(tx, { assignmentId: id }))
        throw new ConflictException('last_global_admin');
      if (!(await tx.revokeAssignment(id, this.clock.now())))
        throw new NotFoundException('Assignment not found or already revoked');
      await this.audit.recordIn(tx, {
        actorType: 'staff',
        actorId,
        action: 'role.revoked',
        targetType: 'assignment',
        targetId: id,
        reason,
      });
    });
  }

  async disable(staffId: string, actorId: string, reason: string) {
    if (!(await this.store.findStaff(staffId)))
      throw new NotFoundException('Staff account not found');
    const now = this.clock.now();
    await this.store.transact(async (tx) => {
      if (await this.wouldOrphanAdministration(tx, { staffId }))
        throw new ConflictException('last_global_admin');
      await tx.updateStaff(staffId, { disabledAt: now });
      await tx.revokeSessionsFor(staffId, now);
      await this.audit.recordIn(tx, {
        actorType: 'staff',
        actorId,
        action: 'staff.disabled',
        targetType: 'staff',
        targetId: staffId,
        reason,
      });
    });
  }

  /** Password sign-in. The session it returns cannot reach Studio or Console until MFA is completed. */
  async login(email: string, password: string) {
    const now = this.clock.now();
    const staff = await this.store.findStaffByEmail(email.trim().toLowerCase());
    const ok = await verifyPassword(password, staff?.passwordHash ?? DUMMY_HASH);
    const locked = !!staff?.lockedUntil && staff.lockedUntil > now;
    if (!staff || !ok || staff.disabledAt || locked) {
      if (staff && !locked && !staff.disabledAt) {
        const failed = staff.failedLogins + 1;
        const lock = failed >= this.config.STAFF_MAX_FAILED_LOGINS;
        await this.store.updateStaff(staff.id, {
          failedLogins: lock ? 0 : failed,
          lockedUntil: lock
            ? new Date(now.getTime() + this.config.STAFF_LOCKOUT_MINUTES * 60_000)
            : null,
        });
      }
      await this.audit.record({
        actorType: 'anonymous',
        actorId: staff?.id ?? null,
        action: 'staff.login.failed',
        targetType: 'staff',
        targetId: staff?.id ?? 'unknown',
        metadata: {
          reason: !staff
            ? 'unknown'
            : staff.disabledAt
              ? 'disabled'
              : locked
                ? 'locked'
                : 'bad_password',
        },
      });
      // One message for every cause, so the response does not reveal which accounts exist.
      throw new UnauthorizedException('Invalid credentials');
    }
    // With MFA enrolled the counter is cleared only by a correct code, so signing in again cannot reset the
    // attempts an attacker with the password has spent guessing codes.
    if (!staff.mfaEnrolledAt)
      await this.store.updateStaff(staff.id, { failedLogins: 0, lockedUntil: null });
    const token = randomToken();
    const session: SessionRecord = {
      id: randomUUID(),
      staffId: staff.id,
      tokenHash: sha256(token),
      mfaVerified: false,
      createdAt: now,
      expiresAt: new Date(now.getTime() + this.config.STAFF_SESSION_HOURS * 3_600_000),
      revokedAt: null,
    };
    await this.store.createSession(session);
    const waived = await this.mfaWaived();
    await this.audit.record({
      actorType: 'staff',
      actorId: staff.id,
      action: 'staff.login.succeeded',
      targetType: 'session',
      targetId: session.id,
      // A sign-in that skipped MFA because an administrator waived it says so in the audit trail.
      ...(waived ? { metadata: { mfaWaived: true } } : {}),
    });
    return {
      sessionToken: token,
      expiresAt: session.expiresAt.toISOString(),
      mfa: staff.mfaEnrolledAt ? ('verify_required' as const) : ('enrol_required' as const),
    };
  }

  async resolve(token: string): Promise<StaffContext | null> {
    const session = await this.store.findSessionByTokenHash(sha256(token));
    const now = this.clock.now();
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    const staff = await this.store.findStaff(session.staffId);
    if (!staff || staff.disabledAt) return null;
    const assignments = (await this.store.listAssignments(staff.id)).map((a) => ({
      role: a.role,
      subjectId: a.subjectId,
      expiresAt: a.expiresAt,
      revokedAt: a.revokedAt,
    }));
    return { staff, session, assignments };
  }

  /** Starts enrolment: stores a sealed seed that has no effect until a valid code confirms it. */
  async beginEnrolment(ctx: StaffContext) {
    if (ctx.staff.mfaEnrolledAt) throw new ConflictException('MFA is already enrolled');
    const secret = newTotpSecret();
    await this.store.updateStaff(ctx.staff.id, {
      totpSecretEnc: this.box.seal(secret),
      totpLastCounter: null,
    });
    return { secret, otpauthUri: otpauthUri(secret, ctx.staff.email) };
  }

  async confirmEnrolment(ctx: StaffContext, code: string) {
    if (ctx.staff.mfaEnrolledAt) throw new ConflictException('MFA is already enrolled');
    if (!ctx.staff.totpSecretEnc) throw new ConflictException('Start enrolment first');
    const counter = verifyTotp(
      this.box.open(ctx.staff.totpSecretEnc),
      code,
      this.clock.now().getTime(),
      null,
    );
    if (counter === null) throw new ForbiddenException('invalid_code');
    await this.store.updateStaff(ctx.staff.id, {
      mfaEnrolledAt: this.clock.now(),
      totpLastCounter: counter,
    });
    await this.store.updateSession(ctx.session.id, { mfaVerified: true });
    await this.audit.record({
      actorType: 'staff',
      actorId: ctx.staff.id,
      action: 'staff.mfa.enrolled',
      targetType: 'staff',
      targetId: ctx.staff.id,
    });
  }

  async verifyMfa(ctx: StaffContext, code: string) {
    if (!ctx.staff.mfaEnrolledAt || !ctx.staff.totpSecretEnc)
      throw new ForbiddenException('mfa_enrolment_required');
    const now = this.clock.now();
    if (ctx.staff.lockedUntil && ctx.staff.lockedUntil > now)
      throw new ForbiddenException('locked');
    const counter = verifyTotp(
      this.box.open(ctx.staff.totpSecretEnc),
      code,
      this.clock.now().getTime(),
      ctx.staff.totpLastCounter,
    );
    if (counter === null) {
      await this.audit.record({
        actorType: 'staff',
        actorId: ctx.staff.id,
        action: 'staff.mfa.failed',
        targetType: 'session',
        targetId: ctx.session.id,
      });
      // Failed codes count towards the same lockout as failed passwords (SEC-010: abuse-resistant sign-in).
      const failed = ctx.staff.failedLogins + 1;
      const lock = failed >= this.config.STAFF_MAX_FAILED_LOGINS;
      await this.store.updateStaff(ctx.staff.id, {
        failedLogins: lock ? 0 : failed,
        lockedUntil: lock
          ? new Date(now.getTime() + this.config.STAFF_LOCKOUT_MINUTES * 60_000)
          : null,
      });
      if (lock) {
        await this.store.revokeSessionsFor(ctx.staff.id, now);
        await this.audit.record({
          actorType: 'staff',
          actorId: ctx.staff.id,
          action: 'staff.locked',
          targetType: 'staff',
          targetId: ctx.staff.id,
          metadata: { cause: 'mfa_failures' },
        });
      }
      throw new ForbiddenException('invalid_code');
    }
    await this.store.updateStaff(ctx.staff.id, {
      totpLastCounter: counter,
      failedLogins: 0,
      lockedUntil: null,
    });
    await this.store.updateSession(ctx.session.id, { mfaVerified: true });
    await this.audit.record({
      actorType: 'staff',
      actorId: ctx.staff.id,
      action: 'staff.mfa.verified',
      targetType: 'session',
      targetId: ctx.session.id,
    });
  }

  /**
   * Resumes a session from the token a browser kept in its HttpOnly cookie. Refused like any other bad token when the
   * session is missing, expired, revoked or its account is disabled. The session, its expiry and its MFA state are
   * exactly as they were, so a resume can never skip a step the session had not completed.
   */
  async resume(token: string | undefined) {
    const ctx = token ? await this.resolve(token) : null;
    if (!ctx || !token) throw new UnauthorizedException('Invalid or expired session');
    await this.audit.record({
      actorType: 'staff',
      actorId: ctx.staff.id,
      action: 'staff.session.resumed',
      targetType: 'session',
      targetId: ctx.session.id,
    });
    return {
      sessionToken: token,
      expiresAt: ctx.session.expiresAt.toISOString(),
      mfa: ctx.session.mfaVerified
        ? ('verified' as const)
        : ctx.staff.mfaEnrolledAt
          ? ('verify_required' as const)
          : ('enrol_required' as const),
    };
  }

  async logout(ctx: StaffContext) {
    await this.store.updateSession(ctx.session.id, { revokedAt: this.clock.now() });
    await this.audit.record({
      actorType: 'staff',
      actorId: ctx.staff.id,
      action: 'staff.logout',
      targetType: 'session',
      targetId: ctx.session.id,
    });
  }

  listStaff() {
    return this.store.listStaff();
  }
  listAssignments(staffId?: string) {
    return this.store.listAssignments(staffId);
  }
}
