# Selling a subject on Stellar Testnet: setup and demo

For the full sequence from an empty machine to a recorded presentation, use the
[fresh clone and demo runbook](./FRESH-CLONE-AND-DEMO-RUNBOOK.md).

Testnet only. The USDC here is test money with no value. Never paste a secret key or recovery phrase into Chordially,
a file in this repository or a chat: Chordially only ever needs public addresses.

## 1. Start the demo

```bash
git clone https://github.com/InChordSync/Chordially.git
cd Chordially
pnpm install --frozen-lockfile
pnpm demo:up
```

This needs Node 22+, pnpm 10 and Docker. It uses its own container (`chordially-demo-postgres`), volume
(`chordially-demo-pgdata`) and loopback port, and never touches another database. It builds the apps, applies the
migrations, seeds the demo and prints the addresses below. A second copy on the same machine needs `DEMO_INSTANCE` and
its own ports ([runbook](./FRESH-CLONE-AND-DEMO-RUNBOOK.md#b-clone-and-start)).

| Thing       | Default                        |
| ----------- | ------------------------------ |
| Learner app | http://localhost:4300/app/     |
| Studio      | http://localhost:4301/         |
| API         | http://localhost:3300          |
| Passwords   | `.local/demo-credentials.txt`  |

Seeded: Mathematics (Algebra Basics, Fractions and Decimals) at 2.5 USDC, Chemistry (Introduction to Matter, Atomic
Structure) at 3 USDC, English (Reading comprehension) free; two learners with no wallet, purchase or entitlement; a
Studio editor, a Finance user and an administrator. The seed goes through the same API routes people use. Running it
again creates nothing twice, keeps passwords and progress, and leaves a price you have changed alone.

The units are published by the development content seeder, so Studio shows them as released by "System" and the learner
app labels them **Draft content**: they are synthetic, machine-checked and have had no human review.

Staff accounts require a one-time code. Run `pnpm demo:code editor` or `pnpm demo:code finance`, or add the secret from
the credentials file to an authenticator app.

## 2. Prepare the wallets (once)

1. Install the [Varial](https://docs.varialwallet.com/) browser extension (formerly Freighter) in a desktop browser and
   switch it to **Testnet**. Use two accounts: a *treasury* (receives) and a *learner* (pays).
2. Fund both with Testnet XLM from Friendbot (in Varial, or at [Stellar Lab](https://lab.stellar.org)). The learner
   needs XLM for fees.
3. On **both** accounts add the asset `USDC` with issuer
   `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Check the issuer: other assets are also called USDC.
4. Get Testnet USDC for the learner account from [Circle's faucet](https://faucet.circle.com) (Stellar Testnet). It is
   rate-limited, so do this well ahead.
5. Put the treasury's **public** key (`G…`) in `.env.demo.local`, then restart:

```bash
pnpm demo:down
pnpm demo:up
```

`demo:up` says whether the treasury exists and trusts USDC. Network, Horizon address and issuer are Testnet constants
in code and cannot be configured.

## 3. Demo

1. In the learner app, sign in (Account) as Learner 1 from the credentials file.
2. Open Subjects: Mathematics and Chemistry show their prices and are locked.
3. Open Mathematics, **Link wallet** and approve the message in Varial, then **Buy** and approve the payment.
4. Mathematics opens; Chemistry stays locked. Account shows the receipt with a Testnet explorer link.
5. Open both Mathematics units once so they download, then answer a question.
6. Run `pnpm demo:down`, turn the network off, quit and reopen the browser: Mathematics and practice still work.
7. Turn the network on and run `pnpm demo:up` straight away, leaving the app open: the saved answers synchronise by
   themselves, with no reload or sign-in. If it does say your session ended, sign in as the same learner; the answers
   are kept.
8. Sign out and sign in as Learner 2: Mathematics is locked.
9. In Studio as Finance, **Subject access & pricing**: change a price. Learner 1 keeps access, and the receipt keeps
   the old amount.

Buying needs a desktop browser with the extension; a bought subject opens on another device after signing in there.

The offline app shell needs a built app (`pnpm --filter @chordially/web build` and `preview`); the development server
does not install the service worker.

## Before presenting

- `pnpm demo:test` checks the journey that needs no wallet (sign-in, prices, paywalls, free-subject offline practice and
  sync, learner isolation, Studio sign-in). It expects learners who have bought nothing, so run it before the purchase.
- Buy with Learner 2 beforehand only if you want a ready receipt; it then no longer shows as locked in step 8.
- `pnpm demo:reset` returns to a clean demo (it backs up the database to `.local/backups` first). Clear the learner
  app's site data in the browser afterwards. It does not undo anything on Testnet.

## When something goes wrong

| Message                                   | Cause                                                           |
| ----------------------------------------- | --------------------------------------------------------------- |
| Payments are not set up on this server    | Treasury key unset or invalid, or it has no USDC trustline.     |
| Your wallet cannot hold Testnet USDC yet  | Add the USDC trustline to the learner account.                  |
| Your wallet is not on Testnet             | Switch Varial's network.                                                 |
| Waiting for confirmation                  | Horizon has not answered. Use "Check again"; do not pay twice.  |
| Port ... is used by another program        | Change the `DEMO_*_PORT` in `.env.demo.local`.                  |
| "Your session ended" after a restart       | Sign in again; nothing is lost. Cookies ignore ports, so another |
|                                           | Chordially on `localhost` using the demo's cookie name replaces  |
|                                           | the sign-in.                                                    |

## Verified payment

2.5 USDC on Testnet bought Mathematics in this seeded demo on 2026-12-25:
[`09a39f95…62c4`](https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4).
