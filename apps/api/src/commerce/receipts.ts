import { createPrivateKey, createPublicKey, hkdfSync, sign } from 'node:crypto';

/**
 * Entitlement receipts: a signed statement that an account bought a subject, which the learner app can check offline.
 * The Ed25519 key is derived from the server's token secret, so the private half never leaves the server and needs no
 * new secret to manage. It signs nothing on Stellar and controls no funds.
 */
export interface Receipt {
  v: 1;
  accountId: string;
  subjectId: string;
  purchaseId: string;
  issuedAt: string;
}

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

export function receiptSigner(secret: string) {
  const seed = Buffer.from(hkdfSync('sha256', secret, 'chordially', 'entitlement-receipt.v1', 32));
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(key)
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64url');
  return {
    publicKey,
    sign(receipt: Receipt): string {
      const payload = Buffer.from(JSON.stringify(receipt)).toString('base64url');
      return `${payload}.${sign(null, Buffer.from(payload), key).toString('base64url')}`;
    },
  };
}
