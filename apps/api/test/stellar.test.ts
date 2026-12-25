import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import type { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { canonicalPrice, formatUnits, toUnits } from '../src/commerce/money';
import type { PaymentTerms } from '../src/commerce/stellar';
import { buildPayment, checkPayment, STELLAR, verifySignedMessage } from '../src/commerce/stellar';

const payer = Keypair.random();
const terms: PaymentTerms = {
  payer: payer.publicKey(),
  destination: Keypair.random().publicKey(),
  amount: '2.5',
  assetCode: 'USDC',
  assetIssuer: STELLAR.usdcIssuer,
  reference: 'CH-0123456789abcdef01234567',
};
const expires = new Date('2030-01-01T00:00:00Z');
const txHash = buildPayment(terms, '41', expires).hash;

interface Shape {
  source?: string;
  passphrase?: string;
  memo?: Memo;
  ops?: xdr.Operation[];
}
const pay = (over: Partial<typeof terms> & { opSource?: string } = {}) =>
  Operation.payment({
    destination: over.destination ?? terms.destination,
    asset: new Asset(over.assetCode ?? terms.assetCode, over.assetIssuer ?? terms.assetIssuer),
    amount: over.amount ?? terms.amount,
    ...(over.opSource ? { source: over.opSource } : {}),
  });

/** A ledger record for a transaction of the given shape, checked as if the intent had expected its hash. */
function judge(shape: Shape, successful = true) {
  const b = new TransactionBuilder(new Account(shape.source ?? terms.payer, '41'), {
    fee: '1000',
    networkPassphrase: shape.passphrase ?? Networks.TESTNET,
  });
  for (const op of shape.ops ?? [pay()]) b.addOperation(op);
  const tx = b
    .addMemo(shape.memo ?? Memo.text(terms.reference))
    .setTimeout(0)
    .build();
  const hash = Buffer.from(tx.hash()).toString('hex');
  return checkPayment({ hash, successful, envelopeXdr: tx.toXDR() }, { ...terms, txHash: hash });
}

describe('payment verification', () => {
  it('accepts exactly the payment asked for', () => {
    expect(judge({})).toBeNull();
  });

  it.each([
    ['another source', { source: Keypair.random().publicKey() }, 'wrong_source'],
    [
      'another operation source',
      { ops: [pay({ opSource: Keypair.random().publicKey() })] },
      'wrong_source',
    ],
    [
      'another destination',
      { ops: [pay({ destination: Keypair.random().publicKey() })] },
      'wrong_destination',
    ],
    ['another asset code', { ops: [pay({ assetCode: 'USDX' })] }, 'wrong_asset'],
    [
      'another issuer',
      { ops: [pay({ assetIssuer: Keypair.random().publicKey() })] },
      'wrong_issuer',
    ],
    ['one stroop less', { ops: [pay({ amount: '2.4999999' })] }, 'wrong_amount'],
    ['one stroop more', { ops: [pay({ amount: '2.5000001' })] }, 'wrong_amount'],
    ['a second operation', { ops: [pay(), pay()] }, 'wrong_operation'],
    [
      'another operation type',
      { ops: [Operation.bumpSequence({ bumpTo: '99' })] },
      'wrong_operation',
    ],
    ['no memo', { memo: Memo.none() }, 'wrong_memo'],
    ['another memo', { memo: Memo.text('CH-other') }, 'wrong_memo'],
  ])('refuses %s', (_name, shape, problem) => {
    expect(judge(shape as Shape)).toBe(problem);
  });

  it('refuses failed, malformed, substituted and other-network transactions', () => {
    expect(judge({}, false)).toBe('transaction_failed');
    expect(
      checkPayment({ hash: txHash, successful: true, envelopeXdr: 'junk' }, { ...terms, txHash }),
    ).toBe('malformed_transaction');
    const mainnet = new TransactionBuilder(new Account(terms.payer, '41'), {
      fee: '1000',
      networkPassphrase: Networks.PUBLIC,
      timebounds: { minTime: 0, maxTime: Math.floor(expires.getTime() / 1000) },
    })
      .addOperation(pay())
      .addMemo(Memo.text(terms.reference))
      .build();
    // Byte for byte the same envelope; its Testnet hash is not the one Mainnet would have recorded.
    expect(
      checkPayment(
        {
          hash: Buffer.from(mainnet.hash()).toString('hex'),
          successful: true,
          envelopeXdr: mainnet.toXDR(),
        },
        { ...terms, txHash },
      ),
    ).toBe('wrong_transaction');
  });
});

describe('money', () => {
  it('is exact to seven places', () => {
    expect(toUnits('0.1')! + toUnits('0.2')!).toBe(toUnits('0.3'));
    expect(formatUnits(toUnits('10.5000000')!)).toBe('10.5');
    expect(canonicalPrice('0.0000001')).toBe('0.0000001');
    expect(canonicalPrice('10000.0000001')).toBeNull();
  });
});

describe('SEP-53 signed messages', () => {
  it('matches the specification’s test vector', () => {
    const address = 'GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L';
    const signature =
      'fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==';
    expect(verifySignedMessage(address, 'Hello, World!', signature)).toBe(true);
    expect(verifySignedMessage(address, 'Hello, World', signature)).toBe(false);
  });
});
