import { verifyAsync } from '@noble/ed25519';
import { ApiError } from './api';
import type { ApiClient, Catalog, MyCommerce, PaymentIntent } from './api';
import type { LocalStore } from './db';
import { TESTNET_PASSPHRASE, WalletError } from './wallet';
import type { WalletProvider } from './wallet';

const CATALOG_KEY = 'commerce:catalog';
/** Kept per account: another account signing in on this device never reads it as its own. */
const receiptsKey = (accountId: string) => `commerce:receipts:${accountId}`;

interface StoredReceipts {
  publicKey: string;
  receipts: string[];
}

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** The subject a receipt grants to this account, or undefined when it does not verify or is someone else's. */
export async function receiptSubject(
  receipt: string,
  publicKey: string,
  accountId: string,
): Promise<string | undefined> {
  try {
    const [payload, signature] = receipt.split('.') as [string, string];
    const ok = await verifyAsync(
      fromBase64Url(signature),
      new TextEncoder().encode(payload),
      fromBase64Url(publicKey),
    );
    if (!ok) return undefined;
    const body = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      v?: number;
      accountId?: string;
      subjectId?: string;
    };
    return body.v === 1 && body.accountId === accountId ? body.subjectId : undefined;
  } catch {
    return undefined;
  }
}

/** The subjects this account owns, from the signed receipts on this device. Needs no network. */
export async function ownedSubjects(store: LocalStore, accountId: string): Promise<Set<string>> {
  const saved = await store.get<StoredReceipts>(receiptsKey(accountId));
  const owned = new Set<string>();
  for (const r of saved?.receipts ?? []) {
    const subject = await receiptSubject(r, (saved as StoredReceipts).publicKey, accountId);
    if (subject) owned.add(subject);
  }
  return owned;
}

export async function saveReceipts(store: LocalStore, accountId: string, mine: MyCommerce) {
  await store.set(receiptsKey(accountId), {
    publicKey: mine.receiptPublicKey,
    receipts: mine.entitlements.map((e) => e.receipt),
  } satisfies StoredReceipts);
}

/** The catalogue from the server, else as this device last saw it. */
export async function loadCatalog(store: LocalStore, api: ApiClient): Promise<Catalog | undefined> {
  try {
    const catalog = await api.catalog();
    if (!Array.isArray(catalog?.subjects)) throw new Error('not a catalogue');
    await store.set(CATALOG_KEY, catalog);
    return catalog;
  } catch {
    return store.get<Catalog>(CATALOG_KEY);
  }
}

export async function linkWallet(api: ApiClient, wallet: WalletProvider, replace: boolean) {
  const address = await wallet.connect();
  const challenge = await api.walletChallenge(address);
  const signature = await wallet.signMessage(challenge.message, address);
  return api.linkWallet({
    challengeId: challenge.challengeId,
    signature,
    networkPassphrase: TESTNET_PASSPHRASE,
    replace,
  });
}

export type BuyStep = 'preparing' | 'approving' | 'confirming';

/**
 * Pays for a subject. The server fixes the price and the payment; the wallet signs it; only the server's verification
 * of the ledger makes it a purchase. A result other than `verified` unlocks nothing.
 */
export async function buySubject(
  api: ApiClient,
  wallet: WalletProvider,
  subjectId: string,
  onStep: (step: BuyStep) => void,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<PaymentIntent> {
  onStep('preparing');
  const address = await wallet.connect();
  const { intent, xdr } = await api.createIntent({
    subjectId,
    walletPublicKey: address,
    networkPassphrase: TESTNET_PASSPHRASE,
  });
  onStep('approving');
  const signed = await wallet.signTransaction(xdr, address);
  onStep('confirming');
  let result = await api.submitIntent(intent.id, signed);
  for (let i = 0; i < 3 && result.status === 'submitted'; i += 1) {
    await pause(3000);
    result = await api.verifyIntent(intent.id).catch(() => result);
  }
  return result;
}

const MESSAGES: Record<string, string> = {
  not_installed:
    'No Varial wallet was found. Install the Varial browser extension on a computer, set it to Testnet, then try again.',
  rejected: 'You declined the request in your wallet, or it is locked. Nothing was paid.',
  wrong_network: 'Your wallet is not on Testnet. Switch Varial to Testnet and try again.',
  wrong_account:
    'Your wallet is set to a different address. Switch to the right one and try again.',
  wallet_mismatch:
    'Your wallet is set to a different address from the one linked to your account. Switch it, or link the new one on the Account page.',
  wallet_not_linked: 'Link your wallet first.',
  wallet_in_use: 'That wallet address is linked to another account.',
  wallet_already_linked: 'Your account already has a wallet. Choose “Change wallet” to replace it.',
  challenge_invalid: 'That request expired. Try again.',
  signature_invalid: 'The signature did not match that address. Try again.',
  wallet_unfunded:
    'That Testnet account does not exist yet. Fund it with test XLM (Friendbot), then try again.',
  no_trustline:
    'Your wallet cannot hold Testnet USDC yet. Add the USDC trustline in Varial, then try again.',
  insufficient_balance: 'Your wallet does not hold enough Testnet USDC.',
  already_owned: 'You already own this subject.',
  subject_not_for_sale: 'This subject is not for sale right now.',
  checkout_not_configured: 'Payments are not set up on this server, so nothing can be bought yet.',
  treasury_not_ready: 'Payments are not set up on this server, so nothing can be bought yet.',
  horizon_unavailable:
    'The Stellar Testnet service is not answering. Nothing is lost: try again shortly.',
  intent_expired: 'That payment request expired. Start again.',
};

export function commerceMessage(e: unknown): string {
  if (e instanceof WalletError)
    return MESSAGES[e.problem] ?? 'Your wallet could not complete that. Try again.';
  if (e instanceof ApiError) return MESSAGES[e.title ?? ''] ?? 'That could not be completed.';
  return "Can't reach the server. Check your connection and try again.";
}

export const explorerUrl = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(hash)}`;
