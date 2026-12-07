#!/usr/bin/env node
/**
 * SCHISM: RIFT — Live On-Chain PREDICT Spark `pm-AMM` Swap Proof Runner (`GV1FM...`)
 *
 * Executes two real, confirmed swaps on Solana Devnet against PREDICT Spark's official
 * deployed `pm-AMM` program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) using live
 * `mUSDC` (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`):
 *   1. `usdcToYes` — 5.00 mUSDC -> YES outcome tokens (2% USDC-leg fee)
 *   2. `yesToNo`   — direct YES -> NO outcome swap (**0% fee**, matching `teleport_margin`!)
 *
 * Independently verifies both transactions via `getTransaction` (`meta.err === null`),
 * reports exact slots, compute units, actual on-chain token deltas, and Solscan URLs.
 *
 * Security: NEVER prints or logs any secret key material.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const RPC_URL = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const KEYPAIR_PATH = process.env.SOLANA_KEYPAIR_PATH ?? path.join(os.homedir(), '.config', 'solana', 'deployer.json');

const PREDICT_PROGRAM_ADDRESS = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
const PREDICT_DAO_OWNER = '4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph';
const PREDICT_MUSDC_ADDRESS = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';

const DISC_MARKET_ACCOUNT = new Uint8Array([219, 190, 213, 55, 0, 227, 198, 154]);
const DISC_SWAP = new Uint8Array([248, 198, 158, 145, 225, 117, 135, 200]);

const SWAP_DIR = {
  usdcToYes: 0,
  usdcToNo: 1,
  yesToUsdc: 2,
  noToUsdc: 3,
  yesToNo: 4,
  noToYes: 5,
} as const;
type SwapDirection = keyof typeof SWAP_DIR;

const MARKET_OFFSETS = {
  authority: 8,
  marketId: 40,
  collateralMint: 48,
  yesMint: 80,
  noMint: 112,
  vault: 144,
  startTs: 176,
  endTs: 184,
  lZero: 192,
  reserveYes: 208,
  reserveNo: 224,
  lastAccrualTs: 240,
  resolved: 312,
  winningSide: 313,
  name: 315,
  minSize: 429,
};

const CURATED_MARKETS = [
  '8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya', // BTC > $50,500 on Dec 10 20:00 UTC
  '8F2HkUvxz9QVxKTvmFoRAok4hid1g5CEo2GCkTHo5TVj', // BTC > $56,000 on Dec 14 20:00 UTC
  '7AdFzEqPCuGn8BzqEX4aCwLzbsoY11wgte9y7Tjre8vd', // SOL > $67 on Dec 14 20:00 UTC
  'BeXu9LQMbwc7SrVfAJNZzdGsfRD3WeSzs6v4nVD5NhwE', // SOL > $67 on Dec 17 20:00 UTC
  '78whdp4S72fK3JKG4q4JWL4quQBh1TpJq3vyHinNrNPq', // ETH > $1,575 on Dec 14 20:00 UTC
];

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const SQRT_2 = Math.SQRT2;
const FEE_BPS = 200;
const Z_CLAMP = 5.9;

function loadSolanaPackages(): { web3: any; splToken: any } {
  const req = createRequire(path.join(REPO_ROOT, 'app', 'package.json'));
  return {
    web3: req('@solana/web3.js'),
    splToken: req('@solana/spl-token'),
  };
}

function readKeypairSafely(web3: any, kpPath: string): any {
  const expanded = kpPath.startsWith('~/') ? path.join(os.homedir(), kpPath.slice(2)) : path.resolve(kpPath);
  const raw = JSON.parse(fs.readFileSync(expanded, 'utf8'));
  if (!Array.isArray(raw) || raw.length !== 64) {
    throw new Error(`Invalid keypair JSON at ${expanded}`);
  }
  return web3.Keypair.fromSecretKey(Uint8Array.from(raw));
}

function i80f48ToNumber(raw: bigint): number {
  const scale = 1n << 48n;
  return Number(raw / scale) + Number(raw % scale) / 2 ** 48;
}

function phi(z: number): number {
  if (Math.abs(z) > 12) return 0;
  return Math.exp(-0.5 * z * z) * INV_SQRT_2PI;
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax);
  return sign * y;
}

function Phi(z: number): number {
  if (z <= -8.5) return 0;
  if (z >= 8.5) return 1;
  return 0.5 * (1 + erf(z / SQRT_2));
}

function gaussianBase(u: number): number {
  return u * Phi(u) + phi(u);
}

function solveBase(target: number): number {
  const t = Math.max(1e-12, target);
  let lo = -18;
  let hi = Math.max(18, t + 4);
  let u = t > 1 ? t : Math.max(-6, Math.min(6, (t - INV_SQRT_2PI) * 2));
  for (let i = 0; i < 10; i++) {
    const val = gaussianBase(u) - t;
    if (Math.abs(val) < 1e-12) return u;
    if (val < 0) lo = Math.max(lo, u);
    else hi = Math.min(hi, u);
    const deriv = Phi(u);
    if (deriv > 1e-8) {
      const next = u - val / deriv;
      if (next > lo && next < hi) {
        u = next;
        continue;
      }
    }
    u = 0.5 * (lo + hi);
  }
  for (let i = 0; i < 64; i++) {
    const mid = 0.5 * (lo + hi);
    if (gaussianBase(mid) < t) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  return 0.5 * (lo + hi);
}

function solveCoBase(target: number): number {
  return -solveBase(target);
}

interface DecodedMarket {
  pubkey: any;
  authority: any;
  marketId: bigint;
  collateralMint: any;
  yesMint: any;
  noMint: any;
  vault: any;
  startTs: number;
  endTs: number;
  lZeroRaw: bigint;
  reserveYesRaw: bigint;
  reserveNoRaw: bigint;
  lastAccrualTs: number;
  resolved: boolean;
  winningSide: number;
  name: string;
}

function readU128LE(buf: Buffer, offset: number): bigint {
  const lo = buf.readBigUInt64LE(offset);
  const hi = buf.readBigUInt64LE(offset + 8);
  return lo + (hi << 64n);
}

function decodeMarket(web3: any, pubkey: any, data: Uint8Array): DecodedMarket | null {
  const buf = Buffer.from(data);
  if (buf.length < MARKET_OFFSETS.minSize) return null;
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== DISC_MARKET_ACCOUNT[i]) return null;
  }
  const O = MARKET_OFFSETS;
  let nameEnd = 64;
  const nameSlice = buf.subarray(O.name, O.name + 64);
  while (nameEnd > 0 && nameSlice[nameEnd - 1] === 0) nameEnd -= 1;
  return {
    pubkey,
    authority: new web3.PublicKey(buf.subarray(O.authority, O.authority + 32)),
    marketId: buf.readBigUInt64LE(O.marketId),
    collateralMint: new web3.PublicKey(buf.subarray(O.collateralMint, O.collateralMint + 32)),
    yesMint: new web3.PublicKey(buf.subarray(O.yesMint, O.yesMint + 32)),
    noMint: new web3.PublicKey(buf.subarray(O.noMint, O.noMint + 32)),
    vault: new web3.PublicKey(buf.subarray(O.vault, O.vault + 32)),
    startTs: Number(buf.readBigInt64LE(O.startTs)),
    endTs: Number(buf.readBigInt64LE(O.endTs)),
    lZeroRaw: readU128LE(buf, O.lZero),
    reserveYesRaw: readU128LE(buf, O.reserveYes),
    reserveNoRaw: readU128LE(buf, O.reserveNo),
    lastAccrualTs: Number(buf.readBigInt64LE(O.lastAccrualTs)),
    resolved: buf[O.resolved] === 1,
    winningSide: buf[O.winningSide],
    name: nameSlice.subarray(0, nameEnd).toString('utf8').trim(),
  };
}

function computeAccrued(market: DecodedMarket, nowSec = Math.floor(Date.now() / 1000)) {
  const lZero = i80f48ToNumber(market.lZeroRaw);
  const secondsLeft = Math.max(market.endTs - nowSec, 0);
  const lEffRaw = lZero * Math.sqrt(Math.max(market.endTs - nowSec, 1));
  const lLastRaw = lZero * Math.sqrt(Math.max(market.endTs - market.lastAccrualTs, 1));
  const scale = lLastRaw > 0 ? lEffRaw / lLastRaw : 0;
  const xRaw = i80f48ToNumber(market.reserveYesRaw) * scale;
  const yRaw = i80f48ToNumber(market.reserveNoRaw) * scale;
  const pYes = lEffRaw > 0 ? Math.max(0.001, Math.min(0.999, Phi((yRaw - xRaw) / lEffRaw))) : 0.5;
  return { xRaw, yRaw, lEffRaw, pYes, pNo: 1 - pYes, secondsLeft };
}

function quotePredictSwap(
  market: DecodedMarket,
  direction: SwapDirection,
  amountInRaw: number,
  slippageBps = 350,
  nowSec = Math.floor(Date.now() / 1000),
) {
  const s = computeAccrued(market, nowSec);
  const { xRaw: x, yRaw: y, lEffRaw: L } = s;
  if (L <= 0 || s.secondsLeft <= 0 || market.resolved) {
    return { outRaw: 0, feeRaw: 0, minOutputRaw: 0, pYes: s.pYes };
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
  const minOutputRaw = outRaw > 0 ? Math.max(1, Math.floor((outRaw * (10_000 - slippageBps)) / 10_000)) : 0;
  return { outRaw, feeRaw: feeIn + feeOut, minOutputRaw, pYes: s.pYes };
}

function buildSwapTx(
  web3: any,
  splToken: any,
  signer: any,
  market: DecodedMarket,
  direction: SwapDirection,
  amountInRaw: number,
  minOutputRaw: number,
  ensureCreatorAndDaoAtas: boolean,
) {
  const predictProg = new web3.PublicKey(PREDICT_PROGRAM_ADDRESS);
  const daoOwner = new web3.PublicKey(PREDICT_DAO_OWNER);
  const tx = new web3.Transaction();

  const userCollateral = splToken.getAssociatedTokenAddressSync(market.collateralMint, signer);
  const userYes = splToken.getAssociatedTokenAddressSync(market.yesMint, signer);
  const userNo = splToken.getAssociatedTokenAddressSync(market.noMint, signer);
  const daoUsdc = splToken.getAssociatedTokenAddressSync(market.collateralMint, daoOwner, true);
  const isCreator = signer.equals(market.authority);
  const creatorUsdc = isCreator
    ? predictProg
    : splToken.getAssociatedTokenAddressSync(market.collateralMint, market.authority, true);

  tx.add(
    splToken.createAssociatedTokenAccountIdempotentInstruction(signer, userCollateral, signer, market.collateralMint),
    splToken.createAssociatedTokenAccountIdempotentInstruction(signer, userYes, signer, market.yesMint),
    splToken.createAssociatedTokenAccountIdempotentInstruction(signer, userNo, signer, market.noMint),
  );

  if (ensureCreatorAndDaoAtas) {
    tx.add(splToken.createAssociatedTokenAccountIdempotentInstruction(signer, daoUsdc, daoOwner, market.collateralMint));
    if (!isCreator) {
      tx.add(
        splToken.createAssociatedTokenAccountIdempotentInstruction(
          signer,
          creatorUsdc,
          market.authority,
          market.collateralMint,
        ),
      );
    }
  }

  const data = Buffer.alloc(25);
  Buffer.from(DISC_SWAP).copy(data, 0);
  data.writeUInt8(SWAP_DIR[direction], 8);
  data.writeBigUInt64LE(BigInt(Math.max(1, Math.floor(amountInRaw))), 9);
  data.writeBigUInt64LE(BigInt(Math.max(0, Math.floor(minOutputRaw))), 17);

  tx.add(
    new web3.TransactionInstruction({
      programId: predictProg,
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
        { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data,
    }),
  );

  return { tx, userCollateral, userYes, userNo };
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function verifyTx(connection: any, signature: string) {
  for (let i = 0; i < 8; i++) {
    const tx = await connection.getTransaction(signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    });
    if (tx) {
      if (tx.meta?.err !== null) {
        throw new Error(`Swap tx ${signature} failed on-chain: ${JSON.stringify(tx.meta?.err)}`);
      }
      return {
        slot: tx.slot as number,
        computeUnitsConsumed: (tx.meta?.computeUnitsConsumed ?? null) as number | null,
      };
    }
    await sleep(1000);
  }
  throw new Error(`Timed out verifying ${signature} via getTransaction`);
}

async function getTokenBal(connection: any, ata: any): Promise<bigint> {
  try {
    const r = await connection.getTokenAccountBalance(ata, 'confirmed');
    return BigInt(r.value.amount || '0');
  } catch {
    return 0n;
  }
}

async function main(): Promise<void> {
  const { web3, splToken } = loadSolanaPackages();
  const payer = readKeypairSafely(web3, KEYPAIR_PATH);
  const connection = new web3.Connection(RPC_URL, 'confirmed');
  const musdcMint = new web3.PublicKey(PREDICT_MUSDC_ADDRESS);

  const pubkeys = CURATED_MARKETS.map((a) => new web3.PublicKey(a));
  const infos = await connection.getMultipleAccountsInfo(pubkeys, 'confirmed');
  const nowSec = Math.floor(Date.now() / 1000);

  let selected: DecodedMarket | null = null;
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i];
    if (!info?.data) continue;
    const decoded = decodeMarket(web3, pubkeys[i], info.data);
    if (!decoded) continue;
    if (decoded.resolved || decoded.endTs <= nowSec + 3600) continue;
    if (!decoded.collateralMint.equals(musdcMint)) continue;
    const acc = computeAccrued(decoded, nowSec);
    if (acc.lEffRaw > 50_000_000) {
      selected = decoded;
      break;
    }
  }
  if (!selected) {
    throw new Error('No active liquid curated PREDICT mUSDC Devnet market found.');
  }

  const userCollateralAta = splToken.getAssociatedTokenAddressSync(musdcMint, payer.publicKey);
  const userYesAta = splToken.getAssociatedTokenAddressSync(selected.yesMint, payer.publicKey);
  const userNoAta = splToken.getAssociatedTokenAddressSync(selected.noMint, payer.publicKey);

  const musdcBefore = await getTokenBal(connection, userCollateralAta);
  if (musdcBefore < 5_000_000n) {
    throw new Error(`Insufficient mUSDC for PREDICT swap (${Number(musdcBefore) / 1e6} mUSDC < 5 mUSDC).`);
  }

  // Swap 1: 5.00 mUSDC -> YES (`usdcToYes`)
  const yesBefore1 = await getTokenBal(connection, userYesAta);
  const amount1Raw = 5_000_000;
  const quote1 = quotePredictSwap(selected, 'usdcToYes', amount1Raw, 400);
  if (quote1.outRaw <= 0) {
    throw new Error('usdcToYes quote returned zero output');
  }

  const built1 = buildSwapTx(web3, splToken, payer.publicKey, selected, 'usdcToYes', amount1Raw, quote1.minOutputRaw, true);
  const sig1 = await web3.sendAndConfirmTransaction(connection, built1.tx, [payer], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  });
  const ver1 = await verifyTx(connection, sig1);
  const yesAfter1 = await getTokenBal(connection, userYesAta);
  const yesDelta1 = yesAfter1 - yesBefore1;

  // Refresh market state before Swap 2 (`yesToNo` 0% fee direct outcome swap!)
  const freshInfo = await connection.getAccountInfo(selected.pubkey, 'confirmed');
  const freshMarket = freshInfo?.data ? decodeMarket(web3, selected.pubkey, freshInfo.data) ?? selected : selected;

  const swap2InRaw = Number(yesDelta1 > 0n ? yesDelta1 : yesAfter1);
  if (swap2InRaw <= 0) {
    throw new Error('No YES tokens received from Swap 1 to execute Swap 2 (yesToNo).');
  }
  const noBefore2 = await getTokenBal(connection, userNoAta);
  const quote2 = quotePredictSwap(freshMarket, 'yesToNo', swap2InRaw, 400);
  if (quote2.outRaw <= 0) {
    throw new Error('yesToNo quote returned zero output');
  }

  const built2 = buildSwapTx(web3, splToken, payer.publicKey, freshMarket, 'yesToNo', swap2InRaw, quote2.minOutputRaw, false);
  const sig2 = await web3.sendAndConfirmTransaction(connection, built2.tx, [payer], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  });
  const ver2 = await verifyTx(connection, sig2);
  const noAfter2 = await getTokenBal(connection, userNoAta);
  const noDelta2 = noAfter2 - noBefore2;

  const report = {
    ok: true,
    cluster: 'devnet',
    rpcUrl: RPC_URL,
    programId: PREDICT_PROGRAM_ADDRESS,
    programSolscanUrl: `https://solscan.io/account/${PREDICT_PROGRAM_ADDRESS}?cluster=devnet`,
    signer: payer.publicKey.toBase58(),
    market: {
      pubkey: selected.pubkey.toBase58(),
      solscanUrl: `https://solscan.io/account/${selected.pubkey.toBase58()}?cluster=devnet`,
      name: selected.name,
      marketId: selected.marketId.toString(),
      collateralMint: selected.collateralMint.toBase58(),
      yesMint: selected.yesMint.toBase58(),
      noMint: selected.noMint.toBase58(),
      endTs: selected.endTs,
      endIso: new Date(selected.endTs * 1000).toISOString(),
    },
    swaps: [
      {
        step: 'predict_1_usdc_to_yes',
        direction: 'usdcToYes',
        feeLabel: '2% USDC entry leg',
        amountInUi: amount1Raw / 1e6,
        quotedOutUi: quote1.outRaw / 1e6,
        actualOutUi: Number(yesDelta1) / 1e6,
        signature: sig1,
        slot: ver1.slot,
        computeUnitsConsumed: ver1.computeUnitsConsumed,
        solscanUrl: `https://solscan.io/tx/${sig1}?cluster=devnet`,
      },
      {
        step: 'predict_2_yes_to_no',
        direction: 'yesToNo',
        feeLabel: '0% direct outcome swap',
        amountInUi: swap2InRaw / 1e6,
        quotedOutUi: quote2.outRaw / 1e6,
        actualOutUi: Number(noDelta2) / 1e6,
        signature: sig2,
        slot: ver2.slot,
        computeUnitsConsumed: ver2.computeUnitsConsumed,
        solscanUrl: `https://solscan.io/tx/${sig2}?cluster=devnet`,
      },
    ],
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err: unknown) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
  process.exitCode = 1;
});
