use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::SchismError;
use crate::events::PayoutClaimed;
use crate::math::perp::settle_position_in_world;
use crate::state::{EpochState, TraderAccount, WORLD_ALPHA, WORLD_OMEGA};

#[derive(Accounts)]
pub struct ClaimPayout<'info> {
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
        address = epoch.vault_token_account,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = owner_token_account.mint == epoch.collateral_mint,
        constraint = owner_token_account.owner == owner.key(),
    )]
    pub owner_token_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [b"trader", epoch.key().as_ref(), owner.key().as_ref()],
        bump = trader.bump,
        has_one = epoch,
        has_one = owner,
    )]
    pub trader: Box<Account<'info, TraderAccount>>,

    pub token_program: Program<'info, Token>,
}

/// Settle any remaining open position in the surviving world (`winning_world`) at
/// `terminal_perp_price` (ADL-capped), discard the collapsed losing world, and redeem
/// `free_{w*}` 1:1 into real SPL collateral from `vault_token_account`.
pub fn handler(ctx: Context<ClaimPayout>) -> Result<()> {
    let epoch_key = ctx.accounts.epoch.key();
    require!(ctx.accounts.epoch.resolved, SchismError::EpochNotResolved);
    require!(!ctx.accounts.trader.claimed, SchismError::AlreadyClaimed);

    let winning_world = ctx.accounts.epoch.winning_world;
    require!(
        winning_world == WORLD_ALPHA || winning_world == WORLD_OMEGA,
        SchismError::InvalidWorld
    );
    let losing_world = if winning_world == WORLD_ALPHA {
        WORLD_OMEGA
    } else {
        WORLD_ALPHA
    };
    let terminal_perp_price = u64::try_from(ctx.accounts.epoch.terminal_perp_price)
        .map_err(|_| error!(SchismError::NonPositiveOraclePrice))?;

    let mut settled_pos_payout = 0u64;
    let mut adl_haircut = 0u64;

    // Auto-settle open position in the winning timeline
    if ctx.accounts.trader.position(winning_world)?.active {
        let world_state = ctx.accounts.epoch.world_mut(winning_world)?;
        let res = settle_position_in_world(
            ctx.accounts.trader.position_mut(winning_world)?,
            world_state,
            terminal_perp_price,
        )?;
        settled_pos_payout = res.payout;
        adl_haircut = res.adl_haircut;

        let free_win = ctx.accounts.trader.free_balance_mut(winning_world)?;
        *free_win = free_win
            .checked_add(res.payout)
            .ok_or(SchismError::MathOverflow)?;
    }

    // Clear collapsed losing world position (worthless after wavefunction collapse)
    let lose_pos = ctx.accounts.trader.position_mut(losing_world)?;
    lose_pos.active = false;
    lose_pos.margin = 0;
    lose_pos.size_notional = 0;
    lose_pos.liq_price = 0;

    let total_payout = ctx.accounts.trader.free_balance(winning_world)?;
    ctx.accounts.trader.free_alpha = 0;
    ctx.accounts.trader.free_omega = 0;
    ctx.accounts.trader.claimed = true;

    require!(
        ctx.accounts.vault_token_account.amount >= total_payout,
        SchismError::VaultInsolvent
    );

    if total_payout > 0 {
        let authority_key = ctx.accounts.epoch.authority;
        let epoch_id_bytes = ctx.accounts.epoch.epoch_id.to_le_bytes();
        let bump = ctx.accounts.epoch.bump;
        let signer_seeds: &[&[&[u8]]] =
            &[&[b"epoch", authority_key.as_ref(), &epoch_id_bytes, &[bump]]];

        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault_token_account.to_account_info(),
                    to: ctx.accounts.owner_token_account.to_account_info(),
                    authority: ctx.accounts.epoch.to_account_info(),
                },
                signer_seeds,
            ),
            total_payout,
        )?;

        ctx.accounts.epoch.total_claimed = ctx
            .accounts
            .epoch
            .total_claimed
            .checked_add(total_payout)
            .ok_or(SchismError::MathOverflow)?;
    }

    emit!(PayoutClaimed {
        epoch: epoch_key,
        trader: ctx.accounts.owner.key(),
        winning_world,
        settled_pos_payout,
        adl_haircut,
        total_payout,
        total_claimed_epoch: ctx.accounts.epoch.total_claimed,
    });

    Ok(())
}
