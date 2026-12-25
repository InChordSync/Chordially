import { DynamicModule, Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Clock } from './common/clock';
import { CLOCK, CONFIG, METRICS } from './common/tokens';
import { Metrics } from './observability/observability';
import type { AppConfig } from './config/config';
import { CommerceModule } from './commerce/commerce.module';
import type { HorizonGateway } from './commerce/horizon';
import { ContentModule } from './content/content.module';
import { EvidenceModule } from './evidence/evidence.module';
import { HealthModule } from './health/health.module';
import { PlatformModule } from './platform/platform.module';
import { AccountsModule } from './accounts/accounts.module';
import { LessonsModule } from './lessons/lessons.module';
import { ProfilesModule } from './profiles/profiles.module';
import { ProgressModule } from './progress/progress.module';
import { StoreModule } from './store/store.module';

@Global()
@Module({})
class CoreModule {
  static forRoot(config: AppConfig, clock: Clock): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: CLOCK, useValue: clock },
        { provide: METRICS, useValue: new Metrics() },
      ],
      exports: [CONFIG, CLOCK, METRICS],
    };
  }
}

@Module({})
export class AppModule {
  static register(config: AppConfig, clock: Clock, horizon?: HorizonGateway): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(config, clock),
        ThrottlerModule.forRoot([
          { name: 'default', ttl: 60_000, limit: config.RATE_LIMIT_PER_MINUTE },
          { name: 'profiles', ttl: 60_000, limit: config.PROFILE_RATE_LIMIT_PER_MINUTE },
        ]),
        StoreModule,
        PlatformModule,
        CommerceModule.register(horizon),
        ContentModule,
        ProfilesModule,
        AccountsModule,
        LessonsModule,
        EvidenceModule,
        ProgressModule,
        HealthModule,
      ],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    };
  }
}
