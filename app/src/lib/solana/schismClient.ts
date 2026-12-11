/**
 * SCHISM: RIFT — Raw Anchor/web3.js On-Chain Devnet Transaction Client
 *
 * Byte-for-byte compatible with `programs/schism` (Anchor 0.32.1, Program ID `8Lf2ha...`):
 *  - PDAs:
 *      epoch  = [b"epoch", authority, epoch_id u64 LE]
 *      vault  = [b"vault", epoch]
 *      trader = [b"trader", epoch, owner]
 *  - Enums & scales:
 *      world: u8 (1 = ALPHA, 2 = OMEGA)
 *      side:  i8 (+1 = LONG, -1 = SHORT)
 *      leverage_x: u16 LE (1..50)
 *      prices: 1e6 USD
 *
 * HONESTY INVARIANT:
 *   NEVER fakes a Solana signature or Solscan link. Returns `{ submitted: false }` whenever
 *   the program/epoch is not live on Devnet or the wallet lacks Devnet SOL/mUSDC.
 */

import {
  Connection,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { SCHISM_DEPLOYMENT } from '../../idl/schism';
import {
  PYTH_DEVNET_FEEDS,
  type EventGateKind,
  type PerpSide,
  type WorldId,
} from '../../types/protocol';
import type { WalletSigner } from './walletManager';

/** Minimum Devnet SOL needed to create a user-owned Epoch PDA + Vault + Trader PDA + round txs */
export const DEVNET_MIN_SOL_FOR_USER_EPOCH = 0.012;
export const DEFAULT_USER_EPOCH_HOUSE_VAULT_USDC = 25;
export const DEFAULT_USER_EPOCH_POOL_RESERVE_USDC = 25;
export const DEFAULT_USER_EPOCH_SEED_USDC =
  DEFAULT_USER_EPOCH_HOUSE_VAULT_USDC + DEFAULT_USER_EPOCH_POOL_RESERVE_USDC;
export const MIN_USER_EPOCH_SEED_USDC = 10;

const DEFAULT_MAX_NET_OI_RAW = 100_000_000_000n; // $100,000 notional cap (1e6 scale)
const DEFAULT_TAU_MIN_SECS = 5;
const DEFAULT_BASE_FEE_BPS = 0;
const DEFAULT_LATE_FEE_MAX_BPS = 300;
const DEFAULT_SKEW_K_BPS = 150;
const DEFAULT_IMBALANCE_FEE_BPS = 8;

let lastIssuedEpochId = 0n;

export interface OnChainTxAttempt {
  submitted: boolean;
  signature?: string;
  error?: string;
}

export interface DiscoveredSchismEpoch {
  epochPda: PublicKey;
  authority: PublicKey;
  vaultTokenAccount: PublicKey;
  collateralMint: PublicKey;
  eventKind: number;
  eventFeedA: PublicKey;
  eventFeedB: PublicKey;
  perpFeed: PublicKey;
  strikePriceUsd: number;
  startTs: number;
  epochId: bigint;
  endTs: number;
  isSimMode: boolean;
  resolved: boolean;
  winningWorld: number;
  terminalPerpPriceUsd: number;
  terminalEventPriceUsd: number;
}

export interface InitEpochTxAttempt extends OnChainTxAttempt {
  epoch?: DiscoveredSchismEpoch;
  seedUsdc?: number;
}

export function getSchismProgramId(): PublicKey {
  return new PublicKey(SCHISM_DEPLOYMENT.programId);
}

function u16ToLeBytes(val: number): Uint8Array {
  const out = new Uint8Array(2);
  const v = Math.max(0, Math.min(65535, Math.floor(val)));
  out[0] = v & 0xff;
  out[1] = (v >> 8) & 0xff;
  return out;
}

function u64ToLeBytes(val: bigint | number): Uint8Array {
  const out = new Uint8Array(8);
  let v = typeof val === 'bigint' ? val : BigInt(Math.max(0, Math.floor(val)));
  for (let i = 0; i < 8; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function i64ToLeBytes(val: bigint | number): Uint8Array {
  const out = new Uint8Array(8);
  const dv = new DataView(out.buffer);
  const big = typeof val === 'bigint' ? val : BigInt(Math.trunc(val));
  if (typeof dv.setBigInt64 === 'function') {
    dv.setBigInt64(0, big, true);
    return out;
  }
  let v = big < 0n ? (1n << 64n) + big : big;
  for (let i = 0; i < 8; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function u128ToLeBytes(val: bigint): Uint8Array {
  const out = new Uint8Array(16);
  let v = val < 0n ? 0n : val;
  for (let i = 0; i < 16; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function writeOptionU64(priceUsd?: number): Uint8Array {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) {
    return new Uint8Array([0]);
  }
  const out = new Uint8Array(9);
  out[0] = 1;
  out.set(u64ToLeBytes(Math.round(priceUsd * 1e6)), 1);
  return out;
}

function writeOptionI64Raw(val1e6?: bigint | number | null): Uint8Array {
  if (val1e6 == null) {
    return new Uint8Array([0]);
  }
  const big = typeof val1e6 === 'bigint' ? val1e6 : BigInt(Math.round(val1e6));
  if (big <= 0n) {
    return new Uint8Array([0]);
  }
  const out = new Uint8Array(9);
  out[0] = 1;
  out.set(i64ToLeBytes(big), 1);
  return out;
}

function writeOptionU64Raw(val1e6?: bigint | number | null): Uint8Array {
  if (val1e6 == null) {
    return new Uint8Array([0]);
  }
  const big = typeof val1e6 === 'bigint' ? val1e6 : BigInt(Math.round(val1e6));
  if (big <= 0n) {
    return new Uint8Array([0]);
  }
  const out = new Uint8Array(9);
  out[0] = 1;
  out.set(u64ToLeBytes(big), 1);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Buffer {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return Buffer.from(out);
}

function readU32LE(buf: Uint8Array, offset: number): number {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return dv.getUint32(offset, true);
}

function readI8(buf: Uint8Array, offset: number): number {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return dv.getInt8(offset);
}

function readU64LE(buf: Uint8Array, offset: number): bigint {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (typeof dv.getBigUint64 === 'function') return dv.getBigUint64(offset, true);
  return BigInt(dv.getUint32(offset, true)) + (BigInt(dv.getUint32(offset + 4, true)) << 32n);
}

function readU128LE(buf: Uint8Array, offset: number): bigint {
  return readU64LE(buf, offset) + (readU64LE(buf, offset + 8) << 64n);
}

function readI128LE(buf: Uint8Array, offset: number): bigint {
  const raw = readU128LE(buf, offset);
  return raw >= 1n << 127n ? raw - (1n << 128n) : raw;
}

function readI64LE(buf: Uint8Array, offset: number): number {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (typeof dv.getBigInt64 === 'function') return Number(dv.getBigInt64(offset, true));
  return dv.getInt32(offset + 4, true) * 4294967296 + dv.getUint32(offset, true);
}

export function deriveEpochPda(
  programId: PublicKey,
  authority: PublicKey,
  epochId: bigint | number
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from('epoch'), authority.toBuffer(), Buffer.from(u64ToLeBytes(epochId))],
    programId
  );
  return pda;
}

export function deriveVaultPda(programId: PublicKey, epochPda: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from('vault'), epochPda.toBuffer()],
    programId
  );
  return pda;
}

export function deriveTraderPda(
  programId: PublicKey,
  epochPda: PublicKey,
  owner: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from('trader'), epochPda.toBuffer(), owner.toBuffer()],
    programId
  );
  return pda;
}

function getDisc(ixName: string): Uint8Array | null {
  const arr = SCHISM_DEPLOYMENT.discriminators[ixName];
  if (!arr || arr.length !== 8) return null;
  return new Uint8Array(arr);
}

/**
 * Decode `EpochState` header bytes (verified against `programs/schism/src/state.rs`):
 *   [0..8]     discriminator
 *   [8..40]    authority: Pubkey
 *   [40..48]   epoch_id: u64
 *   [48..80]   collateral_mint: Pubkey
 *   [80..112]  vault_token_account: Pubkey
 *   [112]      event_kind: u8
 *   [113..145] event_feed_a: Pubkey
 *   [145..177] event_feed_b: Pubkey
 *   [177..209] perp_feed: Pubkey
 *   [209..217] strike_price: i64 (1e6)
 *   [217..225] start_event_price_a: u64 (1e6)
 *   [225..233] start_event_price_b: u64 (1e6)
 *   [233..241] start_ts: i64
 *   [241..249] end_ts: i64
 *   [249]      is_sim_mode: bool
 *   [250..258] total_split_supply: u64
 *   [258..266] total_claimed: u64
 *   [266]      resolved: bool
 *   [267]      winning_world: u8 (0=pending, 1=ALPHA, 2=OMEGA)
 *   [268..276] terminal_perp_price: i64 (1e6)
 *   [276..284] terminal_event_price: i64 (1e6)
 */
function decodeEpochHeader(pubkey: PublicKey, data: Uint8Array): DiscoveredSchismEpoch | null {
  if (data.length < 270) return null;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== SCHISM_DEPLOYMENT.epochAccountDisc[i]) return null;
  }
  return {
    epochPda: pubkey,
    authority: new PublicKey(data.subarray(8, 40)),
    epochId: readU64LE(data, 40),
    collateralMint: new PublicKey(data.subarray(48, 80)),
    vaultTokenAccount: new PublicKey(data.subarray(80, 112)),
    eventKind: data[112],
    eventFeedA: new PublicKey(data.subarray(113, 145)),
    eventFeedB: new PublicKey(data.subarray(145, 177)),
    perpFeed: new PublicKey(data.subarray(177, 209)),
    strikePriceUsd: readI64LE(data, 209) / 1e6,
    startTs: readI64LE(data, 233),
    endTs: readI64LE(data, 241),
    isSimMode: data[249] === 1,
    resolved: data[266] === 1,
    winningWorld: data[267] ?? 0,
    terminalPerpPriceUsd: data.length >= 276 ? readI64LE(data, 268) / 1e6 : 0,
    terminalEventPriceUsd: data.length >= 284 ? readI64LE(data, 276) / 1e6 : 0,
  };
}

