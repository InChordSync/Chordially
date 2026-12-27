# Chordially — Stellar Hacks local implementation checklist

**Approved scope:** subject-level, one-time USDC purchases on Stellar Testnet; subject prices managed in Studio; a non-custodial Stellar wallet linked to the learner's registered Chordially account; verified permanent entitlements; offline use after purchase and download.

**Purchasable unit:** a subject. A subject contains one or more units. One purchase unlocks all released units in that subject, including future units. It is not a per-unit purchase.

**Environment:** Stellar Testnet only. No Mainnet path.

> Keep this checklist in the repository at `plan/stellar-hackathon/IMPLEMENTATION-CHECKLIST.md`. Tick an item only after the corresponding behaviour is implemented and verified. Record command output or test names where useful.

## Verification record

Last run 2026-12-23, locally. Nothing committed, deployed or applied to production.

- `pnpm test` with a fresh throwaway PostgreSQL 16: API 576, web 160, staff 208, and all packages pass; no API tests skipped.
- `pnpm typecheck`, `pnpm build`, `pnpm test:deploy` (98/98): pass. `npx eslint . --ignore-pattern 'design/**'`: pass.
- Migration `0010_subject_commerce`: applied by `prisma migrate deploy`; `prisma migrate diff` shows no difference.
- Playwright, system Chrome: learner 22 passed, 1 skipped; staff 42 passed, 6 skipped. WebKit and Android not run.
- Offline and account switching, built PWA in real Chrome with browser restarts, **stand-in ledger**: 16/16. Run before the last two small web changes (locked-lesson navigation was in it; the ordering of purchase refreshes was not).
- Real Testnet, no stand-in: wallet link by signed challenge, all paid units locked (403), checkout refused with `insufficient_balance` from live Horizon.

**Real Testnet purchase, 2026-12-24** (Varial, formerly Freighter, in real Chrome; local app and API):

- Payer `GC6DLEWMOLSOR4MRQAWVBQDMUSWZDCLO62PCDQE5FRKFK3WC5EQKMUIZ`, 2.5 USDC (issuer `GBBD47IF…LFLA5`) to the treasury, ledger 6423995, memo `CH-71104b62d8572fdb753fd14a` matching the intent.
- Transaction `99147fe5ac84ff4af29842659896605ac08300eafcebabdd4439d0683e5dcaa0`, checked directly on Horizon; treasury balance went from 0 to 2.5 USDC.
- API: buyer gets both Mathematics units (manifest and keys 200) and Chemistry 403; another account 403 on all; signed out 401.
- Wallet link and payment were signed in the Varial extension. Account page shows the receipt with a stellar.expert Testnet link. Chemistry still shows its paywall.

Offline with the real purchase, 2026-12-25 (run by hand with the local servers stopped; page text reported back): practice answers accepted on the bought subject ("3 answers saved on this device, waiting to sync"); Chemistry still shows its price and "Connect to the internet to buy".

After a full Chrome restart (new process at 11:21 on 2026-12-25) with Wi-Fi off and the local servers still stopped, the 3 answers were still saved. With the servers back, all 3 reached the server and were verified (2 eligible, 1 excluded as assisted); answered 10:09 UTC, received 10:23 UTC.

**Demo bootstrap and submission readiness, 2026-12-25** (local only, nothing committed):

- `pnpm demo:up` run repeatedly: isolated PostgreSQL (`chordially-demo-postgres`, its own volume), two paid and one free subject, two learners and three staff. A second run created nothing and did not change the secrets file. `demo:down`, `demo:status`, `demo:code` and `demo:reset` (refused without confirmation; with it, backed up and recreated the demo database) were run.
- `pnpm demo:test`, real Chrome, 13/13: sign-in, prices, paywalls, free-subject lesson and practice, offline across two browser restarts, later synchronisation, second learner, Studio sign-in with one-time code for editor and finance. **No purchase is made by it.**
- `pnpm build`, `pnpm typecheck`, `pnpm test` with a fresh PostgreSQL (API 579, learner 160, Studio 208, packages pass), `pnpm test:demo` 6/6, `pnpm test:deploy` 98/98, `npx eslint . --ignore-pattern 'design/**'`: pass.
- Playwright, system Chrome: learner 22 passed, 1 skipped (on spare ports, because old servers from a deleted copy hold 3101 and 5175); Studio 42 passed, 6 skipped.
- User-facing text now names Varial.
- Demo units are published by the development seeder and labelled Draft: machine-checked, **not** human-reviewed.

