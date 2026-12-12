import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { PreMfa } from '../access/decorators';
import { CONFIG } from '../common/tokens';
import { fromZod } from '../common/problem.filter';
import type { AppConfig } from '../config/config';
import { StaffGuard } from './staff.guard';
import type { StaffRequest } from './staff.guard';
import { StaffService } from './staff.service';
import type { StaffContext } from './staff.service';

const Login = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(200) })
  .strict();
const Code = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }).strict();

const ctxOf = (req: StaffRequest) => req.staff as StaffContext;

/**
 * Lets Studio resume a session after a reload without keeping the token anywhere a script can read. The cookie is
 * HttpOnly, SameSite=Strict, Secure in production, and sent only to the resume endpoint. It carries the session token
 * itself, so it adds no lifetime: the session still ends at its own expiry, on logout, on lockout or when the account is
 * disabled, and a resumed session keeps exactly the MFA state it had.
 */
const COOKIE = 'chordially_staff';
const COOKIE_PATH = '/v1/staff/session';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body);
  if (!r.success) throw fromZod(r.error);
  return r.data;
};

@Controller('v1/staff')
export class StaffController {
  constructor(
    @Inject(StaffService) private readonly staff: StaffService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private remember(res: Response, token: string, expiresAt: string) {
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.NODE_ENV === 'production',
      path: COOKIE_PATH,
      maxAge: Math.max(0, Date.parse(expiresAt) - Date.now()),
    });
  }
  private forget(res: Response) {
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
  }

  /** Password step. The returned session is unusable for Studio and Console until MFA completes. */
  @Post('login')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(Login, body);
    const session = await this.staff.login(email, password);
    this.remember(res, session.sessionToken, session.expiresAt);
    res.setHeader('cache-control', 'no-store');
    return session;
  }

  /** Resumes the session in the cookie after a reload. It never extends the session or changes its MFA state. */
  @Post('session/resume')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async resume(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('cache-control', 'no-store');
    try {
      return await this.staff.resume(readCookie(req, COOKIE));
    } catch (e) {
      this.forget(res);
      throw e;
    }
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
  async logout(@Req() req: StaffRequest, @Res({ passthrough: true }) res: Response) {
    await this.staff.logout(ctxOf(req));
    this.forget(res);
  }
}