export async function fetchEpochState(
  connection: Connection,
  epochPda: PublicKey
): Promise<DiscoveredSchismEpoch | null> {
  const programId = getSchismProgramId();
  try {
    const info = await connection.getAccountInfo(epochPda, 'confirmed');
    if (!info || !info.owner.equals(programId)) return null;
    return decodeEpochHeader(epochPda, info.data);
  } catch {
    return null;
  }
}

function worldToU8(world: WorldId): number {
  return world === 'ALPHA' ? 1 : 2;
}

/** Exact Anchor `TraderAccount` discriminator from `app/src/idl/schism.json`. */
const TRADER_ACCOUNT_DISC = [111, 222, 42, 107, 177, 76, 38, 149] as const;
const TRADER_ACCOUNT_SIZE = 232;

export interface OnChainPerpPosition {
  active: boolean;
  side: PerpSide | null;
  marginRaw: bigint;
  marginUsdc: number;
  sizeNotionalRaw: bigint;
  sizeNotionalUsdc: number;
  leverageBps: number;
  leverage: number;
  entryPriceRaw: bigint;
  entryPriceUsd: number;
  entryFunding: bigint;
  liqPriceRaw: bigint;
  liqPriceUsd: number;
  liquidated: boolean;
  rescuedMarginRaw: bigint;
  rescuedMarginUsdc: number;
}

