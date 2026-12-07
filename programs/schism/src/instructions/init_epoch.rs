use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::errors::SchismError;
use crate::events::EpochInitialized;
use crate::math::pm_amm::init_symmetric_pool;
use crate::state::{
    EVENT_BTC_GT_STRIKE, EVENT_SOL_PCT_GT_ETH_PCT, EpochState, MAX_BASE_FEE_BPS,
    MAX_IMBALANCE_FEE_BPS, MAX_LATE_FEE_BPS, MIN_LIVE_EPOCH_SECS, WORLD_PENDING, WorldState,
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct InitEpochParams {
    pub epoch_id: u64,
    /// `0 = BTC > K`, `1 = SOL_PCT > ETH_PCT`.
    pub event_kind: u8,
    pub event_feed_a: Pubkey,
    pub event_feed_b: Pubkey,
    pub perp_feed: Pubkey,
    /// Normalized `1e6` USD strike (or `1_000_000` parity ratio for `event_kind == 1`).
    pub strike_price: i64,
    /// Initial event feed A price (`1e6`), required `> 0` for `event_kind == 1`.
    pub start_event_price_a: u64,
    /// Initial event feed B price (`1e6`), required `> 0` for `event_kind == 1`.
    pub start_event_price_b: u64,
    /// Epoch length in seconds (`>= 300` for live mode, `>= 1` for sim mode).
    pub duration_secs: i64,
    /// Immutable demo toggle permitting bounded simulated mark prices for `TURBO SIM`.
    pub is_sim_mode: bool,
    /// Initial collateral backing BOTH ALPHA and OMEGA house vaults (complete sets).
    pub initial_house_vault: u64,
    /// Initial symmetric collateral reserve `x0 = y0` seeding the dynamic pm-AMM Rift.
    pub initial_pool_reserve: u64,
    /// Minimum remaining time floor in seconds (`>= 1`, `<= duration_secs`).
    pub tau_min: u64,
    /// Base Rift swap fee in bps (default `0`, matching PREDICT's 0% YES <-> NO swap).
    pub base_fee_bps: u16,
    /// Max anti-stale-oracle surge fee in bps during final 30 seconds before collapse.
    pub late_fee_max_bps: u16,
    /// Hard cap on `|long_oi - short_oi|` per world.
    pub max_net_oi: u128,
    /// Steep skew-funding rate slope in bps/hr at 100% skew.
    pub skew_k_bps: u64,
    /// Dynamic entry fee in bps of worsening notional credited to `house_vault`.
    pub imbalance_fee_bps: u16,
}

#[derive(Accounts)]
#[instruction(params: InitEpochParams)]
pub struct InitEpoch<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub collateral_mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = authority_token_account.mint == collateral_mint.key(),
        constraint = authority_token_account.owner == authority.key(),
    )]
    pub authority_token_account: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = authority,
        space = 8 + EpochState::INIT_SPACE,
        seeds = [b"epoch", authority.key().as_ref(), &params.epoch_id.to_le_bytes()],
        bump,
    )]
    pub epoch: Box<Account<'info, EpochState>>,

    #[account(
        init,
        payer = authority,
        seeds = [b"vault", epoch.key().as_ref()],
        bump,
        token::mint = collateral_mint,
        token::authority = epoch,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handler(ctx: Context<InitEpoch>, params: InitEpochParams) -> Result<()> {
    require!(
        params.event_kind == EVENT_BTC_GT_STRIKE || params.event_kind == EVENT_SOL_PCT_GT_ETH_PCT,
        SchismError::InvalidEventKind
    );
    require!(params.strike_price > 0, SchismError::InvalidStrikePrice);
    if params.event_kind == EVENT_SOL_PCT_GT_ETH_PCT {
        require!(
            params.start_event_price_a > 0 && params.start_event_price_b > 0,
            SchismError::InvalidStrikePrice
        );
    }

    if params.is_sim_mode {
        require!(params.duration_secs >= 1, SchismError::InvalidEpochDuration);
    } else {
        require!(
            params.duration_secs >= MIN_LIVE_EPOCH_SECS,
            SchismError::InvalidEpochDuration
        );
    }

    require!(
        params.tau_min >= 1 && params.tau_min <= params.duration_secs as u64,
        SchismError::InvalidTauMin
    );
    require!(
        params.base_fee_bps <= MAX_BASE_FEE_BPS
            && params.late_fee_max_bps <= MAX_LATE_FEE_BPS
            && params.imbalance_fee_bps <= MAX_IMBALANCE_FEE_BPS,
        SchismError::InvalidFeeConfig
    );
    require!(
        params.initial_house_vault > 0 && params.initial_pool_reserve > 0 && params.max_net_oi > 0,
        SchismError::ZeroAmount
    );

    let total_seed = params
        .initial_house_vault
        .checked_add(params.initial_pool_reserve)
        .ok_or(SchismError::MathOverflow)?;

    let clock = Clock::get()?;
    let start_ts = clock.unix_timestamp;
    let end_ts = start_ts
        .checked_add(params.duration_secs)
        .ok_or(SchismError::MathOverflow)?;

    let rift = init_symmetric_pool(
        params.initial_pool_reserve,
        start_ts,
        end_ts,
        params.tau_min,
        params.base_fee_bps,
        params.late_fee_max_bps,
    )?;

    // Transfer exact complete-set backing into PrismVault
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.authority_token_account.to_account_info(),
                to: ctx.accounts.vault_token_account.to_account_info(),
                authority: ctx.accounts.authority.to_account_info(),
            },
        ),
        total_seed,
    )?;

    let make_world = || WorldState {
        house_vault: params.initial_house_vault,
        long_oi: 0,
        short_oi: 0,
        max_net_oi: params.max_net_oi,
        cum_funding_long: 0,
        cum_funding_short: 0,
        last_funding_ts: start_ts,
        skew_k_bps: params.skew_k_bps,
        imbalance_fee_bps: params.imbalance_fee_bps,
        total_liquidations: 0,
    };

    let epoch_key = ctx.accounts.epoch.key();
    let epoch = &mut ctx.accounts.epoch;
    epoch.authority = ctx.accounts.authority.key();
    epoch.epoch_id = params.epoch_id;
    epoch.collateral_mint = ctx.accounts.collateral_mint.key();
    epoch.vault_token_account = ctx.accounts.vault_token_account.key();
    epoch.event_kind = params.event_kind;
    epoch.event_feed_a = params.event_feed_a;
    epoch.event_feed_b = params.event_feed_b;
    epoch.perp_feed = params.perp_feed;
    epoch.strike_price = params.strike_price;
    epoch.start_event_price_a = params.start_event_price_a;
    epoch.start_event_price_b = params.start_event_price_b;
    epoch.start_ts = start_ts;
    epoch.end_ts = end_ts;
    epoch.is_sim_mode = params.is_sim_mode;
    epoch.total_split_supply = total_seed;
    epoch.total_claimed = 0;
    epoch.resolved = false;
    epoch.winning_world = WORLD_PENDING;
    epoch.terminal_perp_price = 0;
    epoch.terminal_event_price = 0;
    epoch.bump = ctx.bumps.epoch;
    epoch.vault_bump = ctx.bumps.vault_token_account;
    epoch.rift = rift;
    epoch.world_alpha = make_world();
    epoch.world_omega = make_world();

    emit!(EpochInitialized {
        epoch: epoch_key,
        authority: epoch.authority,
        epoch_id: epoch.epoch_id,
        collateral_mint: epoch.collateral_mint,
        event_kind: epoch.event_kind,
        strike_price: epoch.strike_price,
        start_ts: epoch.start_ts,
        end_ts: epoch.end_ts,
        is_sim_mode: epoch.is_sim_mode,
        initial_house_vault: params.initial_house_vault,
        initial_pool_reserve: params.initial_pool_reserve,
        l0: epoch.rift.l0,
        l_eff: epoch.rift.l_eff,
    });

    Ok(())
}
