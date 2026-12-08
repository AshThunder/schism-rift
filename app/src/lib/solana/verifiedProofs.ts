/**
 * SCHISM: RIFT - Verified Solana Devnet On-Chain Proofs (Single Source of Truth)
 *
 * Every address and transaction signature below is copied verbatim from
 * `/home/michael/solanap/scripts/devnet-deployment.json` (confirmed on Solana Devnet).
 * NEVER fabricate a signature or Solscan link.
 */

import { solscanAccountUrl, solscanTxUrl } from '@/types/protocol';

export type VerifiedProofCategory =
  | 'deploy'
  | 'epoch'
  | 'burner'
  | 'settlement'
  | 'predict';

export interface VerifiedDevnetProof {
  id: string;
  label: string;
  instruction: string;
  category: VerifiedProofCategory;
  signature: string;
  slot: number;
  computeUnits: number | null;
  tag: string;
  detail: string;
  solscanUrl: string;
}

/**
 * Format a Solana base58 signature or public key as `head...tail`.
 */
export function shortHash(sig: string, head = 6, tail = 6): string {
  if (!sig || sig.length <= head + tail + 3) return sig;
  return `${sig.slice(0, head)}...${sig.slice(-tail)}`;
}

export const VERIFIED_SCHISM_PROGRAM_ID =
  '8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb';

export const VERIFIED_JUDGING_EPOCH_PDA =
  '9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp';

export const VERIFIED_JUDGING_EPOCH_VAULT_PDA =
  'HqVhdb7UiZ2PPxUfpoaFShirhwqn8NHxxfSyHHTDPFrb';

export const VERIFIED_JUDGING_EPOCH_URL = solscanAccountUrl(
  VERIFIED_JUDGING_EPOCH_PDA
);

export const VERIFIED_PREDICT_MARKET_PUBKEY =
  '8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya';

const DEPLOY_SIG =
  'pMgPGfaPpunnVoowDnMHnDqiWKpNStYb6GHUvrktuLS8xo8VTfJbXV6bVnzXnhxCESC9SbxLCfXP1z3edjarP39';

const INIT_EPOCH_SIG =
  '5udQmWm3CaSmBVY3Rqd6yndy9xjuLSJuF8Mn4ztZq9AEG7XcJr4R9omcuKLp6ccTapxF7Kbekaj7Wq492iLRfs9W';

const BURNER_MINT_SPLIT_SIG =
  'vPATzpEB8gasn29gE5RyCGzfHgCEpXD7D3cHLjzCm98YZfcTQMfun52puTNprmEU1X9oMsCsFpMwSSjXZbX9udi';

const BURNER_OPEN_ALPHA_SIG =
  '4QQRN2Bd29iJuF9WsaSQEJHESDKysHhDMgfPwV2F7kgNyEQFRWZbo7UpajRAoFqYdtGBZXDgG4tLoAYeBZw7tTB2';

const BURNER_OPEN_OMEGA_SIG =
  '4r5bybb9ZipfCQMef5JoZKAw8snswLqo7zWTGYgWZHLrMoNHgZgvwHUGzjck1cMc9k9q5uHPRTobrfNedPcx6ijc';

const BURNER_TELEPORT_SIG =
  '4tCLSrYQKqGqixxWcc5dz2NQ4ZarwT64t9waFZkzrQMHkQvPqDJhvVN5Hq5xXNiVygV7VrtFz3WUZLVwHtqZsZgh';

const COLLAPSE_EPOCH_SIG =
  '5xCkuEDuY5eUL6igGMty41bYepdLwk5cTEF8UiMJjwk8gTDDRf8vCpEN8qqLaDPYwGdAxMgb2GGDq2oVNFkRfP3j';

const CLAIM_PAYOUT_SIG =
  '4LnvsytRw3NqE8TzoA3aXGPzULgJmErd6YPszbrN5QaygzEq6CwPfCMrcgcEfoDqCVpyfSH7aJQwkUUMfGgUV7TN';

const PREDICT_USDC_TO_YES_SIG =
  '4ST72are9pMdLYxjF2MLNUYGh7WirzxND6HpL4wc62Ji2BVNGwXjnD2H1AjGG3dVW1acLFTtLTxbJR7Yur5U55LZ';

const PREDICT_YES_TO_NO_SIG =
  '5Mqnsh6QWZCakw2JAAbCHec5AMkXwjaD9tbkdY6xGWhC7Agfq6fzVRB54FrfzfaxPq3bWj3mkfuaiYtjsd2e3Eui';

export const VERIFIED_COLLAPSE_PROOF: VerifiedDevnetProof = {
  id: 'collapse_epoch',
  label: 'collapse_epoch',
  instruction: 'collapse_epoch',
  category: 'settlement',
  signature: COLLAPSE_EPOCH_SIG,
  slot: 530566517,
  computeUnits: 13572,
  tag: '13.6k CU',
  detail: 'Ref Epoch #1796671467 collapse -> ALPHA wins (BTC > K)',
  solscanUrl: solscanTxUrl(COLLAPSE_EPOCH_SIG),
};

