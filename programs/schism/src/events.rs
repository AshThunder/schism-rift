use anchor_lang::prelude::*;

#[event]
pub struct EpochInitialized {
    pub epoch: Pubkey,
    pub authority: Pubkey,
    pub epoch_id: u64,
    pub collateral_mint: Pubkey,
    pub event_kind: u8,
    pub strike_price: i64,
    pub start_ts: i64,
    pub end_ts: i64,
    pub is_sim_mode: bool,
    pub initial_house_vault: u64,
    pub initial_pool_reserve: u64,
    pub l0: u128,
    pub l_eff: u128,
}

#[event]
pub struct SplitMinted {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub amount: u64,
    pub total_split_supply: u64,
    pub free_alpha: u64,
    pub free_omega: u64,
}

#[event]
pub struct SplitMerged {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub amount: u64,
    pub total_split_supply: u64,
    pub free_alpha: u64,
    pub free_omega: u64,
}

#[event]
pub struct PerpOpened {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub world: u8,
    pub side: i8,
    pub gross_margin: u64,
    pub net_margin: u64,
    pub entry_fee: u64,
    pub size_notional: u128,
    pub leverage_bps: u32,
    pub entry_price: u64,
    pub liq_price: u64,
    pub long_oi: u128,
    pub short_oi: u128,
}

#[event]
pub struct PerpClosed {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub world: u8,
    pub side: i8,
    pub exit_price: u64,
    pub raw_pnl: i128,
    pub funding_pnl: i128,
    pub payout: u64,
    pub adl_haircut: u64,
    pub house_vault_after: u64,
}

#[event]
pub struct MarginTeleported {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub from_world: u8,
    pub to_world: u8,
    pub amount_in: u64,
    pub fee_in: u64,
    pub fee_bps: u16,
    pub amount_out: u64,
    pub auto_topped_up: bool,
    pub new_target_margin: u64,
    pub new_target_liq_price: u64,
    pub spot_p_alpha_1e9: i128,
    pub l_eff_after: u128,
    pub reserve_alpha_after: u128,
    pub reserve_omega_after: u128,
}

#[event]
pub struct WorldLiquidated {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub keeper: Pubkey,
    pub world: u8,
    pub mark_price: u64,
    pub equity_at_liq: i128,
    pub margin_seized: u64,
    pub penalty_clamped: u64,
    pub keeper_fee: u64,
    pub to_house: u64,
    pub total_liquidations: u32,
}

#[event]
pub struct EpochCollapsed {
    pub epoch: Pubkey,
    pub epoch_id: u64,
    pub winning_world: u8,
    pub terminal_event_price: i64,
    pub terminal_perp_price: i64,
    pub strike_price: i64,
    pub collapsed_at: i64,
}

#[event]
pub struct PayoutClaimed {
    pub epoch: Pubkey,
    pub trader: Pubkey,
    pub winning_world: u8,
    pub settled_pos_payout: u64,
    pub adl_haircut: u64,
    pub total_payout: u64,
    pub total_claimed_epoch: u64,
}
