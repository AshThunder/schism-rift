use anchor_lang::prelude::*;

use crate::errors::SchismError;
use crate::events::WorldLiquidated;
use crate::math::perp::{accrue_funding, execute_liquidation_in_world};
use crate::oracle::resolve_mark_price_1e6;
use crate::state::{EpochState, TraderAccount, WORLD_ALPHA, WORLD_OMEGA};

#[derive(Accounts)]
pub struct LiquidateInWorld<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,

    #[account(
        mut,
        seeds = [b"epoch", epoch.authority.as_ref(), &epoch.epoch_id.to_le_bytes()],
        bump = epoch.bump,
    )]
    pub epoch: Box<Account<'info, EpochState>>,

    #[account(
        mut,
        seeds = [b"trader", epoch.key().as_ref(), target_trader.owner.as_ref()],
        bump = target_trader.bump,
        has_one = epoch,
        constraint = target_trader.owner != keeper.key() @ SchismError::CannotSelfLiquidate,
    )]
    pub target_trader: Box<Account<'info, TraderAccount>>,

    #[account(
        init_if_needed,
        payer = keeper,
        space = 8 + TraderAccount::INIT_SPACE,
        seeds = [b"trader", epoch.key().as_ref(), keeper.key().as_ref()],
        bump,
    )]
    pub keeper_trader: Box<Account<'info, TraderAccount>>,

    /// CHECK: Verified inside `oracle::resolve_mark_price_1e6` when reading live Pyth data.
    pub perp_oracle: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

/// Permissionless liquidation inside a SINGLE world (`ALPHA` or `OMEGA`).
/// Opposite world position & free balance are completely untouched!
/// Penalty is strictly clamped to residual positive equity `min(mm_req, max(0, E_t))`.
pub fn handler(
    ctx: Context<LiquidateInWorld>,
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

    // Safe init guard for keeper's trader PDA
    let keeper_key = ctx.accounts.keeper.key();
    let keeper_trader = &mut ctx.accounts.keeper_trader;
    if keeper_trader.epoch == Pubkey::default() {
        keeper_trader.epoch = epoch_key;
        keeper_trader.owner = keeper_key;
        keeper_trader.bump = ctx.bumps.keeper_trader;
    } else {
        require_keys_eq!(keeper_trader.epoch, epoch_key, SchismError::Unauthorized);
        require_keys_eq!(keeper_trader.owner, keeper_key, SchismError::Unauthorized);
    }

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

    let target_owner = ctx.accounts.target_trader.owner;
    let liq = execute_liquidation_in_world(
        ctx.accounts.target_trader.position_mut(world)?,
        world_state,
        mark_price,
    )?;

    if liq.keeper_fee > 0 {
        let keeper_free = keeper_trader.free_balance_mut(world)?;
        *keeper_free = keeper_free
            .checked_add(liq.keeper_fee)
            .ok_or(SchismError::MathOverflow)?;
    }

    emit!(WorldLiquidated {
        epoch: epoch_key,
        trader: target_owner,
        keeper: keeper_key,
        world,
        mark_price,
        equity_at_liq: liq.equity_at_liq,
        margin_seized: liq.margin_seized,
        penalty_clamped: liq.penalty_clamped,
        keeper_fee: liq.keeper_fee,
        to_house: liq.to_house,
        total_liquidations: world_state.total_liquidations,
    });

    Ok(())
}
