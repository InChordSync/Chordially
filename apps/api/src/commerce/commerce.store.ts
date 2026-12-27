import type { NewAudit } from '../platform/platform.store';

export type AccessMode = 'free' | 'paid';

export interface SubjectCommerceRecord {
  subjectId: string;
  accessMode: AccessMode;
  /** Canonical decimal USDC, set only for paid subjects. */
  priceUsdc: string | null;
  updatedAt: Date;
  updatedBy: string;
}

export interface WalletRecord {
  accountId: string;
  publicKey: string;
  network: string;
  linkedAt: Date;
}

export interface ChallengeRecord {
  id: string;
  accountId: string;
  publicKey: string;
  message: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export type IntentStatus = 'pending' | 'submitted' | 'verified' | 'failed' | 'expired';

/** The terms of one purchase, fixed when it is created: later price changes do not alter them. */
export interface IntentRecord {
  id: string;
  accountId: string;
  subjectId: string;
  amount: string;
  assetCode: string;
  assetIssuer: string;
  network: string;
  payer: string;
  destination: string;
  reference: string;
  txHash: string;
  status: IntentStatus;
  failureCode: string | null;
  createdAt: Date;
  expiresAt: Date;
  submittedAt: Date | null;
  verifiedAt: Date | null;
}

export interface PurchaseRecord {
  id: string;
  accountId: string;
  subjectId: string;
  intentId: string;
  amount: string;
  assetCode: string;
  network: string;
  txHash: string;
  purchasedAt: Date;
}

export class WalletTaken extends Error {}

export interface CommerceStore {
  getCommerce(subjectId: string): Promise<SubjectCommerceRecord | undefined>;
  listCommerce(): Promise<SubjectCommerceRecord[]>;
  /** Saves a subject's access mode and price together with the audit entry that describes the change. */
  setCommerce(rec: SubjectCommerceRecord, audit: NewAudit): Promise<void>;

  getWallet(accountId: string): Promise<WalletRecord | undefined>;
  /** Sets the account's one wallet. Throws WalletTaken when another account holds the address. */
  setWallet(rec: WalletRecord): Promise<void>;
  deleteWallet(accountId: string): Promise<void>;
  addChallenge(rec: ChallengeRecord): Promise<void>;
  /** Uses up a challenge of this account. Returns it only the first time and only before it expires. */
  consumeChallenge(id: string, accountId: string, at: Date): Promise<ChallengeRecord | undefined>;

  addIntent(rec: IntentRecord): Promise<void>;
  getIntent(id: string): Promise<IntentRecord | undefined>;
  listIntents(accountId: string): Promise<IntentRecord[]>;
  /** Changes an intent that has not been verified; a verified one never changes. */
  updateIntent(
    id: string,
    patch: Partial<Pick<IntentRecord, 'status' | 'failureCode' | 'submittedAt'>>,
  ): Promise<void>;
  /**
   * Marks the intent verified, records the purchase and writes its audit entry, atomically and once. The audit entry is
   * append-only and is the record of the payment that remains after an account is deleted. `already_owned` when the account holds
   * the subject through another transaction.
   */
  completePurchase(
    intentId: string,
    purchaseId: string,
    at: Date,
    audit: NewAudit,
  ): Promise<'granted' | 'already_granted' | 'already_owned'>;
  findPurchase(accountId: string, subjectId: string): Promise<PurchaseRecord | undefined>;
  listPurchases(accountId: string): Promise<PurchaseRecord[]>;

  eraseAccount(accountId: string): Promise<void>;
}
