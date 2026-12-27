import { STELLAR } from './stellar';
import type { LedgerTransaction } from './stellar';

export interface LedgerAccount {
  sequence: string;
  balances: { assetCode: string; assetIssuer: string; balance: string }[];
}

export type SubmitOutcome =
  | { kind: 'ok' }
  /** Horizon refused the transaction and said why. */
  | { kind: 'rejected'; codes: string[] }
  /** No answer that settles it: it may or may not reach the ledger. */
  | { kind: 'unknown' };

/** Horizon could not answer. Nothing is concluded from this. */
export class HorizonUnavailable extends Error {}

export interface HorizonGateway {
  account(publicKey: string): Promise<LedgerAccount | undefined>;
  transaction(hash: string): Promise<LedgerTransaction | undefined>;
  submit(xdr: string): Promise<SubmitOutcome>;
}

const TIMEOUT_MS = 15_000;

/** The Testnet Horizon REST API, at the one address this deployment trusts. */
export class HttpHorizon implements HorizonGateway {
  private async get(path: string): Promise<Record<string, unknown> | undefined> {
    let res: Response;
    try {
      res = await fetch(`${STELLAR.horizonUrl}${path}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new HorizonUnavailable(`horizon ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    } catch (e) {
      throw e instanceof HorizonUnavailable ? e : new HorizonUnavailable('horizon unreachable');
    }
  }

  async account(publicKey: string) {
    const a = await this.get(`/accounts/${encodeURIComponent(publicKey)}`);
    if (!a) return undefined;
    const balances = (a['balances'] ?? []) as Record<string, string>[];
    return {
      sequence: String(a['sequence']),
      balances: balances.map((b) => ({
        assetCode: b['asset_code'] ?? 'XLM',
        assetIssuer: b['asset_issuer'] ?? '',
        balance: b['balance'] ?? '0',
      })),
    };
  }

  async transaction(hash: string) {
    const t = await this.get(`/transactions/${encodeURIComponent(hash)}`);
    if (!t) return undefined;
    return {
      hash: String(t['hash']),
      successful: t['successful'] === true,
      envelopeXdr: String(t['envelope_xdr']),
    };
  }

  async submit(xdr: string): Promise<SubmitOutcome> {
    try {
      const res = await fetch(`${STELLAR.horizonUrl}/transactions`, {
        method: 'POST',
        body: new URLSearchParams({ tx: xdr }),
        signal: AbortSignal.timeout(TIMEOUT_MS * 3),
      });
      if (res.ok) return { kind: 'ok' };
      if (res.status !== 400) return { kind: 'unknown' };
      const body = (await res.json()) as {
        extras?: { result_codes?: { transaction?: string; operations?: string[] } };
      };
      const codes = body.extras?.result_codes;
      return {
        kind: 'rejected',
        codes: [codes?.transaction, ...(codes?.operations ?? [])].filter((c): c is string => !!c),
      };
    } catch {
      return { kind: 'unknown' };
    }
  }
}
