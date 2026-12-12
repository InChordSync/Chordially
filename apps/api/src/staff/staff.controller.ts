import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { PreMfa } from '../access/decorators';
import { fromZod } from '../common/problem.filter';
import { StaffGuard } from './staff.guard';
import type { StaffRequest } from './staff.guard';
import { StaffService } from './staff.service';
import type { StaffContext } from './staff.service';

const Login = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(200) })
  .strict();
const Code = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }).strict();

const ctxOf = (req: StaffRequest) => req.staff as StaffContext;
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body);
  if (!r.success) throw fromZod(r.error);
  return r.data;
};

@Controller('v1/staff')
export class StaffController {
  constructor(@Inject(StaffService) private readonly staff: StaffService) {}

  /** Password step. The returned session is unusable for Studio and Console until MFA completes. */
  @Post('login')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  login(@Body() body: unknown) {
    const { email, password } = parse(Login, body);
    return this.staff.login(email, password);
  }

  @Get('me')
  @UseGuards(StaffGuard)
  @PreMfa()
  async me(@Req() req: StaffRequest) {
    const { staff, session, assignments } = ctxOf(req);
    const waived = await this.staff.mfaWaived();
    return {
      id: staff.id,
      email: staff.email,
      mfaEnrolled: !!staff.mfaEnrolledAt,
      // While an administrator has waived MFA every session counts as verified, so Studio does not ask for a code.
      mfaVerified: session.mfaVerified || waived,
      mfaWaived: waived,
      assignments: assignments.map((a) => ({
        role: a.role,
        subjectId: a.subjectId,
        expiresAt: a.expiresAt?.toISOString() ?? null,
      })),
    };
  }

  @Post('mfa/enrol')
  @HttpCode(200)
  @UseGuards(StaffGuard)
  @PreMfa()
  enrol(@Req() req: StaffRequest) {
    return this.staff.beginEnrolment(ctxOf(req));
  }

  @Post('mfa/enrol/confirm')
  @HttpCode(204)
  @UseGuards(StaffGuard)
  @PreMfa()
  @Throttle({ profiles: {} })
  async confirm(@Body() body: unknown, @Req() req: StaffRequest) {
    await this.staff.confirmEnrolment(ctxOf(req), parse(Code, body).code);
  }

  @Post('mfa/verify')
  @HttpCode(204)
  @UseGuards(StaffGuard)
  @PreMfa()
  @Throttle({ profiles: {} })
  async verify(@Body() body: unknown, @Req() req: StaffRequest) {
    await this.staff.verifyMfa(ctxOf(req), parse(Code, body).code);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(StaffGuard)
  @PreMfa()
  async logout(@Req() req: StaffRequest) {
    await this.staff.logout(ctxOf(req));
  }
}
