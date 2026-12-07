use anchor_lang::prelude::*;

use crate::errors::SchismError;
use crate::events::EpochCollapsed;
use crate::math::perp::accrue_funding;
use crate::math::pm_amm::accrue_dynamic_shrink;
use crate::oracle::{read_pyth_price_1e6, resolve_mark_price_1e6, validate_sim_price};
use crate::state::{
    EVENT_BTC_GT_STRIKE, EpochState, PRICE_SCALE, WORLD_ALPHA, WORLD_OMEGA,
};

#[derive(Accounts)]
pub struct CollapseEpoch<'info> {
    pub caller: Signer<'info>,

    #[account(
        mut,
        seeds = [b"epoch", epoch.authority.as_ref(), &epoch.epoch_id.to_le_bytes()],
        bump = epoch.bump,
    )]
    pub epoch: Box<Account<'info, EpochState>>,

    /// CHECK: Verified inside `oracle::read_pyth_price_1e6` against `epoch.event_feed_a` when reading live Pyth.
    pub event_oracle_a: UncheckedAccount<'info>,

    /// CHECK: Verified inside `oracle::read_pyth_price_1e6` against `epoch.event_feed_b` when `event_kind == 1` live.
    pub event_oracle_b: UncheckedAccount<'info>,

    /// CHECK: Verified inside `oracle::resolve_mark_price_1e6` against `epoch.perp_feed` when reading live Pyth.
    pub perp_oracle: UncheckedAccount<'info>,
}

/// Resolve the epoch at `t >= end_ts` (or early by `epoch.authority` in `TURBO SIM` mode),
/// accruing final funding and dynamic pm-AMM shrink, and snapshotting terminal mark prices.
pub fn handler(
    ctx: Context<CollapseEpoch>,
    sim_event_price_opt: Option<i64>,
    sim_perp_price_opt: Option<u64>,
) -> Result<()> {
    let epoch_key = ctx.accounts.epoch.key();
    let epoch = &mut ctx.accounts.epoch;
    require!(!epoch.resolved, SchismError::EpochAlreadyResolved);

    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    if now < epoch.end_ts {
        require!(
            epoch.is_sim_mode && ctx.accounts.caller.key() == epoch.authority,
            SchismError::EpochNotEnded
        );
    }

    let settle_ts = now.min(epoch.end_ts);
    let end_ts = epoch.end_ts;
    accrue_funding(&mut epoch.world_alpha, settle_ts, end_ts)?;
    accrue_funding(&mut epoch.world_omega, settle_ts, end_ts)?;
    accrue_dynamic_shrink(&mut epoch.rift, settle_ts, end_ts)?;

    let terminal_perp_u64 = resolve_mark_price_1e6(
        epoch.is_sim_mode,
        sim_perp_price_opt,
        &ctx.accounts.perp_oracle.to_account_info(),
        &epoch.perp_feed,
        now,
    )?;

    let (terminal_event_price, winning_world) = match sim_event_price_opt {
        Some(sim_ev) => {
            require!(epoch.is_sim_mode, SchismError::SimPriceOnLiveEpoch);
            require!(sim_ev > 0, SchismError::InvalidSimPrice);
            validate_sim_price(sim_ev as u64)?;
            let winner = if sim_ev > epoch.strike_price {
                WORLD_ALPHA
            } else {
                WORLD_OMEGA
            };
            (sim_ev, winner)
        }
        None => {
            if epoch.event_kind == EVENT_BTC_GT_STRIKE {
                let p_a = read_pyth_price_1e6(
                    &ctx.accounts.event_oracle_a.to_account_info(),
                    &epoch.event_feed_a,
                    now,
                )?;
                let ev_i64 = i64::try_from(p_a).map_err(|_| error!(SchismError::MathOverflow))?;
                let winner = if ev_i64 > epoch.strike_price {
                    WORLD_ALPHA
                } else {
                    WORLD_OMEGA
                };
                (ev_i64, winner)
            } else {
                // EVENT_SOL_PCT_GT_ETH_PCT: exact cross-multiplied comparison (zero rounding bias)
                // p_a / start_a > p_b / start_b  <=>  p_a * start_b > p_b * start_a
                let p_a = read_pyth_price_1e6(
                    &ctx.accounts.event_oracle_a.to_account_info(),
                    &epoch.event_feed_a,
                    now,
                )?;
                let p_b = read_pyth_price_1e6(
                    &ctx.accounts.event_oracle_b.to_account_info(),
                    &epoch.event_feed_b,
                    now,
                )?;
                let lhs = (p_a as u128)
                    .checked_mul(epoch.start_event_price_b as u128)
                    .ok_or(SchismError::MathOverflow)?;
                let rhs = (p_b as u128)
                    .checked_mul(epoch.start_event_price_a as u128)
                    .ok_or(SchismError::MathOverflow)?;
                let winner = if lhs > rhs { WORLD_ALPHA } else { WORLD_OMEGA };
                let ratio_1e6 = lhs
                    .checked_mul(PRICE_SCALE as u128)
                    .ok_or(SchismError::MathOverflow)?
                    / rhs.max(1);
                let ev_i64 =
                    i64::try_from(ratio_1e6).map_err(|_| error!(SchismError::MathOverflow))?;
                (ev_i64, winner)
            }
        }
    };

    let terminal_perp_i64 =
        i64::try_from(terminal_perp_u64).map_err(|_| error!(SchismError::MathOverflow))?;

    epoch.resolved = true;
    epoch.winning_world = winning_world;
    epoch.terminal_perp_price = terminal_perp_i64;
    epoch.terminal_event_price = terminal_event_price;

    emit!(EpochCollapsed {
        epoch: epoch_key,
        epoch_id: epoch.epoch_id,
        winning_world,
        terminal_event_price,
        terminal_perp_price: terminal_perp_i64,
        strike_price: epoch.strike_price,
        collapsed_at: now,
    });

    Ok(())
}