**Real Testnet purchase in the seeded demo, 2026-12-25** (persistent demo database, real Varial extension, Chrome; times UTC):

- Learner 1 started with no wallet, intent or purchase. Wallet `GC6DLEWMOLSOR4MRQAWVBQDMUSWZDCLO62PCDQE5FRKFK3WC5EQKMUIZ` linked by signed challenge.
- Transaction [`09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4`](https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4): on Horizon, successful, ledger 6434743, 11:16:14; one USDC payment (issuer `GBBD47IF…LFLA5`) of 2.5 from the linked wallet to `GAN6LYUT…TCHAL`, memo `CH-f16184de0f5cc8462d51637f`. Treasury USDC 2.5 to 5.0.
- Database: intent `verified`, one Purchase row; the Account page shows the receipt and explorer link.
- API manifests: Learner 1 gets both Mathematics units (200) and no Chemistry unit (403); Learner 2 gets 403 on all four; signed out 401.
- Both Mathematics units downloaded. 5 answers given online and synced (driven by script in the page).
- `pnpm demo:down`, then the owner turned the network off, restarted Chrome (new process 11:18:44) and practised: 18 answers, given 11:19:33 to 11:24:07, on both units. The app showed its offline banner.
- `pnpm demo:up` at 11:26. Nothing synced: Chrome's session refresh got 401 four times. The server had not revoked the session; why Chrome no longer presented a valid cookie is **not known**. After the owner signed in again, all 18 arrived at 11:33:03 (10 eligible, 8 excluded as assisted). Server total 23, device 23, none unsynced or rejected.
- Learner 2 in the same browser: Mathematics shows its price on the subject and unit routes, the practice route offers no questions, no purchase or wallet, no answers inherited. Learner 1's downloaded packs and keys **remain in the browser's storage** (hidden by the app; the documented device-inspection limitation).
- Chemistry offline on this run was not reported.

**Lost sign-in after the offline restart: cause and fix, 2026-12-25**

- Cause: browsers keep cookies per host name, not per port, so every Chordially on `localhost` shared one refresh cookie, and the API cleared it on **any** refused refresh. The earlier demo (ports 4199/3199) was still running; its API log holds 24 refused refreshes. A second app receiving this app's token answered 401 and deleted the cookie, although this server's session was never revoked. Reproduced in Chrome before the fix. That the old demo's tab caused the incident on this machine is inferred from that log, which has no times.
- Fix: the API clears the cookie only when the token belongs to a session that is over (revoked, expired or reused); an unknown token, or one rotated within the grace period (two tabs), is refused and left alone. The demo also uses its own cookie name (`ACCOUNT_COOKIE_NAME=chordially_demo_rt`). Cookie flags, lifetimes, rotation and reuse detection are unchanged.
- Regression tests: `apps/web/e2e/session-recovery.spec.ts` (two real APIs and apps, browser restarts, servers stopped; fails without the fix; also account isolation, a revoked session keeping its queued answers, no duplicates) and API tests in `accounts.suite.ts` (memory and PostgreSQL; expiry included).
- Seeded demo, real Chrome driven by a script in its own profile, Learner 2 on the free subject, `demo:down` / `demo:up`: 3 answers given offline after a restart synced with nothing typed, twice. Learner 1's purchase and 23 answers unchanged.
- Accepted later the same day with the paid subject in installed Chrome (a dedicated profile driven by a script, network loss emulated): 4 offline Mathematics answers from Learner 1 synced once each with no sign-in, on the same server session. A revoked and an expired session each asked for the password and kept the queued answers. Not repeated by hand in the owner's everyday Chrome profile.
- After the fix: build, typecheck, lint, API 585 (with PostgreSQL), learner 160, Studio 208, demo 6, deploy 98; Playwright Chrome learner 23 passed, 1 skipped; Studio 42 passed, 6 skipped.

**Device claim race after sign-out: cause and fix, 2026-12-25**

