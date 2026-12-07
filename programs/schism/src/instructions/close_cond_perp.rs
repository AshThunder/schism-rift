use anchor_lang::prelude::*;

use crate::errors::SchismError;
use crate::events::PerpClosed;
use crate::math::perp::{accrue_funding, settle_position_in_world};
use crate::oracle::resolve_mark_price_1e6;
use crate::state::{EpochState, TraderAccount, WORLD_ALPHA, WORLD_OMEGA};

#[derive(Accounts)]
pub struct CloseCondPerp<'info> {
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

    /// CHECK: Verified inside `oracle::resolve_mark_price_1e6` when reading live Pyth data.
    pub perp_oracle: UncheckedAccount<'info>,
}

pub fn handler(
    ctx: Context<CloseCondPerp>,
    world: u8,
    sim_price_opt: Option<u64>,
) -> Result<()> {
    require!(
        world == WORLD_ALPHA || world == WORLD_OMEGA,
        SchismError::InvalidWorld
    );

    let epoch_key = ctx.accounts.epoch.key();
    let epoch = &mut ctx.accounts.epoch;
    require!(!epoch.resolved, SchismError::EpochAlreadyResolved);

    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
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

    let trader = &mut ctx.accounts.trader;
    let side = trader.position(world)?.side;
    let settled = settle_position_in_world(trader.position_mut(world)?, world_state, mark_price)?;

    let free = trader.free_balance_mut(world)?;
    *free = free
        .checked_add(settled.payout)
        .ok_or(SchismError::MathOverflow)?;

    emit!(PerpClosed {
        epoch: epoch_key,
        trader: ctx.accounts.owner.key(),
        world,
        side,
        exit_price: mark_price,
        raw_pnl: settled.raw_pnl,
        funding_pnl: settled.funding_pnl,
        payout: settled.payout,
        adl_haircut: settled.adl_haircut,
        house_vault_after: world_state.house_vault,
    });

    Ok(())
}
