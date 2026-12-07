//! Isolated conditional perpetual market arithmetic (zero floating point).
//!
//! Solvency guarantees enforced on every transition:
//! - Steep skew funding prevents free correlation farming; receiving side never accrues faster
//!   than paying side so net funding cannot drain `house_vault`.
//! - Dynamic entry-imbalance fee applies strictly when `|long_oi - short_oi|` increases and
//!   flows 100% into `world.house_vault`.
//! - Liquidation penalty is strictly clamped to residual positive equity `min(mm_req, max(0, E_t))`,
//!   eliminating phantom bad-debt bounties on gap wicks.
//! - Profit payout is strictly ADL-capped at `pos.margin + world.house_vault`, preventing underflow.

use anchor_lang::prelude::*;
use crate::errors::SchismError;
use crate::math::pm_amm::div_ceil_u128;
use crate::state::{PerpPosition, SIDE_LONG, SIDE_SHORT, WorldState};

/// Cumulative funding index scale (`1e12`) for sub-second precision without truncation.
pub const FUNDING_SCALE: i128 = 1_000_000_000_000;

/// Maintenance margin ratio: `100` bps = `1.00%` of notional.
/// At 50x leverage (initial margin = 2.0%), liquidates at ~1.0% adverse move.
/// At 25x leverage (initial margin = 4.0%), liquidates at ~3.0% adverse move.
pub const MAINTENANCE_MARGIN_BPS: u128 = 100;

/// Keeper share of clamped residual liquidation penalty: `1000` bps = `10.0%`.
pub const KEEPER_FEE_OF_PENALTY_BPS: u128 = 1_000;

/// Seconds per hour for `skew_k_bps` (bps/hr at 100% skew).
const SECS_PER_HOUR: i128 = 3_600;
const BPS_DENOM: i128 = 10_000;

/// Integer division rounding toward `-infinity` (strictly against trader when signing PnL).
#[inline]
pub fn div_floor_i128(num: i128, den: i128) -> Result<i128> {
    require!(den > 0, SchismError::MathOverflow);
    let q = num / den;
    let r = num % den;
    if r < 0 {
        q.checked_sub(1).ok_or_else(|| error!(SchismError::MathOverflow))
    } else {
        Ok(q)
    }
}

/// Accrue steep skew funding on `world` up to `min(now_ts, end_ts)`.
/// Positive `delta_f` when `long_oi > short_oi`: longs pay (`+delta_f`), shorts receive (`-delta_f`).
/// Since `short_oi < long_oi`, total paid to shorts is strictly less than total collected from longs.
pub fn accrue_funding(world: &mut WorldState, now_ts: i64, end_ts: i64) -> Result<()> {
    let cap_ts = now_ts.min(end_ts);
    if cap_ts <= world.last_funding_ts {
        return Ok(());
    }
    let dt = (cap_ts - world.last_funding_ts) as i128;
    world.last_funding_ts = cap_ts;

    if world.skew_k_bps == 0 {
        return Ok(());
    }
    let total_oi = world
        .long_oi
        .checked_add(world.short_oi)
        .ok_or(SchismError::MathOverflow)?;
    if total_oi == 0 {
        return Ok(());
    }

    let long_i = i128::try_from(world.long_oi).map_err(|_| error!(SchismError::MathOverflow))?;
    let short_i = i128::try_from(world.short_oi).map_err(|_| error!(SchismError::MathOverflow))?;
    let total_i = i128::try_from(total_oi).map_err(|_| error!(SchismError::MathOverflow))?;
    let net_skew = long_i - short_i;
    if net_skew == 0 {
        return Ok(());
    }

    // delta_f = net_skew * skew_k_bps * dt * FUNDING_SCALE / (total_oi * 10_000 * 3600)
    // Split multiplication order to prevent overflow even for large OI.
    let rate_num = (world.skew_k_bps as i128)
        .checked_mul(dt)
        .and_then(|v| v.checked_mul(FUNDING_SCALE))
        .ok_or(SchismError::MathOverflow)?;
    let rate_unit = rate_num / (BPS_DENOM * SECS_PER_HOUR);
    let delta_f = net_skew
        .checked_mul(rate_unit)
        .ok_or(SchismError::MathOverflow)?
        / total_i;

    world.cum_funding_long = world
        .cum_funding_long
        .checked_add(delta_f)
        .ok_or(SchismError::MathOverflow)?;
    world.cum_funding_short = world
        .cum_funding_short
        .checked_sub(delta_f)
        .ok_or(SchismError::MathOverflow)?;

    Ok(())
}

