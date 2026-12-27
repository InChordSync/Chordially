# Fresh clone and demo runbook

Start Chordially from nothing, buy a subject with test USDC on Stellar Testnet, study offline and reconnect.
Follow the sections in order. Testnet only: the money is test money with no value.

**Never** put a secret key, seed phrase or recovery phrase into Chordially, a file in this repository or a chat.
Chordially only ever needs public addresses.

## A. Prerequisites

| Need                       | Check                    | Verified with |
| -------------------------- | ------------------------ | ------------- |
| Git                        | `git --version`          | 2.49.0        |
| Node.js 22 or newer        | `node -v`                | 22.15.1       |
| pnpm 10                    | `pnpm -v`                | 10.6.5        |
| Docker Desktop, running    | `docker info`            | 29.7.2        |
| Google Chrome (desktop)    |                          |               |
| Varial browser extension   | [docs](https://docs.varialwallet.com/) |  |
| Internet for first setup   | downloads packages and the `postgres:16-alpine` image | |

If `pnpm` is missing: `corepack enable` (or `npm install -g pnpm@10.6.5`). Keep at least 3 GB of disk free; `demo:up`
refuses to start below that.

Commands were run on macOS. Linux should work the same way; Windows has not been tried.

## B. Clone and start

```bash
git clone https://github.com/InChordSync/Chordially.git
```

```bash
cd Chordially
```

`develop` is the default branch. Then:

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm demo:up
```

`demo:up` does everything else and is safe to repeat:

1. Copies `.env.demo.example` to `.env.demo.local` if it is missing.
2. Generates random passwords and server secrets under `.local/`.
3. Starts its own PostgreSQL container and volume and waits for it to be healthy.
4. Builds the apps, applies the migrations and starts the API.
5. Creates the accounts, publishes the demo units and sets the prices, through the API.
6. Starts the learner app and Studio, checks all three answer, and prints the addresses.

| What         | Address                                 |
| ------------ | --------------------------------------- |
| Learner app  | http://localhost:4300/app/              |
| Studio       | http://localhost:4301/                  |
| API          | http://localhost:3300                   |
| API health   | http://localhost:3300/v1/health/ready   |
| Database     | `127.0.0.1:55432` (container `chordially-demo-postgres`, volume `chordially-demo-pgdata`) |

| Command                   | Does                                               |
| ------------------------- | -------------------------------------------------- |
| `pnpm demo:status`        | Shows what is running and whether checkout can open |
| `pnpm demo:code editor`   | Current one-time code (also `finance`, `admin`)    |
| `pnpm demo:down`          | Stops apps and database. **Data is kept**          |
| `pnpm demo:test`          | Drives the wallet-free journey in Chrome           |

### A second copy on a machine that already runs the demo

Ports, container and volume names collide, so give the second copy its own **before** its first `demo:up`:

```bash
cp .env.demo.example .env.demo.local
```

Then edit `.env.demo.local`:

```text
DEMO_INSTANCE=record
DEMO_API_PORT=3500
DEMO_WEB_PORT=4500
DEMO_STUDIO_PORT=4501
DEMO_DB_PORT=55434
```

It gets the container `chordially-demo-record-postgres`, volume `chordially-demo-record-pgdata`, database
`chordially_demo_record` and its own sign-in cookie. Use those ports in place of the defaults everywhere below.
`DEMO_INSTANCE` is up to 20 lowercase letters and digits. A named instance keeps its passwords in
`.local/demo-credentials-record.txt` and its secrets and logs in `.local/demo-record/`; read those names wherever
section C or E says `demo-credentials.txt` or `.local/demo/`.

### What you should see

Seeded content, accounts and prices:

| Subject     | Units                                   | Price     |
| ----------- | --------------------------------------- | --------- |
| Mathematics | Algebra Basics; Fractions and Decimals  | 2.5 USDC  |
| Chemistry   | Introduction to Matter; Atomic Structure | 3 USDC   |
| English     | Reading comprehension                   | Free      |

Studio Editor, Finance and Administrator (each scoped to all subjects), and Learner 1 and Learner 2 with no wallet,
purchase or entitlement. The units are **synthetic, machine-checked and not reviewed by a person**; the app labels them
"Draft content" and Studio shows them as released by "System". Do not present them as reviewed curriculum.

## C. Demo accounts

Passwords are generated on your machine and are different on every setup. Read them from:

```bash
cat .local/demo-credentials.txt
```

| Account       | Email                          | Sign in at  | One-time code               |
| ------------- | ------------------------------ | ----------- | --------------------------- |
| Learner 1     | `demo-learner1@chordially.test` | Learner app | none                        |
| Learner 2     | `demo-learner2@chordially.test` | Learner app | none                        |
| Studio Editor | `demo-editor@chordially.test`   | Studio      | `pnpm demo:code editor`     |
| Finance       | `demo-finance@chordially.test`  | Studio      | `pnpm demo:code finance`    |
| Administrator | `demo-admin@chordially.test`    | Studio      | `pnpm demo:code admin`      |

The file and `.local/demo/secrets.json` are readable only by you and ignored by Git. Do not commit, screenshot or
screen-share them. A one-time code is accepted once: if it is refused, wait for the next one.

## D. Stellar Testnet preparation (once)

- [ ] **Install Varial** (formerly Freighter) in Chrome, and create or import a wallet yourself. Keep its recovery
      phrase offline.
- [ ] **Switch Varial to Testnet.**
- [ ] Have two accounts: a **learner** (pays) and a **treasury** (receives).
- [ ] **Fund both with Testnet XLM** from Friendbot (in Varial, or [Stellar Lab](https://lab.stellar.org)). The learner
      needs XLM for fees.
- [ ] On **both** accounts, add the asset `USDC` with issuer
      `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (a trustline).
      Anyone can issue an asset called "USDC"; only the issuer identifies Circle's Testnet USDC, and Chordially accepts
      no other. These are your accounts; the issuer address is not an account you use or pay.
- [ ] **Get Testnet USDC** for the learner from [Circle's faucet](https://faucet.circle.com) (choose Stellar Testnet).
      It is rate-limited, so do this a day ahead. Mathematics needs 2.5.
- [ ] Put the treasury's **public** key (starts with `G`) in `.env.demo.local`:

```text
STELLAR_TREASURY_PUBLIC_KEY=G...
```

- [ ] Restart. A running API does not pick up the change:

```bash
pnpm demo:down
```

```bash
pnpm demo:up
```

- [ ] The last lines must read `Treasury G… (Testnet, trusts USDC)`.

## E. Troubleshooting

| What you see | Cause and remedy |
| ------------ | ---------------- |
| `Docker is not running` / `Docker Compose is required` | Start Docker Desktop, wait until it is ready, retry. |
| `Only … GB of disk is free` | Free at least 3 GB yourself. Do not prune Docker volumes: that deletes databases. |
| `ETIMEDOUT request to https://registry.npmjs.org/…` during install | Network. Run the same install command again; downloaded packages are kept. |
| `Port … is used by another program` | Change that `DEMO_*_PORT` in `.env.demo.local`. |
| `The container … belongs to another checkout` | Another copy of the repository made it. Set `DEMO_INSTANCE` and free ports (section B). |
| `… did not become healthy: see …log` | Read the named log in `.local/demo/`. |
| Migrations fail with a database authentication error after re-cloning | The old volume keeps the old password, and the new clone generated another. Use a new `DEMO_INSTANCE`, or copy the old `.local/demo/secrets.json` across. (Expected from the design; not reproduced.) |
| `Treasury not set: checkout is closed`, or in the app "Payments are not set up on this server…" | The treasury key is missing, wrong, or has no USDC trustline. Fix it, then `demo:down` and `demo:up`. |
| `… is not a public key` | It must be the 56-character address starting with `G`, never a secret starting with `S`. |
| "No Varial wallet was found…" | Install the extension in this Chrome profile and reload. |
| "Your wallet is not on Testnet…" | Switch Varial's network. |
| "That Testnet account does not exist yet…" | Fund it with Friendbot. |
| "Your wallet cannot hold Testnet USDC yet…" | Add the USDC trustline to the learner account. |
| "Your wallet does not hold enough Testnet USDC." | Use the faucet. |
| "Your wallet is set to a different address…" | Switch Varial to the linked account, or "Change wallet" on the Account page. |
| "That wallet address is linked to another account." | One wallet per account in a database. Unlink it there first. |
| "You declined the request in your wallet, or it is locked. Nothing was paid." | Unlock Varial and press the button again. |
| "Your payment was sent and is waiting for confirmation. Do not pay again." | Press **Check again**. Never buy twice. |
| "The Stellar Testnet service is not answering…" | Horizon is down or you are offline. Retry shortly. |
| "A new version of Chordially is ready." | The browser holds an older build. Press **Update now**. If it stays stale, clear site data for that `localhost` port (this also clears answers not yet synced). |
| "Your session ended, so nothing is syncing…" | Press **Sign in again** as the same learner; saved answers are kept. It happens if the session expired or was revoked, or if the browser was closed while the app was still renewing it, so wait a few seconds after reconnecting before closing. |
| "… answers saved on this device, waiting to sync." with "automatic retries have paused" | The servers were away for several minutes. Press **Sync now**. |
| Studio signs you out when you sign in elsewhere | Browser cookies ignore ports, so two local copies share Studio's cookie. Use a separate Chrome profile for each. |

## F. Presentation walkthrough

Before you start: sections B to D done, a Chrome profile with Varial and no earlier Chordially data for this port, and
Learner 1 **not** yet having bought Mathematics. Keep the terminal and the credentials file off screen.

### Stage 1: introduce Chordially

Open the learner app.

> "Chordially is an offline-first learning platform where learners can buy a subject once using USDC on Stellar and
> continue learning without an internet connection."

### Stage 2: Studio

1. Open Studio, sign in as the **Editor** (email, password, **Continue**, one-time code).
2. Open **Releases**; switch **Subject** and **Unit** to show subjects made of units.
   Say: "These demonstration units are synthetic and have not had human review."
3. Sign out (account menu, bottom left). Sign in as **Finance**.
4. **Subject access & pricing**: Chemistry 3 USDC, English Free, Mathematics 2.5 USDC.
   Say: "Pricing is set here, and one purchase covers every released unit in the subject."

Do not press **Save**.

### Stage 3: learner sign-in

In the learner app: **Account**, sign in as **Learner 1**. Open **Explore subjects**: Mathematics and Chemistry show
their prices. Open Mathematics: both units are listed and locked.

> "A learner buys the subject to unlock it. The server refuses the content, not just the screen."

### Stage 4: link Varial

On the Mathematics page press **Link wallet** and approve in Varial.

> "This signature proves the wallet is mine. It moves no money."

### Stage 5: buy Mathematics

Press **Buy for 2.5 USDC (Testnet)**. In Varial, show **Testnet**, the amount, USDC and the receiving treasury address,
then approve. Wait while the app says it is confirming.

### Stage 6: blockchain proof

1. **Account** → **Purchases**: amount, "Testnet · Verified", transaction hash.
2. Press **View on the Testnet explorer**.

> "Chordially reads the transaction from Horizon itself and checks payer, treasury, issuer, amount and memo before it
> grants access."

3. Open Mathematics: both units open. Open Chemistry: still locked.

### Stage 7: offline learning

1. Still online, open **both** Mathematics units so they download. In each, start practice and answer a question.
2. Wait until no "waiting to sync" notice shows.
3. In the terminal: `pnpm demo:down`, then `pnpm demo:status` (all stopped).
4. Turn Wi-Fi off (and unplug any cable).
5. **Quit** Chrome completely (⌘Q), reopen the **same profile**, open http://localhost:4300/app/.
6. Mathematics still opens. Answer questions in **both** units.
7. Point out "You are offline…" and "… answers saved on this device, waiting to sync." Note the number.

> "No server and no internet. Lessons and practice run from the device."

### Stage 8: restore connectivity

1. Turn Wi-Fi on.
2. **Straight away**, `pnpm demo:up` (about half a minute; cut it from the video).
3. Leave the app open. Do not reload, sign in or press anything.
4. The waiting notice disappears by itself, usually within a minute. Open **Progress**.

To show the server holds each answer once (off camera; use your container and database names):

```bash
docker exec chordially-demo-postgres psql -U chordially_demo -d chordially_demo -c 'select count(*), count(distinct "evidenceId") from "Evidence"'
```

The two numbers match, and the first has grown by the number you noted.

### Stage 9: account isolation

1. **Account** → **Sign out**, confirm.
2. Sign in as **Learner 2**.
3. Mathematics shows its price and is locked; **Purchases** says "Nothing bought yet."; none of Learner 1's answers or
   progress show.

Content already downloaded is not encrypted against someone who inspects the device; say so if asked.

### Stage 10: finish

Return to **Explore subjects**.

> "One payment unlocks an entire subject. Learners can continue studying offline, and their work synchronises when they
> reconnect."

## G. Preparing another demo

- `pnpm demo:down` keeps everything. `pnpm demo:up` brings the same data back.
- **Another first purchase without deleting anything:** use a new `DEMO_INSTANCE` with new ports (section B). It is a
  new, empty database, so Learner 1 has bought nothing. The same wallet can be linked there. Run `pnpm demo:down`
  **before** editing `.env.demo.local`, so the old instance's apps are not left running; then `pnpm demo:up`. Put the
  old values back (after another `demo:down`) to return to the old data.
- `pnpm demo:reset` **deletes** every account, answer and purchase record in this copy's database. It asks you to type
  the database name and writes a backup to `.local/backups/` first. Never use it during a presentation. Afterwards,
  clear the learner app's site data.
- Nothing here reverses a Testnet transaction. A new database has no record of an earlier purchase although the
  transaction stays on the ledger, so showing a purchase again takes a new payment.
