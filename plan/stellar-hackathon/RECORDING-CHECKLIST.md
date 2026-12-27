# Recording checklist (target 3–5 minutes)

The video is optional under the hackathon rules. The full walkthrough is in
[the runbook](../../docs/FRESH-CLONE-AND-DEMO-RUNBOOK.md#f-presentation-walkthrough); this is what to check while
recording. Record the real run: no staged screenshots.

## The day before

- [ ] Learner wallet: Testnet, XLM for fees, at least 2.5 USDC (the faucet is rate-limited).
- [ ] Treasury: has the USDC trustline; its public key is in `.env.demo.local`.
- [ ] A fresh demo database (new `DEMO_INSTANCE` and ports, or a clean machine). Learner 1 has bought nothing.
- [ ] A Chrome profile used only for recording, with Varial installed and unlocked, no other extensions or bookmarks.
- [ ] One practice run on a **different** instance, so the recording one stays unpurchased.

## Just before

- [ ] `pnpm demo:up` ends with `Treasury … (Testnet, trusts USDC)`.
- [ ] Varial on **Testnet**, learner account selected.
- [ ] Do Not Disturb on; notifications, password manager pop-ups and unrelated tabs closed.
- [ ] Credentials copied from `.local/demo-credentials.txt` into a password manager or a window that is **not** captured.
- [ ] One-time codes come from a terminal that is **not** captured: `pnpm demo:code editor`, `pnpm demo:code finance`.
- [ ] Capture only the Chrome window (and, if wanted, a terminal showing just `demo:down` and `demo:up`; the `demo:up`
      output prints the credentials file path, not its contents).

**Accounts:** Studio Editor, Finance, Learner 1, Learner 2. **Prices:** Mathematics 2.5, Chemistry 3, English free.

**Windows:** learner app and Studio as two tabs of the recording profile; terminal beside them or on another desktop.

## Screens and timing

| Time      | Stage | Screen                                        | Expect |
| --------- | ----- | --------------------------------------------- | ------ |
| 0:00–0:15 | 1     | Learner app                                   | The one-line pitch |
| 0:15–0:50 | 2     | Releases, then Subject access & pricing       | 2.5 / 3 / Free |
| 0:50–1:10 | 3     | Sign in, Explore subjects, Mathematics        | Locked |
| 1:10–1:30 | 4     | Link wallet, Varial approval                  | No money moves |
| 1:30–2:05 | 5     | Buy, Varial approval, confirmation            | Testnet, 2.5 USDC, treasury visible |
| 2:05–2:35 | 6     | Purchases, explorer, both units, Chemistry    | Hash matches explorer |
| 2:35–3:35 | 7     | Download, `demo:down`, Wi-Fi off, ⌘Q, reopen  | Offline notice, answers waiting |
| 3:35–4:05 | 8     | Wi-Fi on, `demo:up` (cut the wait)            | Notice clears by itself |
| 4:05–4:30 | 9     | Sign out, Learner 2                           | Locked, nothing inherited |
| 4:30–4:40 | 10    | Explore subjects                              | Closing line |

## Evidence to show

The new purchase's hash on the Account page and on stellar.expert (Testnet). If it cannot be made on camera, say that
you are showing an **earlier** payment:
[`09a39f95…62c4`](https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4)
(2.5 USDC, 2026-12-25).

## Never on screen

Passwords, the credentials file, one-time-code secrets, `.local/demo/secrets.json`, a recovery phrase or secret key,
personal email, other wallets' balances. Watch the whole video once for these before uploading.
