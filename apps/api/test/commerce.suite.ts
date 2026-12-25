import { createHash, createPublicKey, randomUUID, verify as verifySignature } from 'node:crypto';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Transaction } from '@stellar/stellar-sdk';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HorizonUnavailable } from '../src/commerce/horizon';
import type { HorizonGateway, LedgerAccount, SubmitOutcome } from '../src/commerce/horizon';
import type { LedgerTransaction } from '../src/commerce/stellar';
import { STELLAR } from '../src/commerce/stellar';
import { createApp } from '../src/create-app';
import { ADMIN, staffKit } from './staff-kit';
import { FakeClock, items, recorder, testConfig } from './helpers';

const SUBJECT = 'mathematics';
const UNIT = 'mathematics.quadratic-equations';
const PASSWORD = 'a-long-enough-password';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

/** A Testnet stand-in. It exists only here: production code has no way to succeed without Horizon. */
class FakeHorizon implements HorizonGateway {
  accounts = new Map<string, LedgerAccount>();
  ledger = new Map<string, LedgerTransaction>();
  down = false;
  /** What happens to the next submissions. */
  mode: 'ok' | 'lost_reply' | 'dropped' | 'rejected' | 'failed_on_ledger' = 'ok';
  submissions = 0;

  private up() {
    if (this.down) throw new HorizonUnavailable('down');
  }
  fund(publicKey: string, usdc: string | null = '100') {
    this.accounts.set(publicKey, {
      sequence: '1000',
      balances: [
        { assetCode: 'XLM', assetIssuer: '', balance: '100' },
        ...(usdc === null
          ? []
          : [{ assetCode: 'USDC', assetIssuer: STELLAR.usdcIssuer, balance: usdc }]),
      ],
    });
  }
  async account(publicKey: string) {
    this.up();
    return this.accounts.get(publicKey);
  }
  async transaction(hash: string) {
    this.up();
    return this.ledger.get(hash);
  }
  put(tx: Transaction, successful = true) {
    const hash = Buffer.from(tx.hash()).toString('hex');
    this.ledger.set(hash, { hash, successful, envelopeXdr: tx.toXDR() });
  }
  async submit(xdr: string): Promise<SubmitOutcome> {
    this.submissions += 1;
    if (this.mode === 'dropped') return { kind: 'unknown' };
    if (this.mode === 'rejected')
      return { kind: 'rejected', codes: ['tx_failed', 'op_underfunded'] };
    this.put(
      TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction,
      this.mode !== 'failed_on_ledger',
    );
    return this.mode === 'lost_reply' ? { kind: 'unknown' } : { kind: 'ok' };
  }
}

/** What Varial does for signMessage (SEP-53). */
const signText = (kp: Keypair, message: string) =>
  Buffer.from(
    kp.sign(createHash('sha256').update(`Stellar Signed Message:\n${message}`).digest()),
  ).toString('base64');

const signXdr = (kp: Keypair, xdr: string) => {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
  tx.sign(kp);
  return tx.toXDR();
};

