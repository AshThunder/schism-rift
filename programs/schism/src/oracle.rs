//! Zero-CPI Pyth Solana Receiver `PriceUpdateV2` deserializer.
//!
//! Byte layout verified live against Solana Devnet accounts (slot 530552028):
//! - Program owner: `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`
//! - SOL/USD: `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (`len = 134`)
//! - BTC/USD: `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` (`len = 134`)
//! - ETH/USD: `42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC` (`len = 134`)
//!
//! Exact offsets:
//! - `[0..8]`   : Anchor discriminator `22f123639d7ef4cd`
//! - `[8..40]`  : `write_authority: Pubkey` (32 bytes)
//! - `[40]`     : `verification_level` Borsh enum tag:
//!                - `0` => `Partial { num_signatures: u8 }` (`[41]`), `msg_offset = 42`
//!                - `1` => `Full`, `msg_offset = 41`
//! - `[off..off+32]`   : `feed_id: [u8; 32]`
//! - `[off+32..off+40]`: `price: i64` LE
//! - `[off+40..off+48]`: `conf: u64` LE
//! - `[off+48..off+52]`: `exponent: i32` LE
//! - `[off+52..off+60]`: `publish_time: i64` LE
//! - `[off+60..off+68]`: `prev_publish_time: i64` LE
//! - `[off+68..off+76]`: `ema_price: i64` LE
//! - `[off+76..off+84]`: `ema_conf: u64` LE
//! - `[off+84..off+92]`: `posted_slot: u64` LE
//! Total parsed for `Full`: `41 + 92 = 133` bytes (account allocated as `134` bytes).

use anchor_lang::prelude::*;
use crate::errors::SchismError;

/// Pyth Solana Receiver program ID: `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`.
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// Anchor account discriminator for `PriceUpdateV2` (`sha256("account:PriceUpdateV2")[..8]`).
pub const PRICE_UPDATE_V2_DISC: [u8; 8] = [0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd];

/// Minimum account size for `VerificationLevel::Full` (`41 + 92 = 133`).
pub const PRICE_UPDATE_V2_MIN_LEN_FULL: usize = 133;
/// Minimum account size for `VerificationLevel::Partial` (`42 + 92 = 134`).
pub const PRICE_UPDATE_V2_MIN_LEN_PARTIAL: usize = 134;

/// Maximum staleness accepted for live Devnet Pyth feeds (seconds; mainnet uses tighter window / Pyth Lazer).
pub const MAX_ORACLE_AGE_SECS: i64 = 180;
/// Maximum allowed clock skew into the future (seconds).
pub const MAX_ORACLE_FUTURE_SECS: i64 = 30;
/// Maximum allowed confidence interval width relative to price (`500` bps = `5.00%`).
pub const MAX_ORACLE_CONF_BPS: u128 = 500;
/// Target normalized USD price exponent (`-6`, i.e., `1e6` scale).
pub const TARGET_EXPONENT: i32 = -6;
/// Maximum absolute exponent shift when normalizing (`10^12`).
pub const MAX_EXPO_SHIFT: u32 = 12;

/// Bounds for simulated prices when `epoch.is_sim_mode == true` (`$0.001` to `$10,000,000`).
pub const MIN_SIM_PRICE_1E6: u64 = 1_000;
pub const MAX_SIM_PRICE_1E6: u64 = 10_000_000_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ParsedPriceUpdateV2 {
    pub write_authority: [u8; 32],
    pub is_full_verified: bool,
    pub num_signatures: u8,
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prev_publish_time: i64,
    pub ema_price: i64,
    pub ema_conf: u64,
    pub posted_slot: u64,
}

/// Zero-copy raw parser for Pyth `PriceUpdateV2` bytes.
pub fn parse_price_update_v2(data: &[u8]) -> Result<ParsedPriceUpdateV2> {
    require!(
        data.len() >= PRICE_UPDATE_V2_MIN_LEN_FULL,
        SchismError::InvalidOracleData
    );
    require!(
        data[0..8] == PRICE_UPDATE_V2_DISC,
        SchismError::InvalidOracleData
    );

    let mut write_authority = [0u8; 32];
    write_authority.copy_from_slice(&data[8..40]);

    let (is_full_verified, num_signatures, off) = match data[40] {
        0 => {
            require!(
                data.len() >= PRICE_UPDATE_V2_MIN_LEN_PARTIAL,
                SchismError::InvalidOracleData
            );
            (false, data[41], 42usize)
        }
        1 => (true, 0u8, 41usize),
        _ => return err!(SchismError::InvalidOracleData),
    };

    let mut feed_id = [0u8; 32];
    feed_id.copy_from_slice(&data[off..off + 32]);

    let price = i64::from_le_bytes(data[off + 32..off + 40].try_into().unwrap());
    let conf = u64::from_le_bytes(data[off + 40..off + 48].try_into().unwrap());
    let exponent = i32::from_le_bytes(data[off + 48..off + 52].try_into().unwrap());
    let publish_time = i64::from_le_bytes(data[off + 52..off + 60].try_into().unwrap());
    let prev_publish_time = i64::from_le_bytes(data[off + 60..off + 68].try_into().unwrap());
    let ema_price = i64::from_le_bytes(data[off + 68..off + 76].try_into().unwrap());
    let ema_conf = u64::from_le_bytes(data[off + 76..off + 84].try_into().unwrap());
    let posted_slot = u64::from_le_bytes(data[off + 84..off + 92].try_into().unwrap());

    Ok(ParsedPriceUpdateV2 {
        write_authority,
        is_full_verified,
        num_signatures,
        feed_id,
        price,
        conf,
        exponent,
        publish_time,
        prev_publish_time,
        ema_price,
        ema_conf,
        posted_slot,
    })
}