- [x] Found in the acceptance run: signing in as Learner 2 straight after signing out left the device "unlinked". Sign-in read the guest identity without waiting for the one still being created, so it was never merged, and registering the device answered 409. A lost reply to that creation did the same for good. The code predates the session fix. Nothing was lost; "Link this device again" sent the 4 waiting answers once each.
- [x] Fix (learner app only): sign-in and registration claim the device in the same cross-tab queue as guest creation, and settle the guest identity first (taking a new one if the earlier reply was lost). If that identity cannot be reached, nothing is signed in and the learner tries again. No guest is created while signed in. A claim the connection interrupted after sign-in is finished by the next sync. Guest creation and renewal give up after 15s. Server authentication, ownership checks, cookies, wallet and payment code are unchanged.
- [x] Tests: `test/device-claim.test.tsx` (6: slow reply, lost reply, unreachable, interrupted merge, two simultaneous claims, one guest and none when signed in; the first four failed before the fix), `e2e/device-claim.spec.ts` (3 in system Chrome on the real API: slow reply, lost reply, two tabs; all fail with the fix removed), and an API test of simultaneous claims (memory and PostgreSQL). Recovery of an unlinked device is covered by the existing `account` tests, which pass.
- [x] Rebuilt seeded demo, installed Chrome, dedicated profile: with the guest reply delayed 4s, and again lost, Learner 2 owned the device, one offline answer synced once, no receipt or Mathematics access crossed over, and signing straight back to Learner 1 worked. Learner 1: 27 answers, one purchase. Learner 2: 14 to 16 answers.
- [x] Typecheck, build, lint; learner 166, Studio 208, API 587 (with PostgreSQL), demo 6, deploy 98; Playwright Chrome learner 26 passed, 1 skipped.
- The first full `pnpm test` after this change had 36 PostgreSQL account tests fail (`unknown_item`). The same tests passed twice alone and the full run passed twice more, each on a fresh database. Cause not established.

- [x] One-command local demo with seeded subjects and accounts.
- [x] README, Testnet demo guide, demo script and submission draft written.
- [x] Wallet link and real purchase in the freshly seeded demo, signed in the Varial extension.
- [x] Offline practice on the bought subject after a full Chrome restart, servers stopped.
- [x] The offline answers reached the server, none lost or duplicated, **after signing in again**.
- [x] Offline answers synchronise on their own after an offline browser restart. *(failed on the first run; fixed, then verified by `session-recovery.spec.ts` and a real-Chrome run on the seeded demo)*
- [ ] Demo video recorded. Public repository and application URLs filled in.
- [ ] WebKit/Safari and physical Android testing.

## 0. Safe start and repository audit

- [x] Check current branch, `git status`, remotes and recent commits.
- [x] Preserve pre-existing work; do not reset, clean, stash or overwrite user changes.
- [x] Create a dedicated feature branch only if the working tree/branch state makes that safe.
- [x] Run and record the relevant baseline checks before editing.
- [x] Map subject/unit discovery and the current learner content flow.
- [x] Map manifest, pack-file, answer-key, lesson-completion and evidence endpoints.
- [x] Map PWA/service-worker and IndexedDB cache behaviour, including account switching.
- [x] Map registered-account, guest-profile, profile-merge and session behaviour.
- [x] Map Studio subject scope, existing `billing.read`, roles, permission guards and audit events.
- [x] Map Prisma schema, migrations, store interfaces and memory/Postgres test implementations.
- [x] Identify actual legacy music/creator/tipping functionality in executable code, if any.
- [x] Identify old music-only docs, stale architecture descriptions, and generic docs worth adapting.
- [x] Remove genuinely obsolete music-only functionality/docs; preserve shared learning/account/offline systems.
- [x] Rewrite stale architecture/product docs to describe the current learning platform.

## 1. Subject pricing in Studio

- [x] Add a minimal persisted subject-commerce/pricing model keyed by `subjectId`.
- [x] Support `free` and `paid` access modes per subject.
- [x] Support a positive configurable USDC price for paid subjects.
- [x] Use exact decimal handling; no floating-point currency arithmetic.
- [x] Derive known subjects from the current content/release model; do not invent a separate catalogue without need.
- [x] Add an authoritative API response for learner-facing subject price/access metadata.
- [x] Add a clearly discoverable **Subject access & pricing** experience in the existing Studio subject workflow.
- [x] Show subject name, Free/Paid state, USDC price (Paid only), and released-unit availability in the Studio subject list.
- [x] Provide a clear Free/Paid control and validated positive USDC price input with Save and useful success/error feedback.
- [x] Explain in Studio that one-time subject purchase unlocks all released units and future units in that subject permanently; make clear pricing is per subject, not per unit.
- [x] Confirm saved settings remain visible after reload and that Free subjects do not show a payable price.
- [x] Add a narrow subject-scoped `billing.manage` permission (or a demonstrably safer minimal equivalent).
- [x] Ensure Studio routes/navigation and server guards enforce the permission and subject scope.
- [x] Keep pricing changes MFA-protected and audit-log old/new values and actor.
- [x] Verify price edits do not change previous purchase amounts or revoke old entitlements.
- [x] Verify a purchase unlocks every current and future released unit for the purchased subject.

