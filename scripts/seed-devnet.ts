#!/usr/bin/env node
/**
 * SCHISM: RIFT — Devnet Epoch Seeder & On-Chain Lifecycle Smoke Test
 *
 * Executes a real, verifiable Solana Devnet transaction sequence against the
 * deployed `schism` Anchor 0.32.1 program (`8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb`):
 *   1. Mint/prepare 6-decimal SPL test collateral (or reuse `--mint` / `--use-musdc`)
 *   2. `init_epoch`         — seed ALPHA & OMEGA house vaults + dynamic Gaussian pm-AMM Rift
 *   3. `mint_split`         — split collateral: 1 USDC -> 1 αUSDC + 1 ωUSDC
 *   4. `open_cond_perp`     — BETA RIDER leg 1: ALPHA 25× LONG SOL/USD (live Pyth PriceUpdateV2!)
 *   5. `open_cond_perp`     — BETA RIDER leg 2: OMEGA 25× SHORT SOL/USD (live Pyth PriceUpdateV2!)
 *   6. `teleport_margin`    — cross-timeline Gaussian pm-AMM swap + atomic ALPHA margin rescue
 *   7. (optional) `--with-collapse` — on a `--sim` epoch, run `collapse_epoch` + `claim_payout`
 *
 * Security:
 *   - Reads keypair strictly from `SOLANA_KEYPAIR_PATH` (default `~/.config/solana/deployer.json`).
 *   - NEVER logs, prints, or transmits private key material.
 *
 * Usage:
 *   node scripts/seed-devnet.ts --dry-run
 *   node scripts/seed-devnet.ts --write-manifest
 *   node scripts/seed-devnet.ts --sim --duration 60 --with-collapse
 *   node scripts/seed-devnet.ts --use-musdc --faucet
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

// Live verified Devnet constants
const DEFAULT_RPC_URL = 'https://api.devnet.solana.com';
const DEFAULT_KEYPAIR_PATH = path.join(os.homedir(), '.config', 'solana', 'deployer.json');
const DEFAULT_SCHISM_PROGRAM_ID = '8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb';
const PREDICT_PM_AMM_PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
const PREDICT_MUSDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
const PREDICT_FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';
const PYTH_SOL_USD = '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE';
const PYTH_BTC_USD = '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo';
const PYTH_ETH_USD = '42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC';

const USDC_DECIMALS = 6;
const USDC_UNIT = 1_000_000n;
const WORLD_ALPHA = 1;
const WORLD_OMEGA = 2;
const SIDE_LONG = 1;
const SIDE_SHORT = -1;

interface CliFlags {
  help: boolean;
  dryRun: boolean;
  useMusdc: boolean;
  requestFaucet: boolean;
  simMode: boolean;
  withCollapse: boolean;
  writeManifest: boolean;
  epochId: bigint;
  durationSec: bigint;
  programId: string;
  collateralMint: string | null;
  rpcUrl: string;
  keypairPath: string;
}

interface TxRecord {
  step: string;
  instruction: string;
  signature: string;
  slot: number | null;
  solscanUrl: string;
  detail: string;
}

function parseArgs(argv: string[]): CliFlags {
  const args = argv.slice(2);
  const has = (flag: string): boolean => args.includes(flag);
  const getVal = (flag: string): string | null => {
    const idx = args.indexOf(flag);
    if (idx === -1 || idx + 1 >= args.length) return null;
    return args[idx + 1];
  };

  const epochArg = getVal('--epoch-id') ?? process.env.EPOCH_ID;
  const epochId = epochArg ? BigInt(epochArg) : BigInt(Math.floor(Date.now() / 1000));
  const simMode = has('--sim') || process.env.SIM_MODE === '1';
  const defaultDur = simMode ? '60' : '300';
  const durationSec = BigInt(getVal('--duration') ?? process.env.EPOCH_DURATION_SEC ?? defaultDur);

  return {
    help: has('--help') || has('-h'),
    dryRun: has('--dry-run') || process.env.DRY_RUN === '1',
    useMusdc: has('--use-musdc') || process.env.USE_MUSDC === '1',
    requestFaucet: has('--faucet') || process.env.REQUEST_FAUCET === '1',
    simMode,
    withCollapse: has('--with-collapse'),
    writeManifest: has('--write-manifest'),
    epochId,
    durationSec,
    programId: (getVal('--program-id') ?? process.env.SCHISM_PROGRAM_ID ?? DEFAULT_SCHISM_PROGRAM_ID).trim(),
    collateralMint: (getVal('--mint') ?? process.env.COLLATERAL_MINT ?? '').trim() || null,
    rpcUrl: (getVal('--rpc') ?? process.env.SOLANA_RPC_URL ?? DEFAULT_RPC_URL).trim(),
    keypairPath: (getVal('--keypair') ?? process.env.SOLANA_KEYPAIR_PATH ?? DEFAULT_KEYPAIR_PATH).trim(),
  };
}

function printUsage(): void {
  console.log(`SCHISM: RIFT — Devnet Seeder & Smoke Test

Usage:
  node scripts/seed-devnet.ts [options]

Options:
  --program-id <PUBKEY>   SCHISM program ID (default: ${DEFAULT_SCHISM_PROGRAM_ID})
  --rpc <URL>             Solana RPC URL (default: ${DEFAULT_RPC_URL})
  --keypair <PATH>        Deployer keypair JSON (default: ~/.config/solana/deployer.json)
  --mint <PUBKEY>         Reuse an existing 6-decimal SPL collateral mint
  --use-musdc             Use PREDICT Devnet mUSDC (${PREDICT_MUSDC_MINT})
  --faucet                Request PREDICT mUSDC faucet drip for authority wallet
  --epoch-id <U64>        Custom epoch_id (default: unix timestamp seconds)
  --duration <SEC>        Epoch duration in seconds (default: 300 live, 60 sim)
  --sim                   Initialize epoch with is_sim_mode = true
  --with-collapse         Also execute collapse_epoch + claim_payout (requires --sim)
  --write-manifest        Save verified tx proof JSON to scripts/devnet-deployment.json
  --dry-run               Validate keypair, RPC, Pyth feeds, and PDAs without sending txs
  -h, --help              Show this help text
`);
}

function loadSolanaPackages(): { web3: any; splToken: any } {
  const roots = [
    path.join(REPO_ROOT, 'app', 'package.json'),
    path.join(REPO_ROOT, 'package.json'),
  ];
  for (const pkgPath of roots) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      const web3 = req('@solana/web3.js');
      const splToken = req('@solana/spl-token');
      return { web3, splToken };
    } catch {
      // try next root
    }
  }
  throw new Error('Could not resolve @solana/web3.js and @solana/spl-token. Run `pnpm --dir app install` first.');
}

function readKeypairSafely(web3: any, keypairPath: string): any {
  const expanded = keypairPath.startsWith('~/')
    ? path.join(os.homedir(), keypairPath.slice(2))
    : path.resolve(keypairPath);
  if (!fs.existsSync(expanded)) {
    throw new Error(`Keypair file not found at ${expanded}`);
  }
  const raw = JSON.parse(fs.readFileSync(expanded, 'utf8'));
  if (!Array.isArray(raw) || raw.length !== 64) {
    throw new Error(`Invalid Solana keypair JSON format at ${expanded}`);
  }
  return web3.Keypair.fromSecretKey(Uint8Array.from(raw));
}

function ixDiscriminator(snakeName: string): Buffer {
  return crypto.createHash('sha256').update(`global:${snakeName}`).digest().subarray(0, 8);
}

// Strict Borsh little-endian encoders
function encBool(v: boolean): Buffer {
  return Buffer.from([v ? 1 : 0]);
}
function encU8(v: number): Buffer {
  const b = Buffer.alloc(1);
  b.writeUInt8(v, 0);
  return b;
}
function encI8(v: number): Buffer {
  const b = Buffer.alloc(1);
  b.writeInt8(v, 0);
  return b;
}
function encU16(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
}
function encU64(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v, 0);
  return b;
}
function encI64(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(v, 0);
  return b;
}
function encU128(v: bigint): Buffer {
  if (v < 0n) throw new Error(`Negative u128: ${v}`);
  const b = Buffer.alloc(16);
  let x = v;
  for (let i = 0; i < 16; i++) {
    b[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return b;
}
function encOptU64(v: bigint | null): Buffer {
  return v === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), encU64(v)]);
}
function encOptI64(v: bigint | null): Buffer {
  return v === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), encI64(v)]);
}

function decodePythPriceE6(buf: Buffer): { priceE6: bigint; priceUsd: number; publishTime: number; ageSec: number } {
  const verTag = buf.readUInt8(40);
  const msgOffset = verTag === 0 ? 42 : 41;
  const priceRaw = buf.readBigInt64LE(msgOffset + 32);
  const exponent = buf.readInt32LE(msgOffset + 48);
  const publishTime = Number(buf.readBigInt64LE(msgOffset + 52));
  const shift = exponent + 6;
  const priceE6 =
    shift >= 0 ? priceRaw * 10n ** BigInt(shift) : priceRaw / 10n ** BigInt(-shift);
  return {
    priceE6,
    priceUsd: Number(priceRaw) * 10 ** exponent,
    publishTime,
    ageSec: Math.floor(Date.now() / 1000) - publishTime,
  };
}

function solscanTx(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

function solscanAccount(pubkey: string): string {
  return `https://solscan.io/account/${pubkey}?cluster=devnet`;
}

async function requestPredictFaucet(walletPubkey: string): Promise<unknown> {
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
}

async function sendAndRecord(
  web3: any,
  connection: any,
  payer: any,
  ixs: any[],
  step: string,
  instruction: string,
  detail: string,
): Promise<TxRecord> {
  const tx = new web3.Transaction().add(...ixs);
  const sig = await web3.sendAndConfirmTransaction(connection, tx, [payer], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  });
  const status = await connection.getSignatureStatus(sig, { searchTransactionHistory: true });
  return {
    step,
    instruction,
    signature: sig,
    slot: status?.value?.slot ?? null,
    solscanUrl: solscanTx(sig),
    detail,
  };
}

function buildInitEpochIx(
  web3: any,
  splToken: any,
  programId: any,
  accounts: {
    authority: any;
    collateralMint: any;
    authorityTokenAccount: any;
    epoch: any;
    vaultTokenAccount: any;
  },
  params: {
    epochId: bigint;
    eventKind: number;
    eventFeedA: any;
    eventFeedB: any;
    perpFeed: any;
    strikePrice: bigint;
    startEventPriceA: bigint;
    startEventPriceB: bigint;
    durationSecs: bigint;
    isSimMode: boolean;
    initialHouseVault: bigint;
    initialPoolReserve: bigint;
    tauMin: bigint;
    baseFeeBps: number;
    lateFeeMaxBps: number;
    maxNetOi: bigint;
    skewKBps: bigint;
    imbalanceFeeBps: number;
  },
): any {
  const data = Buffer.concat([
    ixDiscriminator('init_epoch'),
    encU64(params.epochId),
    encU8(params.eventKind),
    Buffer.from(params.eventFeedA.toBuffer()),
    Buffer.from(params.eventFeedB.toBuffer()),
    Buffer.from(params.perpFeed.toBuffer()),
    encI64(params.strikePrice),
    encU64(params.startEventPriceA),
    encU64(params.startEventPriceB),
    encI64(params.durationSecs),
    encBool(params.isSimMode),
    encU64(params.initialHouseVault),
    encU64(params.initialPoolReserve),
    encU64(params.tauMin),
    encU16(params.baseFeeBps),
    encU16(params.lateFeeMaxBps),
    encU128(params.maxNetOi),
    encU64(params.skewKBps),
    encU16(params.imbalanceFeeBps),
  ]);

  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.authority, isSigner: true, isWritable: true },
      { pubkey: accounts.collateralMint, isSigner: false, isWritable: false },
      { pubkey: accounts.authorityTokenAccount, isSigner: false, isWritable: true },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.vaultTokenAccount, isSigner: false, isWritable: true },
      { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: web3.SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data,
  });
}

function buildMintSplitIx(
  web3: any,
  splToken: any,
  programId: any,
  accounts: {
    owner: any;
    epoch: any;
    vaultTokenAccount: any;
    ownerTokenAccount: any;
    trader: any;
  },
  amount: bigint,
): any {
  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.owner, isSigner: true, isWritable: true },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.vaultTokenAccount, isSigner: false, isWritable: true },
      { pubkey: accounts.ownerTokenAccount, isSigner: false, isWritable: true },
      { pubkey: accounts.trader, isSigner: false, isWritable: true },
      { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([ixDiscriminator('mint_split'), encU64(amount)]),
  });
}

function buildOpenCondPerpIx(
  web3: any,
  programId: any,
  accounts: {
    owner: any;
    epoch: any;
    trader: any;
    perpOracle: any;
  },
  args: {
    world: number;
    side: number;
    margin: bigint;
    leverageX: number;
    simPriceOpt: bigint | null;
  },
): any {
  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.owner, isSigner: true, isWritable: true },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.trader, isSigner: false, isWritable: true },
      { pubkey: accounts.perpOracle, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('open_cond_perp'),
      encU8(args.world),
      encI8(args.side),
      encU64(args.margin),
      encU16(args.leverageX),
      encOptU64(args.simPriceOpt),
    ]),
  });
}

function buildTeleportMarginIx(
  web3: any,
  programId: any,
  accounts: {
    owner: any;
    epoch: any;
    trader: any;
    perpOracle: any;
  },
  args: {
    fromWorld: number;
    amountIn: bigint;
    minAmountOut: bigint;
    autoTopUpTargetPos: boolean;
    simPriceOpt: bigint | null;
  },
): any {
  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.owner, isSigner: true, isWritable: true },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.trader, isSigner: false, isWritable: true },
      { pubkey: accounts.perpOracle, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('teleport_margin'),
      encU8(args.fromWorld),
      encU64(args.amountIn),
      encU64(args.minAmountOut),
      encBool(args.autoTopUpTargetPos),
      encOptU64(args.simPriceOpt),
    ]),
  });
}

function buildCollapseEpochIx(
  web3: any,
  programId: any,
  accounts: {
    caller: any;
    epoch: any;
    eventOracleA: any;
    eventOracleB: any;
    perpOracle: any;
  },
  args: {
    simEventPriceOpt: bigint | null;
    simPerpPriceOpt: bigint | null;
  },
): any {
  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.caller, isSigner: true, isWritable: false },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.eventOracleA, isSigner: false, isWritable: false },
      { pubkey: accounts.eventOracleB, isSigner: false, isWritable: false },
      { pubkey: accounts.perpOracle, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDiscriminator('collapse_epoch'),
      encOptI64(args.simEventPriceOpt),
      encOptU64(args.simPerpPriceOpt),
    ]),
  });
}

function buildClaimPayoutIx(
  web3: any,
  splToken: any,
  programId: any,
  accounts: {
    owner: any;
    epoch: any;
    vaultTokenAccount: any;
    ownerTokenAccount: any;
    trader: any;
  },
): any {
  return new web3.TransactionInstruction({
    programId,
    keys: [
      { pubkey: accounts.owner, isSigner: true, isWritable: true },
      { pubkey: accounts.epoch, isSigner: false, isWritable: true },
      { pubkey: accounts.vaultTokenAccount, isSigner: false, isWritable: true },
      { pubkey: accounts.ownerTokenAccount, isSigner: false, isWritable: true },
      { pubkey: accounts.trader, isSigner: false, isWritable: true },
      { pubkey: splToken.TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: ixDiscriminator('claim_payout'),
  });
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv);
  if (flags.help) {
    printUsage();
    return;
  }

  const { web3, splToken } = loadSolanaPackages();
  const payer = readKeypairSafely(web3, flags.keypairPath);
  const connection = new web3.Connection(flags.rpcUrl, 'confirmed');
  const programId = new web3.PublicKey(flags.programId);
  const btcFeedPubkey = new web3.PublicKey(PYTH_BTC_USD);
  const ethFeedPubkey = new web3.PublicKey(PYTH_ETH_USD);
  const solFeedPubkey = new web3.PublicKey(PYTH_SOL_USD);

  const [programInfo, solBalanceLamports, btcAcct, solAcct] = await Promise.all([
    connection.getAccountInfo(programId),
    connection.getBalance(payer.publicKey),
    connection.getAccountInfo(btcFeedPubkey),
    connection.getAccountInfo(solFeedPubkey),
  ]);

  if (!btcAcct || !solAcct) {
    throw new Error('Failed to fetch live Devnet Pyth PriceUpdateV2 accounts (BTC/USD or SOL/USD).');
  }

  const btcFeed = decodePythPriceE6(Buffer.from(btcAcct.data));
  const solFeed = decodePythPriceE6(Buffer.from(solAcct.data));

  // Verified PDA derivations from programs/schism/src/instructions/*.rs
  const [epochPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from('epoch'), payer.publicKey.toBuffer(), encU64(flags.epochId)],
    programId,
  );
  const [vaultPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from('vault'), epochPda.toBuffer()],
    programId,
  );
  const [traderPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from('trader'), epochPda.toBuffer(), payer.publicKey.toBuffer()],
    programId,
  );

  const idlCandidates = [
    path.join(REPO_ROOT, 'target', 'idl', 'schism.json'),
    path.join(REPO_ROOT, 'app', 'src', 'idl', 'schism.json'),
  ];
  const foundIdl = idlCandidates.find((p) => fs.existsSync(p)) ?? null;

  if (flags.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          rpcUrl: flags.rpcUrl,
          idlFound: foundIdl ? path.relative(REPO_ROOT, foundIdl) : null,
          authority: payer.publicKey.toBase58(),
          authoritySol: Number((solBalanceLamports / web3.LAMPORTS_PER_SOL).toFixed(6)),
          programId: programId.toBase58(),
          programExecutable: Boolean(programInfo?.executable),
          epochId: flags.epochId.toString(),
          pdas: {
            epoch: epochPda.toBase58(),
            vault: vaultPda.toBase58(),
            trader: traderPda.toBase58(),
          },
          liveOracle: {
            btcUsd: Number(btcFeed.priceUsd.toFixed(2)),
            btcPriceE6: btcFeed.priceE6.toString(),
            btcAgeSec: btcFeed.ageSec,
            solUsd: Number(solFeed.priceUsd.toFixed(4)),
            solPriceE6: solFeed.priceE6.toString(),
            solAgeSec: solFeed.ageSec,
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!programInfo?.executable) {
    throw new Error(
      `Program ${programId.toBase58()} is NOT deployed/executable on ${flags.rpcUrl}. Deploy first!`,
    );
  }
  if (solBalanceLamports < 0.05 * web3.LAMPORTS_PER_SOL) {
    throw new Error(
      `Insufficient Devnet SOL on ${payer.publicKey.toBase58()} (${solBalanceLamports / web3.LAMPORTS_PER_SOL} SOL).`,
    );
  }
  if (flags.withCollapse && !flags.simMode) {
    throw new Error('--with-collapse before expiry requires --sim mode.');
  }

  let faucetResult: unknown = null;
  if (flags.requestFaucet) {
    faucetResult = await requestPredictFaucet(payer.publicKey.toBase58());
  }

  const txs: TxRecord[] = [];
  let collateralMintPubkey: any;
  let collateralMintSource: string;

  if (flags.useMusdc) {
    collateralMintPubkey = new web3.PublicKey(PREDICT_MUSDC_MINT);
    collateralMintSource = 'predict_musdc';
  } else if (flags.collateralMint) {
    collateralMintPubkey = new web3.PublicKey(flags.collateralMint);
    collateralMintSource = 'existing_mint';
  } else {
    collateralMintPubkey = await splToken.createMint(
      connection,
      payer,
      payer.publicKey,
      null,
      USDC_DECIMALS,
    );
    collateralMintSource = 'created_devnet_test_usdc';
  }

  const authorityAta = await splToken.getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    collateralMintPubkey,
    payer.publicKey,
  );

  // Amounts (6 decimals)
  const initialHouseVault = 5_000n * USDC_UNIT; // 5,000 sUSDC backing both ALPHA & OMEGA house vaults
  const initialPoolReserve = 1_000n * USDC_UNIT; // 1,000 α + 1,000 ω initial dynamic pm-AMM reserves
  const splitAmount = 200n * USDC_UNIT; // Split $200 -> 200 αUSDC + 200 ωUSDC
  const alphaMargin = 100n * USDC_UNIT; // $100 @ 25× LONG SOL in ALPHA
  const omegaMargin = 100n * USDC_UNIT; // $100 @ 25× SHORT SOL in OMEGA
  const teleportAmount = 50n * USDC_UNIT; // Teleport 50 free ωUSDC -> αUSDC (atomic ALPHA rescue)

  if (collateralMintSource === 'created_devnet_test_usdc') {
    const mintAmount = 25_000n * USDC_UNIT;
    const mintSig = await splToken.mintTo(
      connection,
      payer,
      collateralMintPubkey,
      authorityAta.address,
      payer,
      mintAmount,
    );
    txs.push({
      step: '1_mint_collateral',
      instruction: 'spl_token::mint_to',
      signature: mintSig,
      slot: null,
      solscanUrl: solscanTx(mintSig),
      detail: 'Minted 25,000.00 sUSDC (6dp) Devnet test collateral to authority ATA',
    });
  }

  // Round strike near live BTC/USD so initial binary probability sits near 50/50
  const strikePriceE6 = (btcFeed.priceE6 / (10n * USDC_UNIT)) * (10n * USDC_UNIT);
  const simSolOpt = flags.simMode ? solFeed.priceE6 : null;

  // Step 2: init_epoch
  const initIx = buildInitEpochIx(
    web3,
    splToken,
    programId,
    {
      authority: payer.publicKey,
      collateralMint: collateralMintPubkey,
      authorityTokenAccount: authorityAta.address,
      epoch: epochPda,
      vaultTokenAccount: vaultPda,
    },
    {
      epochId: flags.epochId,
      eventKind: 0, // BTC > K
      eventFeedA: btcFeedPubkey,
      eventFeedB: ethFeedPubkey,
      perpFeed: solFeedPubkey,
      strikePrice: strikePriceE6,
      startEventPriceA: btcFeed.priceE6,
      startEventPriceB: solFeed.priceE6,
      durationSecs: flags.durationSec,
      isSimMode: flags.simMode,
      initialHouseVault,
      initialPoolReserve,
      tauMin: 5n,
      baseFeeBps: 0, // 0% YES <-> NO fee matching PREDICT pm-AMM
      lateFeeMaxBps: 150, // 1.50% linear anti-stale-oracle surge in final 30s
      maxNetOi: 500_000n * USDC_UNIT,
      skewKBps: 2_500n, // steep skew funding slope
      imbalanceFeeBps: 10,
    },
  );
  txs.push(
    await sendAndRecord(
      web3,
      connection,
      payer,
      [initIx],
      '2_init_epoch',
      'init_epoch',
      `Initialized epoch #${flags.epochId} (BTC > $${(Number(strikePriceE6) / 1e6).toFixed(2)}, ${flags.durationSec}s, sim=${flags.simMode})`,
    ),
  );

  // Step 3: mint_split
  const splitIx = buildMintSplitIx(
    web3,
    splToken,
    programId,
    {
      owner: payer.publicKey,
      epoch: epochPda,
      vaultTokenAccount: vaultPda,
      ownerTokenAccount: authorityAta.address,
      trader: traderPda,
    },
    splitAmount,
  );
  txs.push(
    await sendAndRecord(
      web3,
      connection,
      payer,
      [splitIx],
      '3_mint_split',
      'mint_split',
      'Split 200.00 sUSDC -> 200.00 αUSDC + 200.00 ωUSDC (1:1 PrismVault escrow)',
    ),
  );

  // Step 4: open_cond_perp ALPHA (25× LONG SOL/USD)
  const openAlphaIx = buildOpenCondPerpIx(
    web3,
    programId,
    {
      owner: payer.publicKey,
      epoch: epochPda,
      trader: traderPda,
      perpOracle: solFeedPubkey,
    },
    {
      world: WORLD_ALPHA,
      side: SIDE_LONG,
      margin: alphaMargin,
      leverageX: 25,
      simPriceOpt: simSolOpt,
    },
  );
  txs.push(
    await sendAndRecord(
      web3,
      connection,
      payer,
      [openAlphaIx],
      '4_open_alpha_perp',
      'open_cond_perp',
      `Opened ALPHA 25× LONG SOL/USD ($100.00 αUSDC margin @ live Pyth ~$${solFeed.priceUsd.toFixed(2)})`,
    ),
  );

  // Step 5: open_cond_perp OMEGA (25× SHORT SOL/USD)
  const openOmegaIx = buildOpenCondPerpIx(
    web3,
    programId,
    {
      owner: payer.publicKey,
      epoch: epochPda,
      trader: traderPda,
      perpOracle: solFeedPubkey,
    },
    {
      world: WORLD_OMEGA,
      side: SIDE_SHORT,
      margin: omegaMargin,
      leverageX: 25,
      simPriceOpt: simSolOpt,
    },
  );
  txs.push(
    await sendAndRecord(
      web3,
      connection,
      payer,
      [openOmegaIx],
      '5_open_omega_perp',
      'open_cond_perp',
      `Opened OMEGA 25× SHORT SOL/USD ($100.00 ωUSDC margin @ live Pyth ~$${solFeed.priceUsd.toFixed(2)})`,
    ),
  );

  // Step 6: teleport_margin (50 free ωUSDC -> αUSDC via dynamic pm-AMM + atomic ALPHA rescue)
  const teleportIx = buildTeleportMarginIx(
    web3,
    programId,
    {
      owner: payer.publicKey,
      epoch: epochPda,
      trader: traderPda,
      perpOracle: solFeedPubkey,
    },
    {
      fromWorld: WORLD_OMEGA,
      amountIn: teleportAmount,
      minAmountOut: 1n,
      autoTopUpTargetPos: true,
      simPriceOpt: simSolOpt,
    },
  );
  txs.push(
    await sendAndRecord(
      web3,
      connection,
      payer,
      [teleportIx],
      '6_teleport_margin',
      'teleport_margin',
      'Teleported 50.00 free ωUSDC -> αUSDC via dynamic Gaussian pm-AMM (atomic ALPHA margin rescue)',
    ),
  );

  // Optional Step 7-8: collapse_epoch + claim_payout on sim epoch
  if (flags.withCollapse) {
    const collapseIx = buildCollapseEpochIx(
      web3,
      programId,
      {
        caller: payer.publicKey,
        epoch: epochPda,
        eventOracleA: btcFeedPubkey,
        eventOracleB: ethFeedPubkey,
        perpOracle: solFeedPubkey,
      },
      {
        simEventPriceOpt: strikePriceE6 + 500n * USDC_UNIT,
        simPerpPriceOpt: (solFeed.priceE6 * 102n) / 100n,
      },
    );
    txs.push(
      await sendAndRecord(
        web3,
        connection,
        payer,
        [collapseIx],
        '7_collapse_epoch',
        'collapse_epoch',
        'Collapsed epoch wavefunction -> ALPHA wins (BTC > K, SOL +2%)',
      ),
    );

    const claimIx = buildClaimPayoutIx(web3, splToken, programId, {
      owner: payer.publicKey,
      epoch: epochPda,
      vaultTokenAccount: vaultPda,
      ownerTokenAccount: authorityAta.address,
      trader: traderPda,
    });
    txs.push(
      await sendAndRecord(
        web3,
        connection,
        payer,
        [claimIx],
        '8_claim_payout',
        'claim_payout',
        'Settled surviving ALPHA perp + free αUSDC 1:1 back to SPL collateral',
      ),
    );
  }

  const manifest = {
    ok: true,
    cluster: 'devnet',
    rpcUrl: flags.rpcUrl,
    seededAt: new Date().toISOString(),
    authority: payer.publicKey.toBase58(),
    programId: programId.toBase58(),
    programSolscanUrl: solscanAccount(programId.toBase58()),
    collateralMint: collateralMintPubkey.toBase58(),
    collateralMintSource,
    collateralMintSolscanUrl: solscanAccount(collateralMintPubkey.toBase58()),
    predictPmAmmProgramId: PREDICT_PM_AMM_PROGRAM_ID,
    predictMusdcMint: PREDICT_MUSDC_MINT,
    epoch: {
      epochId: flags.epochId.toString(),
      epochPda: epochPda.toBase58(),
      epochSolscanUrl: solscanAccount(epochPda.toBase58()),
      vaultPda: vaultPda.toBase58(),
      traderPda: traderPda.toBase58(),
      durationSec: flags.durationSec.toString(),
      isSimMode: flags.simMode,
      strikePriceE6: strikePriceE6.toString(),
      strikeUsd: Number((Number(strikePriceE6) / 1e6).toFixed(2)),
    },
    oracles: {
      btcUsd: PYTH_BTC_USD,
      solUsd: PYTH_SOL_USD,
      ethUsd: PYTH_ETH_USD,
      snapshotBtcUsd: Number(btcFeed.priceUsd.toFixed(2)),
      snapshotSolUsd: Number(solFeed.priceUsd.toFixed(4)),
    },
    ...(faucetResult ? { faucetResult } : {}),
    transactions: txs,
  };

  if (flags.writeManifest) {
    const outPath = path.join(REPO_ROOT, 'scripts', 'devnet-deployment.json');
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((err: unknown) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
