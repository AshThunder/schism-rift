/**
 * Official PREDICT Spark Dynamic pm-AMM Devnet Adapter (`GV1FM...`)
 *
 * Pure `@solana/web3.js` + `@solana/spl-token` implementation derived directly from
 * `@pm-amm/sdk@0.2.0` IDL (`pm_amm.json`) & official `pm-amm-helpers.ts`:
 *  - Zero `@anchor-lang/core@1.0` Vite bundling friction
 *  - Fast batched `getMultipleAccountsInfo` reads (avoids downloading 13,087 Devnet markets / 5.8 MB!)
 *  - Exact `L_eff = L_0 * sqrt(T - t)` accrual rescaling before quoting (prevents `SlippageExceeded 6007`)
 *  - Idempotent YES & NO ATA pre-creation before `swap` (prevents `AccountNotInitialized 3012`)
 *  - Supports 0% fee `yesToNo` / `noToYes` swaps AND 2% fee `usdcToYes` / `usdcToNo` swaps!
 */

import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  CURATED_PREDICT_DEVNET_MARKETS,
  PREDICT_DAO_OWNER,
  PREDICT_DISCRIMINATORS,
  PREDICT_MARKET_OFFSETS,
  PREDICT_PROGRAM_ADDRESS,
  PREDICT_SWAP_DIRECTION,
  type PredictSwapDirection,
} from '../../idl/pm_amm';
import {
  Phi,
  gaussianBase,
  i80f48ToNumber,
  solveBase,
  solveCoBase,
} from '../math/pmAmm';
import type { EventGateKind, PredictMarketSummary } from '../../types/protocol';
import type { WalletSigner } from '../solana/walletManager';

export const PREDICT_PROGRAM_ID = new PublicKey(PREDICT_PROGRAM_ADDRESS);
const DAO_OWNER_PK = new PublicKey(PREDICT_DAO_OWNER);
const FEE_BPS = 200; // 2% on USDC leg; 0% on YES <-> NO
const Z_CLAMP = 5.9; // on-chain sell-side z clamp in GV1FM...

export interface DecodedPredictMarket {
  pubkey: PublicKey;
  authority: PublicKey;
  marketId: bigint;
  collateralMint: PublicKey;
  yesMint: PublicKey;
  noMint: PublicKey;
  vault: PublicKey;
  startTs: number;
  endTs: number;
  lZeroRaw: bigint;
  reserveYesRaw: bigint;
  reserveNoRaw: bigint;
  lastAccrualTs: number;
  resolved: boolean;
  winningSide: number;
  name: string;
  gateHint: EventGateKind;
}

export interface PredictAccruedState {
  /** Rescaled reserves in raw 6-decimal base units */
  xRaw: number;
  yRaw: number;
  lEffRaw: number;
  pYes: number;
  pNo: number;
  secondsLeft: number;
  expired: boolean;
}

export interface PredictSwapQuote {
  outRaw: number;
  feeRaw: number;
  avgPrice: number;
  minOutputRaw: number;
}

function readU64LE(buf: Uint8Array, offset: number): bigint {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (typeof dv.getBigUint64 === 'function') return dv.getBigUint64(offset, true);
  const lo = BigInt(dv.getUint32(offset, true));
  const hi = BigInt(dv.getUint32(offset + 4, true));
  return lo + (hi << 32n);
}

function readI64LE(buf: Uint8Array, offset: number): number {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (typeof dv.getBigInt64 === 'function') return Number(dv.getBigInt64(offset, true));
  const lo = dv.getUint32(offset, true);
  const hi = dv.getInt32(offset + 4, true);
  return hi * 4294967296 + lo;
}

function readU128LE(buf: Uint8Array, offset: number): bigint {
  const lo = readU64LE(buf, offset);
  const hi = readU64LE(buf, offset + 8);
  return lo + (hi << 64n);
}

function writeU64LE(out: Uint8Array, offset: number, value: bigint): void {
  let v = value < 0n ? 0n : value;
  for (let i = 0; i < 8; i++) {
    out[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}

function decodeUtf8Trim(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, end)).trim();
  }
  return Buffer.from(bytes.subarray(0, end)).toString('utf8').trim();
}

