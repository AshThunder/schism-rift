use anchor_lang::prelude::*;

pub const WORLD_PENDING: u8 = 0;
pub const WORLD_ALPHA: u8 = 1;
pub const WORLD_OMEGA: u8 = 2;

pub const EVENT_BTC_GT_STRIKE: u8 = 0;
pub const EVENT_SOL_PCT_GT_ETH_PCT: u8 = 1;

pub const SIDE_LONG: i8 = 1;
pub const SIDE_SHORT: i8 = -1;

pub const MIN_LIVE_EPOCH_SECS: i64 = 300;
pub const LATE_FEE_WINDOW_SECS: i64 = 30;
pub const MAX_BASE_FEE_BPS: u16 = 500;
pub const MAX_LATE_FEE_BPS: u16 = 2_500;
pub const MAX_IMBALANCE_FEE_BPS: u16 = 250;
pub const MAX_TOTAL_RIFT_FEE_BPS: u16 = 5_000;

pub const MIN_LEVERAGE_X: u16 = 1;
pub const MAX_LEVERAGE_X: u16 = 50;

/// Price normalization scale: `1e6` USD (e.g. `$60.837400` -> `60_837_400`).
pub const PRICE_SCALE: u64 = 1_000_000;

/// Epoch root PDA: `seeds = [b"epoch", authority.key().as_ref(), &epoch_id.to_le_bytes()]`.
#[account]
#[derive(InitSpace)]
pub struct EpochState {
    pub authority: Pubkey,
    pub epoch_id: u64,
    pub collateral_mint: Pubkey,
    pub vault_token_account: Pubkey,
    /// `0 = BTC > K`, `1 = SOL_PCT > ETH_PCT`.
    pub event_kind: u8,
    /// Primary event Pyth `PriceUpdateV2` feed (e.g. BTC/USD or SOL/USD).
    pub event_feed_a: Pubkey,
    /// Secondary event Pyth `PriceUpdateV2` feed (ETH/USD for `event_kind == 1`, default otherwise).
    pub event_feed_b: Pubkey,
    /// Perpetual underlying Pyth `PriceUpdateV2` feed (e.g. SOL/USD).
    pub perp_feed: Pubkey,
    /// Normalized `1e6` strike price (for `event_kind == 0`, BTC USD * 1e6; for `event_kind == 1`, `1_000_000` parity ratio).
    pub strike_price: i64,
    /// Snapshot of event feed A at epoch init (used for `event_kind == 1` exact cross-multiplied % comparison).
    pub start_event_price_a: u64,
    /// Snapshot of event feed B at epoch init (used for `event_kind == 1`).
    pub start_event_price_b: u64,
    pub start_ts: i64,
    pub end_ts: i64,
    /// Immutable after init: `true` enables `TURBO SIM` bounded demo mark prices.
    pub is_sim_mode: bool,
    /// Total complete-set collateral ever backing active split tokens (`V == total_split_supply - total_claimed`).
    pub total_split_supply: u64,
    /// Total real SPL collateral withdrawn via `claim_payout`.
    pub total_claimed: u64,
    pub resolved: bool,
    /// `0 = pending`, `1 = ALPHA`, `2 = OMEGA`.
    pub winning_world: u8,
    pub terminal_perp_price: i64,
    pub terminal_event_price: i64,
    pub bump: u8,
    pub vault_bump: u8,
    /// Embedded Paradigm dynamic Gaussian pm-AMM connecting ALPHA <-> OMEGA.
    pub rift: RiftPool,
    /// Isolated perpetual world conditioned on event TRUE (`ALPHA`).
    pub world_alpha: WorldState,
    /// Isolated perpetual world conditioned on event FALSE (`OMEGA`).
    pub world_omega: WorldState,
}

/// Embedded Paradigm dynamic pm-AMM state.
/// Invariant: `(y - x) * Phi((y - x) / L_eff) + L_eff * phi((y - x) / L_eff) - y <= 0`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, InitSpace)]
pub struct RiftPool {
    /// Active ALPHA (`x`) reserve on curve.
    pub reserve_alpha: u128,
    /// Active OMEGA (`y`) reserve on curve.
    pub reserve_omega: u128,
    /// Retired ALPHA reserve + collected ALPHA fees (never traded on curve; preserves exact backing).
    pub escrow_alpha: u128,
    /// Retired OMEGA reserve + collected OMEGA fees (never traded on curve; preserves exact backing).
    pub escrow_omega: u128,
    /// Base liquidity parameter `L_0` such that `L_eff(t) ~= L_0 * sqrt(max(T - t, tau_min))`.
    pub l0: u128,
    /// Current effective liquidity `L_eff`, dynamically shrunk by exact `alpha = sqrt(rem2 / rem1)` on interaction.
    pub l_eff: u128,
    /// Minimum remaining time floor in seconds (`>= 1`) preventing `L_eff -> 0` singularity at collapse.
    pub tau_min: u64,
    /// Timestamp of last dynamic shrink accrual.
    pub last_accrual_ts: i64,
    /// Cumulative gross swap input volume across the Rift.
    pub total_rift_volume: u128,
    /// Base swap fee in bps (default `0`, matching PREDICT's 0% YES <-> NO swap).
    pub base_fee_bps: u16,
    /// Maximum dynamic anti-stale-oracle surge fee in bps applied linearly during final 30s.
    pub late_fee_max_bps: u16,
}

