# Chordially demo script (about 4 minutes)

Set-up is in [docs/stellar-testnet-demo.md](../../docs/stellar-testnet-demo.md). Testnet only: the money is test money.

## Before recording

- `pnpm demo:up`, then `pnpm demo:test` to confirm the wallet-free journey.
- Varial on Testnet; the learner account holds XLM and at least 2.5 Testnet USDC.
- Have `.local/demo-credentials.txt` open **off screen**. Never show it, a one-time code secret or a wallet recovery phrase.
- Run `pnpm demo:code finance` just before the Studio sign-in.

## Script

| Time | On screen | Say |
| ---- | --------- | --- |
| 0:00 | Learner app, Subjects | "Many learners study on unreliable, costly connections, and can't or won't take a subscription. Chordially lets them buy one subject, once, and keep studying offline." |
| 0:25 | Studio, Releases (editor) | "Content is organised as subjects made of units, and released from Studio. These demo units are synthetic draft content." |
| 0:45 | Studio, Subject access & pricing (finance) | "Mathematics is 2.50 USDC, Chemistry 3. Only the Finance role can change prices, with a reason kept in the audit log." |
| 1:05 | Learner app: sign in as Learner 1, open Mathematics | "Both units are listed, and locked. The server refuses the content, not just the screen." |
| 1:25 | Link wallet, approve in Varial | "Signing this message proves the wallet is mine. It moves no money." |
| 1:45 | Buy, show the amount and Testnet, approve in Varial | "The server built this payment. My wallet signs it; Chordially never sees my key." |
| 2:15 | Unlocked subject; Account receipt; open the explorer link | "The backend checked the transaction on Horizon before unlocking: payer, treasury, issuer, amount and memo." |
| 2:35 | Mathematics open, Chemistry paywall | "One purchase, one subject, every unit in it." |
| 2:50 | Open both Mathematics units; `pnpm demo:down`; Wi-Fi off; quit and reopen the browser | "Now no server and no internet." |
| 3:10 | Open a lesson, answer two questions | "Lessons, practice and feedback all work. Answers wait on the device." |
| 3:35 | Wi-Fi on; `pnpm demo:up`; Progress (cut the wait) | "Back online, the answers synchronise and the server verifies them." |
| 3:55 | End | "Real Stellar USDC payments, a learner-held wallet, and learning that survives a bad connection." |

## Existing evidence, if the live purchase cannot be shown

Say clearly that this is an **earlier** run, not the one on screen: on 2026-12-25 a real 2.5 USDC Testnet payment
unlocked Mathematics in this seeded demo, transaction
[`09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4`](https://stellar.expert/explorer/testnet/tx/09a39f95662b01f9100df4ddaf8c3ce3bfdad0c5ca28c29c195bc26844ec62c4).
Its receipt is on Learner 1's Account page, unless the demo has been reset since. Supplementary, from the day before in
another local database: [`99147fe5…caa0`](https://stellar.expert/explorer/testnet/tx/99147fe5ac84ff4af29842659896605ac08300eafcebabdd4439d0683e5dcaa0).
