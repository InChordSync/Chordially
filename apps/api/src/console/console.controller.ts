import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Requires } from '../access/decorators';
import { ROLES } from '../access/permissions';
import { AuditService } from '../audit/audit.service';
import { fromZod } from '../common/problem.filter';
import { FlagsService } from '../flags/flags.service';
import { StaffGuard } from '../staff/staff.guard';
import type { StaffRequest } from '../staff/staff.guard';
import { StaffService } from '../staff/staff.service';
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

/** Operations Console API (R0 baseline): staff and role administration, audit search, feature flags. */
@Controller('v1/console')
@UseGuards(StaffGuard)
export class ConsoleController {
  constructor(
    @Inject(StaffService) private readonly staff: StaffService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FlagsService) private readonly flags: FlagsService,
  ) {}

  @Get('staff')
  @Requires('staff.manage')
  async listStaff() {
    const [staff, assignments] = await Promise.all([
      this.staff.listStaff(),
      this.staff.listAssignments(),
    ]);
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
    const b = parse(CreateStaff, body);
    const created = await this.staff.create(b.email, b.password, actor(req), b.reason);
    return { id: created.id, email: created.email };
  }

  @Post('staff/:staffId/assignments')
  @HttpCode(201)
  @Requires('staff.manage')
  async assign(@Param('staffId') staffId: string, @Body() body: unknown, @Req() req: StaffRequest) {
    const b = parse(Assign, body);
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
    await this.staff.revokeAssignment(id, actor(req), parse(WithReason, body).reason);
  }

  @Post('staff/:staffId/disable')
  @HttpCode(204)
  @Requires('staff.manage')
  async disable(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    await this.staff.disable(staffId, actor(req), parse(WithReason, body).reason);
  }

  @Get('audit')
  @Requires('audit.read')
  async searchAudit(@Query() query: unknown) {
    const q = parse(AuditQ, query);
    const events = await this.audit.search({
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.targetId ? { targetId: q.targetId } : {}),
      ...(q.from ? { from: new Date(q.from) } : {}),
      ...(q.to ? { to: new Date(q.to) } : {}),
      ...(q.beforeId ? { beforeId: q.beforeId } : {}),
      limit: q.limit ?? 50,
    });
    return {
      events: events.map((e) => ({ ...e, at: e.at.toISOString() })),
      nextBeforeId:
        events.length === (q.limit ?? 50) ? (events[events.length - 1]?.id ?? null) : null,
    };
  }

  @Get('flags')
  @Requires('flags.manage')
  async listFlags() {
    return { flags: await this.flags.list() };
  }

  @Post('flags/:key')
  @HttpCode(200)
  @Requires('flags.manage')
  async setFlag(@Param('key') key: string, @Body() body: unknown, @Req() req: StaffRequest) {
    const b = parse(SetFlag, body);
    return this.flags.set(parse(FlagKey, key), b.enabled, b.description, actor(req), b.reason);
  }
}
