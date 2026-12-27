# Contributing

## Coding standards

- TypeScript strict mode is enabled everywhere (`tsconfig.base.json`).
- ESLint (`eslint.config.mjs`) and Prettier (`.prettierrc.json`) configs are
  shared across the workspace — run `pnpm lint` and `pnpm format:check`
  before opening a PR, or `pnpm format` to fix formatting issues.
- Keep modules and packages within their existing structure — see
  [docs/architecture.md](./architecture.md) for how `apps/api`
  and the monorepo are laid out.
- Add or update tests for any behavior you change — see
  [docs/testing.md](./testing.md).

## Project structure

See [docs/architecture.md](./architecture.md) for the full layout of
`apps/` and `packages/`, and the top-level [README](../README.md) for the
product overview and direction.

## Development workflow

1. Follow "Getting started" in the [README](../README.md).
2. Before committing, run `pnpm check`.
3. Open a pull request against `develop`.

## Contribution expectations

- Keep changes focused and scoped to the area you're working on.
- Prefer extending the existing module/package structure over introducing new top-level layers.
- Do not commit secrets, `.env` files, or generated artifacts (`dist/`, `*.db`).
