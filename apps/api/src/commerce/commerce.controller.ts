import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { Requires } from '../access/decorators';
import { can } from '../access/permissions';
import { AccountGuard, AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import type { Clock } from '../common/clock';
import { fromZod } from '../common/problem.filter';
import { CLOCK, COMMERCE_STORE } from '../common/tokens';
import { StaffGuard } from '../staff/staff.guard';
import type { StaffRequest } from '../staff/staff.guard';
import type { StaffContext } from '../staff/staff.service';
import { CatalogService } from './catalog.service';
import type { CommerceStore } from './commerce.store';
import { CommerceService } from './commerce.service';

const SubjectId = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const PublicKey = z.string().length(56);
const Challenge = z.object({ publicKey: PublicKey }).strict();
const Link = z
  .object({
    challengeId: z.string().uuid(),
    signature: z.string().min(1).max(200),
    networkPassphrase: z.string().max(100),
    replace: z.boolean().default(false),
  })
  .strict();
const NewIntent = z
  .object({
    subjectId: SubjectId,
    walletPublicKey: PublicKey,
    networkPassphrase: z.string().max(100),
  })
  .strict();
const Submit = z.object({ signedXdr: z.string().min(1).max(20_000) }).strict();
const Pricing = z
  .object({
    accessMode: z.enum(['free', 'paid']),
    priceUsdc: z.string().max(32).optional(),
    reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
  })
  .strict();

const parse = <S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> => {
  const r = schema.safeParse(value);
  if (!r.success) throw fromZod(r.error);
  return r.data;
};

/** What anyone may know: which subjects there are, and whether each is free or what it costs. */
@Controller('v1/commerce')
export class CatalogController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Get('catalog')
  catalog(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-cache');
    return this.commerce.publicCatalog();
  }
}

/** The signed-in learner's own wallet and purchases. Every query is scoped by the session's account. */
@Controller('v1/commerce')
@UseGuards(AuthGuard, AccountGuard)
export class PurchaseController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Get('me')
  mine(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.commerce.mine(req.accountId as string);
  }

  @Post('wallet/challenge')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  challenge(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.commerce.challenge(req.accountId as string, parse(Challenge, body).publicKey);
  }

  @Put('wallet')
  link(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.commerce.link(req.accountId as string, parse(Link, body));
  }

  @Delete('wallet')
  @HttpCode(204)
  unlink(@Req() req: AuthedRequest) {
    return this.commerce.unlink(req.accountId as string);
  }

  @Post('intents')
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.commerce.createIntent(req.accountId as string, parse(NewIntent, body));
  }

  @Post('intents/:id/submit')
  @HttpCode(200)
  submit(
    @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.commerce.submit(req.accountId as string, id, parse(Submit, body).signedXdr);
  }

  @Post('intents/:id/verify')
  @HttpCode(200)
  verify(
    @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.commerce.verify(req.accountId as string, id);
  }
}

/** Studio: subject access and pricing. MFA and a billing permission in the subject's scope, checked by StaffGuard. */
@Controller('v1/studio')
@UseGuards(StaffGuard)
export class PricingController {
  constructor(
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(COMMERCE_STORE) private readonly store: CommerceStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get('pricing')
  @Requires('billing.read')
  async list(@Req() req: StaffRequest) {
    const { assignments } = req.staff as StaffContext;
    const now = this.clock.now();
    const settings = new Map((await this.store.listCommerce()).map((c) => [c.subjectId, c]));
    return {
      subjects: (await this.catalog.subjects())
        .filter((s) => can(assignments, 'billing.read', s.subjectId, now))
        .map((s) => {
          const c = settings.get(s.subjectId);
          return {
            ...s,
            accessMode: c?.accessMode ?? ('free' as const),
            priceUsdc: c?.priceUsdc ?? null,
            updatedAt: c?.updatedAt.toISOString() ?? null,
            canManage: can(assignments, 'billing.manage', s.subjectId, now),
          };
        }),
    };
  }

  @Put('subjects/:subjectId/pricing')
  @Requires('billing.manage')
  set(@Param('subjectId') subjectId: string, @Body() body: unknown, @Req() req: StaffRequest) {
    return this.commerce.setPricing(
      parse(SubjectId, subjectId),
      parse(Pricing, body),
      (req.staff as StaffContext).staff.id,
    );
  }
}
