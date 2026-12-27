import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { COMMERCE_STORE } from '../common/tokens';
import type { CommerceStore } from './commerce.store';

/**
 * The one answer to "may this learner use this subject?". A free subject is open to everyone, guests included. A paid
 * subject needs a signed-in account holding a verified purchase of it; that purchase is permanent and covers every
 * unit of the subject, including units released later. Every route that reveals or accepts subject content asks here.
 */
@Injectable()
export class SubjectAccessService {
  constructor(@Inject(COMMERCE_STORE) private readonly store: CommerceStore) {}

  async isPaid(subjectId: string): Promise<boolean> {
    return (await this.store.getCommerce(subjectId))?.accessMode === 'paid';
  }

  async canAccess(subjectId: string, accountId: string | null | undefined): Promise<boolean> {
    if (!(await this.isPaid(subjectId))) return true;
    return !!accountId && !!(await this.store.findPurchase(accountId, subjectId));
  }

  async assertAccess(subjectId: string, accountId: string | null | undefined): Promise<void> {
    if (await this.canAccess(subjectId, accountId)) return;
    if (!accountId) throw new UnauthorizedException('sign_in_required');
    throw new ForbiddenException('subject_locked');
  }
}
