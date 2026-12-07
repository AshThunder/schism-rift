use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::SchismError;
use crate::events::SplitMerged;
use crate::state::{EpochState, TraderAccount};

#[derive(Accounts)]
pub struct MergeSplit<'info> {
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

pub fn handler(ctx: Context<MergeSplit>, amount: u64) -> Result<()> {
    require!(amount > 0, SchismError::ZeroAmount);
    require!(
        !ctx.accounts.epoch.resolved,
        SchismError::EpochAlreadyResolved
    );

    let trader = &mut ctx.accounts.trader;
    require!(
        trader.free_alpha >= amount && trader.free_omega >= amount,
        SchismError::InsufficientFreeCollateral
    );
    require!(
        ctx.accounts.vault_token_account.amount >= amount,
        SchismError::VaultInsolvent
    );

    trader.free_alpha -= amount;
    trader.free_omega -= amount;
    ctx.accounts.epoch.total_split_supply = ctx
        .accounts
        .epoch
        .total_split_supply
        .checked_sub(amount)
        .ok_or(SchismError::MathOverflow)?;

    let authority_key = ctx.accounts.epoch.authority;
    let epoch_id_bytes = ctx.accounts.epoch.epoch_id.to_le_bytes();
    let bump = ctx.accounts.epoch.bump;
    let signer_seeds: &[&[&[u8]]] = &[&[b"epoch", authority_key.as_ref(), &epoch_id_bytes, &[bump]]];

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
        amount,
    )?;

    emit!(SplitMerged {
        epoch: ctx.accounts.epoch.key(),
        trader: ctx.accounts.owner.key(),
        amount,
        total_split_supply: ctx.accounts.epoch.total_split_supply,
        free_alpha: trader.free_alpha,
        free_omega: trader.free_omega,
    });

    Ok(())
}
