# Chordially

**An offline-first learning platform with expert-reviewed content.** Learners study short lessons, practise with
instant feedback, and see their mastery build over time, on any device and without a connection.

**Try it (no account needed):** [learnerdemo.sandbox.name.ng](https://learnerdemo.sandbox.name.ng/app/) or
[chordially-learn.vercel.app](https://chordially-learn.vercel.app/app/)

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
- **Multi-unit, multi-subject.** Each subject is made of units, and each unit has its own lessons, questions and record.

## Subjects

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

## Getting started

**Requirements:** Node.js 22 or later, [pnpm](https://pnpm.io) 10, and Docker (for a local PostgreSQL database).

```bash
git clone https://github.com/InChordSync/Chordially.git
cd Chordially
pnpm install
```

Start the database and prepare the API:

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
