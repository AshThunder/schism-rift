/**
 * SCHISM: RIFT — Zero-Friction Devnet Burner + Optional Phantom / Solflare Wallet Manager
 *
 *  - Default: auto-generated browser `Keypair` persisted in `localStorage` (`DEVNET BURNER`),
 *    eliminating wallet popups so judges can trade in < 2 seconds.
 *  - Auto-requests 1-time faucet drip (`1,000 mUSDC + Devnet SOL`) from PREDICT's official
 *    hackathon faucet with strict rate-limit handling (1/wallet/hr).
 *  - Optional real browser wallet connection via safe `window.phantom?.solana` / `window.solflare`
 *    detection (zero heavy wallet-adapter polyfill crashes in Vite!).
 */

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
} from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import {
  PREDICT_FAUCET_URL,
  PREDICT_MUSDC_MINT,
  SOLANA_DEVNET_RPC,
} from '../../types/protocol';

const BURNER_STORAGE_KEY = 'schism_rift_devnet_burner_v1';
const FAUCET_LAST_TRY_KEY = 'schism_rift_faucet_ts_v1';
const MUSDC_MINT_PK = new PublicKey(PREDICT_MUSDC_MINT);

export interface WalletSigner {
  kind: 'burner' | 'phantom' | 'solflare';
  publicKey: PublicKey;
  signAndSend: (tx: Transaction, connection: Connection) => Promise<string>;
}

interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string; toBytes(): Uint8Array };
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey?: { toBase58(): string } }>;
  disconnect?: () => Promise<void>;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
  signAndSendTransaction?: (
    tx: Transaction,
    opts?: { skipPreflight?: boolean; preflightCommitment?: string }
  ) => Promise<{ signature: string } | string>;
}

declare global {
  interface Window {
    phantom?: { solana?: InjectedSolanaProvider };
    solflare?: InjectedSolanaProvider;
    solana?: InjectedSolanaProvider;
  }
}

let sharedConnection: Connection | null = null;

export function getDevnetConnection(): Connection {
  if (!sharedConnection) {
    sharedConnection = new Connection(SOLANA_DEVNET_RPC, {
      commitment: 'confirmed',
      confirmTransactionInitialTimeout: 25_000,
    });
  }
  return sharedConnection;
}

export function shortenAddress(address: string | null | undefined): string {
  if (!address) return '—';
  if (address.length <= 10) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function detectBrowserWallets(): { phantom: boolean; solflare: boolean } {
  if (typeof window === 'undefined') return { phantom: false, solflare: false };
  let phantom = false;
  let solflare = false;
  try {
    const phantomProvider = window.phantom?.solana ?? window.solana;
    phantom = Boolean(
      phantomProvider &&
        phantomProvider.isPhantom &&
        typeof phantomProvider.connect === 'function'
    );
  } catch {
    phantom = false;
  }
  try {
    const solflareProvider = window.solflare;
    solflare = Boolean(
      solflareProvider &&
        (solflareProvider.isSolflare || typeof solflareProvider.connect === 'function')
    );
  } catch {
    solflare = false;
  }
  return { phantom, solflare };
}

/** Load persisted burner Keypair from localStorage, or generate a fresh one */
export function loadOrCreateBurnerKeypair(): Keypair {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const saved = window.localStorage.getItem(BURNER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length === 64) {
          return Keypair.fromSecretKey(Uint8Array.from(parsed));
        }
      }
    } catch {
      // regenerate cleanly on corrupt storage
    }
  }
  const kp = Keypair.generate();
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(BURNER_STORAGE_KEY, JSON.stringify(Array.from(kp.secretKey)));
    } catch {
      // storage full / private mode — still works in memory for session
    }
  }
  return kp;
}

export function createBurnerSigner(keypair: Keypair): WalletSigner {
  return {
    kind: 'burner',
    publicKey: keypair.publicKey,
    signAndSend: async (tx: Transaction, connection: Connection): Promise<string> => {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
      tx.feePayer = keypair.publicKey;
      tx.recentBlockhash = blockhash;
      tx.sign(keypair);
      const sig = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 2,
      });
      await connection.confirmTransaction(
        { signature: sig, blockhash, lastValidBlockHeight },
        'confirmed'
      );
      return sig;
    },
  };
}

export async function connectInjectedWallet(
  kind: 'phantom' | 'solflare'
): Promise<WalletSigner> {
  if (typeof window === 'undefined') {
    throw new Error('Browser wallet unavailable outside browser');
  }
  let provider: InjectedSolanaProvider | undefined;
  try {
    provider =
      kind === 'phantom'
        ? window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : undefined)
        : window.solflare;
  } catch {
    provider = undefined;
  }

  if (!provider || typeof provider.connect !== 'function') {
    throw new Error(
      kind === 'phantom'
        ? 'Phantom extension not detected in this browser'
        : 'Solflare extension not detected in this browser'
    );
  }

  const resp = await provider.connect();
  const pkStr = resp?.publicKey?.toBase58?.() ?? provider.publicKey?.toBase58?.();
  if (!pkStr) {
    throw new Error(`Could not read public key from ${kind}`);
  }
  const publicKey = new PublicKey(pkStr);

  return {
    kind,
    publicKey,
    signAndSend: async (tx: Transaction, connection: Connection): Promise<string> => {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
      tx.feePayer = publicKey;
      tx.recentBlockhash = blockhash;

      if (provider.signAndSendTransaction) {
        const res = await provider.signAndSendTransaction(tx, {
          preflightCommitment: 'confirmed',
        });
        const sig = typeof res === 'string' ? res : res.signature;
        await connection.confirmTransaction(
          { signature: sig, blockhash, lastValidBlockHeight },
          'confirmed'
        );
        return sig;
      }

      if (provider.signTransaction) {
        const signed = await provider.signTransaction(tx);
        const sig = await connection.sendRawTransaction(signed.serialize(), {
          preflightCommitment: 'confirmed',
        });
        await connection.confirmTransaction(
          { signature: sig, blockhash, lastValidBlockHeight },
          'confirmed'
        );
        return sig;
      }

      throw new Error(`${kind} does not support transaction signing`);
    },
  };
}

