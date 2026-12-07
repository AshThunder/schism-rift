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
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { SCHISM_DEPLOYMENT } from '../../idl/schism';
import { PYTH_DEVNET_FEEDS, type PerpSide, type WorldId } from '../../types/protocol';
import type { WalletSigner } from './walletManager';

export interface OnChainTxAttempt {
  submitted: boolean;
  signature?: string;
  error?: string;
}

export interface DiscoveredSchismEpoch {
  epochPda: PublicKey;
  vaultTokenAccount: PublicKey;
  collateralMint: PublicKey;
  perpFeed: PublicKey;
  epochId: bigint;
  endTs: number;
  isSimMode: boolean;
  resolved: boolean;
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

function writeOptionU64(priceUsd?: number): Uint8Array {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) {
    return new Uint8Array([0]);
  }
  const out = new Uint8Array(9);
  out[0] = 1;
  out.set(u64ToLeBytes(Math.round(priceUsd * 1e6)), 1);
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

function readU64LE(buf: Uint8Array, offset: number): bigint {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (typeof dv.getBigUint64 === 'function') return dv.getBigUint64(offset, true);
  return BigInt(dv.getUint32(offset, true)) + (BigInt(dv.getUint32(offset + 4, true)) << 32n);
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

function decodeEpochHeader(pubkey: PublicKey, data: Uint8Array): DiscoveredSchismEpoch | null {
  if (data.length < 270) return null;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== SCHISM_DEPLOYMENT.epochAccountDisc[i]) return null;
  }
  return {
    epochPda: pubkey,
    epochId: readU64LE(data, 40),
    collateralMint: new PublicKey(data.subarray(48, 80)),
    vaultTokenAccount: new PublicKey(data.subarray(80, 112)),
    perpFeed: new PublicKey(data.subarray(177, 209)),
    endTs: readI64LE(data, 241),
    isSimMode: data[249] === 1,
    resolved: data[266] === 1,
  };
}

function worldToU8(world: WorldId): number {
  return world === 'ALPHA' ? 1 : 2;
}

export interface OnChainTraderState {
  exists: boolean;
  freeAlphaRaw: bigint;
  freeOmegaRaw: bigint;
  posAlphaActive: boolean;
  posAlphaMarginRaw: bigint;
  posOmegaActive: boolean;
  posOmegaMarginRaw: bigint;
}

/**
 * Decode per-user `TraderAccount` PDA (`232` bytes:
 *   [72..80] free_alpha u64, [80..88] free_omega u64,
 *   [90] pos_alpha.active bool, [92..100] pos_alpha.margin u64,
 *   [161] pos_omega.active bool, [163..171] pos_omega.margin u64).
 */
export async function fetchOnChainTraderState(
  connection: Connection,
  epochPda: PublicKey,
  owner: PublicKey
): Promise<OnChainTraderState> {
  const programId = getSchismProgramId();
  const traderPda = deriveTraderPda(programId, epochPda, owner);
  try {
    const info = await connection.getAccountInfo(traderPda, 'confirmed');
    if (!info || info.data.length < 171 || !info.owner.equals(programId)) {
      return {
        exists: false,
        freeAlphaRaw: 0n,
        freeOmegaRaw: 0n,
        posAlphaActive: false,
        posAlphaMarginRaw: 0n,
        posOmegaActive: false,
        posOmegaMarginRaw: 0n,
      };
    }
    return {
      exists: true,
      freeAlphaRaw: readU64LE(info.data, 72),
      freeOmegaRaw: readU64LE(info.data, 80),
      posAlphaActive: info.data[90] === 1,
      posAlphaMarginRaw: readU64LE(info.data, 92),
      posOmegaActive: info.data[161] === 1,
      posOmegaMarginRaw: readU64LE(info.data, 163),
    };
  } catch {
    return {
      exists: false,
      freeAlphaRaw: 0n,
      freeOmegaRaw: 0n,
      posAlphaActive: false,
      posAlphaMarginRaw: 0n,
      posOmegaActive: false,
      posOmegaMarginRaw: 0n,
    };
  }
}

export function isSchismEpochActive(
  epoch: DiscoveredSchismEpoch | null | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): epoch is DiscoveredSchismEpoch {
  return Boolean(epoch && !epoch.resolved && epoch.endTs > nowSec + 10);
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
        dataSlice: { offset: 0, length: 270 },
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
        // Clamp cleanly to available on-chain free collateral so tx never reverts
        rawMargin = onChainFree;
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
