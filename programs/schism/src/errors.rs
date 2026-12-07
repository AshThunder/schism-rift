use anchor_lang::prelude::*;

#[error_code]
pub enum SchismError {
    #[msg("Invalid world identifier; expected 1 (ALPHA) or 2 (OMEGA)")]
    InvalidWorld,
    #[msg("Invalid position side; expected 1 (LONG) or -1 (SHORT)")]
    InvalidSide,
    #[msg("Invalid event kind; expected 0 (BTC > K) or 1 (SOL_PCT > ETH_PCT)")]
    InvalidEventKind,
    #[msg("Leverage must be between 1x and 50x")]
    InvalidLeverage,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Epoch duration must be >= 300s for live epochs and > 0 for sim epochs")]
    InvalidEpochDuration,
    #[msg("Invalid fee configuration (bps out of safe bounds)")]
    InvalidFeeConfig,
    #[msg("Invalid tau_min configuration")]
    InvalidTauMin,
    #[msg("Invalid strike or initial oracle price")]
    InvalidStrikePrice,
    #[msg("Epoch has already been resolved")]
    EpochAlreadyResolved,
    #[msg("Epoch has not been resolved yet")]
    EpochNotResolved,
    #[msg("Epoch has ended; new trades are disabled")]
    EpochEnded,
    #[msg("Epoch has not reached end_ts yet")]
    EpochNotEnded,
    #[msg("Insufficient free collateral in target world")]
    InsufficientFreeCollateral,
    #[msg("An active position already exists in this world")]
    PositionAlreadyActive,
    #[msg("No active position in this world")]
    PositionNotActive,
    #[msg("Margin is too small to cover entry imbalance fee")]
    MarginBelowEntryFee,
    #[msg("Position exceeds world max net open interest cap")]
    MaxNetOiExceeded,
    #[msg("Position is not eligible for liquidation")]
    NotLiquidatable,
    #[msg("Keeper cannot self-liquidate; use close_cond_perp instead")]
    CannotSelfLiquidate,
    #[msg("Swap output below min_amount_out slippage bound")]
    SlippageExceeded,
    #[msg("Swap pushes pm-AMM beyond safe 5.8-sigma tail bound")]
    RiftSkewLimitExceeded,
    #[msg("pm-AMM pool invariant check failed")]
    RiftInvariantViolation,
    #[msg("pm-AMM reserves are exhausted")]
    RiftLiquidityExhausted,
    #[msg("Trader payout has already been claimed")]
    AlreadyClaimed,
    #[msg("Vault balance insufficient for payout")]
    VaultInsolvent,
    #[msg("Invalid Pyth oracle account key")]
    InvalidOracleAccount,
    #[msg("Oracle account is not owned by Pyth Solana Receiver")]
    InvalidOracleOwner,
    #[msg("Oracle account data too short or wrong discriminator")]
    InvalidOracleData,
    #[msg("Pyth price update does not have Full verification level")]
    UnverifiedOraclePrice,
    #[msg("Oracle price must be strictly positive")]
    NonPositiveOraclePrice,
    #[msg("Oracle exponent out of supported range")]
    UnsupportedOracleExponent,
    #[msg("Oracle price is stale")]
    StaleOraclePrice,
    #[msg("Oracle confidence interval exceeds allowed threshold")]
    OracleConfidenceTooWide,
    #[msg("Simulated mark price is out of safe bounds")]
    InvalidSimPrice,
    #[msg("Sim price parameter is disallowed on live epochs")]
    SimPriceOnLiveEpoch,
    #[msg("Unauthorized caller for this operation")]
    Unauthorized,
    #[msg("Arithmetic overflow or underflow")]
    MathOverflow,
}