/** Decode a live Devnet `GV1FM...` Market account */
export function decodePredictMarket(
  pubkey: PublicKey,
  data: Uint8Array,
  gateHint: EventGateKind = 'BTC_STRIKE',
  fallbackLabel = 'PREDICT pm-AMM Market'
): DecodedPredictMarket | null {
  if (data.length < PREDICT_MARKET_OFFSETS.minSize) return null;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== PREDICT_DISCRIMINATORS.marketAccount[i]) return null;
  }
  const O = PREDICT_MARKET_OFFSETS;
  const decodedName = decodeUtf8Trim(data.subarray(O.name, O.name + 64));
  return {
    pubkey,
    authority: new PublicKey(data.subarray(O.authority, O.authority + 32)),
    marketId: readU64LE(data, O.marketId),
    collateralMint: new PublicKey(data.subarray(O.collateralMint, O.collateralMint + 32)),
    yesMint: new PublicKey(data.subarray(O.yesMint, O.yesMint + 32)),
    noMint: new PublicKey(data.subarray(O.noMint, O.noMint + 32)),
    vault: new PublicKey(data.subarray(O.vault, O.vault + 32)),
    startTs: readI64LE(data, O.startTs),
    endTs: readI64LE(data, O.endTs),
    lZeroRaw: readU128LE(data, O.lZero),
    reserveYesRaw: readU128LE(data, O.reserveYes),
    reserveNoRaw: readU128LE(data, O.reserveNo),
    lastAccrualTs: readI64LE(data, O.lastAccrualTs),
    resolved: data[O.resolved] === 1,
    winningSide: data[O.winningSide],
    name: decodedName || fallbackLabel,
    gateHint,
  };
}

/**
 * Accrue stored reserves forward from `lastAccrualTs` to `nowSec` using the EXACT
 * formula executed inside `GV1FM...` before every swap (prevents `SlippageExceeded 6007`).
 */
export function computePredictAccruedState(
  market: DecodedPredictMarket,
  nowSec = Math.floor(Date.now() / 1000)
): PredictAccruedState {
  const lZero = i80f48ToNumber(market.lZeroRaw);
  const secondsLeft = Math.max(market.endTs - nowSec, 0);
  const lEffRaw = lZero * Math.sqrt(Math.max(market.endTs - nowSec, 1));
  const lLastRaw = lZero * Math.sqrt(Math.max(market.endTs - market.lastAccrualTs, 1));
  const scale = lLastRaw > 0 ? lEffRaw / lLastRaw : 0;
  const xRaw = i80f48ToNumber(market.reserveYesRaw) * scale;
  const yRaw = i80f48ToNumber(market.reserveNoRaw) * scale;

  let pYes = 0.5;
  if (market.winningSide === 1) pYes = 1;
  else if (market.winningSide === 2) pYes = 0;
  else if (lEffRaw > 0) pYes = Math.max(0.001, Math.min(0.999, Phi((yRaw - xRaw) / lEffRaw)));

  return {
    xRaw,
    yRaw,
    lEffRaw,
    pYes,
    pNo: 1 - pYes,
    secondsLeft,
    expired: secondsLeft === 0,
  };
}

/** Exact client quote mirroring `predict-pm-amm.dev/helpers/pm-amm-helpers.ts` */
export function quotePredictSwap(
  market: DecodedPredictMarket,
  direction: PredictSwapDirection,
  amountInRaw: number,
  slippageBps = 250,
  nowSec = Math.floor(Date.now() / 1000)
): PredictSwapQuote {
  if (amountInRaw <= 0) return { outRaw: 0, feeRaw: 0, avgPrice: 0, minOutputRaw: 0 };
  const s = computePredictAccruedState(market, nowSec);
  const { xRaw: x, yRaw: y, lEffRaw: L } = s;
  if (L <= 0 || s.expired || market.resolved) {
    return { outRaw: 0, feeRaw: 0, avgPrice: 0, minOutputRaw: 0 };
  }

  const xFromY = (yy: number) => yy - L * solveBase(yy / L);
  const yFromX = (xx: number) => xx + L * solveCoBase(xx / L);
  const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));

  const isInputUsdc = direction === 'usdcToYes' || direction === 'usdcToNo';
  const isOutputUsdc = direction === 'yesToUsdc' || direction === 'noToUsdc';

  const feeIn = isInputUsdc ? Math.floor((amountInRaw * FEE_BPS) / 10_000) : 0;
  const dIn = Math.max(0, amountInRaw - feeIn);

  let grossOut = 0;
  switch (direction) {
    case 'usdcToYes':
      grossOut = dIn + (x - xFromY(y + dIn));
      break;
    case 'usdcToNo':
      grossOut = dIn + (y - yFromX(x + dIn));
      break;
    case 'yesToUsdc':
      grossOut = y - L * gaussianBase(clampZ((y - x - dIn) / L));
      break;
    case 'noToUsdc': {
      const z = clampZ((y - x + dIn) / L);
      grossOut = x - L * (gaussianBase(z) - z);
      break;
    }
    case 'yesToNo':
      grossOut = y - yFromX(x + dIn);
      break;
    case 'noToYes':
      grossOut = x - xFromY(y + dIn);
      break;
  }

  const feeOut = isOutputUsdc ? Math.floor((Math.max(0, grossOut) * FEE_BPS) / 10_000) : 0;
  const outRaw = Math.max(0, Math.floor(grossOut - feeOut));
  const minOutputRaw = Math.max(1, Math.floor((outRaw * (10_000 - slippageBps)) / 10_000));
  return {
    outRaw,
    feeRaw: feeIn + feeOut,
    avgPrice: amountInRaw > 0 ? outRaw / amountInRaw : 0,
    minOutputRaw: outRaw > 0 ? minOutputRaw : 0,
  };
}

