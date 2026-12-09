import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '../common/clock';
import { CLOCK, PLATFORM_STORE } from '../common/tokens';
import type { ActorType, AuditQuery, PlatformStore } from '../platform/platform.store';

export interface AuditEntry {
  actorType: ActorType;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

/** The one way to write the audit log. Entries are append-only and never edited. */
@Injectable()
export class AuditService {
  constructor(
    @Inject(PLATFORM_STORE) private readonly store: PlatformStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  record(entry: AuditEntry) {
    return this.store.appendAudit({ at: this.clock.now(), reason: null, metadata: {}, ...entry });
  }
  search(q: AuditQuery) {
    return this.store.searchAudit(q);
  }
}
