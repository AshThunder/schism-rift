use anchor_lang::prelude::*;

use crate::errors::SchismError;
use crate::events::PerpOpened;
use crate::math::perp::{
    accrue_funding, compute_entry_imbalance_fee, compute_liq_price, maintenance_margin,
};
use crate::oracle::resolve_mark_price_1e6;
use crate::state::{
    EpochState, MAX_LEVERAGE_X, MIN_LEVERAGE_X, PerpPosition, SIDE_LONG, SIDE_SHORT, TraderAccount,
    WORLD_ALPHA, WORLD_OMEGA,
};

#[derive(Accounts)]
pub struct OpenCondPerp<'info> {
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

    /// CHECK: Verified inside `oracle::resolve_mark_price_1e6` against `epoch.perp_feed`
    /// and Pyth receiver owner whenever reading live Pyth `PriceUpdateV2`.
    pub perp_oracle: UncheckedAccount<'info>,
}

pub fn handler(
    ctx: Context<OpenCondPerp>,
    world: u8,
    side: i8,
    margin: u64,
    leverage_x: u16,
    sim_price_opt: Option<u64>,
) -> Result<()> {
    require!(
        world == WORLD_ALPHA || world == WORLD_OMEGA,
        SchismError::InvalidWorld
    );
    require!(
        side == SIDE_LONG || side == SIDE_SHORT,
        SchismError::InvalidSide
    );
    require!(margin > 0, SchismError::ZeroAmount);
    require!(
        (MIN_LEVERAGE_X..=MAX_LEVERAGE_X).contains(&leverage_x),
        SchismError::InvalidLeverage
    );

    let epoch_key = ctx.accounts.epoch.key();
    let epoch = &mut ctx.accounts.epoch;
    require!(!epoch.resolved, SchismError::EpochAlreadyResolved);

    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    require!(now < epoch.end_ts, SchismError::EpochEnded);

    let trader = &mut ctx.accounts.trader;
    require!(
        !trader.position(world)?.active,
        SchismError::PositionAlreadyActive
    );
    require!(
        trader.free_balance(world)? >= margin,
        SchismError::InsufficientFreeCollateral
    );

    let mark_price = resolve_mark_price_1e6(
        epoch.is_sim_mode,
        sim_price_opt,
        &ctx.accounts.perp_oracle.to_account_info(),
        &epoch.perp_feed,
        now,
    )?;

    let end_ts = epoch.end_ts;
    let world_state = epoch.world_mut(world)?;
    accrue_funding(world_state, now, end_ts)?;

    let entry_fee = compute_entry_imbalance_fee(world_state, side, margin, leverage_x)?;
    require!(margin > entry_fee, SchismError::MarginBelowEntryFee);

    let net_margin = margin - entry_fee;
    let size_notional = (net_margin as u128)
        .checked_mul(leverage_x as u128)
        .ok_or(SchismError::MathOverflow)?;

    // Reject dust margin positions that would be born already at or below maintenance margin.
    let mm_req = maintenance_margin(size_notional)?;
    require!(
        (net_margin as u128) > mm_req,
        SchismError::MarginBelowEntryFee
    );

    // Enforce hard per-world net open-interest cap
    let (new_long_oi, new_short_oi) = if side == SIDE_LONG {
        (
            world_state
                .long_oi
                .checked_add(size_notional)
                .ok_or(SchismError::MathOverflow)?,
            world_state.short_oi,
        )
    } else {
        (
            world_state.long_oi,
            world_state
                .short_oi
                .checked_add(size_notional)
                .ok_or(SchismError::MathOverflow)?,
        )
    };
    require!(
        new_long_oi.abs_diff(new_short_oi) <= world_state.max_net_oi,
        SchismError::MaxNetOiExceeded
    );

    // Commit state (exact conservation: -margin + entry_fee + net_margin == 0)
    *trader.free_balance_mut(world)? -= margin;
    world_state.house_vault = world_state
        .house_vault
        .checked_add(entry_fee)
        .ok_or(SchismError::MathOverflow)?;
    world_state.long_oi = new_long_oi;
    world_state.short_oi = new_short_oi;

    let entry_funding = if side == SIDE_LONG {
        world_state.cum_funding_long
    } else {
        world_state.cum_funding_short
    };
    let leverage_bps = (leverage_x as u32) * 10_000;

    let mut pos = PerpPosition {
        active: true,
        side,
        margin: net_margin,
        size_notional,
        leverage_bps,
        entry_price: mark_price,
        entry_funding,
        liq_price: 0,
        liquidated: false,
        rescued_margin: 0,
    };
    pos.liq_price = compute_liq_price(&pos, world_state, mark_price)?;
    *trader.position_mut(world)? = pos;

    emit!(PerpOpened {
        epoch: epoch_key,
        trader: ctx.accounts.owner.key(),
        world,
        side,
        gross_margin: margin,
        net_margin,
        entry_fee,
        size_notional,
        leverage_bps,
        entry_price: mark_price,
        liq_price: pos.liq_price,
        long_oi: world_state.long_oi,
        short_oi: world_state.short_oi,
    });

    Ok(())
}
