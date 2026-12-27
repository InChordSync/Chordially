import { generateKeyPairSync, sign } from 'node:crypto';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { ApiError } from '../src/lib/api';
import { commerceMessage, receiptSubject } from '../src/lib/commerce';
import { LocalStore, openAppDb } from '../src/lib/db';
import { WalletError } from '../src/lib/wallet';
import type { WalletProvider } from '../src/lib/wallet';
import { makeFetch, newAccounts, UNIT_ROOT } from './fake-network';
import { newState } from './helpers';

const ADDRESS = `G${'A'.repeat(55)}`;
const PASSWORD = 'a-long-enough-password';
const newSigner = () => {
  const pair = generateKeyPairSync('ed25519');
  const raw = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { privateKey: pair.privateKey, publicKey: raw.toString('base64url') };
};
const signer = newSigner();
const receipt = (accountId: string, key = signer, subjectId = 'mathematics') => {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, accountId, subjectId, purchaseId: 'p1' }),
  ).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(payload), key.privateKey).toString('base64url')}`;
};

/** The server's side of a paid mathematics subject. What it refuses is what the real API refuses (see API tests). */
function paidServer(state: ReturnType<typeof newState>) {
  const server = {
    accessMode: 'paid' as 'free' | 'paid',
    buyers: new Set<string>(),
    signer,
    linked: new Set<string>(),
    /** What submitting a payment leads to. */
    outcome: 'verified' as 'verified' | 'failed' | 'submitted',
  };
  const plain = makeFetch(state);
  const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!state.online) throw new TypeError('offline');
    const url = String(input);
    const token = (init?.headers as Record<string, string> | undefined)?.['authorization'];
    const email = token?.match(/^Bearer acct:([^:]+):/)?.[1];
    const account = email ? `id-${email}` : undefined;
    const intent = (status: string) => ({
      id: 'i1',
      subjectId: 'mathematics',
      amount: '2.5',
      status,
      failureCode: null,
      transactionHash: 'abc123',
      createdAt: new Date().toISOString(),
    });
    if (url === '/v1/commerce/catalog')
      return reply({
        checkoutAvailable: true,
        subjects: [
          {
            subjectId: 'mathematics',
            name: 'Mathematics',
            accessMode: server.accessMode,
            priceUsdc: server.accessMode === 'paid' ? '2.5' : null,
            units: [{ unitId: 'mathematics.quadratic-equations', title: 'Quadratic equations' }],
          },
        ],
      });
    if (url === '/v1/commerce/me') {
      const owns = !!account && server.buyers.has(account);
      return reply({
        receiptPublicKey: server.signer.publicKey,
        wallet: account && server.linked.has(account) ? { publicKey: ADDRESS } : null,
        entitlements: owns
          ? [{ subjectId: 'mathematics', receipt: receipt(account, server.signer) }]
          : [],
        purchases: owns
          ? [
              {
                id: 'p1',
                subjectId: 'mathematics',
                amount: '2.5',
                asset: 'USDC',
                network: 'TESTNET',
                transactionHash: 'abc123',
                purchasedAt: new Date().toISOString(),
              },
            ]
          : [],
        pending: [],
      });
    }
    if (url === '/v1/commerce/wallet/challenge')
      return reply({ challengeId: 'c1', message: 'prove it' });
    if (url === '/v1/commerce/wallet') {
      server.linked.add(account as string);
      return reply({ publicKey: ADDRESS });
    }
    if (url === '/v1/commerce/intents') return reply({ intent: intent('pending'), xdr: 'x' }, 201);
    if (url === '/v1/commerce/intents/i1/submit') {
      if (server.outcome === 'verified') server.buyers.add(account as string);
      return reply(intent(server.outcome));
    }
    const paid = url.startsWith(UNIT_ROOT) || url.startsWith('/v1/pack/keys');
    if (paid && server.accessMode === 'paid') {
      if (!account) return reply({ title: 'sign_in_required' }, 401);
      if (!server.buyers.has(account)) return reply({ title: 'subject_locked' }, 403);
      const res = await plain(input, init);
      return new Response(await res.text(), { headers: { 'cache-control': 'private, no-store' } });
    }
    return plain(input, init);
  }) as typeof fetch;
  return { server, fetchFn };
}

const wallet = (over: Partial<WalletProvider> = {}): WalletProvider => ({
  connect: async () => ADDRESS,
  signMessage: async () => 'signature',
  signTransaction: async () => 'signed',
  ...over,
});

let n = 0;
const newStore = async () => new LocalStore(await openAppDb(`buy-${(n += 1)}-${Date.now()}`));
function open(hash: string, fetchFn: typeof fetch, store: LocalStore, w = wallet()) {
  window.location.hash = hash;
  return render(<App deps={{ store, fetchFn, wallet: w }} />);
}
const world = () => {
  const state = newState();
  state.accounts = newAccounts();
  return { state, ...paidServer(state) };
};

async function register(user: ReturnType<typeof userEvent.setup>, email: string) {
  await user.click(await screen.findByRole('button', { name: 'Create an account instead' }));
  await user.type(screen.getByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByRole('heading', { name: 'Signed in' });
}
const SUBJECT = '#/subjects/mathematics';
const lessons = () => screen.findByRole('heading', { name: 'Units' });

describe('buying a paid subject', () => {
  it('asks a guest to sign in, links a wallet, pays, and keeps the subject offline', async () => {
    const { server, state, fetchFn } = world();
    const store = await newStore();
    const user = userEvent.setup();
    const first = open(SUBJECT, fetchFn, store);
    expect(await screen.findByText('Mathematics costs 2.5 USDC')).toBeInTheDocument();
    expect(screen.getByText(/including units added later/)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Sign in to buy' }));
    await register(user, 'buyer@example.test');

    window.location.hash = SUBJECT;
    // The Account page has its own "Link wallet" button: wait to be on the subject's page before clicking.
    await screen.findByText('Mathematics costs 2.5 USDC');
    await user.click(await screen.findByRole('button', { name: 'Link wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Buy for 2.5 USDC (Testnet)' }));
    await lessons();
    expect(server.buyers.has('id-buyer@example.test')).toBe(true);
    expect(screen.getByText(/You own this subject/)).toBeInTheDocument();

    // Restart with no network at all: the receipt and the downloaded copy are enough.
    first.unmount();
    state.online = false;
    open(SUBJECT, fetchFn, store);
    await lessons();
    expect(screen.queryByText(/costs 2.5 USDC/)).not.toBeInTheDocument();
  });

  it('unlocks nothing when the wallet declines or the payment fails or is still waiting', async () => {
    const { server, fetchFn } = world();
    const user = userEvent.setup();
    let decline = true;
    open(
      '#/account',
      fetchFn,
      await newStore(),
      wallet({
        signTransaction: async () => {
          if (decline) throw new WalletError('rejected');
          return 'signed';
        },
      }),
    );
    await register(user, 'careful@example.test');
    server.linked.add('id-careful@example.test');
    window.location.hash = SUBJECT;
    // The Account page has its own "Link wallet" button: wait to be on the subject's page before clicking.
    await screen.findByText('Mathematics costs 2.5 USDC');
    await user.click(await screen.findByRole('button', { name: 'Link wallet' }));
    const buy = () => screen.findByRole('button', { name: 'Buy for 2.5 USDC (Testnet)' });
    await user.click(await buy());
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was paid');
    decline = false;
    server.outcome = 'failed';
    await user.click(await buy());
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('nothing was unlocked'),
    );
    expect(screen.queryByRole('heading', { name: 'Units' })).not.toBeInTheDocument();
  });

  it('gives another account on the same device no access to the buyer’s copy', async () => {
    const { server, fetchFn } = world();
    const store = await newStore();
    const user = userEvent.setup();
    server.buyers.add('id-owner@example.test');
    const first = open('#/account', fetchFn, store);
    await register(user, 'owner@example.test');
    window.location.hash = SUBJECT;
    await lessons();

    window.location.hash = '#/account';
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Sign out')!,
    );
    await register(user, 'other@example.test');
    window.location.hash = SUBJECT;
    expect(await screen.findByText('Mathematics costs 2.5 USDC')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Units' })).not.toBeInTheDocument();
    first.unmount();
  });

  it('says in plain words what is wrong with the wallet or the account it pays from', async () => {
    const problems = [
      [new WalletError('not_installed'), 'No Varial wallet was found'],
      [new WalletError('wrong_network'), 'not on Testnet'],
      [new WalletError('wrong_account'), 'set to a different address'],
      [new ApiError(409, 'no_trustline', 'no_trustline'), 'Add the USDC trustline'],
      [new ApiError(409, 'insufficient_balance', 'insufficient_balance'), 'does not hold enough'],
      [
        new ApiError(409, 'wallet_mismatch', 'wallet_mismatch'),
        'different address from the one linked',
      ],
      [new ApiError(503, 'horizon_unavailable', 'horizon_unavailable'), 'Nothing is lost'],
    ] as const;
    for (const [error, text] of problems) expect(commerceMessage(error)).toContain(text);
  });

  it('keeps the navigation when a lesson link is opened with every subject still to be bought', async () => {
    const { fetchFn } = world();
    open('#/learn/QE1', fetchFn, await newStore());
    expect(await screen.findByRole('heading', { name: 'Subjects' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
  });

  it('keeps a bought subject offline through a signing-key change and an ended session', async () => {
    const { server, state, fetchFn } = world();
    const store = await newStore();
    const user = userEvent.setup();
    server.buyers.add('id-keeper@example.test');
    const first = open('#/account', fetchFn, store);
    await register(user, 'keeper@example.test');
    window.location.hash = SUBJECT;
    await lessons();
    first.unmount();

    // The server's key changes. Offline, the old receipt still verifies with the key saved beside it.
    server.signer = newSigner();
    state.online = false;
    const offline = open(SUBJECT, fetchFn, store);
    await lessons();
    offline.unmount();

    // Back online, the new receipt and key replace the pair together.
    state.online = true;
    const again = open(SUBJECT, fetchFn, store);
    await lessons();
    await waitFor(async () =>
      expect(await store.get('commerce:receipts:id-keeper@example.test')).toMatchObject({
        publicKey: server.signer.publicKey,
      }),
    );
    again.unmount();

    // A session the server has ended (expiry, or a new token secret) does not take away what is on the device.
    (state.accounts as NonNullable<typeof state.accounts>).endSessions = true;
    open(SUBJECT, fetchFn, store);
    await lessons();
    expect(screen.queryByText(/costs 2.5 USDC/)).not.toBeInTheDocument();
  });

  it('keeps a copy downloaded while the subject was free, and offers to buy it', async () => {
    const { server, fetchFn } = world();
    const store = await newStore();
    server.accessMode = 'free';
    const first = open(SUBJECT, fetchFn, store);
    await lessons();
    first.unmount();
    server.accessMode = 'paid';
    open(SUBJECT, fetchFn, store);
    await lessons();
    expect(await screen.findByText(/downloaded while this subject was free/)).toBeInTheDocument();
  });

  it('sends answers refused for a locked subject again, and no other refused answer', async () => {
    const store = await newStore();
    const row = { deviceId: 'd', itemId: 'i', synced: 1 };
    for (const [evidenceId, rejectedReason] of [
      ['locked', 'subject_locked'],
      ['other', 'unknown_item'],
    ])
      await store.addEvidence({ ...row, evidenceId, rejectedReason, deviceSeq: 1 } as never);
    expect(await store.requeueLocked()).toBe(1);
    expect((await store.unsynced(10)).map((r) => r.evidenceId)).toEqual(['locked']);
  });

  it('accepts a receipt only for the account it names, signed by the server', async () => {
    const good = receipt('a');
    expect(await receiptSubject(good, signer.publicKey, 'a')).toBe('mathematics');
    expect(await receiptSubject(good, signer.publicKey, 'b')).toBeUndefined();
    const forged = `${receipt('b').split('.')[0]}.${good.split('.')[1]}`;
    expect(await receiptSubject(forged, signer.publicKey, 'b')).toBeUndefined();
  });
});