/// Compute entry imbalance fee (charged ONLY when opening worsens `|long_oi - short_oi|`).
pub fn compute_entry_imbalance_fee(
    world: &WorldState,
    side: i8,
    gross_margin: u64,
    leverage_x: u16,
) -> Result<u64> {
    if world.imbalance_fee_bps == 0 {
        return Ok(0);
    }
    let gross_notional = (gross_margin as u128)
        .checked_mul(leverage_x as u128)
        .ok_or(SchismError::MathOverflow)?;

    let prev_net = world.long_oi.abs_diff(world.short_oi);
    let (new_long, new_short) = if side == SIDE_LONG {
        (
            world
                .long_oi
                .checked_add(gross_notional)
                .ok_or(SchismError::MathOverflow)?,
            world.short_oi,
        )
    } else {
        (
            world.long_oi,
            world
                .short_oi
                .checked_add(gross_notional)
                .ok_or(SchismError::MathOverflow)?,
        )
    };
    let new_net = new_long.abs_diff(new_short);

    if new_net <= prev_net {
        return Ok(0);
    }

    // Fee charged only on the excess notional that increases imbalance (or full notional;
    // charging on the worsening delta `new_net - prev_net` rewards crossing through balanced OI).
    let worsening_notional = new_net - prev_net;
    let fee_u128 = div_ceil_u128(
        worsening_notional
            .checked_mul(world.imbalance_fee_bps as u128)
            .ok_or(SchismError::MathOverflow)?,
        10_000,
    )?;
    u64::try_from(fee_u128).map_err(|_| error!(SchismError::MarginBelowEntryFee))
}

/// Maintenance margin requirement in collateral units (`ceil(size_notional * MM_BPS / 10_000)`).
#[inline]
pub fn maintenance_margin(size_notional: u128) -> Result<u128> {
    div_ceil_u128(
        size_notional
            .checked_mul(MAINTENANCE_MARGIN_BPS)
            .ok_or(SchismError::MathOverflow)?,
        10_000,
    )
}

/// Compute `(raw_pnl, funding_pnl, equity)` for an active position at `mark_price` (`1e6` USD),
/// rounding strictly against the trader (`div_floor_i128`).
pub fn compute_position_equity(
    pos: &PerpPosition,
    world: &WorldState,
    mark_price: u64,
) -> Result<(i128, i128, i128)> {
    require!(pos.entry_price > 0, SchismError::NonPositiveOraclePrice);

    let price_diff = (mark_price as i128) - (pos.entry_price as i128);
    let size_i = i128::try_from(pos.size_notional).map_err(|_| error!(SchismError::MathOverflow))?;
    let pnl_num = (pos.side as i128)
        .checked_mul(size_i)
        .and_then(|v| v.checked_mul(price_diff))
        .ok_or(SchismError::MathOverflow)?;
    let raw_pnl = div_floor_i128(pnl_num, pos.entry_price as i128)?;

    let cum_now = match pos.side {
        SIDE_LONG => world.cum_funding_long,
        SIDE_SHORT => world.cum_funding_short,
        _ => return err!(SchismError::InvalidSide),
    };
    let df = cum_now
        .checked_sub(pos.entry_funding)
        .ok_or(SchismError::MathOverflow)?;
    // Trader pays when df > 0, receives when df < 0 -> funding_pnl = floor(-size * df / FUNDING_SCALE)
    let fund_num = size_i
        .checked_mul(df)
        .and_then(|v| v.checked_neg())
        .ok_or(SchismError::MathOverflow)?;
    let funding_pnl = div_floor_i128(fund_num, FUNDING_SCALE)?;

    let equity = (pos.margin as i128)
        .checked_add(raw_pnl)
        .and_then(|v| v.checked_add(funding_pnl))
        .ok_or(SchismError::MathOverflow)?;

    Ok((raw_pnl, funding_pnl, equity))
}

/// Compute indicative liquidation price (`1e6` USD) for display and state tracking.
/// Exact liquidation trigger always uses `equity <= maintenance_margin(size_notional)`.
pub fn compute_liq_price(pos: &PerpPosition, world: &WorldState, fallback_mark: u64) -> Result<u64> {
    if !pos.active || pos.size_notional == 0 || pos.entry_price == 0 {
        return Ok(0);
    }

    let cum_now = match pos.side {
        SIDE_LONG => world.cum_funding_long,
        SIDE_SHORT => world.cum_funding_short,
        _ => return err!(SchismError::InvalidSide),
    };
    let size_i = i128::try_from(pos.size_notional).map_err(|_| error!(SchismError::MathOverflow))?;
    let df = cum_now
        .checked_sub(pos.entry_funding)
        .ok_or(SchismError::MathOverflow)?;
    let funding_pnl = div_floor_i128(
        size_i
            .checked_mul(df)
            .and_then(|v| v.checked_neg())
            .ok_or(SchismError::MathOverflow)?,
        FUNDING_SCALE,
    )?;

    let mm = i128::try_from(maintenance_margin(pos.size_notional)?)
        .map_err(|_| error!(SchismError::MathOverflow))?;
    let buffer = (pos.margin as i128)
        .checked_add(funding_pnl)
        .and_then(|v| v.checked_sub(mm))
        .ok_or(SchismError::MathOverflow)?;

    if buffer <= 0 {
        return Ok(fallback_mark);
    }

    let delta_price = buffer
        .checked_mul(pos.entry_price as i128)
        .ok_or(SchismError::MathOverflow)?
        / size_i;

    let entry_i = pos.entry_price as i128;
    let liq_i = if pos.side == SIDE_LONG {
        (entry_i - delta_price).max(1)
    } else {
        (entry_i + delta_price).min(u64::MAX as i128)
    };
    Ok(liq_i as u64)
}