export function toPredictMarketSummary(
  decoded: DecodedPredictMarket,
  nowSec = Math.floor(Date.now() / 1000)
): PredictMarketSummary {
  const s = computePredictAccruedState(decoded, nowSec);
  return {
    pubkey: decoded.pubkey.toBase58(),
    label: decoded.name,
    yesMint: decoded.yesMint.toBase58(),
    noMint: decoded.noMint.toBase58(),
    collateralMint: decoded.collateralMint.toBase58(),
    reserveYes: +(s.xRaw / 1e6).toFixed(2),
    reserveNo: +(s.yRaw / 1e6).toFixed(2),
    liquidity: +(i80f48ToNumber(decoded.lZeroRaw) / 1e6).toFixed(2),
    lEff: +(s.lEffRaw / 1e6).toFixed(2),
    pYes: s.pYes,
    pNo: s.pNo,
    expiryTs: decoded.endTs,
    resolved: decoded.resolved || s.expired,
    lastAccrualTs: decoded.lastAccrualTs,
    source: 'devnet_live',
  };
}

/**
 * Fetch curated active live Devnet `GV1FM...` markets in ONE fast RPC round-trip
 * (`getMultipleAccountsInfo` — zero 5.8 MB unfiltered `getProgramAccounts` spike!).
 */
export async function fetchCuratedPredictMarkets(
  connection: Connection
): Promise<DecodedPredictMarket[]> {
  const pubkeys = CURATED_PREDICT_DEVNET_MARKETS.map((m) => new PublicKey(m.pubkey));
  const infos = await connection.getMultipleAccountsInfo(pubkeys, 'confirmed');
  const nowSec = Math.floor(Date.now() / 1000);
  const results: DecodedPredictMarket[] = [];

  for (let i = 0; i < infos.length; i++) {
    const info = infos[i];
    if (!info || !info.data) continue;
    const meta = CURATED_PREDICT_DEVNET_MARKETS[i];
    const decoded = decodePredictMarket(pubkeys[i], info.data, meta.gateHint, meta.fallbackLabel);
    if (decoded && !decoded.resolved && decoded.endTs > nowSec + 60) {
      results.push(decoded);
    }
  }
  return results;
}

/** Pick best active PREDICT Devnet market matching the selected event gate */
export function selectPredictMarketForGate(
  markets: DecodedPredictMarket[],
  gateKind: EventGateKind
): DecodedPredictMarket | null {
  if (markets.length === 0) return null;
  const preferred = markets.find((m) => m.gateHint === gateKind);
  return preferred ?? markets[0];
}

/**
 * Build a raw Anchor `swap` transaction targeting live `GV1FM...` on Solana Devnet.
 * Always pre-creates `user_collateral`, `user_yes`, and `user_no` ATAs idempotently
 * to eliminate `AccountNotInitialized (3012)`.
 */