export const VERIFIED_CLAIM_PROOF: VerifiedDevnetProof = {
  id: 'claim_payout',
  label: 'claim_payout',
  instruction: 'claim_payout',
  category: 'settlement',
  signature: CLAIM_PAYOUT_SIG,
  slot: 530566568,
  computeUnits: 15527,
  tag: '15.5k CU',
  detail: 'Ref Epoch #1796671467 surviving ALPHA + αUSDC 1:1 to SPL',
  solscanUrl: solscanTxUrl(CLAIM_PAYOUT_SIG),
};

export const VERIFIED_DEVNET_PROOFS: readonly VerifiedDevnetProof[] = [
  {
    id: 'program_deploy',
    label: 'Program Deploy',
    instruction: 'bpf_loader_upgradeable',
    category: 'deploy',
    signature: DEPLOY_SIG,
    slot: 530565826,
    computeUnits: 2670,
    tag: '2.7k CU',
    detail: 'SCHISM Anchor 0.32.1 live deploy (8Lf2ha...RHVb)',
    solscanUrl: solscanTxUrl(DEPLOY_SIG),
  },
  {
    id: 'init_epoch_1',
    label: 'Epoch #1 init_epoch',
    instruction: 'init_epoch',
    category: 'epoch',
    signature: INIT_EPOCH_SIG,
    slot: 530574110,
    computeUnits: 26751,
    tag: '26.8k CU',
    detail: '14-day Judging Epoch #1 (BTC > $47,790, mUSDC)',
    solscanUrl: solscanTxUrl(INIT_EPOCH_SIG),
  },
  {
    id: 'burner_mint_split',
    label: 'Burner mint_split',
    instruction: 'mint_split',
    category: 'burner',
    signature: BURNER_MINT_SPLIT_SIG,
    slot: 530574152,
    computeUnits: 18072,
    tag: '18.1k CU',
    detail: 'Split 20 mUSDC -> 20 αUSDC + 20 ωUSDC (1:1 escrow)',
    solscanUrl: solscanTxUrl(BURNER_MINT_SPLIT_SIG),
  },
  {
    id: 'burner_open_alpha',
    label: 'open_cond_perp α',
    instruction: 'open_cond_perp',
    category: 'burner',
    signature: BURNER_OPEN_ALPHA_SIG,
    slot: 530574160,
    computeUnits: 13655,
    tag: '13.7k CU',
    detail: 'ALPHA 25× LONG SOL/USD @ live zero-CPI Pyth',
    solscanUrl: solscanTxUrl(BURNER_OPEN_ALPHA_SIG),
  },
  {
    id: 'burner_open_omega',
    label: 'open_cond_perp ω',
    instruction: 'open_cond_perp',
    category: 'burner',
    signature: BURNER_OPEN_OMEGA_SIG,
    slot: 530574168,
    computeUnits: 13637,
    tag: '13.6k CU',
    detail: 'OMEGA 25× SHORT SOL/USD @ live zero-CPI Pyth',
    solscanUrl: solscanTxUrl(BURNER_OPEN_OMEGA_SIG),
  },
  {
    id: 'burner_teleport_margin',
    label: 'teleport_margin',
    instruction: 'teleport_margin',
    category: 'burner',
    signature: BURNER_TELEPORT_SIG,
    slot: 530574174,
    computeUnits: 90440,
    tag: '90.4k CU',
    detail: 'Teleported 5 ωUSDC -> 4.95 αUSDC via dynamic pm-AMM',
    solscanUrl: solscanTxUrl(BURNER_TELEPORT_SIG),
  },
  VERIFIED_COLLAPSE_PROOF,
  VERIFIED_CLAIM_PROOF,
  {
    id: 'predict_usdc_to_yes',
    label: 'PREDICT usdcToYes',
    instruction: 'swap (usdcToYes)',
    category: 'predict',
    signature: PREDICT_USDC_TO_YES_SIG,
    slot: 530574495,
    computeUnits: 695927,
    tag: '2% ENTRY',
    detail: '5 mUSDC -> 18.63 YES on live GV1FM... Spark pm-AMM',
    solscanUrl: solscanTxUrl(PREDICT_USDC_TO_YES_SIG),
  },
  {
    id: 'predict_yes_to_no',
    label: 'PREDICT yesToNo',
    instruction: 'swap (yesToNo)',
    category: 'predict',
    signature: PREDICT_YES_TO_NO_SIG,
    slot: 530574518,
    computeUnits: 665062,
    tag: '0% FEE',
    detail: '18.63 YES -> 6.64 NO direct outcome swap on GV1FM...',
    solscanUrl: solscanTxUrl(PREDICT_YES_TO_NO_SIG),
  },
] as const;