export function commerceSuite(name: string, store: Record<string, string>, enabled = true) {
  (enabled ? describe : describe.skip)(`subject purchases (${name})`, () => {
    const run = randomUUID().slice(0, 8);
    const treasury = Keypair.random();
    const horizon = new FakeHorizon();
    let clock: FakeClock;
    let app: Awaited<ReturnType<typeof createApp>>;
    const http = () => request(app.getHttpServer());
    let kit: ReturnType<typeof staffKit>;
    let admin = '';
    let finance = '';
    let editor = '';
    let n = 0;
    const staffEmail = (t: string) => `${t}-${run}-${(n += 1)}@chordially.test`;

    beforeAll(async () => {
      clock = new FakeClock();
      horizon.fund(treasury.publicKey(), '0');
      app = await createApp(
        testConfig({
          ...store,
          STELLAR_TREASURY_PUBLIC_KEY: treasury.publicKey(),
          BOOTSTRAP_ADMIN_EMAIL: ADMIN.email,
          BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
        }),
        clock,
        undefined,
        horizon,
      );
      await app.init();
      kit = staffKit(() => ({ app, http, clock }), clock);
      admin = await kit.signIn(ADMIN.email, ADMIN.password);
      finance = (await kit.staffWith(admin, staffEmail('fin'), 'finance', SUBJECT)).token;
      editor = (await kit.staffWith(admin, staffEmail('ed'), 'editor', '*')).token;
      await setPrice('free');
    });
    afterAll(async () => {
      await app?.close();
    });

    // ---- helpers ----------------------------------------------------------------------------------------------------
    const pricingPath = `/v1/studio/subjects/${SUBJECT}/pricing`;
    const setPrice = (
      accessMode: 'free' | 'paid',
      priceUsdc?: string,
      token = finance,
      path = pricingPath,
    ) =>
      http()
        .put(path)
        .set(bearer(token))
        .send({ accessMode, ...(priceUsdc ? { priceUsdc } : {}), reason: 'pricing test' });

    async function learner() {
      const email = `buyer-${run}-${(n += 1)}@example.test`;
      const res = await http().post('/v1/auth/register').send({ email, password: PASSWORD });
      expect(res.status).toBe(201);
      return { token: res.body.token as string, id: res.body.account.id as string, email };
    }
    type Learner = Awaited<ReturnType<typeof learner>>;
    const post = (l: Learner, path: string, body: object = {}) =>
      http().post(`/v1/commerce/${path}`).set(bearer(l.token)).send(body);
    const me = async (l: Learner) =>
      (await http().get('/v1/commerce/me').set(bearer(l.token))).body;

    async function link(l: Learner, kp = Keypair.random(), replace = false) {
      const c = await post(l, 'wallet/challenge', { publicKey: kp.publicKey() });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const res = await http()
        .put('/v1/commerce/wallet')
        .set(bearer(l.token))
        .send({
          challengeId: c.body.challengeId,
          signature: signText(kp, c.body.message),
          networkPassphrase: Networks.TESTNET,
          replace,
        });
      return { res, kp, challenge: c.body };
    }
    async function buyer(usdc: string | null = '100') {
      const l = await learner();
      const { res, kp } = await link(l);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      horizon.fund(kp.publicKey(), usdc);
      return { ...l, kp };
    }
    const intent = (l: Learner, kp: Keypair, over: object = {}) =>
      post(l, 'intents', {
        subjectId: SUBJECT,
        walletPublicKey: kp.publicKey(),
        networkPassphrase: Networks.TESTNET,
        ...over,
      });
    const keysFor = (token: string) => http().get('/v1/pack/keys').set(bearer(token));
    const manifestFor = (token?: string) => {
      const r = http().get(`/v1/content/${SUBJECT}/${UNIT}/manifest`);
      return token ? r.set(bearer(token)) : r;
    };
    async function guest() {
      const deviceId = randomUUID();
      const res = await http().post('/v1/profiles').send({ deviceId });
      return { deviceId, token: res.body.token as string };
    }

    // ---- pricing and permissions -----------------------------------------------------------------------------------
    it('lets finance set a price, and nobody without billing.manage in that subject', async () => {
      for (const token of [editor, admin])
        expect((await setPrice('paid', '2', token)).status).toBe(403);
      const otherSubject = (await kit.staffWith(admin, staffEmail('fin'), 'finance', 'chemistry'))
        .token;
      expect((await setPrice('paid', '2', otherSubject)).status).toBe(403);
      expect((await http().put(pricingPath).send({})).status).toBe(401);
      expect((await http().get('/v1/studio/pricing').set(bearer(editor))).status).toBe(403);

      const saved = await setPrice('paid', '2.50');
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body).toEqual({ subjectId: SUBJECT, accessMode: 'paid', priceUsdc: '2.5' });
      const list = await http().get('/v1/studio/pricing').set(bearer(finance));
      expect(list.body.subjects).toEqual([
        expect.objectContaining({
          subjectId: SUBJECT,
          accessMode: 'paid',
          priceUsdc: '2.5',
          canManage: true,
          units: [{ unitId: UNIT, title: expect.any(String) }],
        }),
      ]);
      const catalog = await http().get('/v1/commerce/catalog');
      expect(catalog.body).toMatchObject({
        network: 'TESTNET',
        asset: 'USDC',
        checkoutAvailable: true,
      });
      expect(catalog.body.subjects[0]).toMatchObject({ accessMode: 'paid', priceUsdc: '2.5' });
    });

    it('rejects prices that are not exact, positive and bounded', async () => {
      for (const bad of ['', '0', '0.0', '-1', '1e3', '1.00000001', '10001', 'ten', ' 1,5'])
        expect((await setPrice('paid', bad)).status, bad).toBe(400);
      expect((await setPrice('paid')).status).toBe(400);
      expect(
        (await setPrice('paid', '1', finance, '/v1/studio/subjects/nope/pricing')).status,
      ).toBe(403);
      const all = (await kit.staffWith(admin, staffEmail('fin'), 'finance', '*')).token;
      expect((await setPrice('paid', '1', all, '/v1/studio/subjects/nope/pricing')).status).toBe(
        404,
      );
    });

    it('records who changed a price, from what, to what', async () => {
      await setPrice('paid', '3');
      const res = await http()
        .get('/v1/console/audit?action=billing.pricing.changed&limit=50')
        .set(bearer(admin));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(JSON.stringify(res.body)).toContain('"priceUsdc":"3"');
    });

    // ---- wallet ------------------------------------------------------------------------------------------------------
    it('links a wallet only with a fresh signature over this account’s own challenge', async () => {
      const a = await learner();
      const b = await learner();
      const kp = Keypair.random();
      const c = (await post(a, 'wallet/challenge', { publicKey: kp.publicKey() })).body;
      const put = (l: Learner, over: object = {}) =>
        http()
          .put('/v1/commerce/wallet')
          .set(bearer(l.token))
          .send({
            challengeId: c.challengeId,
            signature: signText(kp, c.message),
            networkPassphrase: Networks.TESTNET,
            ...over,
          });
      expect((await put(a, { networkPassphrase: Networks.PUBLIC })).body.title).toBeDefined();
      expect((await put(b)).status).toBe(400); // another account cannot use it
      expect((await put(a, { signature: signText(Keypair.random(), c.message) })).status).toBe(400);
      expect((await put(a)).status).toBe(400); // the failed signature used it up
      expect((await link(a, kp)).res.status).toBe(200);
      expect((await me(a)).wallet).toEqual({ publicKey: kp.publicKey(), network: 'TESTNET' });
      expect((await link(b, kp)).res.status).toBe(409); // one wallet, one account
      expect((await link(a)).res.status).toBe(409); // no silent overwrite
      expect((await link(a, Keypair.random(), true)).res.status).toBe(200);
      expect((await http().delete('/v1/commerce/wallet').set(bearer(a.token))).status).toBe(204);
      expect((await me(a)).wallet).toBeNull();
    });

    it('refuses expired and replayed challenges, malformed input, guests and secret keys', async () => {
      const a = await learner();
      const kp = Keypair.random();
      const c = (await post(a, 'wallet/challenge', { publicKey: kp.publicKey() })).body;
      const body = {
        challengeId: c.challengeId,
        signature: signText(kp, c.message),
        networkPassphrase: Networks.TESTNET,
      };
      const put = () => http().put('/v1/commerce/wallet').set(bearer(a.token)).send(body);
      clock.time = new Date(clock.time.getTime() + 6 * 60_000);
      expect((await put()).status).toBe(400);
      const fresh = await link(a, kp);
      expect(fresh.res.status).toBe(200);
      const replay = await http()
        .put('/v1/commerce/wallet')
        .set(bearer(a.token))
        .send({ ...body, challengeId: fresh.challenge.challengeId });
      expect(replay.status).toBe(400);
      expect((await post(a, 'wallet/challenge', { publicKey: kp.secret() })).status).toBe(400);
      expect((await post(a, 'wallet/challenge', { publicKey: 'G'.repeat(56) })).status).toBe(400);
      const g = await guest();
      expect(
        (
          await http()
            .post('/v1/commerce/wallet/challenge')
            .set(bearer(g.token))
            .send({ publicKey: kp.publicKey() })
        ).status,
      ).toBe(403);
    });

    // ---- content protection ------------------------------------------------------------------------------------------
    it('keeps free subjects open and locks every route of a paid one', async () => {
      await setPrice('free');
      const g = await guest();
      const free = await manifestFor();
      expect(free.status).toBe(200);
      expect(free.headers['cache-control']).toBe('public, max-age=60');
      expect((await keysFor(g.token)).status).toBe(200);
      const releaseId = (await keysFor(g.token)).body.releaseId as string;

      await setPrice('paid', '2');
      const l = await learner();
      const files = (token?: string) => {
        const r = http().get(
          `/v1/content/${SUBJECT}/${UNIT}/releases/${releaseId}/files/items.json`,
        );
        return token ? r.set(bearer(token)) : r;
      };
      expect((await manifestFor()).status).toBe(401);
      expect((await files()).status).toBe(401);
      expect((await manifestFor(g.token)).status).toBe(401);
      expect((await manifestFor(l.token)).status).toBe(403);
      expect((await files(l.token)).status).toBe(403);
      expect((await keysFor(g.token)).status).toBe(401);
      expect((await keysFor(l.token)).status).toBe(403);

      const rec = recorder(clock);
      const item = items.find((i) => i.bank === 'main')!;
      const sent = await http()
        .post('/v1/evidence')
        .set(bearer(g.token))
        .send({ records: [rec(g.deviceId, item.id, 1, { releaseId })] });
      expect(sent.body.results[0]).toMatchObject({
        status: 'release_mismatch',
        reasonCode: 'subject_locked',
        retryable: false,
      });
      expect(sent.body.results[0]).not.toHaveProperty('serverCorrect');

      const done = await http()
        .put('/v1/lessons/completions')
        .set(bearer(g.token))
        .send({
          completions: [
            { lessonId: item.objectiveId, releaseId, completedAt: clock.now().toISOString() },
          ],
        });
      expect(done.body.completions).toEqual([]);
      expect(done.body.rejected[0].reason).toBe('subject_locked');
    });

    // ---- payment -----------------------------------------------------------------------------------------------------
    it('grants the subject only after the ledger shows the exact payment, once', async () => {
      await setPrice('paid', '2.5');
      const l = await buyer();
      const created = await intent(l, l.kp);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const built = TransactionBuilder.fromXDR(created.body.xdr, Networks.TESTNET) as Transaction;
      expect(built.operations).toHaveLength(1);
      expect(built.operations[0]).toMatchObject({
        type: 'payment',
        destination: treasury.publicKey(),
      });
      expect(Number((built.operations[0] as { amount: string }).amount)).toBe(2.5);
      expect(Buffer.from(built.memo.value as Uint8Array).toString()).toBe(
        created.body.intent.reference,
      );
      expect((await manifestFor(l.token)).status).toBe(403); // nothing is unlocked by asking

      const id = created.body.intent.id as string;
      const signedXdr = signXdr(l.kp, created.body.xdr);
      expect((await post(l, `intents/${id}/submit`, { signedXdr: created.body.xdr })).status).toBe(
        400,
      );
      expect((await post(l, `intents/${id}/submit`, { signedXdr: 'not-xdr' })).status).toBe(400);
      const before = horizon.submissions;
      const [one, two] = await Promise.all([
        post(l, `intents/${id}/submit`, { signedXdr }),
        post(l, `intents/${id}/submit`, { signedXdr }),
      ]);
      expect([one.body.status, two.body.status]).toContain('verified');
      expect((await post(l, `intents/${id}/submit`, { signedXdr })).body.status).toBe('verified');
      expect(horizon.submissions - before).toBeLessThanOrEqual(2);

      const mine = await me(l);
      expect(mine.purchases).toHaveLength(1);
      expect(mine.purchases[0]).toMatchObject({
        subjectId: SUBJECT,
        amount: '2.5',
        asset: 'USDC',
        network: 'TESTNET',
      });
      const manifest = await manifestFor(l.token);
      expect(manifest.status).toBe(200);
      expect(manifest.headers['cache-control']).toBe('private, no-store');
      expect((await keysFor(l.token)).status).toBe(200);
      expect((await intent(l, l.kp)).status).toBe(409);

      // The receipt verifies with the published key and names this account and subject.
      const [payload, sig] = mine.entitlements[0].receipt.split('.') as [string, string];
      const key = createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: mine.receiptPublicKey },
        format: 'jwk',
      });
      expect(verifySignature(null, Buffer.from(payload), key, Buffer.from(sig, 'base64url'))).toBe(
        true,
      );
      expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toMatchObject({
        accountId: l.id,
        subjectId: SUBJECT,
      });

      // Another account sees nothing of it, and cannot touch the intent.
      const other = await learner();
      expect((await me(other)).purchases).toEqual([]);
      expect((await manifestFor(other.token)).status).toBe(403);
      expect((await post(other, `intents/${id}/verify`)).status).toBe(404);

      // Price changes, making it free, and unlinking the wallet never take the purchase away.
      await setPrice('paid', '9');
      await http().delete('/v1/commerce/wallet').set(bearer(l.token));
      expect((await manifestFor(l.token)).status).toBe(200);
      expect((await me(l)).purchases[0].amount).toBe('2.5');
      const login = await http()
        .post('/v1/auth/login')
        .send({ email: l.email, password: PASSWORD });
      expect((await manifestFor(login.body.token)).status).toBe(200);
    });

    it('refuses to start a payment that cannot succeed', async () => {
      await setPrice('paid', '5');
      const l = await learner();
      const kp = Keypair.random();
      expect((await intent(l, kp)).status).toBe(409); // no wallet
      const b = await buyer(null);
      expect((await intent(b, Keypair.random())).status).toBe(409); // not the linked wallet
      expect((await intent(b, b.kp, { networkPassphrase: Networks.PUBLIC })).status).toBe(400);
      expect((await intent(b, b.kp, { amount: '0.1' })).status).toBe(400); // the client cannot name a price
      expect((await intent(b, b.kp)).status).toBe(409); // no trustline
      horizon.fund(b.kp.publicKey(), '4.9999999');
      expect((await intent(b, b.kp)).status).toBe(409); // not enough
      horizon.accounts.delete(b.kp.publicKey());
      expect((await intent(b, b.kp)).status).toBe(409); // unfunded
      horizon.down = true;
      expect((await intent(b, b.kp)).status).toBe(503);
      horizon.down = false;
      await setPrice('free');
      expect((await intent(b, b.kp)).status).toBe(400);
    });

    it('survives lost replies and Horizon outages without granting early or twice', async () => {
      await setPrice('paid', '1');
      const l = await buyer();
      const c = (await intent(l, l.kp)).body;
      const signedXdr = signXdr(l.kp, c.xdr);
      horizon.mode = 'dropped';
      expect((await post(l, `intents/${c.intent.id}/submit`, { signedXdr })).body.status).toBe(
        'submitted',
      );
      expect((await manifestFor(l.token)).status).toBe(403);
      horizon.down = true;
      expect((await post(l, `intents/${c.intent.id}/verify`)).status).toBe(503);
      expect((await me(l)).pending).toHaveLength(1);
      horizon.down = false;
      horizon.mode = 'lost_reply';
      expect((await post(l, `intents/${c.intent.id}/submit`, { signedXdr })).body.status).toBe(
        'verified',
      );
      horizon.mode = 'ok';
      expect((await me(l)).purchases).toHaveLength(1);
    });

    it('fails a rejected or unsuccessful transaction, and expires an abandoned one', async () => {
      await setPrice('paid', '1');
      for (const [mode, code] of [
        ['rejected', 'op_underfunded'],
        ['failed_on_ledger', 'transaction_failed'],
      ] as const) {
        const l = await buyer();
        const c = (await intent(l, l.kp)).body;
        horizon.mode = mode;
        const res = await post(l, `intents/${c.intent.id}/submit`, {
          signedXdr: signXdr(l.kp, c.xdr),
        });
        horizon.mode = 'ok';
        expect(res.body).toMatchObject({ status: 'failed', failureCode: code });
        expect((await me(l)).purchases).toEqual([]);
      }
      const l = await buyer();
      const c = (await intent(l, l.kp)).body;
      clock.time = new Date(clock.time.getTime() + 13 * 60_000);
      const login = await http()
        .post('/v1/auth/login')
        .send({ email: l.email, password: PASSWORD });
      const again = { ...l, token: login.body.token as string };
      expect(
        (await post(again, `intents/${c.intent.id}/submit`, { signedXdr: signXdr(l.kp, c.xdr) }))
          .body.status,
      ).not.toBe('verified');
      expect((await post(again, `intents/${c.intent.id}/verify`)).body.status).toBe('expired');
      finance = (await kit.staffWith(admin, staffEmail('fin'), 'finance', SUBJECT)).token;
    });

    it('still grants a payment Horizon first refused but the ledger then included', async () => {
      await setPrice('paid', '1');
      const l = await buyer();
      const c = (await intent(l, l.kp)).body;
      const signedXdr = signXdr(l.kp, c.xdr);
      // A second copy of a transaction already in flight can be refused while the first one goes on to succeed.
      horizon.mode = 'rejected';
      const res = await post(l, `intents/${c.intent.id}/submit`, { signedXdr });
      horizon.mode = 'ok';
      expect(res.body.status).toBe('failed');
      expect((await me(l)).purchases).toEqual([]);
      horizon.put(TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction);
      expect((await me(l)).purchases).toHaveLength(1);
      expect((await manifestFor(l.token)).status).toBe(200);
    });

    it('keeps a purchase when a guest device is merged into the buyer, and on a second device', async () => {
      await setPrice('paid', '1');
      const l = await buyer();
      const c = (await intent(l, l.kp)).body;
      await post(l, `intents/${c.intent.id}/submit`, { signedXdr: signXdr(l.kp, c.xdr) });
      const g = await guest();
      await http()
        .post('/v1/auth/merge-device')
        .set(bearer(l.token))
        .send({ guestToken: g.token })
        .expect(200);
      expect((await me(l)).purchases).toHaveLength(1);
      const second = await http()
        .post('/v1/auth/login')
        .send({ email: l.email, password: PASSWORD });
      expect((await manifestFor(second.body.token)).status).toBe(200);
      // The guest credential that was merged in gains nothing by it.
      expect((await manifestFor(g.token)).status).not.toBe(200);
    });

    it('exports and erases wallet and purchases with the account', async () => {
      await setPrice('paid', '1');
      const l = await buyer();
      const c = (await intent(l, l.kp)).body;
      await post(l, `intents/${c.intent.id}/submit`, { signedXdr: signXdr(l.kp, c.xdr) });
      const exported = await http()
        .post('/v1/me/export')
        .set(bearer(l.token))
        .send({ password: PASSWORD });
      expect(exported.body.purchases).toHaveLength(1);
      expect(exported.body.wallet.publicKey).toBe(l.kp.publicKey());
      const erased = await http()
        .delete('/v1/me')
        .set(bearer(l.token))
        .send({ password: PASSWORD });
      expect(erased.status).toBeLessThan(300);
      // The record of the payment outlives the account, in the append-only audit trail.
      const trail = await http()
        .get('/v1/console/audit?action=purchase.verified&limit=50')
        .set(bearer(admin));
      expect(trail.body.events).toContainEqual(
        expect.objectContaining({
          actorId: l.id,
          metadata: expect.objectContaining({
            purchaseId: exported.body.purchases[0].id,
            amount: '1',
            asset: 'USDC',
            network: 'TESTNET',
            reference: c.intent.reference,
            transactionHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          }),
        }),
      );
      // The address is free again for another account.
      const next = await learner();
      expect((await link(next, l.kp)).res.status).toBe(200);
    });
  });
}