export interface OnChainTraderState {
  exists: boolean;
  traderPda: string;
  freeAlphaRaw: bigint;
  freeOmegaRaw: bigint;
  freeAlphaUsdc: number;
  freeOmegaUsdc: number;
  claimed: boolean;
  bump: number;
  posAlpha: OnChainPerpPosition | null;
  posOmega: OnChainPerpPosition | null;
  posAlphaActive: boolean;
  posAlphaMarginRaw: bigint;
  posOmegaActive: boolean;
  posOmegaMarginRaw: bigint;
}

function emptyTraderState(traderPda: string): OnChainTraderState {
  return {
    exists: false,
    traderPda,
    freeAlphaRaw: 0n,
    freeOmegaRaw: 0n,
    freeAlphaUsdc: 0,
    freeOmegaUsdc: 0,
    claimed: false,
    bump: 0,
    posAlpha: null,
    posOmega: null,
    posAlphaActive: false,
    posAlphaMarginRaw: 0n,
    posOmegaActive: false,
    posOmegaMarginRaw: 0n,
  };
}

/**
 * Decode 71-byte Borsh `PerpPosition` struct (see `programs/schism/src/state.rs`):
 *   +0 active: bool (1)
 *   +1 side: i8 (1) [+1 LONG, -1 SHORT, 0 none]
 *   +2..10 margin: u64 (8) [1e6 USDC]
 *   +10..26 size_notional: u128 (16) [1e6 USDC]
 *   +26..30 leverage_bps: u32 (4) [10_000 = 1x]
 *   +30..38 entry_price: u64 (8) [1e6 USD]
 *   +38..54 entry_funding: i128 (16) [1e12 scale]
 *   +54..62 liq_price: u64 (8) [1e6 USD]
 *   +62 liquidated: bool (1)
 *   +63..71 rescued_margin: u64 (8) [1e6 USDC]
 */
