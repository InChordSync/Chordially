import { Controller, Get, Header, Inject, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import { ContentRepository } from './content.repository';

@Controller('v1/pack')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class ContentController {
  constructor(@Inject(ContentRepository) private readonly content: ContentRepository) {}

  /**
   * Answer keys for on-device marking, so the app works offline. R0 limitation (accepted): the keys
   * reach the device, so local marking is provisional; the server re-marks every record on ingest.
   */
  @Get('keys')
  @Header('Cache-Control', 'private, max-age=3600')
  keys() {
    return {
      packVersion: this.content.manifest.packVersion,
      contentHash: this.content.manifest.contentHash,
      keys: this.content.allKeys(),
    };
  }
}
