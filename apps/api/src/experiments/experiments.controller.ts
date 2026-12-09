import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { CLOCK, STORE } from '../common/tokens';
import type { Clock } from '../common/clock';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import { FlagsService } from '../flags/flags.service';
import type { Store } from '../store/store';
import { assign, EXPERIMENTS } from './experiments';

@Controller('v1/experiments')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class ExperimentsController {
  constructor(
    @Inject(FlagsService) private readonly flags: FlagsService,
    @Inject(STORE) private readonly store: Store,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The profile's variant for every experiment that is currently running. */
  @Get()
  async list(@Req() req: AuthedRequest) {
    const running = [];
    for (const e of EXPERIMENTS)
      if (await this.flags.isEnabled(`experiment.${e.key}`))
        running.push({ key: e.key, variant: assign(e, req.profileId as string) });
    return { assignments: running };
  }

  /** Records that the learner actually saw the variant. Once per profile and experiment; repeats change nothing. */
  @Post(':key/exposure')
  @HttpCode(204)
  async exposure(@Param('key') key: string, @Req() req: AuthedRequest) {
    const e = EXPERIMENTS.find((x) => x.key === key);
    if (!e || !(await this.flags.isEnabled(`experiment.${key}`)))
      throw new NotFoundException('Experiment not running');
    await this.store.recordExposure(
      req.profileId as string,
      key,
      assign(e, req.profileId as string),
      this.clock.now(),
    );
  }
}
