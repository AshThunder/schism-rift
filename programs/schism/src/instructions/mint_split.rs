use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::SchismError;
use crate::events::SplitMinted;
use crate::state::{EpochState, TraderAccount};

#[derive(Accounts)]
pub struct MintSplit<'info> {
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
        init_if_needed,
        payer = owner,
        space = 8 + TraderAccount::INIT_SPACE,
        seeds = [b"trader", epoch.key().as_ref(), owner.key().as_ref()],
        bump,
    )]
    pub trader: Box<Account<'info, TraderAccount>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<MintSplit>, amount: u64) -> Result<()> {
    require!(amount > 0, SchismError::ZeroAmount);
    let epoch = &mut ctx.accounts.epoch;
    require!(!epoch.resolved, SchismError::EpochAlreadyResolved);

    let clock = Clock::get()?;
    require!(clock.unix_timestamp < epoch.end_ts, SchismError::EpochEnded);

    // Safe initialization guard for `init_if_needed`
    let epoch_key = epoch.key();
    let owner_key = ctx.accounts.owner.key();
    let trader = &mut ctx.accounts.trader;
    if trader.epoch == Pubkey::default() {
        trader.epoch = epoch_key;
        trader.owner = owner_key;
        trader.bump = ctx.bumps.trader;
    } else {
        require_keys_eq!(trader.epoch, epoch_key, SchismError::Unauthorized);
        require_keys_eq!(trader.owner, owner_key, SchismError::Unauthorized);
    }

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.owner_token_account.to_account_info(),
                to: ctx.accounts.vault_token_account.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )?;

    trader.free_alpha = trader
        .free_alpha
        .checked_add(amount)
        .ok_or(SchismError::MathOverflow)?;
    trader.free_omega = trader
        .free_omega
        .checked_add(amount)
        .ok_or(SchismError::MathOverflow)?;
    epoch.total_split_supply = epoch
        .total_split_supply
        .checked_add(amount)
        .ok_or(SchismError::MathOverflow)?;

    emit!(SplitMinted {
        epoch: epoch_key,
        trader: owner_key,
        amount,
        total_split_supply: epoch.total_split_supply,
        free_alpha: trader.free_alpha,
        free_omega: trader.free_omega,
    });

    Ok(())
}
