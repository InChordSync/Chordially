import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { ProgressService } from './progress.service';

@Controller('v1/progress')
@UseGuards(AuthGuard)
export class ProgressController {
  constructor(@Inject(ProgressService) private readonly progress: ProgressService) {}

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.progress.forProfile(req.profileId as string);
  }
}