## 2. Account-linked non-custodial wallet

- [x] Add account-linked wallet persistence (one active public address per registered account is enough for MVP).
- [x] Add single-use, expiring, replay-protected wallet-link challenge.
- [x] Verify the challenge signature server-side using a current official wallet SDK/API.
- [x] Add link, status and unlink/replace UI/API.
- [x] Enforce linked public key equals active wallet at checkout.
- [x] Enforce Testnet network at wallet link and payment time.
- [x] Verify no learner secret/recovery phrase is collected, logged or stored.
- [x] Verify guest accounts cannot buy; guest-to-account merge and learning history still work. *(commerce suite: guest challenge 403; accounts.pg merge tests)*

## 3. Testnet payment intent and verification

- [x] Pin Testnet-only network/passphrase and Testnet Horizon URL in trusted server config.
- [x] Verify and configure the official Testnet USDC issuer centrally.
- [x] Add `STELLAR_TREASURY_PUBLIC_KEY` configuration and fail-closed behaviour when missing.
- [x] Add additive Prisma models/migration for payment intent and purchase.
- [x] Snapshot price, asset, subject, account, payer and unique reference at intent creation.
- [x] Build exact payment instructions/unsigned XDR server-side.
- [x] Have the linked external wallet sign; no server-held learner keys.
- [x] Verify transaction against Testnet Horizon before granting access.
- [x] Verify network, success, operation type, payer, destination, USDC issuer, exact amount and unique memo/reference.
- [x] Enforce uniqueness for transaction hash/reference and idempotent retries.
- [x] Handle concurrent submissions and ambiguous Horizon timeouts safely.
- [x] Confirm pending/failed/expired payments never unlock subjects.
- [x] Test all invalid-transaction and replay scenarios.

## 4. Subject entitlement and content protection

- [x] Replace static free-only entitlement logic with subject-scoped, purchase-backed access.
- [x] Keep free subject access working for guests and registered learners.
- [x] Require a registered account and verified purchase for paid subjects.
- [x] Gate manifests for paid subjects.
- [x] Gate `unit.json` and `items.json` pack-file downloads.
- [x] Gate answer-key downloads.
- [x] Gate applicable lesson completion and evidence/content routes.
- [x] Remove public/shared cache headers from protected paid responses.
- [x] Confirm frontend hiding/locking is not the only access control.
- [x] Confirm one subject purchase cannot unlock another subject.
- [x] Confirm purchase persists after logout/login, device change and guest-profile merge. *(commerce suite: merge-device and second login, both stores)*
- [x] Confirm price changes do not revoke historical purchases.

## 5. Offline-first purchase behaviour

- [x] Online-verified purchase unlocks the subject and allows pack/key download.
- [x] Persist an account-scoped offline entitlement proof/receipt.
- [x] Ensure the proof is server-issued and client-verifiable; keep private signing material server-side.
- [x] Avoid short offline leases or blockchain/API calls on every lesson launch.
- [x] Confirm a downloaded purchased subject opens offline after app restart.
- [x] Confirm offline lesson/practice use continues normally. *(3 practice answers offline on the really purchased subject)*
- [x] Confirm a different account on the same device does not inherit paid access.
- [x] Confirm signing back into the purchasing account preserves intended offline access. *(real Chrome run with a stand-in ledger)*
- [x] Confirm a new device can restore entitlement online, download content and then use it offline.
- [x] Preserve existing free content caches, progress and offline evidence outbox.
- [x] Document the browser/offline content-protection limitation accurately.

## 6. Learner experience and receipts

