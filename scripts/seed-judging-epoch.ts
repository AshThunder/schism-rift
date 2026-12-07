#!/usr/bin/env node
/**
 * SCHISM: RIFT — Live mUSDC Judging Epoch (#1, 14-day window) Seeder & Burner E2E Verifier
 *
 * 1. Verifies deployer mUSDC balance (drips from PREDICT faucet if < 800 mUSDC).
 * 2. Initializes active live judging `epoch_id = 1` (or next unused in 1..3) on
 *    `8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb` using official PREDICT Devnet `mUSDC`
 *    (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`), `duration_secs = 14 * 86400`,
 *    `is_sim_mode = false`, `event_kind = 0` (`BTC > K`), live Pyth `SOL/USD` perp feed,
 *    `initial_house_vault = 400 mUSDC`, `initial_pool_reserve = 300 mUSDC`, `max_net_oi = $500k`.
 * 3. Spins up a brand-new ephemeral browser-style burner wallet (tries official PREDICT faucet,
 *    tops up 0.02 SOL / 25 mUSDC from deployer if needed) and runs:
 *      - `mint_split` (20 mUSDC -> 20 αUSDC + 20 ωUSDC)
 *      - `open_cond_perp` ALPHA 25× LONG SOL/USD (live zero-CPI Pyth)
 *      - `open_cond_perp` OMEGA 25× SHORT SOL/USD (live zero-CPI Pyth)
 *      - `teleport_margin` 5 free ωUSDC -> αUSDC + atomic ALPHA top-up
 * 4. Independently verifies every signature via Devnet `getTransaction` (`meta.err === null`).
 *
 * Security: NEVER prints or logs any secret key material.
 */

import crypto from 'node:crypto';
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
const SCHISM_PROGRAM_ID = '8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb';
const PREDICT_MUSDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
const PREDICT_FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';
const PYTH_SOL_USD = '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE';
const PYTH_BTC_USD = '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo';
const PYTH_ETH_USD = '42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC';

const USDC_UNIT = 1_000_000n;
const WORLD_ALPHA = 1;
const WORLD_OMEGA = 2;
const SIDE_LONG = 1;
const SIDE_SHORT = -1;
const FOURTEEN_DAYS_SECS = 14n * 86_400n;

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
    throw new Error(`Invalid keypair file at ${expanded}`);
  }
  return web3.Keypair.fromSecretKey(Uint8Array.from(raw));
}

function ixDiscriminator(snakeName: string): Buffer {
  return crypto.createHash('sha256').update(`global:${snakeName}`).digest().subarray(0, 8);
}

const encBool = (v: boolean) => Buffer.from([v ? 1 : 0]);
const encU8 = (v: number) => {
  const b = Buffer.alloc(1);
  b.writeUInt8(v, 0);
  return b;
};
const encI8 = (v: number) => {
  const b = Buffer.alloc(1);
  b.writeInt8(v, 0);
  return b;
};
const encU16 = (v: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
};
const encU64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v, 0);
  return b;
};
const encI64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(v, 0);
  return b;
};
const encU128 = (v: bigint) => {
  const b = Buffer.alloc(16);
  let x = v;
  for (let i = 0; i < 16; i++) {
    b[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return b;
};
const encOptU64 = (v: bigint | null) => (v === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), encU64(v)]));

function decodePythPriceE6(buf: Buffer): { priceE6: bigint; priceUsd: number; publishTime: number; ageSec: number } {
  const verTag = buf.readUInt8(40);
  const msgOffset = verTag === 0 ? 42 : 41;
  const priceRaw = buf.readBigInt64LE(msgOffset + 32);
  const exponent = buf.readInt32LE(msgOffset + 48);
  const publishTime = Number(buf.readBigInt64LE(msgOffset + 52));
  const shift = exponent + 6;
  const priceE6 = shift >= 0 ? priceRaw * 10n ** BigInt(shift) : priceRaw / 10n ** BigInt(-shift);
  return {
    priceE6,
    priceUsd: Number(priceRaw) * 10 ** exponent,
    publishTime,
    ageSec: Math.floor(Date.now() / 1000) - publishTime,
  };
}

