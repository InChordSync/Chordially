import { Global, Module } from '@nestjs/common';
import { CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { MemoryStore } from './memory.store';
import { PrismaStore } from './prisma.store';

@Global()
@Module({
  providers: [
    {
      provide: STORE,
      inject: [CONFIG],
      useFactory: (config: AppConfig) =>
        config.STORE === 'memory'
          ? new MemoryStore()
          : new PrismaStore(config.DATABASE_URL as string),
    },
  ],
  exports: [STORE],
})
export class StoreModule {}