export function buildPredictSwapTransaction(params: {
  signer: PublicKey;
  market: DecodedPredictMarket;
  direction: PredictSwapDirection;
  amountInRaw: number;
  minOutputRaw: number;
  ensureCreatorAndDaoAtas?: boolean;
}): Transaction {
  const { signer, market, direction, amountInRaw, minOutputRaw, ensureCreatorAndDaoAtas = false } = params;
  const tx = new Transaction();

  const userCollateral = getAssociatedTokenAddressSync(market.collateralMint, signer);
  const userYes = getAssociatedTokenAddressSync(market.yesMint, signer);
  const userNo = getAssociatedTokenAddressSync(market.noMint, signer);
  const daoUsdc = getAssociatedTokenAddressSync(market.collateralMint, DAO_OWNER_PK, true);
  const isCreator = signer.equals(market.authority);
  const creatorUsdc = isCreator
    ? PREDICT_PROGRAM_ID
    : getAssociatedTokenAddressSync(market.collateralMint, market.authority, true);

  // Pre-create user's YES, NO & collateral ATAs idempotently (fixes error 3012!)
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(signer, userCollateral, signer, market.collateralMint),
    createAssociatedTokenAccountIdempotentInstruction(signer, userYes, signer, market.yesMint),
    createAssociatedTokenAccountIdempotentInstruction(signer, userNo, signer, market.noMint)
  );

  if (ensureCreatorAndDaoAtas) {
    tx.add(createAssociatedTokenAccountIdempotentInstruction(signer, daoUsdc, DAO_OWNER_PK, market.collateralMint));
    if (!isCreator) {
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(
          signer,
          creatorUsdc,
          market.authority,
          market.collateralMint
        )
      );
    }
  }

  // Borsh layout: [8B disc][1B SwapDirection enum][8B u64 amount_in][8B u64 min_output]
  const data = new Uint8Array(25);
  data.set(PREDICT_DISCRIMINATORS.swap, 0);
  data[8] = PREDICT_SWAP_DIRECTION[direction];
  writeU64LE(data, 9, BigInt(Math.max(1, Math.floor(amountInRaw))));
  writeU64LE(data, 17, BigInt(Math.max(0, Math.floor(minOutputRaw))));

  tx.add(
    new TransactionInstruction({
      programId: PREDICT_PROGRAM_ID,
      keys: [
        { pubkey: signer, isSigner: true, isWritable: true },
        { pubkey: market.pubkey, isSigner: false, isWritable: true },
        { pubkey: market.collateralMint, isSigner: false, isWritable: false },
        { pubkey: market.yesMint, isSigner: false, isWritable: true },
        { pubkey: market.noMint, isSigner: false, isWritable: true },
        { pubkey: market.vault, isSigner: false, isWritable: true },
        { pubkey: userCollateral, isSigner: false, isWritable: true },
        { pubkey: userYes, isSigner: false, isWritable: true },
        { pubkey: userNo, isSigner: false, isWritable: true },
        { pubkey: daoUsdc, isSigner: false, isWritable: true },
        { pubkey: creatorUsdc, isSigner: false, isWritable: !isCreator },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: Buffer.from(data),
    })
  );

  return tx;
}

/**
 * Execute a real signed Devnet swap on PREDICT Spark `GV1FM...`.
 * Automatically prefers a 0%-fee `yesToNo` / `noToYes` swap when the wallet holds outcome tokens,
 * otherwise executes a small `usdcToYes` / `usdcToNo` swap backed by live `mUSDC`.
 *
 * Returns a REAL confirmed Solana Devnet signature — NEVER fabricates one!
 */
export async function executePredictDevnetMirrorSwap(params: {
  connection: Connection;
  wallet: WalletSigner;
  market: DecodedPredictMarket;
  targetSide: 'YES' | 'NO';
  amountUsdcHuman: number;
}): Promise<{ signature: string; direction: PredictSwapDirection; amountHuman: number; outHuman: number }> {
  const { connection, wallet, market, targetSide, amountUsdcHuman } = params;

  // Refresh latest market reserves right before quoting so accrual matches on-chain clock
  const freshInfo = await connection.getAccountInfo(market.pubkey, 'confirmed');
  const freshMarket =
    freshInfo?.data
      ? decodePredictMarket(market.pubkey, freshInfo.data, market.gateHint, market.name) ?? market
      : market;

  // Check if wallet already holds opposite outcome tokens so we can use 0%-fee YES<->NO swap!
  const sourceMint = targetSide === 'YES' ? freshMarket.noMint : freshMarket.yesMint;
  const sourceAta = getAssociatedTokenAddressSync(sourceMint, wallet.publicKey);
  let sourceBalRaw = 0;
  try {
    const bal = await connection.getTokenAccountBalance(sourceAta, 'confirmed');
    sourceBalRaw = Number(bal.value.amount || '0');
  } catch {
    sourceBalRaw = 0;
  }

  // Cap mirror trade cleanly (0.5 to 5 mUSDC) so burner's 1,000 mUSDC lasts hundreds of swaps
  const cappedRaw = Math.max(500_000, Math.min(5_000_000, Math.round(amountUsdcHuman * 1e6)));
  let direction: PredictSwapDirection;
  let amountInRaw: number;

  if (sourceBalRaw >= 250_000) {
    direction = targetSide === 'YES' ? 'noToYes' : 'yesToNo';
    amountInRaw = Math.min(sourceBalRaw, cappedRaw);
  } else {
    direction = targetSide === 'YES' ? 'usdcToYes' : 'usdcToNo';
    amountInRaw = Math.min(cappedRaw, 2_000_000);
  }

  const quote = quotePredictSwap(freshMarket, direction, amountInRaw, 400);
  if (quote.outRaw <= 0) {
    throw new Error('PREDICT pm-AMM quote returned zero output');
  }

  const tx = buildPredictSwapTransaction({
    signer: wallet.publicKey,
    market: freshMarket,
    direction,
    amountInRaw,
    minOutputRaw: quote.minOutputRaw,
  });

  const signature = await wallet.signAndSend(tx, connection);
  return {
    signature,
    direction,
    amountHuman: amountInRaw / 1e6,
    outHuman: quote.outRaw / 1e6,
  };
}
