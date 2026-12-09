import { Global, Module } from '@nestjs/common';
import { CLOCK, CONFIG, STORE } from '../common/tokens';
import type { Clock } from '../common/clock';
import type { AppConfig } from '../config/config';
import { MemoryStore } from './memory.store';
import { PrismaStore } from './prisma.store';

@Global()
@Module({
  providers: [
    {
      provide: STORE,
      inject: [CONFIG, CLOCK],
      useFactory: (config: AppConfig, clock: Clock) =>
        config.STORE === 'memory'
          ? new MemoryStore(() => clock.now())
          : new PrismaStore(config.DATABASE_URL as string),
    },
  ],
  exports: [STORE],
})
export class StoreModule {}
