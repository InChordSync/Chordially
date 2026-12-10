import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '../common/clock';
import { CLOCK, PLATFORM_STORE } from '../common/tokens';
import { AuditService } from '../audit/audit.service';
import type { FlagRecord, PlatformStore } from '../platform/platform.store';

/** Feature flags. Unknown flags are off. Every change is audited with a reason. */
@Injectable()
export class FlagsService {
  constructor(
    @Inject(PLATFORM_STORE) private readonly store: PlatformStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async isEnabled(key: string) {
    return (await this.store.getFlag(key))?.enabled ?? false;
  }
  list() {
    return this.store.listFlags();
  }

  async set(
    key: string,
    enabled: boolean,
    description: string | undefined,
    actorId: string,
    reason: string,
  ): Promise<FlagRecord> {
    const before = await this.store.getFlag(key);
    const rec: FlagRecord = {
      key,
      enabled,
      description: description ?? before?.description ?? '',
      updatedAt: this.clock.now(),
      updatedBy: actorId,
    };
    await this.store.transact(async (tx) => {
      await tx.upsertFlag(rec);
      await this.audit.recordIn(tx, {
        actorType: 'staff',
        actorId,
        action: 'flag.set',
        targetType: 'flag',
        targetId: key,
        reason,
        metadata: { from: before?.enabled ?? null, to: enabled },
      });
    });
    return rec;
  }
}
