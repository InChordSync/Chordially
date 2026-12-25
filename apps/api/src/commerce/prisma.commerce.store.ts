import { Prisma, PrismaClient } from '@prisma/client';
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

const unique = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export class PrismaCommerceStore implements CommerceStore {
  private readonly db: PrismaClient;
  constructor(url: string) {
    this.db = new PrismaClient({ datasourceUrl: url });
  }
  async onModuleDestroy() {
    await this.db.$disconnect();
  }

  async getCommerce(subjectId: string) {
    const r = await this.db.subjectCommerce.findUnique({ where: { subjectId } });
    return (r ?? undefined) as SubjectCommerceRecord | undefined;
  }
  async listCommerce() {
    return (await this.db.subjectCommerce.findMany()) as SubjectCommerceRecord[];
  }
  async setCommerce(rec: SubjectCommerceRecord, audit: NewAudit) {
    await this.db.$transaction([
      this.db.subjectCommerce.upsert({
        where: { subjectId: rec.subjectId },
        create: rec,
        update: rec,
      }),
      this.db.auditEvent.create({
        data: { ...audit, metadata: audit.metadata as Prisma.InputJsonValue },
      }),
    ]);
  }

  async getWallet(accountId: string) {
    return (await this.db.accountWallet.findUnique({ where: { accountId } })) ?? undefined;
  }
  async setWallet(rec: WalletRecord) {
    try {
      await this.db.accountWallet.upsert({
        where: { accountId: rec.accountId },
        create: rec,
        update: rec,
      });
    } catch (e) {
      if (unique(e)) throw new WalletTaken();
      throw e;
    }
  }
  async deleteWallet(accountId: string) {
    await this.db.accountWallet.deleteMany({ where: { accountId } });
  }
  async addChallenge(rec: ChallengeRecord) {
    await this.db.walletChallenge.create({ data: rec });
  }
  async consumeChallenge(id: string, accountId: string, at: Date) {
    const used = await this.db.walletChallenge.updateMany({
      where: { id, accountId, consumedAt: null, expiresAt: { gt: at } },
      data: { consumedAt: at },
    });
    if (used.count !== 1) return undefined;
    return (await this.db.walletChallenge.findUnique({ where: { id } })) ?? undefined;
  }

  async addIntent(rec: IntentRecord) {
    await this.db.paymentIntent.create({ data: rec });
  }
  async getIntent(id: string) {
    const r = await this.db.paymentIntent.findUnique({ where: { id } });
    return (r ?? undefined) as IntentRecord | undefined;
  }
  async listIntents(accountId: string) {
    return (await this.db.paymentIntent.findMany({
      where: { accountId },
      orderBy: { createdAt: 'asc' },
    })) as IntentRecord[];
  }
  async updateIntent(id: string, patch: Partial<IntentRecord>) {
    await this.db.paymentIntent.updateMany({
      where: { id, status: { not: 'verified' } },
      data: patch,
    });
  }
  async completePurchase(intentId: string, purchaseId: string, at: Date, audit: NewAudit) {
    const i = await this.db.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
    try {
      await this.db.$transaction([
        this.db.purchase.create({
          data: {
            id: purchaseId,
            accountId: i.accountId,
            subjectId: i.subjectId,
            intentId,
            amount: i.amount,
            assetCode: i.assetCode,
            network: i.network,
            txHash: i.txHash,
            purchasedAt: at,
          },
        }),
        this.db.paymentIntent.update({
          where: { id: intentId },
          data: { status: 'verified', failureCode: null, verifiedAt: at },
        }),
        this.db.auditEvent.create({
          data: { ...audit, metadata: audit.metadata as Prisma.InputJsonValue },
        }),
      ]);
      return 'granted' as const;
    } catch (e) {
      if (!unique(e)) throw e;
      const owned = await this.findPurchase(i.accountId, i.subjectId);
      return owned?.intentId === intentId
        ? ('already_granted' as const)
        : ('already_owned' as const);
    }
  }
  async findPurchase(accountId: string, subjectId: string) {
    const r = await this.db.purchase.findUnique({
      where: { accountId_subjectId: { accountId, subjectId } },
    });
    return (r ?? undefined) as PurchaseRecord | undefined;
  }
  async listPurchases(accountId: string) {
    return (await this.db.purchase.findMany({
      where: { accountId },
      orderBy: { purchasedAt: 'asc' },
    })) as PurchaseRecord[];
  }

  async eraseAccount(_accountId: string) {
    // Every commerce row of an account is deleted with the account row (ON DELETE CASCADE).
  }
}
