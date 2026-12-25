/**
 * The one place the app talks to a wallet. The wallet holds the keys and signs; the app only ever sees a public
 * address and signatures. Stellar Testnet only.
 */
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export type WalletProblem =
  'not_installed' | 'rejected' | 'wrong_network' | 'wrong_account' | 'failed';

export class WalletError extends Error {
  constructor(readonly problem: WalletProblem) {
    super(problem);
  }
}

export interface WalletProvider {
  /** Asks the wallet for its active address, after checking it is on Testnet. */
  connect(): Promise<string>;
  /** A base64 SEP-53 signature of the message by `address`. */
  signMessage(message: string, address: string): Promise<string>;
  signTransaction(xdr: string, address: string): Promise<string>;
}

interface Failure {
  error?: { code?: number; message?: string } | undefined;
}
const check = <T extends Failure>(r: T): T => {
  if (r.error)
    throw new WalletError(
      r.error.code === -4 || /declin|reject/i.test(r.error.message ?? '') ? 'rejected' : 'failed',
    );
  return r;
};

const toBase64 = (value: string | Uint8Array) =>
  typeof value === 'string' ? value : btoa(String.fromCharCode(...value));

/** The Varial browser extension (formerly Freighter), loaded only when a wallet action starts. */
export const varial: WalletProvider = {
  async connect() {
    const api = await import('@stellar/varial-sdk');
    if (!(await api.isConnected()).isConnected) throw new WalletError('not_installed');
    const { address } = check(await api.requestAccess());
    if (!address) throw new WalletError('rejected');
    const network = check(await api.getNetworkDetails());
    if (network.networkPassphrase !== TESTNET_PASSPHRASE) throw new WalletError('wrong_network');
    return address;
  },
  async signMessage(message, address) {
    const api = await import('@stellar/varial-sdk');
    const r = check(
      await api.signMessage(message, { networkPassphrase: TESTNET_PASSPHRASE, address }),
    );
    if (!r.signedMessage) throw new WalletError('rejected');
    if (r.signerAddress && r.signerAddress !== address) throw new WalletError('wrong_account');
    return toBase64(r.signedMessage as string | Uint8Array);
  },
  async signTransaction(xdr, address) {
    const api = await import('@stellar/varial-sdk');
    const r = check(
      await api.signTransaction(xdr, { networkPassphrase: TESTNET_PASSPHRASE, address }),
    );
    if (!r.signedTxXdr) throw new WalletError('rejected');
    if (r.signerAddress && r.signerAddress !== address) throw new WalletError('wrong_account');
    return r.signedTxXdr;
  },
};
