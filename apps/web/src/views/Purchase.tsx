import { useState } from 'react';
import { buySubject, commerceMessage, explorerUrl, linkWallet } from '../lib/commerce';
import type { BuyStep } from '../lib/commerce';
import { href } from '../lib/route';
import { useApp } from '../state';

const short = (key: string) => `${key.slice(0, 6)}…${key.slice(-6)}`;

const STEPS: Record<BuyStep, string> = {
  preparing: 'Preparing your payment…',
  approving: 'Approve the payment in your wallet.',
  confirming: 'Confirming the payment on Stellar Testnet…',
};

/** Runs one wallet or payment action at a time and says in plain words why it did not work. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await fn();
    } catch (e) {
      setProblem(commerceMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, setProblem, run };
}

/**
 * How to buy a paid subject. Nothing here unlocks anything: the subject opens only once the server has verified the
 * payment on the ledger and the app has read the purchase back.
 */
export function BuyPanel({ subjectId }: { subjectId: string }) {
  const { auth, commerce, api, wallet, online, refreshCommerce } = useApp();
  const { busy, problem, setProblem, run } = useAction();
  const [step, setStep] = useState<BuyStep>();
  const subject = commerce.catalog?.subjects.find((s) => s.subjectId === subjectId);
  if (!subject || subject.accessMode !== 'paid') return null;
  const linked = commerce.mine?.wallet;
  const waiting = commerce.mine?.pending.find((p) => p.subjectId === subjectId);
  const price = `${subject.priceUsdc} USDC`;

  const buy = () =>
    run(async () => {
      try {
        const result = await buySubject(api, wallet, subjectId, setStep);
        await refreshCommerce();
        if (result.status === 'failed')
          setProblem('The payment did not go through, so nothing was unlocked. You can try again.');
        if (result.status === 'expired') setProblem('That payment request expired. Start again.');
      } finally {
        setStep(undefined);
      }
    });

  return (
    <section className="card pad stack-sm" aria-labelledby="buy-h">
      <h2 id="buy-h" className="h3">
        {subject.name} costs {price}
      </h2>
      <p className="t2">
        One purchase unlocks every unit in {subject.name}, including units added later. You pay once
        and keep access permanently. After downloading, it works offline.
      </p>
      <p className="small t3">
        Payment is in USDC on Stellar <b>Testnet</b>: test money with no real value.
      </p>

      {!online ? (
        <p className="alert info" role="status">
          Connect to the internet to buy this subject.
        </p>
      ) : commerce.catalog?.checkoutAvailable === false ? (
        <p className="alert warn" role="status">
          Payments are not set up on this server, so nothing can be bought yet.
        </p>
      ) : auth.status !== 'account' ? (
        <>
          <p>Sign in or create an account to buy. Your progress as a guest comes with you.</p>
          <a className="btn btn-primary" href={href.account()}>
            Sign in to buy
          </a>
        </>
      ) : waiting ? (
        <>
          <p className="alert info" role="status">
            Your payment was sent and is waiting for confirmation. Do not pay again.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.verifyIntent(waiting.id);
                await refreshCommerce();
              })
            }
          >
            Check again
          </button>
        </>
      ) : !linked ? (
        <>
          <p>
            First link your Varial wallet. You will sign a message to prove it is yours; this is not
            a payment.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await linkWallet(api, wallet, false);
                await refreshCommerce();
              })
            }
          >
            {busy ? 'Waiting for your wallet…' : 'Link wallet'}
          </button>
        </>
      ) : (
        <>
          <p className="small t2">
            Paying from <code className="mono">{short(linked.publicKey)}</code>
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void buy()}
          >
            {busy ? 'Please wait…' : `Buy for ${price} (Testnet)`}
          </button>
        </>
      )}
      {step && (
        <p className="small t2" role="status">
          {STEPS[step]}
        </p>
      )}
      {problem && (
        <p className="alert warn" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** The page of a paid subject this learner cannot open yet. */
export function Paywall({ subjectId }: { subjectId: string }) {
  const { commerce } = useApp();
  const subject = commerce.catalog?.subjects.find((s) => s.subjectId === subjectId);
  return (
    <div className="page stack-lg">
      <header className="pagehead">
        <p className="eyebrow">Paid subject</p>
        <h1>{subject?.name ?? subjectId}</h1>
        {subject && subject.units.length > 0 && (
          <p className="lede">Units: {subject.units.map((u) => u.title).join(', ')}</p>
        )}
      </header>
      <BuyPanel subjectId={subjectId} />
    </div>
  );
}

/** The account's wallet and its own purchase history. */
export function WalletAndPurchases() {
  const { commerce, api, wallet, refreshCommerce, online } = useApp();
  const { busy, problem, run } = useAction();
  const mine = commerce.mine;
  const nameOf = (id: string) =>
    commerce.catalog?.subjects.find((s) => s.subjectId === id)?.name ?? id;
  if (!mine)
    return (
      <section className="card pad stack-sm" aria-labelledby="wallet-h">
        <h2 id="wallet-h" className="h3">
          Wallet and purchases
        </h2>
        <p className="small t3">
          {online ? 'Not available right now.' : 'Connect to the internet to see them.'}
        </p>
      </section>
    );
  const link = (replace: boolean) =>
    run(async () => {
      await linkWallet(api, wallet, replace);
      await refreshCommerce();
    });
  return (
    <>
      <section className="card pad stack-sm" aria-labelledby="wallet-h">
        <h2 id="wallet-h" className="h3">
          Wallet (Stellar Testnet)
        </h2>
        {mine.wallet ? (
          <p>
            <code className="mono" style={{ overflowWrap: 'anywhere' }}>
              {mine.wallet.publicKey}
            </code>
          </p>
        ) : (
          <p className="small t2">
            No wallet linked. A wallet is only needed to buy a paid subject.
          </p>
        )}
        <div className="row-actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void link(!!mine.wallet)}
          >
            {mine.wallet ? 'Change wallet' : 'Link wallet'}
          </button>
          {mine.wallet && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.unlinkWallet();
                  await refreshCommerce();
                })
              }
            >
              Unlink
            </button>
          )}
        </div>
        {problem && (
          <p className="alert warn" role="alert">
            {problem}
          </p>
        )}
      </section>
      <section className="card pad stack-sm" aria-labelledby="buys-h">
        <h2 id="buys-h" className="h3">
          Purchases
        </h2>
        {mine.purchases.length === 0 && mine.pending.length === 0 && (
          <p className="small t3">Nothing bought yet.</p>
        )}
        <ul className="list">
          {mine.pending.map((p) => (
            <li key={p.id} className="stack-sm">
              <b>{nameOf(p.subjectId)}</b>
              <p className="small t2">{p.amount} USDC · Testnet · Waiting for confirmation</p>
            </li>
          ))}
          {mine.purchases.map((p) => (
            <li key={p.id} className="stack-sm">
              <b>{nameOf(p.subjectId)}</b>
              <p className="small t2">
                {p.amount} USDC · Testnet · Verified · {new Date(p.purchasedAt).toLocaleString()}
              </p>
              <p className="small t3" style={{ overflowWrap: 'anywhere' }}>
                Transaction {p.transactionHash}
              </p>
              <a href={explorerUrl(p.transactionHash)} target="_blank" rel="noreferrer">
                View on the Testnet explorer
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
