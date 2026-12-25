# Testing

```bash
pnpm check                                  # lint, typecheck, tests, build
pnpm --filter @chordially/api test          # also web, staff
```

- API, web and staff use Vitest; the API tests run against the app with the in-memory store.
- Tests that need PostgreSQL run when `TEST_DATABASE_URL` points at a disposable database, and are skipped otherwise.
  Start from a freshly migrated, empty database: the suites leave releases and accounts behind and do not all pass a
  second time on the same one. The purchase suite makes its own schema.
- End-to-end tests are Playwright, in `apps/web/e2e` and `apps/staff/e2e`.
- Payment tests use a Horizon stand-in that exists only in the test code. They do not prove a real Testnet payment; the
  manual steps for that are in [stellar-testnet-demo.md](./stellar-testnet-demo.md).

CI is `.github/workflows/ci.yml`.

## Local demo

`pnpm test:demo` checks the demo scripts; `apps/api/test/demo-seed.test.ts` runs the seed against the real API;
`pnpm demo:test` drives the running demo in Chrome.

`apps/web/e2e/session-recovery.spec.ts` covers an offline browser restart while another Chordially runs on the same host.