function decodePerpPosition(data: Uint8Array, offset: number): OnChainPerpPosition | null {
  const active = data[offset] === 1;
  const sideRaw = readI8(data, offset + 1);
  const side: PerpSide | null = sideRaw === 1 ? 'LONG' : sideRaw === -1 ? 'SHORT' : null;
  const marginRaw = readU64LE(data, offset + 2);
  const liquidated = data[offset + 62] === 1;
  if (!active && !(liquidated && marginRaw > 0n && side !== null)) {
    return null;
  }
  const sizeNotionalRaw = readU128LE(data, offset + 10);
  const leverageBps = readU32LE(data, offset + 26);
  const entryPriceRaw = readU64LE(data, offset + 30);
  const entryFunding = readI128LE(data, offset + 38);
  const liqPriceRaw = readU64LE(data, offset + 54);
  const rescuedMarginRaw = readU64LE(data, offset + 63);

  return {
    active,
    side,
    marginRaw,
    marginUsdc: Number(marginRaw) / 1e6,
    sizeNotionalRaw,
    sizeNotionalUsdc: Number(sizeNotionalRaw) / 1e6,
    leverageBps,
    leverage: leverageBps / 10_000,
    entryPriceRaw,
    entryPriceUsd: Number(entryPriceRaw) / 1e6,
    entryFunding,
    liqPriceRaw,
    liqPriceUsd: Number(liqPriceRaw) / 1e6,
    liquidated,
    rescuedMarginRaw,
    rescuedMarginUsdc: Number(rescuedMarginRaw) / 1e6,
  };
}

/**
 * Decode per-user `TraderAccount` PDA (`232` bytes):
 *   [0..8] Anchor discriminator, [8..40] epoch Pubkey, [40..72] owner Pubkey,
 *   [72..80] free_alpha u64, [80..88] free_omega u64,
 *   [88] claimed bool, [89] bump u8,
 *   [90..161] pos_alpha PerpPosition (71B),
 *   [161..232] pos_omega PerpPosition (71B).
 */
export async function fetchOnChainTraderState(
  connection: Connection,
  epochPda: PublicKey,
  owner: PublicKey
): Promise<OnChainTraderState> {
  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, epochPda, owner);
  const traderPdaStr = traderPda.toBase58();
  try {
    const info = await connection.getAccountInfo(traderPda, 'confirmed');
    if (!info || info.data.length < TRADER_ACCOUNT_SIZE || !info.owner.equals(programId)) {
      return emptyTraderState(traderPdaStr);
    }
    for (let i = 0; i < 8; i++) {
      if (info.data[i] !== TRADER_ACCOUNT_DISC[i]) {
        return emptyTraderState(traderPdaStr);
      }
    }
    const freeAlphaRaw = readU64LE(info.data, 72);
    const freeOmegaRaw = readU64LE(info.data, 80);
    const claimed = info.data[88] === 1;
    const bump = info.data[89];
    const posAlpha = decodePerpPosition(info.data, 90);
    const posOmega = decodePerpPosition(info.data, 161);

    return {
      exists: true,
      traderPda: traderPdaStr,
      freeAlphaRaw,
      freeOmegaRaw,
      freeAlphaUsdc: Number(freeAlphaRaw) / 1e6,
      freeOmegaUsdc: Number(freeOmegaRaw) / 1e6,
      claimed,
      bump,
      posAlpha,
      posOmega,
      posAlphaActive: Boolean(posAlpha?.active),
      posAlphaMarginRaw: posAlpha?.marginRaw ?? 0n,
      posOmegaActive: Boolean(posOmega?.active),
      posOmegaMarginRaw: posOmega?.marginRaw ?? 0n,
    };
  } catch {
    return emptyTraderState(traderPdaStr);
  }
}

export function isSchismEpochActive(
  epoch: DiscoveredSchismEpoch | null | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): epoch is DiscoveredSchismEpoch {
  return Boolean(epoch && !epoch.resolved && epoch.endTs > nowSec + 2);
}

/**
 * Initialize a permissionless user-owned `EpochState` PDA (`authority = wallet.publicKey`)
 * with `is_sim_mode = true` so the user can settle live Pyth `(None, None)` early via `Trigger T=0`
 * OR settle exact Turbo Sim prices `(Some(ev), Some(perp))` at `T = 0`.
 */