function solscanTx(sig: string): string {
  return `https://solscan.io/tx/${sig}?cluster=devnet`;
}
function solscanAccount(pubkey: string): string {
  return `https://solscan.io/account/${pubkey}?cluster=devnet`;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function requestPredictFaucet(walletPubkey: string): Promise<{ status: number; body: any }> {
  try {
    const res = await fetch(PREDICT_FAUCET_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ wallet: walletPubkey }),
    });
    const text = await res.text();
    try {
      return { status: res.status, body: JSON.parse(text) };
    } catch {
      return { status: res.status, body: text };
    }
  } catch (err) {
    return { status: 0, body: { error: err instanceof Error ? err.message : String(err) } };
  }
}

async function getTokenBalanceRaw(connection: any, ata: any): Promise<bigint> {
  try {
    const res = await connection.getTokenAccountBalance(ata, 'confirmed');
    return BigInt(res.value.amount || '0');
  } catch {
    return 0n;
  }
}

async function verifyTxOnChain(connection: any, signature: string): Promise<{ slot: number; computeUnitsConsumed: number | null }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const tx = await connection.getTransaction(signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    });
    if (tx) {
      if (tx.meta?.err !== null) {
        throw new Error(`Transaction ${signature} failed on-chain: ${JSON.stringify(tx.meta?.err)}`);
      }
      return {
        slot: tx.slot,
        computeUnitsConsumed: tx.meta?.computeUnitsConsumed ?? null,
      };
    }
    await sleep(1000);
  }
  throw new Error(`Timed out fetching confirmed transaction ${signature} via getTransaction`);
}

async function sendAndVerify(
  web3: any,
  connection: any,
  signer: any,
  ixs: any[],
  step: string,
  instruction: string,
  detail: string,
): Promise<{
  step: string;
  instruction: string;
  signature: string;
  slot: number;
  computeUnitsConsumed: number | null;
  solscanUrl: string;
  detail: string;
}> {
  const tx = new web3.Transaction().add(...ixs);
  const sig = await web3.sendAndConfirmTransaction(connection, tx, [signer], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  });
  const verified = await verifyTxOnChain(connection, sig);
  return {
    step,
    instruction,
    signature: sig,
    slot: verified.slot,
    computeUnitsConsumed: verified.computeUnitsConsumed,
    solscanUrl: solscanTx(sig),
    detail,
  };
}

