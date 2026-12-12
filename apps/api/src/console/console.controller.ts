import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Requires } from '../access/decorators';
import { can, canAny, canGlobally, ROLES } from '../access/permissions';
import type { Permission } from '../access/permissions';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, CONTENT_STORE, METRICS, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import type { ContentStore } from '../lifecycle/content.store';
import type { Metrics } from '../observability/observability';
import type { AuditRecord } from '../platform/platform.store';
import type { Store } from '../store/store';
import { AuditService } from '../audit/audit.service';
import { fromZod } from '../common/problem.filter';
import { FlagsService } from '../flags/flags.service';
import { StaffGuard } from '../staff/staff.guard';
import type { StaffRequest } from '../staff/staff.guard';
import { MFA_WAIVER_FLAG, StaffService } from '../staff/staff.service';
import type { StaffContext } from '../staff/staff.service';

/** Every administrative action carries a reason that lands in the audit log. */
const Reason = z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500);
const CreateStaff = z
  .object({
    email: z.string().email().max(254),
    password: z.string().min(12).max(200),
    reason: Reason,
  })
  .strict();
const Assign = z
  .object({
    role: z.enum(ROLES),
    subjectId: z.string().min(1).max(64),
    expiresAt: z.string().datetime().optional(),
    reason: Reason,
  })
  .strict();
const WithReason = z.object({ reason: Reason }).strict();
const SetFlag = z
  .object({ enabled: z.boolean(), description: z.string().max(300).optional(), reason: Reason })
  .strict();
const FlagKey = z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/);
const AuditQ = z.object({
  actorId: z.string().optional(),
  action: z.string().optional(),
  targetType: z.string().optional(),
  targetId: z.string().optional(),
  subjectId: z.string().min(1).max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  beforeId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw fromZod(r.error);
  return r.data;
};
const actor = (req: StaffRequest) => (req.staff as StaffContext).staff.id;
const ctxOf = (req: StaffRequest) => req.staff as StaffContext;

/** Platform-wide actions need the permission across every subject; a subject-scoped grant is not enough. */
function requireGlobal(req: StaffRequest, permission: Permission, now: Date) {
  if (!canGlobally(ctxOf(req).assignments, permission, now))
    throw new ForbiddenException('global_scope_required');
}

const PERSONAL_KEYS = new Set(['email']);
const maskEmail = (v: unknown) => {
  if (typeof v !== 'string') return '[redacted]';
  const at = v.indexOf('@');
  return at > 0 ? `${v[0]}***${v.slice(at)}` : '[redacted]';
};
/**
 * The audit log is shown, never changed. Personal data recorded in an entry's metadata (an email address) is masked
 * in search results; ids stay so an investigation can follow them. Entries never hold note or finding text.
 */
export function redactAudit(e: AuditRecord) {
  const metadata: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e.metadata))
    metadata[k] = PERSONAL_KEYS.has(k) ? maskEmail(v) : v;
  return { ...e, metadata, at: e.at.toISOString() };
}

