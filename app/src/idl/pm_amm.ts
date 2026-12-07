/**
 * Verified instruction discriminators & account layout offsets extracted from
 * official `@pm-amm/sdk@0.2.0` (`src/idl/pm_amm.json`) for PREDICT Spark dynamic pm-AMM.
 *
 * Keeping this focused TypeScript metadata slice avoids bundling `@anchor-lang/core@1.0`
 * (peer-dep mismatch with Anchor 0.32.1) while producing byte-identical instructions.
 */

export const PREDICT_PROGRAM_ADDRESS = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y' as const;

/** Protocol DAO owner receiving 50% of USDC-leg swap fees (YES<->NO swap fee is 0%) */
export const PREDICT_DAO_OWNER = '4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph' as const;

export const PREDICT_MUSDC_ADDRESS = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ' as const;

export const PREDICT_DISCRIMINATORS = {
  marketAccount: new Uint8Array([219, 190, 213, 55, 0, 227, 198, 154]),
  swap: new Uint8Array([248, 198, 158, 145, 225, 117, 135, 200]),
  redeemPair: new Uint8Array([157, 102, 125, 192, 31, 48, 165, 114]),
} as const;

/** Anchor `SwapDirection` Borsh enum indices (verified against `@pm-amm/sdk@0.2.0`) */
export const PREDICT_SWAP_DIRECTION = {
  usdcToYes: 0,
  usdcToNo: 1,
  yesToUsdc: 2,
  noToUsdc: 3,
  yesToNo: 4,
  noToYes: 5,
} as const;

export type PredictSwapDirection = keyof typeof PREDICT_SWAP_DIRECTION;

/** Byte offsets inside PREDICT `Market` account (current deployed layout = 443 bytes) */
export const PREDICT_MARKET_OFFSETS = {
  authority: 8, // 32B pubkey
  marketId: 40, // 8B u64
  collateralMint: 48, // 32B pubkey
  yesMint: 80, // 32B pubkey
  noMint: 112, // 32B pubkey
  vault: 144, // 32B pubkey
  startTs: 176, // 8B i64
  endTs: 184, // 8B i64
  lZero: 192, // 16B u128 (I80F48)
  reserveYes: 208, // 16B u128 (I80F48)
  reserveNo: 224, // 16B u128 (I80F48)
  lastAccrualTs: 240, // 8B i64
  resolved: 312, // 1B bool
  winningSide: 313, // 1B u8 (0=pending, 1=YES, 2=NO)
  bump: 314, // 1B u8
  name: 315, // 64B UTF-8 null-padded
  initialPriceBps: 379, // 2B u16
  minSize: 429,
  currentDataSize: 443,
} as const;

/**
 * Curated active, high-liquidity Devnet `mUSDC` markets on `GV1FM...` (verified live
 * on 2026-12-07; expiries span Dec 8–17, 2026 so they stay live through judging).
 */
export const CURATED_PREDICT_DEVNET_MARKETS: ReadonlyArray<{
  pubkey: string;
  gateHint: 'BTC_STRIKE' | 'SOL_ETH_RACE';
  fallbackLabel: string;
}> = [
  {
    pubkey: '8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya',
    gateHint: 'BTC_STRIKE',
    fallbackLabel: 'BTC > $50,500 on Dec 10 20:00 UTC',
  },
  {
    pubkey: '8F2HkUvxz9QVxKTvmFoRAok4hid1g5CEo2GCkTHo5TVj',
    gateHint: 'BTC_STRIKE',
    fallbackLabel: 'BTC > $56,000 on Dec 14 20:00 UTC',
  },
  {
    pubkey: '7AdFzEqPCuGn8BzqEX4aCwLzbsoY11wgte9y7Tjre8vd',
    gateHint: 'SOL_ETH_RACE',
    fallbackLabel: 'SOL > $67 on Dec 14 20:00 UTC',
  },
  {
    pubkey: 'BeXu9LQMbwc7SrVfAJNZzdGsfRD3WeSzs6v4nVD5NhwE',
    gateHint: 'SOL_ETH_RACE',
    fallbackLabel: 'SOL > $67 on Dec 17 20:00 UTC',
  },
  {
    pubkey: '78whdp4S72fK3JKG4q4JWL4quQBh1TpJq3vyHinNrNPq',
    gateHint: 'SOL_ETH_RACE',
    fallbackLabel: 'ETH > $1,575 on Dec 14 20:00 UTC',
  },
  {
    pubkey: '145yscUiXysMFhXY8Sn8iL3xwMsmbUd3J9TPg1iQumuo',
    gateHint: 'SOL_ETH_RACE',
    fallbackLabel: 'SOL +2% by Dec 8 16:00 UTC',
  },
];