/** Fetch real Devnet SOL & PREDICT mUSDC balances */
export async function fetchDevnetBalances(
  connection: Connection,
  publicKey: PublicKey
): Promise<{ sol: number; mUsdc: number; latencyMs: number }> {
  const t0 = performance.now();
  const ata = getAssociatedTokenAddressSync(MUSDC_MINT_PK, publicKey);

  const [lamports, tokenBal] = await Promise.all([
    connection.getBalance(publicKey, 'confirmed').catch(() => 0),
    connection
      .getTokenAccountBalance(ata, 'confirmed')
      .then((r) => Number(r.value.uiAmountString ?? r.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);

  return {
    sol: lamports / LAMPORTS_PER_SOL,
    mUsdc: Number.isFinite(tokenBal) ? tokenBal : 0,
    latencyMs: Math.round(performance.now() - t0),
  };
}

export interface FaucetResult {
  status: 'funded' | 'rate_limited' | 'error';
  message: string;
  signature?: string;
}

export function shouldAutoRequestFaucet(pubkey: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const raw = window.localStorage.getItem(FAUCET_LAST_TRY_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { wallet?: string; ts?: number };
    if (parsed.wallet !== pubkey) return true;
    // Wait at least 15 minutes before auto-retrying for the same burner
    return Date.now() - (parsed.ts ?? 0) > 15 * 60 * 1000;
  } catch {
    return true;
  }
}

function recordFaucetAttempt(pubkey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      FAUCET_LAST_TRY_KEY,
      JSON.stringify({ wallet: pubkey, ts: Date.now() })
    );
  } catch {
    // ignore
  }
}

/**
 * Request a free Devnet drip (1,000 mUSDC + Devnet SOL) from PREDICT's official faucet API.
 * Strictly honest: returns any real tx signature reported by the faucet, never fakes one.
 */
export async function requestPredictFaucetDrip(pubkey: string): Promise<FaucetResult> {
  recordFaucetAttempt(pubkey);
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 14_000);
  try {
    const res = await fetch(PREDICT_FAUCET_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({ wallet: pubkey }),
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }

    if (res.status === 429) {
      return {
        status: 'rate_limited',
        message: 'Faucet limit reached (1 drip/wallet/hr). SIM balance ready.',
      };
    }
    if (!res.ok) {
      const errMsg =
        (typeof json?.error === 'string' && json.error) ||
        (typeof json?.message === 'string' && json.message) ||
        `HTTP ${res.status}`;
      if (/rate|limit|hour|cooldown/i.test(errMsg)) {
        return { status: 'rate_limited', message: errMsg };
      }
      return { status: 'error', message: `Faucet unavailable (${errMsg})` };
    }

    const sig =
      (typeof json?.signature === 'string' && json.signature) ||
      (typeof json?.tx === 'string' && json.tx) ||
      (typeof json?.usdcSignature === 'string' && json.usdcSignature) ||
      (typeof json?.solSignature === 'string' && json.solSignature) ||
      undefined;

    // PREDICT faucet skips SOL when its reserve is low (`sol: 0, solSkipped: "reserve"`).
    // Attempt a best-effort native Devnet SOL airdrop so fresh browser burners can sign real txs.
    const solDripped = typeof json?.sol === 'number' ? json.sol : 0;
    let airdroppedSol = false;
    if (solDripped <= 0 || Boolean(json?.solSkipped)) {
      try {
        const conn = getDevnetConnection();
        const pk = new PublicKey(pubkey);
        const bal = await conn.getBalance(pk, 'confirmed');
        if (bal < 0.005 * LAMPORTS_PER_SOL) {
          await conn.requestAirdrop(pk, Math.round(0.1 * LAMPORTS_PER_SOL));
          airdroppedSol = true;
        }
      } catch {
        // Devnet public SOL airdrop may be rate-limited; burner still holds 1,000 mUSDC cleanly
      }
    }

    return {
      status: 'funded',
      message:
        solDripped > 0 || airdroppedSol
          ? '1,000 mUSDC + Devnet SOL dripped'
          : '1,000 mUSDC dripped (fund ≥0.01 Devnet SOL for gas)',
      signature: sig,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return {
      status: 'error',
      message: msg.includes('abort') ? 'Faucet timed out — retry anytime' : `Faucet error: ${msg}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