export async function sendInitEpochTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  gateKind: EventGateKind;
  strikePriceUsd: number;
  startEventPriceAUsd: number;
  startEventPriceBUsd: number;
  durationSecs: number;
  initialHouseVaultUsdc?: number;
  initialPoolReserveUsdc?: number;
  epochId?: bigint;
}): Promise<InitEpochTxAttempt> {
  const disc = getDisc('init_epoch');
  if (!disc) return { submitted: false, error: 'Missing init_epoch discriminator' };

  const programId = getSchismProgramId();
  const collateralMint = new PublicKey(SCHISM_DEPLOYMENT.collateralMint);
  const authorityTokenAccount = getAssociatedTokenAddressSync(
    collateralMint,
    params.wallet.publicKey
  );

  const nowSecBig = BigInt(Math.floor(Date.now() / 1000));
  const epochId =
    params.epochId ?? (nowSecBig > lastIssuedEpochId ? nowSecBig : lastIssuedEpochId + 1n);
  if (epochId > lastIssuedEpochId) {
    lastIssuedEpochId = epochId;
  }

  const epochPda = deriveEpochPda(programId, params.wallet.publicKey, epochId);
  const vaultPda = deriveVaultPda(programId, epochPda);

  const eventKind = params.gateKind === 'SOL_ETH_RACE' ? 1 : 0;
  const eventFeedA = new PublicKey(
    eventKind === 1 ? PYTH_DEVNET_FEEDS.sol : PYTH_DEVNET_FEEDS.btc
  );
  const eventFeedB = new PublicKey(PYTH_DEVNET_FEEDS.eth);
  const perpFeed = new PublicKey(PYTH_DEVNET_FEEDS.sol);

  const strikePriceRaw =
    eventKind === 1
      ? 1_000_000n
      : BigInt(Math.max(1_000, Math.round(params.strikePriceUsd * 1e6)));
  const startEventPriceARaw = BigInt(
    Math.max(1_000, Math.round(params.startEventPriceAUsd * 1e6))
  );
  const startEventPriceBRaw = BigInt(
    Math.max(1_000, Math.round(params.startEventPriceBUsd * 1e6))
  );
  const durationSecs = Math.max(15, Math.round(params.durationSecs));
  const tauMin = BigInt(Math.max(1, Math.min(DEFAULT_TAU_MIN_SECS, durationSecs)));

  const houseUsdc = Math.max(1, params.initialHouseVaultUsdc ?? DEFAULT_USER_EPOCH_HOUSE_VAULT_USDC);
  const poolUsdc = Math.max(1, params.initialPoolReserveUsdc ?? DEFAULT_USER_EPOCH_POOL_RESERVE_USDC);
  const houseRaw = BigInt(Math.round(houseUsdc * 1e6));
  const poolRaw = BigInt(Math.round(poolUsdc * 1e6));
  const totalSeedUsdc = +(houseUsdc + poolUsdc).toFixed(2);

  try {
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: authorityTokenAccount, isSigner: false, isWritable: true },
        { pubkey: epochPda, isSigner: false, isWritable: true },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        disc,
        u64ToLeBytes(epochId),
        new Uint8Array([eventKind]),
        eventFeedA.toBytes(),
        eventFeedB.toBytes(),
        perpFeed.toBytes(),
        i64ToLeBytes(strikePriceRaw),
        u64ToLeBytes(startEventPriceARaw),
        u64ToLeBytes(startEventPriceBRaw),
        i64ToLeBytes(durationSecs),
        new Uint8Array([1]), // is_sim_mode = true (allows early authority collapse + live Pyth None,None)
        u64ToLeBytes(houseRaw),
        u64ToLeBytes(poolRaw),
        u64ToLeBytes(tauMin),
        u16ToLeBytes(DEFAULT_BASE_FEE_BPS),
        u16ToLeBytes(DEFAULT_LATE_FEE_MAX_BPS),
        u128ToLeBytes(DEFAULT_MAX_NET_OI_RAW),
        u64ToLeBytes(DEFAULT_SKEW_K_BPS),
        u16ToLeBytes(DEFAULT_IMBALANCE_FEE_BPS)
      ),
    });

    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    const nowSec = Math.floor(Date.now() / 1000);
    const onChainEpoch =
      (await fetchEpochState(params.connection, epochPda)) ?? {
        epochPda,
        authority: params.wallet.publicKey,
        vaultTokenAccount: vaultPda,
        collateralMint,
        eventKind,
        eventFeedA,
        eventFeedB,
        perpFeed,
        strikePriceUsd: Number(strikePriceRaw) / 1e6,
        startTs: nowSec,
        epochId,
        endTs: nowSec + durationSecs,
        isSimMode: true,
        resolved: false,
        winningWorld: 0,
        terminalPerpPriceUsd: 0,
        terminalEventPriceUsd: 0,
      };

    return {
      submitted: true,
      signature: sig,
      epoch: onChainEpoch,
      seedUsdc: totalSeedUsdc,
    };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Collapse an epoch PDA on Devnet (`collapse_epoch`).
 *  - In `LIVE ORACLE` mode pass `simEventPrice1e6: null, simPerpPrice1e6: null` to resolve
 *    directly via live zero-CPI Pyth `PriceUpdateV2` accounts on-chain!
 *  - In `TURBO_SIM` mode pass `(Some(eventPrice1e6), Some(perpPrice1e6))` so on-chain
 *    settlement matches exact Turbo Sim climax prices.
 */
