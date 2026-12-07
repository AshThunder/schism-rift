use anchor_lang::prelude::*;

use crate::errors::SchismError;
use crate::events::MarginTeleported;
use crate::math::perp::{accrue_funding, compute_liq_price};
use crate::math::pm_amm::{spot_prob_alpha_1e9, swap_alpha_omega};
use crate::oracle::{resolve_mark_price_1e6, validate_sim_price};
use crate::state::{EpochState, TraderAccount, WORLD_ALPHA, WORLD_OMEGA};

#[derive(Accounts)]
pub struct TeleportMargin<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(
        mut,
        seeds = [b"epoch", epoch.authority.as_ref(), &epoch.epoch_id.to_le_bytes()],
        bump = epoch.bump,
    )]
    pub epoch: Box<Account<'info, EpochState>>,

    #[account(
        mut,
        seeds = [b"trader", epoch.key().as_ref(), owner.key().as_ref()],
        bump = trader.bump,
        has_one = epoch,
        has_one = owner,
    )]
    pub trader: Box<Account<'info, TraderAccount>>,

    /// CHECK: Verified inside `oracle::resolve_mark_price_1e6` when `auto_top_up_target_pos`
    /// updates an active target position on a live epoch.
    pub perp_oracle: UncheckedAccount<'info>,
}

/// Signature SCHISM: RIFT instruction: teleport **free** collateral from `from_world` across
/// Paradigm's shrinking dynamic Gaussian `pm-AMM` into the opposite world (`to_world`).
///
/// - **Anti-double-siphon:** Only `trader.free_{from_world}` may cross. Locked margin and
///   unrealized perp PnL are strictly ineligible.
/// - **Anti-stale-oracle:** Applies linear dynamic surge fee in final 30s before `end_ts`.
/// - **Atomic rescue:** When `auto_top_up_target_pos == true` and the target position is active,
///   adds `amount_out` straight to `target_pos.margin` and recomputes a safer `liq_price`!
pub fn handler(
    ctx: Context<TeleportMargin>,
    from_world: u8,
    amount_in: u64,
    min_amount_out: u64,
    auto_top_up_target_pos: bool,
    sim_price_opt: Option<u64>,
) -> Result<()> {
    require!(
        from_world == WORLD_ALPHA || from_world == WORLD_OMEGA,
        SchismError::InvalidWorld
    );
    require!(amount_in > 0, SchismError::ZeroAmount);

    let to_world = if from_world == WORLD_ALPHA {
        WORLD_OMEGA
    } else {
        WORLD_ALPHA
    };

    let epoch_key = ctx.accounts.epoch.key();
    let epoch = &mut ctx.accounts.epoch;
    require!(!epoch.resolved, SchismError::EpochAlreadyResolved);

    if let Some(sp) = sim_price_opt {
        require!(epoch.is_sim_mode, SchismError::SimPriceOnLiveEpoch);
        validate_sim_price(sp)?;
    }

    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    require!(now < epoch.end_ts, SchismError::EpochEnded);

    // STRICT anti-double-siphon: strictly require FREE collateral in `from_world`.
    let trader = &mut ctx.accounts.trader;
    require!(
        trader.free_balance(from_world)? >= amount_in,
        SchismError::InsufficientFreeCollateral
    );

    let end_ts = epoch.end_ts;
    let in_is_alpha = from_world == WORLD_ALPHA;
    let quote = swap_alpha_omega(&mut epoch.rift, in_is_alpha, amount_in, now, end_ts)?;
    require!(
        quote.amount_out >= min_amount_out,
        SchismError::SlippageExceeded
    );

    // Debit free collateral in source world
    *trader.free_balance_mut(from_world)? -= amount_in;

    let target_active = trader.position(to_world)?.active;
    let mut auto_topped_up = false;
    let mut new_target_margin = 0u64;
    let mut new_target_liq_price = 0u64;

    if auto_top_up_target_pos && target_active {
        let fallback_mark = resolve_mark_price_1e6(
            epoch.is_sim_mode,
            sim_price_opt,
            &ctx.accounts.perp_oracle.to_account_info(),
            &epoch.perp_feed,
            now,
        )?;
        let target_world = epoch.world_mut(to_world)?;
        accrue_funding(target_world, now, end_ts)?;

        let target_pos = trader.position_mut(to_world)?;
        target_pos.margin = target_pos
            .margin
            .checked_add(quote.amount_out)
            .ok_or(SchismError::MathOverflow)?;
        target_pos.rescued_margin = target_pos
            .rescued_margin
            .checked_add(quote.amount_out)
            .ok_or(SchismError::MathOverflow)?;
        target_pos.liq_price = compute_liq_price(target_pos, target_world, fallback_mark)?;

        auto_topped_up = true;
        new_target_margin = target_pos.margin;
        new_target_liq_price = target_pos.liq_price;
    } else {
        let free_to = trader.free_balance_mut(to_world)?;
        *free_to = free_to
            .checked_add(quote.amount_out)
            .ok_or(SchismError::MathOverflow)?;
    }

    let spot_p_alpha = spot_prob_alpha_1e9(
        epoch.rift.reserve_alpha,
        epoch.rift.reserve_omega,
        epoch.rift.l_eff,
    )?;

    emit!(MarginTeleported {
        epoch: epoch_key,
        trader: ctx.accounts.owner.key(),
        from_world,
        to_world,
        amount_in,
        fee_in: quote.fee_in,
        fee_bps: quote.fee_bps,
        amount_out: quote.amount_out,
        auto_topped_up,
        new_target_margin,
        new_target_liq_price,
        spot_p_alpha_1e9: spot_p_alpha,
        l_eff_after: epoch.rift.l_eff,
        reserve_alpha_after: epoch.rift.reserve_alpha,
        reserve_omega_after: epoch.rift.reserve_omega,
    });

    Ok(())
}
