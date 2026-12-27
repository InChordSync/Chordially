# Environment variables

The API reads its configuration from the environment and refuses to start on an invalid value
(`apps/api/src/config/config.ts`, the full list). Copy `apps/api/.env.example` to `apps/api/.env` for local work. Never
commit a filled file.

| Variable                      | Meaning                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| `DATABASE_URL`                | PostgreSQL connection (required when `STORE=prisma`).                       |
| `TOKEN_SECRET`                | At least 32 characters. Signs learner tokens and entitlement receipts.      |
| `PORT`                        | API port (default 3000).                                                    |
| `CORS_ORIGINS`                | Browser origins allowed to call the API.                                    |
| `STORE`                       | `prisma` or `memory` (memory is refused in production).                     |
| `CONTENT_SEED_DIR`            | Development only: publishes a unit on an empty database.                    |
| `ACTIVE_SUBJECT_ID`, `ACTIVE_UNIT_ID` | The unit served when a request names none.                          |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | Creates the first platform administrator.             |
| `ACCOUNT_COOKIE_NAME`         | Refresh cookie name (default `chordially_rt`). Cookies ignore ports.        |
| `STELLAR_TREASURY_PUBLIC_KEY` | Testnet account that receives USDC. Unset or invalid keeps checkout closed. |

The Stellar network, Horizon address and USDC issuer are not configurable: they are Testnet constants in code.

The learner app is configured at build time; `VITE_SUBJECTS` (a JSON array of `{ "subjectId", "unitId" }`) lists the
units it offers.

The deployed API's template is `deploy/production/api.env.example`.

The local demo (`pnpm demo:up`) reads only the treasury key and ports from `.env.demo.local`; see `.env.demo.example`.
