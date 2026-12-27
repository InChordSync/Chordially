# Chordially

**An offline-first learning platform with reviewed-before-release content.** Learners study short lessons, practise with
instant feedback, and see their mastery build over time, on any device and without a connection.

**Try it: [chordially-learn.vercel.app](https://chordially-learn.vercel.app/app/)** (free learning, no account needed).
Paid subjects with Stellar payments run in the [local demo](#how-to-run); they are not on the hosted app yet.

## The problem

Learners with patchy or costly internet need study material that keeps working when the connection does not. Paying for
it is often harder still: cards are not universal, subscriptions lapse, and a platform rarely lets someone buy just the
one subject they need. Chordially is for secondary-school learners and the people who teach or pay for them, and for
authors who need content checked before it reaches a learner.

## How it works

1. Staff write units in **Studio**, have them reviewed, and release them. A **subject** is made of one or more units.
2. Someone with the Finance role sets each subject to Free or Paid, with a price in USDC.
3. A learner buys a subject **once**. That unlocks every unit in it, including units added later, permanently.
4. The app downloads the content, works offline, and synchronises answers when it reconnects.

## Stellar payments

- **USDC on Stellar Testnet** only (test money). There is no Mainnet path in the code.
- **Varial wallet** (formerly Freighter). The learner links a wallet by signing a one-time message (SEP-53), which
  proves they hold the key and moves no money. At checkout the server builds the exact payment and the wallet signs it.
  Chordially never sees a secret key.
- **Backend verification.** Access is granted only after the API reads the transaction from Horizon and matches the
  network, success, operation, payer, treasury, USDC issuer, amount and unique memo. A transaction can be used once.
- **Entitlements live in Chordially's database**, not in a smart contract. Paid content, answer keys and evidence
  routes are refused to anyone without one.
- A verified example: 2.5 USDC,
  [`09a39f95…62c4`](https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4).

## Status

Testnet only, and nothing with payments is deployed. The demo's units are synthetic draft content with no human review.
Buying needs a desktop browser with Varial. There has been no independent security audit. The learning platform predates
Stellar Hacks: Full Orbit; the Stellar payments, subject entitlements and one-command demo were built during it
([pull request 1667](https://github.com/InChordSync/Chordially/pull/1667)).

## Features

- **Lessons and worked examples.** Short, structured lessons with worked solutions and "try a similar one" follow-ups.
- **Adaptive practice.** Questions are chosen by objective, with hints, a "guessing" flag and misconception-aware
  feedback. Hints, guesses and second tries are saved but never count towards mastery.
- **Mastery tracking.** Progress is shown per objective, from not started to mastered.
- **Offline first.** The app is an installable PWA. Content and answer keys are cached on the device, answers are
  queued while offline and verified by the server when the device reconnects.
- **Guests and accounts.** Learners can start with no account, then register and carry their history across devices.
- **Reviewed before release.** Content moves through authoring, an independent blind solve, review, approval, staging
  and production. Only released content reaches learners.
- **Paid subjects.** A subject can be free, or bought once with USDC on Stellar **Testnet** (test money). One purchase
  unlocks every unit, including later ones, and works offline.
- **Multi-unit, multi-subject.** Each subject is made of units, and each unit has its own lessons, questions and record.

## Subjects

The repository's content (the demo seeds its own selection):

| Subject     | Unit                           |
| ----------- | ------------------------------ |
| Mathematics | Quadratic Equations            |
| Mathematics | Linear Equations               |
| Chemistry   | Atoms and the Periodic Table   |

Content lives in [`content/`](./content) as JSON; see the [content guide](./content/README.md) for the format and the
release process.

## Repository layout

This is a TypeScript monorepo managed with pnpm and Turborepo.

| Path                         | Description                                                           |
| ---------------------------- | --------------------------------------------------------------------- |
| `apps/web`                   | Learner app (React, Vite, PWA)                                        |
| `apps/staff`                 | Studio and Console for staff: authoring, review, releases, roles      |
| `apps/api`                   | API (NestJS, PostgreSQL via Prisma)                                   |
| `packages/contracts`         | Shared schemas and types                                              |
| `packages/content-tools`     | Validation and pack building for content units                        |
| `packages/assessment-core`   | Answer marking                                                        |
| `packages/mastery-engine`    | Mastery and progress calculations                                     |
| `packages/offline-sync`      | Offline queue and pack verification                                   |
| `packages/extension-*`       | Subject extensions (for example the maths answer checker)             |
| `packages/design-system`     | Shared UI components                                                  |
| `content/`                   | Subject content: units, lessons, items, worked examples               |

## Architecture

```
Learner PWA (React, IndexedDB, service worker) --\
                                                  >--  API (NestJS)  --  PostgreSQL (Prisma)
Studio and Console (React) ----------------------/           |
Varial extension  <-- signs -- Learner PWA           Stellar Testnet Horizon
```

TypeScript throughout; NestJS 11, Prisma 6 and PostgreSQL 16; React and Vite; `@stellar/stellar-sdk` and
`@stellar/varial-sdk`. More in [docs/architecture.md](./docs/architecture.md).

## How to run

**Requirements:** Node.js 22 or later, [pnpm](https://pnpm.io) 10, and Docker running. One command, `pnpm demo:up`,
starts everything.

```bash
git clone https://github.com/InChordSync/Chordially.git
cd Chordially
pnpm install --frozen-lockfile
pnpm demo:up
```

That creates an isolated database, seeds two paid subjects, one free subject and demo accounts, starts the apps and
prints their addresses. Passwords are generated into `.local/demo-credentials.txt` (Git-ignored). Checkout stays closed
until you set a Testnet treasury in `.env.demo.local`; the [Testnet demo guide](./docs/stellar-testnet-demo.md)
explains how, and the [runbook](./docs/FRESH-CLONE-AND-DEMO-RUNBOOK.md) covers setup to presentation.

**Environment variables** (all in `.env.demo.local`, none secret): `STELLAR_TREASURY_PUBLIC_KEY` (public address that
receives payments), `DEMO_API_PORT`, `DEMO_WEB_PORT`, `DEMO_STUDIO_PORT`, `DEMO_DB_PORT`, and `DEMO_INSTANCE` (only for
a second copy on one machine).

| Command            | Does                                                          |
| ------------------ | ------------------------------------------------------------- |
| `pnpm demo:up`     | Create or start everything; safe to repeat                    |
| `pnpm demo:status` | Show what is running                                          |
| `pnpm demo:code`   | Current one-time code for a staff account (`editor`, `finance`) |
| `pnpm demo:test`   | Drive the learner and Studio journey in Chrome                |
| `pnpm demo:down`   | Stop; data is kept                                            |
| `pnpm demo:reset`  | Back up, then wipe the demo database (asks first)             |

## Development setup

To work on the code with the development servers, start the database and prepare the API:

```bash
docker compose up -d
cp apps/api/.env.example apps/api/.env
pnpm db:generate
pnpm db:migrate
```

Run the apps, each in its own terminal:

```bash
pnpm dev:api                          # API on http://localhost:3000
pnpm dev:web                          # learner app on http://localhost:5173
pnpm --filter @chordially/staff dev   # Studio and Console on http://localhost:5174
```

With `CONTENT_SEED_DIR` set in `apps/api/.env` (the example file sets it), a fresh database publishes the Quadratic
Equations unit as its first release, so the learner app has content to serve.

## Development

```bash
pnpm lint          # ESLint
pnpm typecheck     # TypeScript, all packages
pnpm test          # unit and integration tests
pnpm build         # build everything
pnpm check         # all of the above
pnpm format        # Prettier
```

Tests that need PostgreSQL run when `TEST_DATABASE_URL` is set and are skipped otherwise. CI runs the full suite on
every pull request.

## Adding content

Each unit is a folder under `content/<subject>/<unit>/`. A unit is validated by `@chordially/content-tools`, imported
through Studio, reviewed by a second person, and published before learners see it. The steps are in the
[content guide](./content/README.md).

## Contributing

Contributions are welcome. Open an issue to discuss a change, then send a pull request against `develop`. Please run
`pnpm check` first and add tests for behaviour you change. See [docs/contributing.md](./docs/contributing.md) for the
coding standards.

## Security

Please report vulnerabilities privately through GitHub's
[security advisories](https://github.com/InChordSync/Chordially/security/advisories/new) rather than a public issue.

## License

[MIT](./LICENSE)
