# Architecture

Chordially is an offline-first learning platform. It is subject-agnostic: a subject is made of units, and each unit is
a reviewed content pack of lessons, worked examples and questions.

## Parts

| Path                     | What it is                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `apps/web`               | Learner app: React, Vite, installable PWA. Stores content, keys and answers in IndexedDB. |
| `apps/staff`             | Studio (authoring, review, releases, subject pricing) and Console (staff, audit, flags).  |
| `apps/api`               | NestJS API over PostgreSQL through Prisma. An in-memory store exists for tests and demos. |
| `packages/contracts`     | Zod schemas shared by the API and the apps.                                               |
| `packages/content-tools` | Validates content units and builds packs.                                                 |
| `packages/offline-sync`  | Pack verification and the offline answer queue.                                           |
| `packages/assessment-core`, `mastery-engine`, `extension-*` | Marking, mastery and subject extensions.               |

## Identity

- A **profile** is a learner's progress and evidence. A guest has one without any account.
- An **account** is a registered learner. It owns one profile; a guest's profile is merged into it on sign-in
  (`ProfileAlias`).
- **Staff** sign in separately, with multi-factor authentication and subject-scoped roles (`apps/api/src/access`).

## Content pipeline

Draft, blind solve, review, approval, publication, promotion. Releases are numbered and never changed; a rollback is a
new release. Learners are served only what the deployment's environment pointer names. Every change is audited.

## Answers and progress

The device marks answers locally with the pack's keys and queues them. The server re-marks every record, decides how
far to trust it, and derives progress by replaying the evidence log.

## Subject access and payments

A subject is `free` or `paid` (`SubjectCommerce`; a subject without a row is free). Staff with `billing.manage` set it
in Studio. The only payment rail is **USDC on Stellar Testnet**.

1. A signed-in learner links one external wallet by signing a single-use, expiring challenge (SEP-53).
2. The API creates a payment intent that fixes price, asset, issuer, destination, payer and a memo reference, and
   builds the unsigned transaction.
3. The wallet signs it; the API submits exactly that transaction to Testnet Horizon.
4. The purchase is recorded only after the ledger shows that exact payment. It is permanent and covers every unit of
   the subject, including later ones.

Only the ledger settles a payment. A refusal from Horizon is checked again later, because a copy of the same
transaction already in flight can still be included.

Each verified purchase writes its audit entry in the same database transaction. Deleting an account removes its wallet
link, payment attempts and purchase rows; the append-only audit entry (account id, subject, amount, reference and
transaction hash) remains.

The API never holds a secret key and never signs a Stellar transaction. Network and USDC issuer are constants in
`apps/api/src/commerce/stellar.ts`.

`SubjectAccessService` is the single access decision. It guards content manifests and files, answer keys, lesson
completions and evidence ingestion. Replies for paid content are `private, no-store`; free content stays publicly
cacheable.

## Offline design

- Packs and keys are cached per unit in IndexedDB; the service worker never caches `/v1/`.
- After a purchase the server issues an Ed25519-signed **receipt** naming the account and subject. The app checks it on
  the device, so a bought and downloaded subject opens with no network and no call to Stellar.
- The receipt key is derived from `TOKEN_SECRET`. Each device stores the public key beside its receipts, so changing the
  secret does not close an already downloaded subject; signing in again replaces both together.
- A copy downloaded under a purchase opens only for an account holding a receipt for that subject.
- A copy downloaded while a subject was free stays usable on that device if the subject later becomes paid. It gets no
  new releases, and answers on it are accepted only after the subject is bought.

**Limitation:** once content and answer keys are on a device, a browser app cannot keep them secret from that device's
owner. The server enforces what can be downloaded and what counts; the app keeps accounts apart in normal use. This is
not DRM.
