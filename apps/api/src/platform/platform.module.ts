import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../audit/audit.service';
import { CONFIG, CONTENT_STORE, PLATFORM_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { ConsoleController } from '../console/console.controller';
import { FlagsService } from '../flags/flags.service';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import { ReviewService } from '../lifecycle/review.service';
import { ReleaseServingService } from '../distribution/release-serving.service';
import { MemoryContentStore } from '../lifecycle/memory.content.store';
import { PrismaContentStore } from '../lifecycle/prisma.content.store';
import { ExperimentsController } from '../experiments/experiments.controller';
import { StudioController } from '../studio/studio.controller';
import { StaffController } from '../staff/staff.controller';
import { StaffGuard } from '../staff/staff.guard';
import { StaffService } from '../staff/staff.service';
import type { PlatformStore } from './platform.store';
import { MemoryPlatformStore } from './memory.platform.store';
import { PrismaPlatformStore } from './prisma.platform.store';

/** Identity, access control, audit and feature flags (R0-C). Shares no tables with learner profiles. */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [StaffController, ConsoleController, StudioController, ExperimentsController],
  providers: [
    {
      provide: PLATFORM_STORE,
      inject: [CONFIG],
      useFactory: (config: AppConfig) =>
        config.STORE === 'memory'
          ? new MemoryPlatformStore()
          : new PrismaPlatformStore(config.DATABASE_URL as string),
    },
    {
      provide: CONTENT_STORE,
      inject: [CONFIG, PLATFORM_STORE],
      useFactory: (config: AppConfig, platform: PlatformStore) =>
        config.STORE === 'memory'
          ? new MemoryContentStore((e) => platform.appendAudit(e))
          : new PrismaContentStore(config.DATABASE_URL as string),
    },
    LifecycleService,
    ReviewService,
    ReleaseServingService,
    AuditService,
    FlagsService,
    StaffService,
    StaffGuard,
  ],
  exports: [
    PLATFORM_STORE,
    CONTENT_STORE,
    LifecycleService,
    ReviewService,
    ReleaseServingService,
    AuditService,
    FlagsService,
    StaffService,
    StaffGuard,
  ],
})
export class PlatformModule {}
