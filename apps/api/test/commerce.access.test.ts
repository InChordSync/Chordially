import { describe, expect, it } from 'vitest';
import { SubjectAccessService } from '../src/commerce/access.service';
import { MemoryCommerceStore } from '../src/commerce/memory.commerce.store';

describe('subject access', () => {
  it('records no purchase when its audit record cannot be written', async () => {
    const store = new MemoryCommerceStore(async () => {
      throw new Error('audit store down');
    });
    await store.addIntent({ id: 'i', accountId: 'a', subjectId: 'mathematics' } as never);
    await expect(store.completePurchase('i', 'p', new Date(), {} as never)).rejects.toThrow();
    expect(await store.listPurchases('a')).toEqual([]);
  });

  it('opens only the subject that was bought, and only for the account that bought it', async () => {
    const store = new MemoryCommerceStore(async () => undefined);
    for (const subjectId of ['mathematics', 'chemistry'])
      await store.setCommerce(
        { subjectId, accessMode: 'paid', priceUsdc: '1' } as never,
        {
          action: 'billing.pricing.changed',
        } as never,
      );
    await store.addIntent({ id: 'i', accountId: 'a', subjectId: 'mathematics' } as never);
    await store.completePurchase('i', 'p', new Date(), {} as never);
    const access = new SubjectAccessService(store);
    // The purchase names a subject, never a unit, so units released later are covered by the same answer.
    expect(await access.canAccess('mathematics', 'a')).toBe(true);
    expect(await access.canAccess('chemistry', 'a')).toBe(false);
    expect(await access.canAccess('mathematics', 'b')).toBe(false);
    expect(await access.canAccess('mathematics', undefined)).toBe(false);
  });
});
