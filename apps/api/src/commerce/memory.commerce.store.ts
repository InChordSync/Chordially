import type { NewAudit } from '../platform/platform.store';
import { WalletTaken } from './commerce.store';
import type {
  ChallengeRecord,
  CommerceStore,
  IntentRecord,
  PurchaseRecord,
  SubjectCommerceRecord,
  WalletRecord,
} from './commerce.store';

export class MemoryCommerceStore implements CommerceStore {
  private commerce = new Map<string, SubjectCommerceRecord>();
  private wallets = new Map<string, WalletRecord>();
  private challenges = new Map<string, ChallengeRecord>();
  private intents = new Map<string, IntentRecord>();
  private purchases: PurchaseRecord[] = [];

  constructor(private readonly audit: (e: NewAudit) => Promise<unknown>) {}

  async getCommerce(subjectId: string) {
    return this.commerce.get(subjectId);
  }
  async listCommerce() {
    return [...this.commerce.values()];
  }
  async setCommerce(rec: SubjectCommerceRecord, audit: NewAudit) {
    await this.audit(audit);
    this.commerce.set(rec.subjectId, { ...rec });
  }

  async getWallet(accountId: string) {
    return this.wallets.get(accountId);
  }
  async setWallet(rec: WalletRecord) {
    for (const w of this.wallets.values())
      if (w.publicKey === rec.publicKey && w.accountId !== rec.accountId) throw new WalletTaken();
    this.wallets.set(rec.accountId, { ...rec });
  }
  async deleteWallet(accountId: string) {
    this.wallets.delete(accountId);
  }
  async addChallenge(rec: ChallengeRecord) {
    this.challenges.set(rec.id, { ...rec });
  }
  async consumeChallenge(id: string, accountId: string, at: Date) {
    const c = this.challenges.get(id);
    if (!c || c.accountId !== accountId || c.consumedAt || c.expiresAt <= at) return undefined;
    c.consumedAt = at;
    return { ...c };
  }

  async addIntent(rec: IntentRecord) {
    this.intents.set(rec.id, { ...rec });
  }
  async getIntent(id: string) {
    const i = this.intents.get(id);
    return i && { ...i };
  }
  async listIntents(accountId: string) {
    return [...this.intents.values()]
      .filter((i) => i.accountId === accountId)
      .map((i) => ({ ...i }));
  }
  async updateIntent(id: string, patch: Partial<IntentRecord>) {
    const i = this.intents.get(id);
    if (i && i.status !== 'verified') this.intents.set(id, { ...i, ...patch });
  }
  async completePurchase(intentId: string, purchaseId: string, at: Date, audit: NewAudit) {
    const i = this.intents.get(intentId) as IntentRecord;
    const owned = this.purchases.find(
      (p) => p.accountId === i.accountId && p.subjectId === i.subjectId,
    );
    if (owned) return owned.intentId === intentId ? 'already_granted' : 'already_owned';
    this.intents.set(intentId, { ...i, status: 'verified', failureCode: null, verifiedAt: at });
    this.purchases.push({
      id: purchaseId,
      accountId: i.accountId,
      subjectId: i.subjectId,
      intentId,
      amount: i.amount,
      assetCode: i.assetCode,
      network: i.network,
      txHash: i.txHash,
      purchasedAt: at,
    });
    try {
      await this.audit(audit);
    } catch (e) {
      this.intents.set(intentId, i);
      this.purchases = this.purchases.filter((p) => p.id !== purchaseId);
      throw e;
    }
    return 'granted';
  }
  async findPurchase(accountId: string, subjectId: string) {
    return this.purchases.find((p) => p.accountId === accountId && p.subjectId === subjectId);
  }
  async listPurchases(accountId: string) {
    return this.purchases.filter((p) => p.accountId === accountId);
  }

  async eraseAccount(accountId: string) {
    this.wallets.delete(accountId);
    for (const [id, c] of this.challenges)
      if (c.accountId === accountId) this.challenges.delete(id);
    for (const [id, i] of this.intents) if (i.accountId === accountId) this.intents.delete(id);
    this.purchases = this.purchases.filter((p) => p.accountId !== accountId);
  }
}
