import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Clock } from '../common/clock';
import { CLOCK, COMMERCE_STORE, CONFIG, HORIZON } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { CatalogService } from './catalog.service';
import { WalletTaken } from './commerce.store';
import type { CommerceStore, IntentRecord } from './commerce.store';
import { HorizonUnavailable } from './horizon';
import type { HorizonGateway, LedgerAccount } from './horizon';
import { canonicalPrice, toUnits } from './money';
import { receiptSigner } from './receipts';
import {
  buildPayment,
  checkPayment,
  hashOf,
  isPublicKey,
  parseEnvelope,
  STELLAR,
  verifySignedMessage,
} from './stellar';

const CHALLENGE_MS = 5 * 60_000;
export const INTENT_MS = 10 * 60_000;
/** After the transaction's own time limit, how long Horizon gets to show it before the intent is called expired. */
const SETTLE_MS = 2 * 60_000;

const unavailable = (e: unknown): never => {
  if (e instanceof HorizonUnavailable) throw new ServiceUnavailableException('horizon_unavailable');
  throw e;
};

const hasUsdc = (a: LedgerAccount) =>
  a.balances.find((b) => b.assetCode === STELLAR.assetCode && b.assetIssuer === STELLAR.usdcIssuer);

/**
 * A refusal from Horizon is not the ledger's word: a copy of the same transaction already in flight can still be
 * included. Such an attempt is checked again, so a payment that did happen is never left without its purchase.
 */
const refusedByHorizon = (i: IntentRecord) =>
  i.status === 'failed' && /^(tx_|op_|rejected$)/.test(i.failureCode ?? '');

/** What a learner is told about an intent. Internal identifiers of other people never appear. */
export const intentView = (i: IntentRecord) => ({
  id: i.id,
  subjectId: i.subjectId,
  amount: i.amount,
  asset: i.assetCode,
  network: i.network,
  status: i.status,
  failureCode: i.failureCode,
  reference: i.reference,
  transactionHash: i.status === 'pending' ? null : i.txHash,
  createdAt: i.createdAt.toISOString(),
  expiresAt: i.expiresAt.toISOString(),
  verifiedAt: i.verifiedAt?.toISOString() ?? null,
});

@Injectable()
export class CommerceService {
  private readonly signer: ReturnType<typeof receiptSigner>;

  constructor(
    @Inject(COMMERCE_STORE) private readonly store: CommerceStore,
    @Inject(HORIZON) private readonly horizon: HorizonGateway,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {
    this.signer = receiptSigner(config.TOKEN_SECRET);
  }

  /** The receiving address, or undefined when checkout is not configured. There is no fallback. */
  private treasury(): string | undefined {
    const key = this.config.STELLAR_TREASURY_PUBLIC_KEY;
    return key && isPublicKey(key) ? key : undefined;
  }

  // ---- pricing ----------------------------------------------------------------------------------------------------

  async publicCatalog() {
    const settings = new Map((await this.store.listCommerce()).map((c) => [c.subjectId, c]));
    return {
      network: STELLAR.network,
      asset: STELLAR.assetCode,
      checkoutAvailable: !!this.treasury(),
      subjects: (await this.catalog.subjects()).map((s) => {
        const c = settings.get(s.subjectId);
        return {
          ...s,
          accessMode: c?.accessMode ?? ('free' as const),
          priceUsdc: c?.accessMode === 'paid' ? c.priceUsdc : null,
        };
      }),
    };
  }

  async setPricing(
    subjectId: string,
    input: { accessMode: 'free' | 'paid'; priceUsdc?: string | undefined; reason: string },
    staffId: string,
  ) {
    if (!(await this.catalog.subjects()).some((s) => s.subjectId === subjectId))
      throw new NotFoundException('unknown_subject');
    let price: string | null = null;
    if (input.accessMode === 'paid') {
      price = canonicalPrice(input.priceUsdc ?? '');
      if (!price) throw new BadRequestException('invalid_price');
    }
    const before = await this.store.getCommerce(subjectId);
    const now = this.clock.now();
    await this.store.setCommerce(
      {
        subjectId,
        accessMode: input.accessMode,
        priceUsdc: price,
        updatedAt: now,
        updatedBy: staffId,
      },
      {
        at: now,
        actorType: 'staff',
        actorId: staffId,
        action: 'billing.pricing.changed',
        targetType: 'subject',
        targetId: subjectId,
        reason: input.reason,
        metadata: {
          subjectId,
          previous: {
            accessMode: before?.accessMode ?? 'free',
            priceUsdc: before?.priceUsdc ?? null,
          },
          next: { accessMode: input.accessMode, priceUsdc: price },
        },
      },
    );
    return { subjectId, accessMode: input.accessMode, priceUsdc: price };
  }

  // ---- wallet -----------------------------------------------------------------------------------------------------

  async challenge(accountId: string, publicKey: string) {
    if (!isPublicKey(publicKey)) throw new BadRequestException('invalid_public_key');
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + CHALLENGE_MS);
    const message = [
      'Chordially: link this Stellar Testnet wallet to your account. This is not a payment.',
      `Account: ${accountId}`,
      `Address: ${publicKey}`,
      `Nonce: ${randomBytes(16).toString('hex')}`,
      `Expires: ${expiresAt.toISOString()}`,
    ].join('\n');
    const id = randomUUID();
    await this.store.addChallenge({
      id,
      accountId,
      publicKey,
      message,
      createdAt: now,
      expiresAt,
      consumedAt: null,
    });
    return { challengeId: id, message, expiresAt: expiresAt.toISOString() };
  }

