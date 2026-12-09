import { Global, Module } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CONFIG, PLATFORM_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { ConsoleController } from '../console/console.controller';
import { FlagsService } from '../flags/flags.service';
import { StudioController } from '../studio/studio.controller';
import { StaffController } from '../staff/staff.controller';
import { StaffGuard } from '../staff/staff.guard';
import { StaffService } from '../staff/staff.service';
import { MemoryPlatformStore } from './memory.platform.store';
import { PrismaPlatformStore } from './prisma.platform.store';

/** Identity, access control, audit and feature flags (R0-C). Shares no tables with learner profiles. */
@Global()
@Module({
  controllers: [StaffController, ConsoleController, StudioController],
  providers: [
    {
      provide: PLATFORM_STORE,
      inject: [CONFIG],
      useFactory: (config: AppConfig) =>
        config.STORE === 'memory'
          ? new MemoryPlatformStore()
          : new PrismaPlatformStore(config.DATABASE_URL as string),
    },
    AuditService,
    FlagsService,
    StaffService,
    StaffGuard,
  ],
  exports: [PLATFORM_STORE, AuditService, FlagsService, StaffService, StaffGuard],
})
export class PlatformModule {}
