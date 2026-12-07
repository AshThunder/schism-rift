//! **SCHISM: RIFT** — Conditional Split-Reality Perpetuals on Paradigm's dynamic pm-AMM.
//!
//! Splits 1 SPL collateral token into 1 `ALPHA` claim (event TRUE) + 1 `OMEGA` claim
//! (event FALSE). Each conditional world runs an isolated 1x–50x perpetual market with
//! steep skew funding, dynamic entry-imbalance fees, residual-equity liquidation clamps,
//! and strict ADL-capped house vaults. Free margin teleports across timelines via an
//! embedded fixed-point (`i128`, zero floats) Paradigm dynamic Gaussian `pm-AMM` with
//! `sqrt(T - t)` liquidity shrink and anti-stale-oracle final-30s surge fees.

use anchor_lang::prelude::*;

pub mod errors;
pub mod events;
pub mod instructions;
pub mod math;
pub mod oracle;
pub mod state;

#[cfg(test)]
mod unit_tests;

use instructions::*;

declare_id!("8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb");

#[program]
pub mod schism {
    use super::*;

    /// Initialize an epoch PDA, PrismVault SPL token account, two isolated perp worlds,
    /// and a symmetric Paradigm dynamic Gaussian `pm-AMM` Rift pool.
    pub fn init_epoch(ctx: Context<InitEpoch>, params: InitEpochParams) -> Result<()> {
        instructions::init_epoch::handler(ctx, params)
    }

    /// Deposit `amount` real SPL collateral into `PrismVault` to mint `+amount` free `ALPHA`
    /// and `+amount` free `OMEGA` claims (exact 1:1 complete set).
    pub fn mint_split(ctx: Context<MintSplit>, amount: u64) -> Result<()> {
        instructions::mint_split::handler(ctx, amount)
    }

    /// Burn `amount` free `ALPHA` and `amount` free `OMEGA` claims pre-collapse to redeem
    /// `amount` real SPL collateral 1:1.
    pub fn merge_split(ctx: Context<MergeSplit>, amount: u64) -> Result<()> {
        instructions::merge_split::handler(ctx, amount)
    }

    /// Open an isolated 1x–50x conditional perpetual position inside `world` (`1=ALPHA`, `2=OMEGA`).
    pub fn open_cond_perp(
        ctx: Context<OpenCondPerp>,
        world: u8,
        side: i8,
        margin: u64,
        leverage_x: u16,
        sim_price_opt: Option<u64>,
    ) -> Result<()> {
        instructions::open_cond_perp::handler(ctx, world, side, margin, leverage_x, sim_price_opt)
    }

    /// Close an active conditional perpetual position with steep skew-funding settlement and
    /// strict ADL cap (`payout <= margin + house_vault`).
    pub fn close_cond_perp(
        ctx: Context<CloseCondPerp>,
        world: u8,
        sim_price_opt: Option<u64>,
    ) -> Result<()> {
        instructions::close_cond_perp::handler(ctx, world, sim_price_opt)
    }

    /// Teleport **free** margin across the shrinking Paradigm `pm-AMM` Rift from `from_world`
    /// into the opposite world, optionally topping up an active target perp position atomically.
    pub fn teleport_margin(
        ctx: Context<TeleportMargin>,
        from_world: u8,
        amount_in: u64,
        min_amount_out: u64,
        auto_top_up_target_pos: bool,
        sim_price_opt: Option<u64>,
    ) -> Result<()> {
        instructions::teleport_margin::handler(
            ctx,
            from_world,
            amount_in,
            min_amount_out,
            auto_top_up_target_pos,
            sim_price_opt,
        )
    }

    /// Permissionlessly liquidate an underwater position in `world` (`ALPHA` or `OMEGA`),
    /// leaving the opposite timeline completely untouched and clamping penalty to positive equity.
    pub fn liquidate_in_world(
        ctx: Context<LiquidateInWorld>,
        world: u8,
        sim_price_opt: Option<u64>,
    ) -> Result<()> {
        instructions::liquidate_in_world::handler(ctx, world, sim_price_opt)
    }

    /// Collapse the epoch wavefunction at `t >= end_ts` (or early by authority in sim mode),
    /// resolving `winning_world` (`ALPHA` vs `OMEGA`) and snapshotting terminal mark prices.
    pub fn collapse_epoch(
        ctx: Context<CollapseEpoch>,
        sim_event_price_opt: Option<i64>,
        sim_perp_price_opt: Option<u64>,
    ) -> Result<()> {
        instructions::collapse_epoch::handler(ctx, sim_event_price_opt, sim_perp_price_opt)
    }

    /// Settle surviving-world open position (if active) at `terminal_perp_price` and redeem
    /// `free_{w*}` 1:1 to real SPL collateral.
    pub fn claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
        instructions::claim_payout::handler(ctx)
    }
}