/** Operations Console API (R0 baseline): staff and role administration, audit search, feature flags. */
@Controller('v1/console')
@UseGuards(StaffGuard)
export class ConsoleController {
  constructor(
    @Inject(StaffService) private readonly staff: StaffService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FlagsService) private readonly flags: FlagsService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(STORE) private readonly learnerStore: Store,
    @Inject(CONTENT_STORE) private readonly content: ContentStore,
    @Inject(METRICS) private readonly metrics: Metrics,
  ) {}

  /**
   * Platform overview: health, the live content release, request metrics and, for each section the caller may see,
   * staff, flags and recent audit events. Read-only: the Console has no destructive operations controls.
   */
  @Get('overview')
  async overview(@Req() req: StaffRequest) {
    const { assignments } = ctxOf(req);
    const now = this.clock.now();
    if (
      !canAny(assignments, 'staff.manage', now) &&
      !canAny(assignments, 'audit.read', now) &&
      !canAny(assignments, 'flags.manage', now)
    )
      throw new ForbiddenException('forbidden');
    let database: 'ok' | 'unavailable' = 'ok';
    try {
      await this.learnerStore.ping();
    } catch {
      database = 'unavailable';
    }
    const subjectId = this.config.ACTIVE_SUBJECT_ID;
    const unitId = this.config.ACTIVE_UNIT_ID;
    const content = can(assignments, 'content.read', subjectId, now)
      ? await this.releaseStatus(subjectId, unitId).catch(() => null)
      : null;
    const global = (p: Permission) => canGlobally(assignments, p, now);
    const [staff, staffAssignments, flags, events] = await Promise.all([
      global('staff.manage') ? this.staff.listStaff() : null,
      global('staff.manage') ? this.staff.listAssignments() : null,
      global('flags.manage') ? this.flags.list() : null,
      global('audit.read') ? this.audit.search({ limit: 10 }) : null,
    ]);
    return {
      generatedAt: now.toISOString(),
      health: {
        api: 'ok' as const,
        database,
        store: this.config.STORE,
        environment: this.config.NODE_ENV,
        contentEnvironment: this.config.CONTENT_ENVIRONMENT,
        uptimeSeconds: Math.round(process.uptime()),
        node: process.version,
      },
      metrics: this.metrics.summary(),
      content,
      staff: staff && {
        total: staff.length,
        disabled: staff.filter((s) => s.disabledAt).length,
        withoutMfa: staff.filter((s) => !s.disabledAt && !s.mfaEnrolledAt).length,
        expiringAssignments: (staffAssignments ?? []).filter(
          (a) =>
            !a.revokedAt &&
            a.expiresAt &&
            a.expiresAt > now &&
            a.expiresAt.getTime() - now.getTime() < 7 * 86_400_000,
        ).length,
      },
      flags: flags && { total: flags.length, enabled: flags.filter((f) => f.enabled).length },
      events: events && events.map(redactAudit),
    };
  }

  private async releaseStatus(subjectId: string, unitId: string) {
    const [releases, pointers] = await Promise.all([
      this.content.listReleases(subjectId),
      this.content.listPointers(subjectId),
    ]);
    const forUnit = releases.filter((r) => r.unitId === unitId);
    const env = (e: 'staging' | 'production') => {
      const p = pointers.find((x) => x.unitId === unitId && x.environment === e);
      const r = p?.releaseId ? forUnit.find((x) => x.id === p.releaseId) : undefined;
      return {
        releaseId: p?.releaseId ?? null,
        sequence: r?.sequence ?? null,
        restoresReleaseId: r?.restoresReleaseId ?? null,
        withdrawn: !!r?.withdrawnAt,
        updatedAt: p?.updatedAt.toISOString() ?? null,
      };
    };
    return {
      subjectId,
      unitId,
      staging: env('staging'),
      production: env('production'),
      releases: forUnit.length,
      withdrawn: forUnit.filter((r) => r.withdrawnAt).length,
      rollbacks: forUnit.filter((r) => r.restoresReleaseId).length,
    };
  }

  @Get('staff')
  @Requires('staff.manage')
  async listStaff(@Req() req: StaffRequest) {
    const [staff, all] = await Promise.all([this.staff.listStaff(), this.staff.listAssignments()]);
    // A subject-scoped administrator sees the roles in the subjects they administer, not every subject's.
    const now = this.clock.now();
    const mine = ctxOf(req).assignments;
    const assignments = all.filter((a) => can(mine, 'staff.manage', a.subjectId, now));
    return {
      staff: staff.map((s) => ({
        id: s.id,
        email: s.email,
        mfaEnrolled: !!s.mfaEnrolledAt,
        disabled: !!s.disabledAt,
        assignments: assignments.filter((a) => a.staffId === s.id && !a.revokedAt),
      })),
    };
  }

  @Post('staff')
  @HttpCode(201)
  @Requires('staff.manage')
  async createStaff(@Body() body: unknown, @Req() req: StaffRequest) {
    requireGlobal(req, 'staff.manage', this.clock.now());
    const b = parse(CreateStaff, body);
    const created = await this.staff.create(b.email, b.password, actor(req), b.reason);
    return { id: created.id, email: created.email };
  }

  @Post('staff/:staffId/assignments')
  @HttpCode(201)
  @Requires('staff.manage')
  async assign(@Param('staffId') staffId: string, @Body() body: unknown, @Req() req: StaffRequest) {
    const b = parse(Assign, body);
    // Nobody grants themselves a role, in any subject: a second administrator must.
    if (staffId === actor(req)) throw new ForbiddenException('self_assignment');
    const rec = await this.staff.assign(
      staffId,
      b.role,
      b.subjectId,
      b.expiresAt ? new Date(b.expiresAt) : null,
      actor(req),
      b.reason,
    );
    return { id: rec.id };
  }

  @Post('assignments/:id/revoke')
  @HttpCode(204)
  @Requires('staff.manage')
  async revoke(@Param('id') id: string, @Body() body: unknown, @Req() req: StaffRequest) {
    const reason = parse(WithReason, body).reason;
    const target = await this.staff.findAssignment(id);
    // An assignment in a subject the caller does not administer is reported as missing.
    if (!target || !can(ctxOf(req).assignments, 'staff.manage', target.subjectId, this.clock.now()))
      throw new NotFoundException('Assignment not found or already revoked');
    await this.staff.revokeAssignment(id, actor(req), reason);
  }

  @Post('staff/:staffId/disable')
  @HttpCode(204)
  @Requires('staff.manage')
  async disable(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    requireGlobal(req, 'staff.manage', this.clock.now());
    const reason = parse(WithReason, body).reason;
    if (staffId === actor(req)) throw new ForbiddenException('self_disable');
    await this.staff.disable(staffId, actor(req), reason);
  }

  @Get('audit')
  @Requires('audit.read')
  async searchAudit(@Query() query: unknown, @Req() req: StaffRequest) {
    const q = parse(AuditQ, query);
    // Readers scoped to one subject search only that subject (the guard has checked it is theirs).
    if (!q.subjectId) requireGlobal(req, 'audit.read', this.clock.now());
    const events = await this.audit.search({
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.targetId ? { targetId: q.targetId } : {}),
      ...(q.subjectId ? { subjectId: q.subjectId } : {}),
      ...(q.from ? { from: new Date(q.from) } : {}),
      ...(q.to ? { to: new Date(q.to) } : {}),
      ...(q.beforeId ? { beforeId: q.beforeId } : {}),
      limit: q.limit ?? 50,
    });
    return {
      events: events.map(redactAudit),
      nextBeforeId:
        events.length === (q.limit ?? 50) ? (events[events.length - 1]?.id ?? null) : null,
    };
  }

  @Get('flags')
  @Requires('flags.manage')
  async listFlags(@Req() req: StaffRequest) {
    requireGlobal(req, 'flags.manage', this.clock.now());
    return { flags: await this.flags.list() };
  }

  @Post('flags/:key')
  @HttpCode(200)
  @Requires('flags.manage')
  async setFlag(@Param('key') key: string, @Body() body: unknown, @Req() req: StaffRequest) {
    requireGlobal(req, 'flags.manage', this.clock.now());
    const b = parse(SetFlag, body);
    const flagKey = parse(FlagKey, key);
    // Switching staff MFA off (this flag on) is the one flag change that weakens sign-in, so it has extra
    // conditions. Switching it back on (the flag off) is always allowed.
    if (flagKey === MFA_WAIVER_FLAG && b.enabled) {
      if (this.config.STAFF_MFA_WAIVER !== 'allowed')
        throw new ConflictException('mfa_waiver_not_allowed');
      // The person switching MFA off must have completed it themselves in this session.
      if (!ctxOf(req).session.mfaVerified) throw new ForbiddenException('mfa_required');
    }
    return this.flags.set(flagKey, b.enabled, b.description, actor(req), b.reason);
  }
}