  async link(
    accountId: string,
    input: { challengeId: string; signature: string; networkPassphrase: string; replace: boolean },
  ) {
    if (input.networkPassphrase !== STELLAR.passphrase)
      throw new BadRequestException('wrong_network');
    const c = await this.store.consumeChallenge(input.challengeId, accountId, this.clock.now());
    if (!c) throw new BadRequestException('challenge_invalid');
    if (!verifySignedMessage(c.publicKey, c.message, input.signature))
      throw new BadRequestException('signature_invalid');
    const current = await this.store.getWallet(accountId);
    if (current && current.publicKey !== c.publicKey && !input.replace)
      throw new ConflictException('wallet_already_linked');
    const wallet = {
      accountId,
      publicKey: c.publicKey,
      network: STELLAR.network,
      linkedAt: this.clock.now(),
    };
    try {
      await this.store.setWallet(wallet);
    } catch (e) {
      if (e instanceof WalletTaken) throw new ConflictException('wallet_in_use');
      throw e;
    }
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'wallet.linked',
      targetType: 'account',
      targetId: accountId,
    });
    return { publicKey: wallet.publicKey, network: wallet.network };
  }

  async unlink(accountId: string) {
    await this.store.deleteWallet(accountId);
    await this.audit.record({
      actorType: 'learner',
      actorId: accountId,
      action: 'wallet.unlinked',
      targetType: 'account',
      targetId: accountId,
    });
  }

  // ---- payment ----------------------------------------------------------------------------------------------------

  async createIntent(
    accountId: string,
    input: { subjectId: string; walletPublicKey: string; networkPassphrase: string },
  ) {
    const treasury = this.treasury();
    if (!treasury) throw new ServiceUnavailableException('checkout_not_configured');
    if (input.networkPassphrase !== STELLAR.passphrase)
      throw new BadRequestException('wrong_network');
    const price = await this.store.getCommerce(input.subjectId);
    if (price?.accessMode !== 'paid' || !price.priceUsdc)
      throw new BadRequestException('subject_not_for_sale');
    const subject = (await this.catalog.subjects()).find((s) => s.subjectId === input.subjectId);
    if (!subject?.units.length) throw new BadRequestException('subject_not_for_sale');
    const wallet = await this.store.getWallet(accountId);
    if (!wallet) throw new ConflictException('wallet_not_linked');
    if (wallet.publicKey !== input.walletPublicKey) throw new ConflictException('wallet_mismatch');

    // The sequence is read before earlier attempts are checked: an attempt that lands afterwards used this same
    // sequence number, so it and the new transaction cannot both succeed.
    const payer = await this.horizon.account(wallet.publicKey).catch(unavailable);
    await this.reconcile(accountId, input.subjectId);
    if (await this.store.findPurchase(accountId, input.subjectId))
      throw new ConflictException('already_owned');
    if (!payer) throw new ConflictException('wallet_unfunded');
    const held = hasUsdc(payer);
    if (!held) throw new ConflictException('no_trustline');
    if ((toUnits(held.balance) ?? 0n) < (toUnits(price.priceUsdc) as bigint))
      throw new ConflictException('insufficient_balance');
    const receiver = await this.horizon.account(treasury).catch(unavailable);
    if (!receiver || !hasUsdc(receiver))
      throw new ServiceUnavailableException('treasury_not_ready');

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + INTENT_MS);
    const terms = {
      payer: wallet.publicKey,
      destination: treasury,
      amount: price.priceUsdc,
      assetCode: STELLAR.assetCode,
      assetIssuer: STELLAR.usdcIssuer,
      // A text memo holds 28 bytes.
      reference: `CH-${randomBytes(12).toString('hex')}`,
    };
    const built = buildPayment(terms, payer.sequence, expiresAt);
    const intent: IntentRecord = {
      id: randomUUID(),
      accountId,
      subjectId: input.subjectId,
      ...terms,
      network: STELLAR.network,
      txHash: built.hash,
      status: 'pending',
      failureCode: null,
      createdAt: now,
      expiresAt,
      submittedAt: null,
      verifiedAt: null,
    };
    await this.store.addIntent(intent);
    return {
      intent: intentView(intent),
      xdr: built.xdr,
      networkPassphrase: STELLAR.passphrase,
      destination: treasury,
      payer: wallet.publicKey,
    };
  }

  private async own(accountId: string, intentId: string): Promise<IntentRecord> {
    const i = await this.store.getIntent(intentId);
    if (!i || i.accountId !== accountId) throw new NotFoundException('unknown_intent');
    return i;
  }

  /**
   * Submits the signed form of exactly the transaction the server built. Repeating it is safe: the ledger is asked
   * about the known hash before anything is concluded.
   */
  async submit(accountId: string, intentId: string, signedXdr: string) {
    const intent = await this.own(accountId, intentId);
    const tx = parseEnvelope(signedXdr);
    if (!tx) throw new BadRequestException('malformed_transaction');
    if (hashOf(tx) !== intent.txHash) throw new BadRequestException('transaction_mismatch');
    if (!tx.signatures.length) throw new BadRequestException('unsigned_transaction');

    const settled = await this.settle(intent).catch(unavailable);
    if (settled.status === 'verified' || settled.status === 'failed') return intentView(settled);
    if (this.clock.now() > intent.expiresAt) throw new HttpException('intent_expired', 410);

    await this.store.updateIntent(intent.id, {
      status: 'submitted',
      submittedAt: this.clock.now(),
    });
    const outcome = await this.horizon.submit(signedXdr);
    // Horizon being unreachable now changes nothing: the intent stays submitted and is checked again later.
    const after = await this.settle(await this.own(accountId, intentId)).catch((e: unknown) => {
      if (e instanceof HorizonUnavailable) return this.own(accountId, intentId);
      throw e;
    });
    if (after.status === 'submitted' && outcome.kind === 'rejected') {
      const code = outcome.codes.at(-1) ?? 'rejected';
      await this.store.updateIntent(intent.id, { status: 'failed', failureCode: code });
    }
    return intentView(await this.own(accountId, intentId));
  }

  async verify(accountId: string, intentId: string) {
    return intentView(await this.settle(await this.own(accountId, intentId)).catch(unavailable));
  }

  /** Brings an intent into line with the ledger. The only place a purchase is granted. */
  private async settle(intent: IntentRecord): Promise<IntentRecord> {
    if (intent.status === 'verified') return intent;
    const record = await this.horizon.transaction(intent.txHash);
    const now = this.clock.now();
    if (!record) {
      if (intent.status !== 'failed' && now.getTime() > intent.expiresAt.getTime() + SETTLE_MS)
        await this.store.updateIntent(intent.id, { status: 'expired' });
    } else {
      const problem = checkPayment(record, intent);
      if (problem) {
        await this.store.updateIntent(intent.id, { status: 'failed', failureCode: problem });
      } else {
        const purchaseId = randomUUID();
        const result = await this.store.completePurchase(intent.id, purchaseId, now, {
          at: now,
          actorType: 'learner',
          actorId: intent.accountId,
          action: 'purchase.verified',
          targetType: 'subject',
          targetId: intent.subjectId,
          reason: null,
          metadata: {
            subjectId: intent.subjectId,
            purchaseId,
            amount: intent.amount,
            asset: intent.assetCode,
            network: intent.network,
            reference: intent.reference,
            transactionHash: intent.txHash,
          },
        });
        if (result === 'already_owned')
          await this.store.updateIntent(intent.id, {
            status: 'failed',
            failureCode: 'already_owned',
          });
      }
    }
    return (await this.store.getIntent(intent.id)) as IntentRecord;
  }

  /** Checks every unfinished attempt of an account (for one subject, or all) against the ledger. */
  private async reconcile(accountId: string, subjectId?: string) {
    for (const i of await this.store.listIntents(accountId)) {
      if (i.status === 'verified' || (i.status === 'failed' && !refusedByHorizon(i))) continue;
      if (subjectId && i.subjectId !== subjectId) continue;
      // An expired intent that was submitted is still worth one look; an old unsubmitted one is not.
      if (i.status === 'expired' && !i.submittedAt && !subjectId) continue;
      await this.settle(i).catch(unavailable);
    }
  }

  // ---- the learner's own view --------------------------------------------------------------------------------------

  async mine(accountId: string) {
    // A payment whose reply was lost is picked up here. Horizon being down does not hide what is already owned.
    await this.reconcile(accountId).catch((e: unknown) => {
      if (!(e instanceof ServiceUnavailableException)) throw e;
    });
    const [wallet, purchases, intents] = await Promise.all([
      this.store.getWallet(accountId),
      this.store.listPurchases(accountId),
      this.store.listIntents(accountId),
    ]);
    const issuedAt = this.clock.now().toISOString();
    return {
      receiptPublicKey: this.signer.publicKey,
      wallet: wallet ? { publicKey: wallet.publicKey, network: wallet.network } : null,
      entitlements: purchases.map((p) => ({
        subjectId: p.subjectId,
        receipt: this.signer.sign({
          v: 1,
          accountId,
          subjectId: p.subjectId,
          purchaseId: p.id,
          issuedAt,
        }),
      })),
      purchases: purchases.map((p) => ({
        id: p.id,
        subjectId: p.subjectId,
        amount: p.amount,
        asset: p.assetCode,
        network: p.network,
        transactionHash: p.txHash,
        purchasedAt: p.purchasedAt.toISOString(),
      })),
      pending: intents.filter((i) => i.status === 'submitted').map(intentView),
    };
  }
}
