# Stellar Hacks: Full Orbit — submission draft

**Project name:** Chordially

**One line:** An offline-first learning platform where a learner buys a subject once with USDC on Stellar and keeps
studying without a connection.

**Public repository:** https://github.com/InChordSync/Chordially (branch `develop`, the default; MIT)

**How judges run it:** locally, from the README. A live link is not required by the rules; clear run instructions are.

**Hosted app:** https://chordially-learn.vercel.app/app/ shows free learning only. It has **no** Stellar payment flow;
do not present it as the payment demo.

## What was built during the hackathon

Only work from the submission period (from 2026-12-14) is scored. The learning platform (learner PWA, Studio,
authoring and review pipeline, offline sync, mastery) existed before it. Built in the period, in
[pull request 1667](https://github.com/InChordSync/Chordially/pull/1667): subject pricing in Studio, Varial wallet
linking, the USDC Testnet payment and its Horizon verification, permanent entitlements and receipts, paid content that
works offline, session-recovery and device-registration fixes, and the one-command demo.

## Problem

Learners with unreliable or expensive internet lose access to online study the moment the connection drops. Card
payments and subscriptions shut many of them out, and they often need one subject, not a whole catalogue.

## Solution

Subjects made of units, authored and released in a staff Studio. Each subject is free or bought once in USDC with the
learner's own wallet. Content downloads to the device; lessons and practice work offline; answers synchronise later.

## Target market

Secondary-school learners preparing for exams on low-end or shared connections, the families who pay for them, and
tutors or schools that author content. Payment size is small (a few dollars), where low fees matter. This is a
hypothesis: we have not run user research or a pilot.

## Main features

- Studio: authoring, blind solve, review, approval, staged release, rollback, roles, audit log.
- Per-subject pricing, changeable without affecting past buyers.
- Wallet linking and one-time purchase with Varial.
- Permanent entitlements, receipts with explorer links.
- Installable PWA with offline lessons, practice and later synchronisation.
- One-command local demo (`pnpm demo:up`).

## Stellar integration

- USDC (official Testnet issuer) sent from the learner's wallet to a treasury account.
- Wallet ownership proven by a SEP-53 signed message; single-use, expiring challenge.
- The server builds the payment with a unique memo, the Varial extension signs it, and the server verifies it on
  Horizon (network, success, operation, source, destination, issuer, exact amount, memo, single use) before granting.
- Entitlements are records in Chordially's backend. **No Soroban contracts, x402, smart accounts, ZK or cross-chain
  features are used.**

**Verified payment:** 2.5 USDC on Stellar Testnet, 2026-12-25, ledger 6434743.

- Transaction: `09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4`
- Explorer: https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4

An earlier payment of the same amount (2026-12-24, ledger 6423995): [`99147fe5…caa0`](https://stellar.expert/explorer/testnet/tx/99147fe5ac84ff4af29842659896605ac08300eafcebabdd4439d0683e5dcaa0).

## Architecture and stack

A TypeScript monorepo: React/Vite learner PWA (IndexedDB, service worker) and Studio; NestJS API; PostgreSQL through
Prisma; `@stellar/stellar-sdk` and `@stellar/varial-sdk`; Stellar Testnet Horizon.

## Demo and setup

`pnpm install --frozen-lockfile && pnpm demo:up`, then follow the
[runbook](../../docs/FRESH-CLONE-AND-DEMO-RUNBOOK.md). Recording script: [DEMO-SCRIPT.md](./DEMO-SCRIPT.md). A video is
optional; none is recorded yet.

## Judging criteria

| Criterion | What to look at |
| --------- | --------------- |
| Working product (30%) | A real Testnet purchase unlocked one subject and not another; offline use survived a browser restart and answers then synchronised; `pnpm demo:up` reproduces the app. |
| Innovation (25%) | Pay-once subject ownership joined to offline-first learning: the payment is online once, and study afterwards needs neither chain nor network. |
| Market fit (25%) | Low-bandwidth learners, small one-off purchases, no card or subscription. Not yet validated with users. |
| Code quality (20%) | Typed monorepo, server-side enforcement, unit, integration, PostgreSQL and browser tests, additive migration, fail-closed payment configuration. |

## Known limitations

- Testnet only; not deployed with payments; no independent security audit.
- Buying needs a desktop browser with the Varial extension.
- Automatic synchronisation after an offline restart was verified in desktop Chrome only.
- A wallet and Testnet USDC are a real onboarding hurdle for this audience.
- No refunds, subscriptions, split payouts or sponsorship.
- Offline protection is limited: content downloaded to a device can be read by someone who inspects that device.
- Demo content is synthetic and has had no human subject-matter review.
- WebKit and emulated Android run in CI; Safari itself and physical Android devices are not tested.