export async function sendCollapseEpochTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  simEventPrice1e6?: bigint | number | null;
  simPerpPrice1e6?: bigint | number | null;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('collapse_epoch');
  if (!disc) return { submitted: false, error: 'Missing collapse_epoch discriminator' };

  const programId = getSchismProgramId();
  const simEventOpt = params.epoch.isSimMode ? params.simEventPrice1e6 ?? null : null;
  const simPerpOpt = params.epoch.isSimMode ? params.simPerpPrice1e6 ?? null : null;

  try {
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: false },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: params.epoch.eventFeedA, isSigner: false, isWritable: false },
        { pubkey: params.epoch.eventFeedB, isSigner: false, isWritable: false },
        { pubkey: params.epoch.perpFeed, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        disc,
        writeOptionI64Raw(simEventOpt),
        writeOptionU64Raw(simPerpOpt)
      ),
    });

    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Probe whether `8Lf2ha...` is deployed & executable on Devnet and locate the best active Epoch PDA.
 * Prefers active non-resolved epochs backed by official PREDICT `mUSDC` (`epoch_id = 1..3` fast path).
 */
export async function probeSchismEpoch(
  connection: Connection
): Promise<{ deployed: boolean; epochPda: string | null; epoch: DiscoveredSchismEpoch | null }> {
  const programId = getSchismProgramId();
  const preferredMint = new PublicKey(SCHISM_DEPLOYMENT.collateralMint);
  try {
    const progInfo = await connection.getAccountInfo(programId, 'confirmed');
    if (!progInfo?.executable) {
      return { deployed: false, epochPda: null, epoch: null };
    }

    // Fast path: check default authority epoch_id 1..3 first (hits Judging Epoch #1 in 1 RPC call!)
    const defaultAuth = new PublicKey(SCHISM_DEPLOYMENT.defaultAuthority);
    const candidatePdas = [1, 2, 3].map((id) => deriveEpochPda(programId, defaultAuth, id));
    const infos = await connection.getMultipleAccountsInfo(candidatePdas, 'confirmed');
    const nowSec = Math.floor(Date.now() / 1000);
    let best: DiscoveredSchismEpoch | null = null;
    let bestAnyActive: DiscoveredSchismEpoch | null = null;

    for (let i = 0; i < infos.length; i++) {
      const info = infos[i];
      if (!info || !info.owner.equals(programId)) continue;
      const decoded = decodeEpochHeader(candidatePdas[i], info.data);
      if (!decoded) continue;
      if (!decoded.resolved && decoded.endTs > nowSec + 10) {
        if (decoded.collateralMint.equals(preferredMint)) {
          best = decoded;
          break;
        }
        if (!bestAnyActive) bestAnyActive = decoded;
      }
      if (!best) best = decoded;
    }

    if (!best || best.resolved || best.endTs <= nowSec + 10) {
      best = bestAnyActive ?? best;
    }

    if (!best || best.resolved || best.endTs <= nowSec + 10) {
      // Fallback: scan program accounts (small set — only our own program!)
      const all = await connection.getProgramAccounts(programId, {
        commitment: 'confirmed',
        dataSlice: { offset: 0, length: 286 },
      });
      for (const item of all) {
        const decoded = decodeEpochHeader(item.pubkey, item.account.data);
        if (!decoded) continue;
        if (!decoded.resolved && decoded.endTs > nowSec + 10) {
          if (decoded.collateralMint.equals(preferredMint)) {
            best = decoded;
            break;
          }
          if (!bestAnyActive) bestAnyActive = decoded;
        }
        if (!best) best = decoded;
      }
      if (bestAnyActive && (!best || best.resolved || best.endTs <= nowSec + 10)) {
        best = bestAnyActive;
      }
    }

    return {
      deployed: true,
      epochPda: best?.epochPda.toBase58() ?? null,
      epoch: best,
    };
  } catch {
    return { deployed: false, epochPda: null, epoch: null };
  }
}

