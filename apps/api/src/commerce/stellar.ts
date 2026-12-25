import { createHash } from 'node:crypto';
import {
  Account,
  Asset,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { toUnits } from './money';

/**
 * The only network and asset this deployment knows. There is no setting, request field or code path that selects
 * another network: every transaction is built and checked against the Testnet passphrase.
 */
export const STELLAR = {
  network: 'TESTNET',
  passphrase: Networks.TESTNET,
  horizonUrl: 'https://horizon-testnet.stellar.org',
  assetCode: 'USDC',
  /** Circle's USDC issuer on Stellar Testnet. Never taken from a browser, Studio or the environment. */
  usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
} as const;

export const isPublicKey = (v: string) => StrKey.isValidEd25519PublicKey(v);

/** SEP-53: an ed25519 signature over SHA-256 of the fixed prefix followed by the message. */
export function verifySignedMessage(
  publicKey: string,
  message: string,
  signature: string,
): boolean {
  const bytes = Buffer.from(signature, 'base64');
  if (bytes.length !== 64 || !isPublicKey(publicKey)) return false;
  const hash = createHash('sha256').update(`Stellar Signed Message:\n${message}`, 'utf8').digest();
  return Keypair.fromPublicKey(publicKey).verify(hash, bytes);
}

export interface PaymentTerms {
  payer: string;
  destination: string;
  amount: string;
  assetCode: string;
  assetIssuer: string;
  reference: string;
}

/** The unsigned payment the learner's wallet is asked to sign, and the hash it will have once signed. */
export function buildPayment(terms: PaymentTerms, sequence: string, expiresAt: Date) {
  const tx = new TransactionBuilder(new Account(terms.payer, sequence), {
    fee: '1000',
    networkPassphrase: STELLAR.passphrase,
    timebounds: { minTime: 0, maxTime: Math.floor(expiresAt.getTime() / 1000) },
  })
    .addOperation(
      Operation.payment({
        destination: terms.destination,
        asset: new Asset(terms.assetCode, terms.assetIssuer),
        amount: terms.amount,
      }),
    )
    .addMemo(Memo.text(terms.reference))
    .build();
  return { xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString('hex') };
}

/** A plain (never fee-bump) Testnet transaction from an envelope, or null when the text is not one. */
export function parseEnvelope(xdr: string): Transaction | null {
  try {
    const tx = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase);
    return tx instanceof FeeBumpTransaction ? null : tx;
  } catch {
    return null;
  }
}

export const hashOf = (tx: Transaction) => Buffer.from(tx.hash()).toString('hex');

/** The fields of a Horizon transaction record that verification relies on. */
export interface LedgerTransaction {
  hash: string;
  successful: boolean;
  envelopeXdr: string;
}

export type PaymentProblem =
  | 'transaction_failed'
  | 'malformed_transaction'
  | 'wrong_transaction'
  | 'wrong_source'
  | 'wrong_operation'
  | 'wrong_destination'
  | 'wrong_asset'
  | 'wrong_issuer'
  | 'wrong_amount'
  | 'wrong_memo';

/**
 * Whether a transaction taken from the ledger is exactly the payment that was asked for. Returns the first thing that
 * is wrong, or null. The hash covers the network passphrase, so an envelope from another network cannot match.
 */
export function checkPayment(
  record: LedgerTransaction,
  terms: PaymentTerms & { txHash: string },
): PaymentProblem | null {
  if (!record.successful) return 'transaction_failed';
  const tx = parseEnvelope(record.envelopeXdr);
  if (!tx) return 'malformed_transaction';
  if (record.hash !== terms.txHash || hashOf(tx) !== terms.txHash) return 'wrong_transaction';
  if (tx.source !== terms.payer) return 'wrong_source';
  const [op, extra] = tx.operations;
  if (!op || extra || op.type !== 'payment') return 'wrong_operation';
  if (op.source && op.source !== terms.payer) return 'wrong_source';
  if (op.destination !== terms.destination) return 'wrong_destination';
  if (op.asset.getCode() !== terms.assetCode) return 'wrong_asset';
  if (op.asset.getIssuer() !== terms.assetIssuer) return 'wrong_issuer';
  const paid = toUnits(op.amount);
  if (paid === null || paid !== toUnits(terms.amount)) return 'wrong_amount';
  // The SDK gives a text memo back as bytes.
  const memo =
    tx.memo.type === 'text' ? Buffer.from(tx.memo.value as Uint8Array).toString('utf8') : null;
  if (memo !== terms.reference) return 'wrong_memo';
  return null;
}
