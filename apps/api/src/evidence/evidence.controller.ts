import { Body, Controller, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { IngestRequest } from '@chordially/contracts';
import type { IngestResponse } from '@chordially/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import type { AuthedRequest } from '../auth/auth.guard';
import { fromZod } from '../common/problem.filter';
import { EvidenceService } from './evidence.service';

@Controller('v1/evidence')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class EvidenceController {
  constructor(@Inject(EvidenceService) private readonly evidence: EvidenceService) {}

  /** Idempotent upload: re-sending an identical record reports "duplicate"; a different payload under the same id is a conflict. */
  @Post()
  @HttpCode(200)
  async ingest(@Body() body: unknown, @Req() req: AuthedRequest): Promise<IngestResponse> {
    const parsed = IngestRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    return this.evidence.ingest(req.profileId as string, parsed.data);
  }
}
