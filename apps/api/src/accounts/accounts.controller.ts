import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  LoginRequest,
  MergeDeviceRequest,
  PasswordConfirmRequest,
  RegisterRequest,
} from '@chordially/contracts';
import type { AuthResponse, MergeResponse } from '@chordially/contracts';
import { AccountGuard, AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { fromZod } from '../common/problem.filter';
import { CONFIG } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { AccountsService, SessionEnded } from './accounts.service';
import type { IssuedSession } from './accounts.service';

/** The cookie is only sent to the auth endpoints, never with evidence or content requests. */
const COOKIE_PATH = '/v1/auth';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name)
      return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

@Controller('v1/auth')
export class AuthController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private get cookie() {
    return this.config.ACCOUNT_COOKIE_NAME;
  }

  private send(res: Response, issued: IssuedSession): AuthResponse {
    res.cookie(this.cookie, issued.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.NODE_ENV === 'production',
      path: COOKIE_PATH,
      maxAge: this.config.ACCOUNT_SESSION_DAYS * 86_400_000,
    });
    res.setHeader('cache-control', 'no-store');
    return issued.body;
  }
  private clear(res: Response) {
    res.clearCookie(this.cookie, { path: COOKIE_PATH });
  }

  @Post('register')
  @HttpCode(201)
  @Throttle({ profiles: {} })
  async register(
    @Body() body: unknown,
    @Headers('user-agent') ua: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const p = RegisterRequest.safeParse(body);
    if (!p.success) throw fromZod(p.error);
    return this.send(
      res,
      await this.accounts.register(p.data.email, p.data.password, p.data.guestToken, ua),
    );
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async login(
    @Body() body: unknown,
    @Headers('user-agent') ua: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const p = LoginRequest.safeParse(body);
    if (!p.success) throw fromZod(p.error);
    return this.send(res, await this.accounts.login(p.data.email, p.data.password, ua));
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return this.send(res, await this.accounts.refresh(readCookie(req, this.cookie)));
    } catch (e) {
      // Only a session that is over loses its cookie. Any other refusal leaves whatever the browser holds.
      if (e instanceof SessionEnded) this.clear(res);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.accounts.logout(readCookie(req, this.cookie));
    this.clear(res);
  }

  /** Guest to account. The caller is the signed-in account; the guest is whoever holds a live guest credential. */
  @Post('merge-device')
  @HttpCode(200)
  @UseGuards(AuthGuard, AccountGuard)
  async mergeDevice(@Body() body: unknown, @Req() req: AuthedRequest): Promise<MergeResponse> {
    const p = MergeDeviceRequest.safeParse(body);
    if (!p.success) throw fromZod(p.error);
    return this.accounts.mergeGuest(req.accountId as string, p.data.guestToken);
  }
}

/** The signed-in learner's own account, sessions and devices. Every query is scoped by the session's account. */
@Controller('v1/me')
@UseGuards(AuthGuard, AccountGuard)
export class MeController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async me(@Req() req: AuthedRequest) {
    const a = await this.accounts.account(req.accountId as string);
    return {
      id: a.id,
      email: a.email,
      profileId: a.profileId,
      createdAt: a.createdAt.toISOString(),
    };
  }

  @Get('sessions')
  async sessions(@Req() req: AuthedRequest) {
    return {
      sessions: await this.accounts.sessions(req.accountId as string, req.sessionId as string),
    };
  }

  @Delete('sessions')
  @HttpCode(200)
  async revokeOthers(@Req() req: AuthedRequest) {
    return {
      revoked: await this.accounts.revokeOtherSessions(
        req.accountId as string,
        req.sessionId as string,
      ),
    };
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(
    @Param('id', new ParseUUIDPipe({ version: '4', errorHttpStatusCode: 404 })) id: string,
    @Req() req: AuthedRequest,
  ) {
    await this.accounts.revokeSession(req.accountId as string, id);
  }

  @Get('devices')
  async devices(@Req() req: AuthedRequest) {
    return { devices: await this.accounts.devices(req.profileId as string) };
  }

  @Delete('devices/:id')
  @HttpCode(204)
  async revokeDevice(
    @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) id: string,
    @Req() req: AuthedRequest,
  ) {
    await this.accounts.revokeDevice(req.accountId as string, req.profileId as string, id);
  }

  @Post('export')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async export(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const p = PasswordConfirmRequest.safeParse(body);
    if (!p.success) throw fromZod(p.error);
    res.setHeader('cache-control', 'no-store');
    return this.accounts.exportData(req.accountId as string, p.data.password);
  }

  @Delete()
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async erase(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const p = PasswordConfirmRequest.safeParse(body);
    if (!p.success) throw fromZod(p.error);
    const gone = await this.accounts.erase(req.accountId as string, p.data.password);
    res.clearCookie(this.config.ACCOUNT_COOKIE_NAME, { path: COOKIE_PATH });
    return { deleted: true, ...gone };
  }
}