async function main(): Promise<void> {
  const { web3, splToken } = loadSolanaPackages();
  const deployer = readKeypairSafely(web3, KEYPAIR_PATH);
  const connection = new web3.Connection(RPC_URL, 'confirmed');
  const programId = new web3.PublicKey(SCHISM_PROGRAM_ID);
  const musdcMint = new web3.PublicKey(PREDICT_MUSDC_MINT);
  const btcFeedPk = new web3.PublicKey(PYTH_BTC_USD);
  const ethFeedPk = new web3.PublicKey(PYTH_ETH_USD);
  const solFeedPk = new web3.PublicKey(PYTH_SOL_USD);

  // 1. Ensure deployer has >= 800 mUSDC
  const deployerAta = splToken.getAssociatedTokenAddressSync(musdcMint, deployer.publicKey);
  let deployerMusdc = await getTokenBalanceRaw(connection, deployerAta);
  let deployerFaucet: unknown = null;
  if (deployerMusdc < 800n * USDC_UNIT) {
    deployerFaucet = await requestPredictFaucet(deployer.publicKey.toBase58());
    await sleep(2500);
    deployerMusdc = await getTokenBalanceRaw(connection, deployerAta);
  }
  if (deployerMusdc < 700n * USDC_UNIT) {
    throw new Error(`Deployer mUSDC balance too low (${Number(deployerMusdc) / 1e6} mUSDC); need >= 700 mUSDC.`);
  }

  // 2. Pick epoch_id = 1 (or next unused in 1..3)
  let chosenEpochId: bigint | null = null;
  let epochPda: any = null;
  for (const id of [1n, 2n, 3n]) {
    const [pda] = web3.PublicKey.findProgramAddressSync(
      [Buffer.from('epoch'), deployer.publicKey.toBuffer(), encU64(id)],
      programId,
    );
    const info = await connection.getAccountInfo(pda, 'confirmed');
    if (!info) {
      chosenEpochId = id;
      epochPda = pda;
      break;
    }
  }
  if (chosenEpochId === null || !epochPda) {
    throw new Error('All fast-path epoch IDs 1..3 are already initialized.');
  }

  const [vaultPda] = web3.PublicKey.findProgramAddressSync([Buffer.from('vault'), epochPda.toBuffer()], programId);

  // 3. Read live Devnet Pyth BTC/USD & SOL/USD
  const [btcAcct, solAcct] = await Promise.all([
    connection.getAccountInfo(btcFeedPk, 'confirmed'),
    connection.getAccountInfo(solFeedPk, 'confirmed'),
  ]);
  if (!btcAcct || !solAcct) {
    throw new Error('Failed to fetch Devnet Pyth PriceUpdateV2 accounts');
  }
  const btcFeed = decodePythPriceE6(Buffer.from(btcAcct.data));
  const solFeed = decodePythPriceE6(Buffer.from(solAcct.data));
  const strikePriceE6 = (btcFeed.priceE6 / (10n * USDC_UNIT)) * (10n * USDC_UNIT);

  // 4. Initialize Judging Epoch #1 (14-day live mUSDC epoch)
  const initialHouseVault = 400_000_000n; // 400 mUSDC
  const initialPoolReserve = 300_000_000n; // 300 mUSDC
  const maxNetOi = 500_000_000_000n; // $500,000 cap

  const initData = Buffer.concat([
    ixDiscriminator('init_epoch'),
    encU64(chosenEpochId),
    encU8(0), // EVENT_BTC_GT_STRIKE
    Buffer.from(btcFeedPk.toBuffer()),
    Buffer.from(ethFeedPk.toBuffer()),
    Buffer.from(solFeedPk.toBuffer()),
    encI64(strikePriceE6),
    encU64(btcFeed.priceE6),
    encU64(solFeed.priceE6),
    encI64(FOURTEEN_DAYS_SECS),
    encBool(false), // is_sim_mode = false (LIVE Pyth oracle!)
    encU64(initialHouseVault),
    encU64(initialPoolReserve),
    encU64(5n), // tau_min
    encU16(0), // base_fee_bps = 0%
    encU16(150), // late_fee_max_bps = 1.50%
    encU128(maxNetOi),
    encU64(2_500n), // skew_k_bps
    encU16(10), // imbalance_fee_bps
  ]);

  const initIx = new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
      { pubkey: musdcMint, isSigner: false, isWritable: false },
      { pubkey: deployerAta, isSigner: false, isWritable: true },
      { pubkey: epochPda, isSigner: false, isWritable: true },
      { pubkey: vaultPda, isSigner: false, isWritable: true },
      { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: web3.SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: initData,
  });

  const initTx = await sendAndVerify(
    web3,
    connection,
    deployer,
    [initIx],
    'init_judging_epoch',
    'init_epoch',
    `Initialized 14-day live mUSDC Judging Epoch #${chosenEpochId} (BTC > $${(Number(strikePriceE6) / 1e6).toFixed(2)}, 400 mUSDC vault + 300 mUSDC Rift)`,
  );

  // Decode endTs directly from newly created EpochState on-chain
  const epochInfo = await connection.getAccountInfo(epochPda, 'confirmed');
  const endTs = Number(Buffer.from(epochInfo.data).readBigInt64LE(241));
  const startTs = Number(Buffer.from(epochInfo.data).readBigInt64LE(233));

  // 5. Fresh ephemeral browser-style burner wallet E2E verification on Epoch #1
  const burner = web3.Keypair.generate();
  const burnerAta = splToken.getAssociatedTokenAddressSync(musdcMint, burner.publicKey);
  const [burnerTraderPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from('trader'), epochPda.toBuffer(), burner.publicKey.toBuffer()],
    programId,
  );

  // Try official PREDICT faucet first (exact same flow as browser burner!)
  const burnerFaucet = await requestPredictFaucet(burner.publicKey.toBase58());
  await sleep(3000);

  let burnerSol = await connection.getBalance(burner.publicKey, 'confirmed');
  let burnerMusdc = await getTokenBalanceRaw(connection, burnerAta);
  let burnerFundingSource = 'predict_faucet';

  const fundIxs: any[] = [];
  if (burnerSol < 0.015 * web3.LAMPORTS_PER_SOL) {
    fundIxs.push(
      web3.SystemProgram.transfer({
        fromPubkey: deployer.publicKey,
        toPubkey: burner.publicKey,
        lamports: Math.round(0.02 * web3.LAMPORTS_PER_SOL),
      }),
    );
    burnerFundingSource = burnerMusdc >= 25n * USDC_UNIT ? 'faucet_musdc_plus_deployer_sol' : 'deployer_topup';
  }
  if (burnerMusdc < 25n * USDC_UNIT) {
    fundIxs.push(
      splToken.createAssociatedTokenAccountIdempotentInstruction(
        deployer.publicKey,
        burnerAta,
        burner.publicKey,
        musdcMint,
      ),
      splToken.createTransferInstruction(
        deployerAta,
        burnerAta,
        deployer.publicKey,
        25n * USDC_UNIT,
      ),
    );
    burnerFundingSource = 'deployer_topup';
  }

  let fundTxSig: string | null = null;
  if (fundIxs.length > 0) {
    const ftx = new web3.Transaction().add(...fundIxs);
    fundTxSig = await web3.sendAndConfirmTransaction(connection, ftx, [deployer], {
      commitment: 'confirmed',
      preflightCommitment: 'confirmed',
    });
    burnerSol = await connection.getBalance(burner.publicKey, 'confirmed');
    burnerMusdc = await getTokenBalanceRaw(connection, burnerAta);
  }

  const burnerTxs = [];

  // 5a. mint_split (20 mUSDC -> 20 αUSDC + 20 ωUSDC)
  const mintSplitIx = new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: burner.publicKey, isSigner: true, isWritable: true },
      { pubkey: epochPda, isSigner: false, isWritable: true },
      { pubkey: vaultPda, isSigner: false, isWritable: true },
      { pubkey: burnerAta, isSigner: false, isWritable: true },
      { pubkey: burnerTraderPda, isSigner: false, isWritable: true },
      { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([ixDiscriminator('mint_split'), encU64(20n * USDC_UNIT)]),
  });
  burnerTxs.push(
    await sendAndVerify(
      web3,
      connection,
      burner,
      [mintSplitIx],
      'burner_1_mint_split',
      'mint_split',
      'Fresh burner split 20.00 mUSDC -> 20.00 αUSDC + 20.00 ωUSDC on Judging Epoch #1',
    ),
  );

  // 5b. open_cond_perp ALPHA 25× LONG SOL/USD
  const openAlphaIx = new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: burner.publicKey, isSigner: true, isWritable: true },
      { pubkey: epochPda, isSigner: false, isWritable: true },
      { pubkey: burnerTraderPda, isSigner: false, isWritable: true },
      { pubkey: solFeedPk, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('open_cond_perp'),
      encU8(WORLD_ALPHA),
      encI8(SIDE_LONG),
      encU64(10n * USDC_UNIT),
      encU16(25),
      encOptU64(null),
    ]),
  });
  burnerTxs.push(
    await sendAndVerify(
      web3,
      connection,
      burner,
      [openAlphaIx],
      'burner_2_open_alpha',
      'open_cond_perp',
      'Fresh burner opened ALPHA 25× LONG SOL/USD ($10.00 αUSDC @ live zero-CPI Pyth)',
    ),
  );

  // 5c. open_cond_perp OMEGA 25× SHORT SOL/USD
  const openOmegaIx = new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: burner.publicKey, isSigner: true, isWritable: true },
      { pubkey: epochPda, isSigner: false, isWritable: true },
      { pubkey: burnerTraderPda, isSigner: false, isWritable: true },
      { pubkey: solFeedPk, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('open_cond_perp'),
      encU8(WORLD_OMEGA),
      encI8(SIDE_SHORT),
      encU64(10n * USDC_UNIT),
      encU16(25),
      encOptU64(null),
    ]),
  });
  burnerTxs.push(
    await sendAndVerify(
      web3,
      connection,
      burner,
      [openOmegaIx],
      'burner_3_open_omega',
      'open_cond_perp',
      'Fresh burner opened OMEGA 25× SHORT SOL/USD ($10.00 ωUSDC @ live zero-CPI Pyth)',
    ),
  );

  // 5d. teleport_margin 5.00 free ωUSDC -> αUSDC + atomic ALPHA margin top-up
  const teleportIx = new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: burner.publicKey, isSigner: true, isWritable: true },
      { pubkey: epochPda, isSigner: false, isWritable: true },
      { pubkey: burnerTraderPda, isSigner: false, isWritable: true },
      { pubkey: solFeedPk, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('teleport_margin'),
      encU8(WORLD_OMEGA),
      encU64(5n * USDC_UNIT),
      encU64(1n),
      encBool(true),
      encOptU64(null),
    ]),
  });
  burnerTxs.push(
    await sendAndVerify(
      web3,
      connection,
      burner,
      [teleportIx],
      'burner_4_teleport_margin',
      'teleport_margin',
      'Fresh burner teleported 5.00 free ωUSDC -> αUSDC via dynamic pm-AMM (atomic ALPHA margin rescue)',
    ),
  );

  const finalDeployerMusdc = await getTokenBalanceRaw(connection, deployerAta);

  const result = {
    ok: true,
    cluster: 'devnet',
    rpcUrl: RPC_URL,
    programId: SCHISM_PROGRAM_ID,
    collateralMint: PREDICT_MUSDC_MINT,
    deployer: deployer.publicKey.toBase58(),
    deployerMusdcRemaining: Number(finalDeployerMusdc) / 1e6,
    ...(deployerFaucet ? { deployerFaucet } : {}),
    judgingEpoch: {
      epochId: chosenEpochId.toString(),
      epochPda: epochPda.toBase58(),
      epochSolscanUrl: solscanAccount(epochPda.toBase58()),
      vaultPda: vaultPda.toBase58(),
      vaultSolscanUrl: solscanAccount(vaultPda.toBase58()),
      collateralMint: PREDICT_MUSDC_MINT,
      collateralSymbol: 'mUSDC',
      eventKind: 0,
      perpFeed: PYTH_SOL_USD,
      eventFeedA: PYTH_BTC_USD,
      strikePriceE6: strikePriceE6.toString(),
      strikeUsd: Number(strikePriceE6) / 1e6,
      startTs,
      endTs,
      startIso: new Date(startTs * 1000).toISOString(),
      endIso: new Date(endTs * 1000).toISOString(),
      durationSec: FOURTEEN_DAYS_SECS.toString(),
      isSimMode: false,
      initialHouseVaultRaw: initialHouseVault.toString(),
      initialPoolReserveRaw: initialPoolReserve.toString(),
      maxNetOiRaw: maxNetOi.toString(),
      initTx,
    },
    burnerVerification: {
      burnerPubkey: burner.publicKey.toBase58(),
      burnerTraderPda: burnerTraderPda.toBase58(),
      fundingSource: burnerFundingSource,
      burnerFaucetResponse: burnerFaucet,
      fundTxSig,
      burnerSolBeforeTrades: burnerSol / web3.LAMPORTS_PER_SOL,
      burnerMusdcBeforeTrades: Number(burnerMusdc) / 1e6,
      transactions: burnerTxs,
    },
  };

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err: unknown) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
  process.exitCode = 1;
});