- [x] Show Free or the configured USDC price on subject cards/groups.
- [x] Explain that buying a subject unlocks all its units.
- [x] Require account sign-in before purchase.
- [x] Require wallet link and show the linked public address.
- [x] Show exact amount and Testnet context before wallet signature.
- [x] Handle wallet absent/locked, user rejection, wrong network/address, missing trustline/balance and payment pending/failure. *(messages in purchase.test; declined signature through the UI)*
- [x] Unlock only after backend verification.
- [x] Add account-scoped purchase history/receipt.
- [x] Show subject, amount, USDC, Testnet, status, timestamp, transaction hash and Testnet Explorer link.

## 7. Testing and quality gates

- [x] Pricing validation and subject-scoped permissions tests pass.
- [x] Wallet challenge, signature and replay tests pass.
- [x] Correct Testnet payment verification test passes.
- [x] Wrong network/asset/issuer/destination/amount/source/operation/memo tests pass.
- [x] Duplicate/replay/concurrent/Horizon-timeout tests pass.
- [x] Paid content protection tests pass across every relevant endpoint.
- [x] Account/device/guest-merge entitlement tests pass. *(memory and PostgreSQL)*
- [x] Offline download/restart/account-switch tests pass.
- [x] Existing free learner, progress, content lifecycle and offline tests remain green.
- [x] Relevant Studio E2E tests pass.
- [x] Relevant learner E2E tests pass.
- [x] Full repository check (`pnpm check` or actual equivalent) passes. *(typecheck, test, build pass; lint passes excluding the untracked design/ folder)*
- [x] Local Postgres migration/integration tests pass. *(throwaway PostgreSQL 16; migration applied, no schema drift)*
- [x] No production migration or deployment was run.

## 8. Stellar Testnet demo readiness

- [x] Testnet treasury account exists and its USDC trustline is configured. *(Horizon shows the trustline; address GAN6LYUT3PVI4A6DDHI2PHDJV6WH2OJEQPYGFULSZ47XFUQPDBLTCHAL)*
- [x] `STELLAR_TREASURY_PUBLIC_KEY` is configured locally/test environment only. *(temporary local demo API only; not in any committed or deployed file)*
- [x] Learner wallet is on Testnet, funded with Testnet XLM for fees and Testnet USDC.
- [x] Learner wallet has the Testnet USDC trustline. *(GA5FXN7JWHR33P36FUKA6HWSTXEVLFWMBVQYPI52SOS2ULIQQTKS23HZ)*
- [x] Studio can set a subject to Paid and configure its price.
- [x] Real Testnet payment succeeds and backend independently verifies it.
- [x] Chordially shows purchase receipt with a working Testnet Explorer link.
- [x] Purchased subject and every unit open normally.
- [x] Offline demo succeeds after disabling network and restarting the PWA. *(run by hand in real Chrome, 2026-12-25)*
- [x] Account switch does not leak paid access.
- [x] Demo/setup guide is current and contains no secrets.
- [x] Final report distinguishes completed automated tests from any manual Testnet steps not performed.

## Explicitly deferred

- [ ] Sponsor a learner/subject — **not part of this MVP**.
- [ ] Verifiable certificates — **not part of this MVP**.
- [ ] AI-agent payments / x402 — **not part of this MVP**.
- [ ] Mainnet, subscriptions, refunds, split payouts, creator features, streams or Soroban contracts — **not part of this MVP**.

## Safety / release boundaries

- [x] No secrets in source control or client bundles.
- [x] No destructive production DB changes.
- [x] No commit, push, merge, PR, deploy or production migration without separate instruction.

## Fresh clone verification (2026-12-27, `develop` at 80a643b)

- [x] Anonymous HTTPS clone; `pnpm install --frozen-lockfile` from an empty package store (one registry timeout, passed on retry).
- [x] `demo:up` from an empty environment: ten migrations, accounts, content, prices, health checks. Used a separate instance.
- [x] `demo:status`, `demo:code`, `demo:down` (data kept), `demo:up` again (same passwords, nothing duplicated).
- [x] Roles, prices, Studio sign-in, pricing page; paid content and keys refused to anonymous and unpaid learners.
- [x] Servers stopped, browser restarted offline, reconnected: answers synced once each with no reload or sign-in; second learner isolated. Internet loss was emulated in the browser, not by switching Wi-Fi off.
- [x] `demo:test` 13/13, six runs, after fixing a race in the script's browser close.
- [ ] Real Varial purchase in the fresh clone (needs the owner's wallet approval).
- [ ] Paid Mathematics offline after that purchase.
- [ ] DoraHacks submission form fields (needs the owner signed in).
