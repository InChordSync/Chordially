import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import type { AuthedRequest } from '../auth/auth.guard';
import { ProgressService } from './progress.service';

@Controller('v1/progress')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class ProgressController {
  constructor(@Inject(ProgressService) private readonly progress: ProgressService) {}

  @Get('transitions')
  async transitions(@Req() req: AuthedRequest) {
    return { transitions: await this.progress.transitions(req.profileId as string) };
  }

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.progress.forProfile(req.profileId as string);
  }
}