/// Isolated perpetual market world (either ALPHA or OMEGA).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, InitSpace)]
pub struct WorldState {
    /// Conditional collateral backing trader PnL in this world (ADL-capped, never underflows).
    pub house_vault: u64,
    /// Total active long notional in this world.
    pub long_oi: u128,
    /// Total active short notional in this world.
    pub short_oi: u128,
    /// Hard cap on `|long_oi - short_oi|` preventing unbounded directional correlation drain.
    pub max_net_oi: u128,
    /// Cumulative funding index for longs (`1e12` scale; positive means longs pay).
    pub cum_funding_long: i128,
    /// Cumulative funding index for shorts (`1e12` scale; positive means shorts pay).
    pub cum_funding_short: i128,
    /// Timestamp of last skew-funding accrual.
    pub last_funding_ts: i64,
    /// Steep skew-funding rate slope in bps per hour at 100% one-sided skew.
    pub skew_k_bps: u64,
    /// Dynamic entry fee in bps of notional charged ONLY when a trade worsens `|long_oi - short_oi|`.
    pub imbalance_fee_bps: u16,
    /// Cumulative liquidations executed in this world.
    pub total_liquidations: u32,
}

/// Per-user, per-epoch account PDA: `seeds = [b"trader", epoch.key().as_ref(), owner.key().as_ref()]`.
#[account]
#[derive(InitSpace)]
pub struct TraderAccount {
    pub epoch: Pubkey,
    pub owner: Pubkey,
    pub free_alpha: u64,
    pub free_omega: u64,
    pub claimed: bool,
    pub bump: u8,
    pub pos_alpha: PerpPosition,
    pub pos_omega: PerpPosition,
}

/// Isolated leveraged perpetual position inside one conditional world.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, InitSpace)]
pub struct PerpPosition {
    pub active: bool,
    /// `1 = LONG`, `-1 = SHORT`, `0 = none`.
    pub side: i8,
    pub margin: u64,
    pub size_notional: u128,
    /// Initial leverage scaled by `10_000` (e.g. `25x` = `250_000`, `1x..50x`).
    pub leverage_bps: u32,
    /// Entry mark price normalized to `1e6` USD.
    pub entry_price: u64,
    /// Snapshot of world's cumulative funding index (`1e12` scale) at entry.
    pub entry_funding: i128,
    /// Cached indicative liquidation price normalized to `1e6` USD.
    pub liq_price: u64,
    /// True if position was liquidated in this world.
    pub liquidated: bool,
    /// Cumulative margin teleported into this position via `teleport_margin(..., auto_top_up=true)`.
    pub rescued_margin: u64,
}

impl EpochState {
    pub fn world(&self, world: u8) -> Result<&WorldState> {
        match world {
            WORLD_ALPHA => Ok(&self.world_alpha),
            WORLD_OMEGA => Ok(&self.world_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }

    pub fn world_mut(&mut self, world: u8) -> Result<&mut WorldState> {
        match world {
            WORLD_ALPHA => Ok(&mut self.world_alpha),
            WORLD_OMEGA => Ok(&mut self.world_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }
}

impl TraderAccount {
    pub fn free_balance(&self, world: u8) -> Result<u64> {
        match world {
            WORLD_ALPHA => Ok(self.free_alpha),
            WORLD_OMEGA => Ok(self.free_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }

    pub fn free_balance_mut(&mut self, world: u8) -> Result<&mut u64> {
        match world {
            WORLD_ALPHA => Ok(&mut self.free_alpha),
            WORLD_OMEGA => Ok(&mut self.free_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }

    pub fn position(&self, world: u8) -> Result<&PerpPosition> {
        match world {
            WORLD_ALPHA => Ok(&self.pos_alpha),
            WORLD_OMEGA => Ok(&self.pos_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }

    pub fn position_mut(&mut self, world: u8) -> Result<&mut PerpPosition> {
        match world {
            WORLD_ALPHA => Ok(&mut self.pos_alpha),
            WORLD_OMEGA => Ok(&mut self.pos_omega),
            _ => err!(crate::errors::SchismError::InvalidWorld),
        }
    }
}