/// Normalize a strictly positive Pyth `(price, conf, exponent)` to `u64` at `1e6` USD scale,
/// enforcing `Full` verification, staleness, and confidence-interval bounds.
pub fn validate_and_normalize_1e6(
    parsed: &ParsedPriceUpdateV2,
    now_ts: i64,
    max_age_secs: i64,
) -> Result<u64> {
    require!(parsed.is_full_verified, SchismError::UnverifiedOraclePrice);
    require!(parsed.price > 0, SchismError::NonPositiveOraclePrice);

    // Staleness & future-timestamp bounds
    require!(
        parsed.publish_time <= now_ts.saturating_add(MAX_ORACLE_FUTURE_SECS),
        SchismError::StaleOraclePrice
    );
    let age = now_ts.saturating_sub(parsed.publish_time);
    require!(age <= max_age_secs, SchismError::StaleOraclePrice);

    // Confidence interval width check: conf / price <= MAX_ORACLE_CONF_BPS / 10_000
    let price_u128 = parsed.price as u128;
    let conf_lhs = (parsed.conf as u128)
        .checked_mul(10_000)
        .ok_or(SchismError::MathOverflow)?;
    let conf_rhs = price_u128
        .checked_mul(MAX_ORACLE_CONF_BPS)
        .ok_or(SchismError::MathOverflow)?;
    require!(conf_lhs <= conf_rhs, SchismError::OracleConfidenceTooWide);

    // Normalize exponent to 1e6 (target exponent = -6)
    let shift = parsed
        .exponent
        .checked_sub(TARGET_EXPONENT)
        .ok_or(SchismError::UnsupportedOracleExponent)?;

    let normalized: u128 = if shift == 0 {
        price_u128
    } else if shift > 0 {
        let s = shift as u32;
        require!(s <= MAX_EXPO_SHIFT, SchismError::UnsupportedOracleExponent);
        let factor = 10u128
            .checked_pow(s)
            .ok_or(SchismError::MathOverflow)?;
        price_u128
            .checked_mul(factor)
            .ok_or(SchismError::MathOverflow)?
    } else {
        let s = (-shift) as u32;
        require!(s <= MAX_EXPO_SHIFT, SchismError::UnsupportedOracleExponent);
        let factor = 10u128
            .checked_pow(s)
            .ok_or(SchismError::MathOverflow)?;
        price_u128 / factor
    };

    require!(normalized > 0, SchismError::NonPositiveOraclePrice);
    u64::try_from(normalized).map_err(|_| error!(SchismError::MathOverflow))
}

/// Read and validate a live on-chain Pyth `PriceUpdateV2` account normalized to `1e6` USD.
pub fn read_pyth_price_1e6(
    oracle_info: &AccountInfo,
    expected_feed: &Pubkey,
    now_ts: i64,
) -> Result<u64> {
    require_keys_eq!(
        oracle_info.key(),
        *expected_feed,
        SchismError::InvalidOracleAccount
    );
    require_keys_eq!(
        *oracle_info.owner,
        PYTH_RECEIVER_PROGRAM_ID,
        SchismError::InvalidOracleOwner
    );
    let data = oracle_info.try_borrow_data()?;
    let parsed = parse_price_update_v2(&data)?;
    validate_and_normalize_1e6(&parsed, now_ts, MAX_ORACLE_AGE_SECS)
}

/// Resolve mark price (`1e6` USD) respecting `is_sim_mode`:
/// - Live epoch (`!is_sim_mode`): rejects any `Some(sim_price)` and reads live Pyth `PriceUpdateV2`.
/// - Sim epoch (`is_sim_mode`): uses bounded `sim_price` if provided, otherwise reads live Pyth `PriceUpdateV2`.
pub fn resolve_mark_price_1e6(
    is_sim_mode: bool,
    sim_price_opt: Option<u64>,
    oracle_info: &AccountInfo,
    expected_feed: &Pubkey,
    now_ts: i64,
) -> Result<u64> {
    match sim_price_opt {
        Some(sim_p) => {
            require!(is_sim_mode, SchismError::SimPriceOnLiveEpoch);
            validate_sim_price(sim_p)?;
            Ok(sim_p)
        }
        None => read_pyth_price_1e6(oracle_info, expected_feed, now_ts),
    }
}

#[inline]
pub fn validate_sim_price(price_1e6: u64) -> Result<()> {
    require!(
        (MIN_SIM_PRICE_1E6..=MAX_SIM_PRICE_1E6).contains(&price_1e6),
        SchismError::InvalidSimPrice
    );
    Ok(())
}
