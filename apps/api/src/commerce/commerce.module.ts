import { Global, Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { COMMERCE_STORE, CONFIG, HORIZON, PLATFORM_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { PlatformModule } from '../platform/platform.module';
import type { PlatformStore } from '../platform/platform.store';
import { SubjectAccessService } from './access.service';
import { CatalogService } from './catalog.service';
import { CatalogController, PricingController, PurchaseController } from './commerce.controller';
import { CommerceService } from './commerce.service';
import { HttpHorizon } from './horizon';
import type { HorizonGateway } from './horizon';
import { MemoryCommerceStore } from './memory.commerce.store';
import { PrismaCommerceStore } from './prisma.commerce.store';

/** Subject pricing, wallet links, Testnet purchases and the access they grant. */
@Global()
@Module({})
export class CommerceModule {
  /** `horizon` replaces the Testnet Horizon client; only tests pass it. */
  static register(horizon?: HorizonGateway): DynamicModule {
    return {
      module: CommerceModule,
      imports: [AuthModule, PlatformModule],
      controllers: [CatalogController, PurchaseController, PricingController],
      providers: [
        {
          provide: COMMERCE_STORE,
          inject: [CONFIG, PLATFORM_STORE],
          useFactory: (config: AppConfig, platform: PlatformStore) =>
            config.STORE === 'memory'
              ? new MemoryCommerceStore((e) => platform.appendAudit(e))
              : new PrismaCommerceStore(config.DATABASE_URL as string),
        },
        { provide: HORIZON, useValue: horizon ?? new HttpHorizon() },
        CatalogService,
        CommerceService,
        SubjectAccessService,
      ],
      exports: [COMMERCE_STORE, SubjectAccessService],
    };
  }
}