export async function sendMintSplitTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  amountUsdc: number;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('mint_split');
  if (!disc || !isSchismEpochActive(params.epoch)) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  const ownerToken = getAssociatedTokenAddressSync(
    params.epoch.collateralMint,
    params.wallet.publicKey
  );
  const rawAmt = Math.max(100_000, Math.round(params.amountUsdc * 1e6));

  try {
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: params.epoch.vaultTokenAccount, isSigner: false, isWritable: true },
        { pubkey: ownerToken, isSigner: false, isWritable: true },
        { pubkey: traderPda, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: concatBytes(disc, u64ToLeBytes(rawAmt)),
    });
    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendMergeSplitTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  amountUsdc: number;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('merge_split');
  if (!disc || !isSchismEpochActive(params.epoch)) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  const ownerToken = getAssociatedTokenAddressSync(
    params.epoch.collateralMint,
    params.wallet.publicKey
  );
  const desiredRaw = BigInt(Math.max(0, Math.floor(params.amountUsdc * 1e6)));
  if (desiredRaw < 10_000n) return { submitted: false, error: 'Merge amount too small' };

  try {
    const traderState = await fetchOnChainTraderState(
      params.connection,
      params.epoch.epochPda,
      params.wallet.publicKey
    );
    const maxOnChainRaw =
      traderState.freeAlphaRaw < traderState.freeOmegaRaw
        ? traderState.freeAlphaRaw
        : traderState.freeOmegaRaw;
    if (!traderState.exists || maxOnChainRaw < 10_000n) {
      return { submitted: false, error: 'No matching free α + ω on-chain to merge' };
    }
    const rawAmt = desiredRaw < maxOnChainRaw ? desiredRaw : maxOnChainRaw;

    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: params.epoch.vaultTokenAccount, isSigner: false, isWritable: true },
        { pubkey: ownerToken, isSigner: false, isWritable: true },
        { pubkey: traderPda, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(disc, u64ToLeBytes(rawAmt)),
    });
    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendOpenCondPerpTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  world: WorldId;
  side: PerpSide;
  marginUsdc: number;
  leverage: number;
  simPriceUsd?: number;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('open_cond_perp');
  const closeDisc = getDisc('close_cond_perp');
  const splitDisc = getDisc('mint_split');
  if (!disc || !isSchismEpochActive(params.epoch)) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  const perpOracle = params.epoch.perpFeed ?? new PublicKey(PYTH_DEVNET_FEEDS.sol);
  const worldByte = worldToU8(params.world);
  const sideByte = params.side === 'LONG' ? 1 : 0xff; // i8 (+1 / -1)
  let rawMargin = Math.max(100_000, Math.round(params.marginUsdc * 1e6));
  const levU16 = Math.max(1, Math.min(50, Math.round(params.leverage)));
  const simOpt = params.epoch.isSimMode ? params.simPriceUsd : undefined;

  try {
    const traderState = await fetchOnChainTraderState(
      params.connection,
      params.epoch.epochPda,
      params.wallet.publicKey
    );
    const tx = new Transaction();
    const posActive = params.world === 'ALPHA' ? traderState.posAlphaActive : traderState.posOmegaActive;
    const posMargin = Number(
      params.world === 'ALPHA' ? traderState.posAlphaMarginRaw : traderState.posOmegaMarginRaw
    );
    const onChainFree = Number(
      params.world === 'ALPHA' ? traderState.freeAlphaRaw : traderState.freeOmegaRaw
    );

    // If trader already has an active on-chain perp in this world (e.g., switching presets),
    // close it atomically in the SAME transaction before opening the new position!
    if (posActive && closeDisc) {
      tx.add(
        new TransactionInstruction({
          programId,
          keys: [
            { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
            { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
            { pubkey: traderPda, isSigner: false, isWritable: true },
            { pubkey: perpOracle, isSigner: false, isWritable: false },
          ],
          data: concatBytes(closeDisc, new Uint8Array([worldByte]), writeOptionU64(simOpt)),
        })
      );
      const safePostCloseBudget = onChainFree + Math.floor(posMargin * 0.85);
      if (safePostCloseBudget >= 1_000_000) {
        rawMargin = Math.min(rawMargin, safePostCloseBudget);
      }
    }

    // Ensure TraderAccount exists and has enough on-chain free balance for `open_cond_perp`
    if (!traderState.exists || (!posActive && onChainFree < rawMargin)) {
      const ownerToken = getAssociatedTokenAddressSync(
        params.epoch.collateralMint,
        params.wallet.publicKey
      );
      let walletTokenRaw = 0;
      try {
        const bal = await params.connection.getTokenAccountBalance(ownerToken, 'confirmed');
        walletTokenRaw = Number(bal.value.amount || '0');
      } catch {
        walletTokenRaw = 0;
      }

      if (!traderState.exists) {
        if (!splitDisc || walletTokenRaw < 1_000_000) {
          return { submitted: false, error: 'Insufficient mUSDC to initialize trader account' };
        }
        const splitRaw = Math.min(walletTokenRaw, Math.max(rawMargin, Math.round(rawMargin / 0.7)));
        tx.add(
          new TransactionInstruction({
            programId,
            keys: [
              { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
              { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
              { pubkey: params.epoch.vaultTokenAccount, isSigner: false, isWritable: true },
              { pubkey: ownerToken, isSigner: false, isWritable: true },
              { pubkey: traderPda, isSigner: false, isWritable: true },
              { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
              { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ],
            data: concatBytes(splitDisc, u64ToLeBytes(splitRaw)),
          })
        );
        rawMargin = Math.min(rawMargin, splitRaw);
      } else if (onChainFree >= 1_000_000) {
        // Clamp cleanly to 70% of available on-chain free collateral so tx never reverts
        // AND keeps a 30% Rift rescue reserve free for `teleport_margin`.
        rawMargin = Math.max(1_000_000, Math.floor(onChainFree * 0.7));
      } else if (splitDisc && walletTokenRaw >= rawMargin) {
        tx.add(
          new TransactionInstruction({
            programId,
            keys: [
              { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
              { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
              { pubkey: params.epoch.vaultTokenAccount, isSigner: false, isWritable: true },
              { pubkey: ownerToken, isSigner: false, isWritable: true },
              { pubkey: traderPda, isSigner: false, isWritable: true },
              { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
              { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ],
            data: concatBytes(splitDisc, u64ToLeBytes(rawMargin)),
          })
        );
      } else {
        return { submitted: false, error: 'Insufficient free collateral on-chain' };
      }
    }

    tx.add(
      new TransactionInstruction({
        programId,
        keys: [
          { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
          { pubkey: traderPda, isSigner: false, isWritable: true },
          { pubkey: perpOracle, isSigner: false, isWritable: false },
        ],
        data: concatBytes(
          disc,
          new Uint8Array([worldByte, sideByte]),
          u64ToLeBytes(rawMargin),
          u16ToLeBytes(levU16),
          writeOptionU64(simOpt)
        ),
      })
    );
    const sig = await params.wallet.signAndSend(tx, params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendCloseCondPerpTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  world: WorldId;
  simPriceUsd?: number;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('close_cond_perp');
  if (!disc) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  const simOpt = params.epoch.isSimMode ? params.simPriceUsd : undefined;

  try {
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: traderPda, isSigner: false, isWritable: true },
        {
          pubkey: params.epoch.perpFeed ?? new PublicKey(PYTH_DEVNET_FEEDS.sol),
          isSigner: false,
          isWritable: false,
        },
      ],
      data: concatBytes(disc, new Uint8Array([worldToU8(params.world)]), writeOptionU64(simOpt)),
    });
    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendTeleportMarginTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
  fromWorld: WorldId;
  amountInUsdc: number;
  minAmountOutUsdc: number;
  autoTopUpTargetPos: boolean;
  simPriceUsd?: number;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('teleport_margin');
  if (!disc || !isSchismEpochActive(params.epoch)) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  let rawIn = Math.max(10_000, Math.round(params.amountInUsdc * 1e6));
  const rawMinOut = Math.max(0, Math.floor(params.minAmountOutUsdc * 1e6));
  const simOpt = params.epoch.isSimMode ? params.simPriceUsd : undefined;

  try {
    // Clamp to actual on-chain free balance in `fromWorld` so `teleport_margin` strictly obeys
    // the anti-double-siphon free-margin rule without failing preflight if UI & on-chain diverge.
    const traderState = await fetchOnChainTraderState(
      params.connection,
      params.epoch.epochPda,
      params.wallet.publicKey
    );
    const onChainFree = Number(
      params.fromWorld === 'ALPHA' ? traderState.freeAlphaRaw : traderState.freeOmegaRaw
    );
    if (!traderState.exists || onChainFree < 10_000) {
      return { submitted: false, error: `No free on-chain ${params.fromWorld} balance to teleport` };
    }
    rawIn = Math.min(rawIn, onChainFree);

    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: traderPda, isSigner: false, isWritable: true },
        {
          pubkey: params.epoch.perpFeed ?? new PublicKey(PYTH_DEVNET_FEEDS.sol),
          isSigner: false,
          isWritable: false,
        },
      ],
      data: concatBytes(
        disc,
        new Uint8Array([worldToU8(params.fromWorld)]),
        u64ToLeBytes(rawIn),
        u64ToLeBytes(rawMinOut),
        new Uint8Array([params.autoTopUpTargetPos ? 1 : 0]),
        writeOptionU64(simOpt)
      ),
    });
    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendClaimPayoutTx(params: {
  connection: Connection;
  wallet: WalletSigner;
  epoch: DiscoveredSchismEpoch;
}): Promise<OnChainTxAttempt> {
  const disc = getDisc('claim_payout');
  if (!disc) return { submitted: false };

  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, params.epoch.epochPda, params.wallet.publicKey);
  const ownerToken = getAssociatedTokenAddressSync(
    params.epoch.collateralMint,
    params.wallet.publicKey
  );

  try {
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: params.epoch.epochPda, isSigner: false, isWritable: true },
        { pubkey: params.epoch.vaultTokenAccount, isSigner: false, isWritable: true },
        { pubkey: ownerToken, isSigner: false, isWritable: true },
        { pubkey: traderPda, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(disc),
    });
    const sig = await params.wallet.signAndSend(new Transaction().add(ix), params.connection);
    return { submitted: true, signature: sig };
  } catch (err) {
    return { submitted: false, error: err instanceof Error ? err.message : String(err) };
  }
}