#[derive(Clone, Copy, Debug)]
pub struct SettlementResult {
    pub raw_pnl: i128,
    pub funding_pnl: i128,
    pub payout: u64,
    pub adl_haircut: u64,
}

/// Settle and deactivate an active position at `mark_price` with strict ADL capping.
/// Preserves exact world supply: `Δ(pos.margin + world.house_vault + payout) == 0`.
pub fn settle_position_in_world(
    pos: &mut PerpPosition,
    world: &mut WorldState,
    mark_price: u64,
) -> Result<SettlementResult> {
    require!(pos.active, SchismError::PositionNotActive);

    let (raw_pnl, funding_pnl, equity) = compute_position_equity(pos, world, mark_price)?;
    let margin = pos.margin;
    let size = pos.size_notional;

    // Release open interest
    if pos.side == SIDE_LONG {
        world.long_oi = world.long_oi.saturating_sub(size);
    } else {
        world.short_oi = world.short_oi.saturating_sub(size);
    }

    let (payout, adl_haircut) = if equity <= 0 {
        // Trader absorbs loss up to isolated margin; bad debt cannot drain house_vault.
        world.house_vault = world
            .house_vault
            .checked_add(margin)
            .ok_or(SchismError::MathOverflow)?;
        (0u64, 0u64)
    } else if equity <= margin as i128 {
        let p = equity as u64;
        let loss = margin - p;
        world.house_vault = world
            .house_vault
            .checked_add(loss)
            .ok_or(SchismError::MathOverflow)?;
        (p, 0u64)
    } else {
        // Net profit strictly ADL-capped at house_vault (never underflows!).
        let profit_wanted = (equity as u128) - (margin as u128);
        let profit_paid_u128 = profit_wanted.min(world.house_vault as u128);
        let profit_paid = profit_paid_u128 as u64;
        let haircut = u64::try_from(profit_wanted - profit_paid_u128).unwrap_or(u64::MAX);

        world.house_vault = world
            .house_vault
            .checked_sub(profit_paid)
            .ok_or(SchismError::MathOverflow)?;
        let p = margin
            .checked_add(profit_paid)
            .ok_or(SchismError::MathOverflow)?;
        (p, haircut)
    };

    pos.active = false;
    pos.margin = 0;
    pos.size_notional = 0;
    pos.liq_price = 0;

    Ok(SettlementResult {
        raw_pnl,
        funding_pnl,
        payout,
        adl_haircut,
    })
}

#[derive(Clone, Copy, Debug)]
pub struct LiquidationResult {
    pub equity_at_liq: i128,
    pub margin_seized: u64,
    pub penalty_clamped: u64,
    pub keeper_fee: u64,
    pub to_house: u64,
}

/// Liquidate an underwater position, strictly clamping liquidation penalty to residual
/// positive equity `min(mm_req, max(0, equity))`.
/// Preserves exact world supply: `keeper_fee + to_house == margin_seized`.
pub fn execute_liquidation_in_world(
    pos: &mut PerpPosition,
    world: &mut WorldState,
    mark_price: u64,
) -> Result<LiquidationResult> {
    require!(pos.active, SchismError::PositionNotActive);

    let (_raw_pnl, _funding_pnl, equity) = compute_position_equity(pos, world, mark_price)?;
    let mm_req = maintenance_margin(pos.size_notional)?;
    let mm_i = i128::try_from(mm_req).map_err(|_| error!(SchismError::MathOverflow))?;

    require!(equity <= mm_i, SchismError::NotLiquidatable);

    let margin = pos.margin;
    let size = pos.size_notional;

    // Clamp liquidation penalty strictly to residual positive equity `min(mm_req, max(0, E_t))`
    let positive_equity_u128 = if equity > 0 {
        (equity as u128).min(margin as u128)
    } else {
        0u128
    };
    let penalty_u128 = mm_req.min(positive_equity_u128);
    let keeper_fee_u128 = (penalty_u128 * KEEPER_FEE_OF_PENALTY_BPS) / 10_000;

    let penalty_clamped = penalty_u128 as u64;
    let keeper_fee = (keeper_fee_u128 as u64).min(margin);
    let to_house = margin - keeper_fee;

    // Release open interest
    if pos.side == SIDE_LONG {
        world.long_oi = world.long_oi.saturating_sub(size);
    } else {
        world.short_oi = world.short_oi.saturating_sub(size);
    }

    world.house_vault = world
        .house_vault
        .checked_add(to_house)
        .ok_or(SchismError::MathOverflow)?;
    world.total_liquidations = world.total_liquidations.saturating_add(1);

    pos.active = false;
    pos.liquidated = true;
    pos.margin = 0;
    pos.size_notional = 0;
    pos.liq_price = 0;

    Ok(LiquidationResult {
        equity_at_liq: equity,
        margin_seized: margin,
        penalty_clamped,
        keeper_fee,
        to_house,
    })
}
