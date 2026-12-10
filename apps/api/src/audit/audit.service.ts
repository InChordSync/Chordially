import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '../common/clock';
import { CLOCK, PLATFORM_STORE } from '../common/tokens';
import type { ActorType, AuditQuery, NewAudit, PlatformStore } from '../platform/platform.store';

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

  private complete(entry: AuditEntry): NewAudit {
    return { at: this.clock.now(), reason: null, metadata: {}, ...entry };
  }
  record(entry: AuditEntry) {
    return this.store.appendAudit(this.complete(entry));
  }
  /** Writes the entry inside a store transaction, so it commits with the change it describes or not at all. */
  recordIn(tx: PlatformStore, entry: AuditEntry) {
    return tx.appendAudit(this.complete(entry));
  }
  search(q: AuditQuery) {
    return this.store.searchAudit(q);
  }
}
