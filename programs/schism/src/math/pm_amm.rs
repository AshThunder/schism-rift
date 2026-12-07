//! Paradigm Dynamic Gaussian Prediction Market AMM (`pm-AMM`).
//!
//! Curve invariant:
//!   `f(x, y; L_eff) = (y - x) * Phi(z) + L_eff * phi(z) - y <= 0`,  `z = (y - x) / L_eff`
//!
//! Cancellation-free algebraic equivalence using `g(u) = u * Phi(u) + phi(u)`:
//!   `f(x, y; L_eff) <= 0   <=>   min(x, y) >= L_eff * g(-|y - x| / L_eff)`
//!   `y / L_eff = g(z)`     and   `x / L_eff = g(-z)`
//!
//! Every swap rounds `amount_out` strictly **DOWN** (against the trader) and verifies
//! the post-swap pool invariant `f(x', y'; L_eff) <= 0`.
//!
//! Dynamic liquidity shrink retires `(1 - alpha) * (x, y)` into `(escrow_alpha, escrow_omega)`
//! with `alpha = sqrt(rem(t2) / rem(t1))`, preserving spot probability `P_alpha = Phi((y - x)/L_eff)`
//! AND exact total reserve conservation `x + escrow_alpha == const`, `y + escrow_omega == const`.

use anchor_lang::prelude::*;
use crate::errors::SchismError;
use crate::math::gaussian::{
    cdf_lut_eval, g_lut_eval, g_neg_lut_eval, isqrt_u128, LUT_RATIO, LUT_SCALE, PHI_ZERO_LUT,
    SCALE_U128,
};
use crate::state::{LATE_FEE_WINDOW_SECS, MAX_TOTAL_RIFT_FEE_BPS, RiftPool};

/// Scale used for dynamic shrink multiplier `alpha` (`1e12`).
/// For `rem <= 10^10`s (317 years), `rem * ALPHA_SCALE^2 <= 10^34 << u128::MAX (3.4e38)`.
pub const ALPHA_SCALE: u128 = 1_000_000_000_000;

/// Safe symmetric swap skew limit (`|z'| <= 5.8` sigma -> `P in [3.3e-9, 1 - 3.3e-9]`),
/// eliminating tail-clamp precision loss and round-trip arbitrage.
pub const Z_SWAP_MAX_LUT: i128 = 5_800_000_000_000;

const NEWTON_ITERS: usize = 8;
const BISECTION_ITERS: usize = 64;

#[inline]
pub fn div_ceil_u128(a: u128, b: u128) -> Result<u128> {
    require!(b > 0, SchismError::MathOverflow);
    if a == 0 {
        return Ok(0);
    }
    Ok((a - 1) / b + 1)
}

/// Effective remaining seconds floored by `tau_min >= 1`.
#[inline]
pub fn remaining_tau(ts: i64, end_ts: i64, tau_min: u64) -> u64 {
    let floor = tau_min.max(1);
    if ts >= end_ts {
        floor
    } else {
        let diff = (end_ts - ts) as u64;
        diff.max(floor)
    }
}

/// Initialize a symmetric `P_alpha = 0.50` (`x0 = y0 = reserve`) dynamic pm-AMM pool.
/// Rounds `l_eff` DOWN so `invariant_holds(reserve, reserve, l_eff)` is guaranteed true.
pub fn init_symmetric_pool(
    reserve: u64,
    start_ts: i64,
    end_ts: i64,
    tau_min: u64,
    base_fee_bps: u16,
    late_fee_max_bps: u16,
) -> Result<RiftPool> {
    require!(reserve > 0, SchismError::ZeroAmount);
    require!(tau_min >= 1, SchismError::InvalidTauMin);

    let r = reserve as u128;
    // At x = y = r, z = 0: L_eff * phi(0) <= r  =>  L_eff = floor(r * LUT_SCALE / PHI_ZERO_LUT)
    let l_eff = r
        .checked_mul(LUT_SCALE as u128)
        .ok_or(SchismError::MathOverflow)?
        / (PHI_ZERO_LUT as u128);
    require!(l_eff > 0, SchismError::RiftLiquidityExhausted);

    let d0 = remaining_tau(start_ts, end_ts, tau_min) as u128;
    let sqrt_d0_scaled = isqrt_u128(
        d0.checked_mul(SCALE_U128)
            .and_then(|v| v.checked_mul(SCALE_U128))
            .ok_or(SchismError::MathOverflow)?,
    )
    .max(1);
    let l0 = l_eff
        .checked_mul(SCALE_U128)
        .ok_or(SchismError::MathOverflow)?
        / sqrt_d0_scaled;

    let pool = RiftPool {
        reserve_alpha: r,
        reserve_omega: r,
        escrow_alpha: 0,
        escrow_omega: 0,
        l0,
        l_eff,
        tau_min,
        last_accrual_ts: start_ts,
        total_rift_volume: 0,
        base_fee_bps,
        late_fee_max_bps,
    };

    require!(
        invariant_holds(pool.reserve_alpha, pool.reserve_omega, pool.l_eff)?,
        SchismError::RiftInvariantViolation
    );

    Ok(pool)
}

/// Strictly conservative invariant check: `f(x, y; L_eff) <= 0`.
/// Uses exact cancellation-free form: `min(x, y) >= ceil(L_eff * g(-floor(|y - x| / L_eff)))`.
pub fn invariant_holds(x: u128, y: u128, l_eff: u128) -> Result<bool> {
    if l_eff == 0 {
        return Ok(true);
    }
    let min_xy = x.min(y);
    let diff = x.abs_diff(y);
    // Floor az_lut => conservative (larger) g_neg(az_lut)
    let az_lut_u128 = diff
        .checked_mul(LUT_SCALE as u128)
        .ok_or(SchismError::MathOverflow)?
        / l_eff;
    let az_lut = i128::try_from(az_lut_u128).unwrap_or(i128::MAX);
    let g_neg = g_neg_lut_eval(az_lut) as u128;
    let req_min = div_ceil_u128(
        l_eff.checked_mul(g_neg).ok_or(SchismError::MathOverflow)?,
        LUT_SCALE as u128,
    )?;
    Ok(min_xy >= req_min)
}

/// Spot probability `P_alpha = Phi((y - x) / L_eff)` scaled by `1e9` (`SCALE`).
pub fn spot_prob_alpha_1e9(x: u128, y: u128, l_eff: u128) -> Result<i128> {
    require!(l_eff > 0, SchismError::RiftLiquidityExhausted);
    let diff_abs = x.abs_diff(y);
    let az_lut_u128 = diff_abs
        .checked_mul(LUT_SCALE as u128)
        .ok_or(SchismError::MathOverflow)?
        / l_eff;
    let az_lut = i128::try_from(az_lut_u128.min((i128::MAX as u128) / 2)).unwrap_or(i128::MAX / 2);
    let z_lut = if y >= x { az_lut } else { -az_lut };
    let p_lut = cdf_lut_eval(z_lut);
    Ok((p_lut + LUT_RATIO / 2) / LUT_RATIO)
}

/// Compute dynamic Rift fee bps combining `base_fee_bps` and linear anti-stale-oracle
/// surge over the final 30 seconds before `end_ts`.
#[inline]
pub fn compute_rift_fee_bps(pool: &RiftPool, now_ts: i64, end_ts: i64) -> u16 {
    let rem = end_ts.saturating_sub(now_ts);
    let late_fee = if rem < LATE_FEE_WINDOW_SECS && pool.late_fee_max_bps > 0 {
        let elapsed = (LATE_FEE_WINDOW_SECS - rem.max(0)) as u128;
        ((pool.late_fee_max_bps as u128) * elapsed / (LATE_FEE_WINDOW_SECS as u128)) as u16
    } else {
        0
    };
    pool.base_fee_bps
        .saturating_add(late_fee)
        .min(MAX_TOTAL_RIFT_FEE_BPS)
}

/// Dynamically shrink active curve reserves `(x, y)` and `l_eff` by `alpha = sqrt(rem2 / rem1)`,
/// parking retired liquidity into `(escrow_alpha, escrow_omega)`.
///
/// Rounding:
/// - `new_x = ceil(x * alpha / ALPHA_SCALE).min(x)`
/// - `new_y = ceil(y * alpha / ALPHA_SCALE).min(y)`
/// - `new_l = floor(l_eff * alpha / ALPHA_SCALE).max(1)`
///
/// Guarantees:
/// 1. `new_x + new_escrow_x == old_x + old_escrow_x` (exact)
/// 2. `new_y + new_escrow_y == old_y + old_escrow_y` (exact)
/// 3. `new_x / new_l >= old_x / old_l` & `new_y / new_l >= old_y / old_l` => invariant strictly preserved!
/// 4. Spot probability `P_alpha = Phi((y - x) / L_eff)` preserved up to single-unit discretization.
pub fn accrue_dynamic_shrink(pool: &mut RiftPool, now_ts: i64, end_ts: i64) -> Result<(u128, u128)> {
    if now_ts <= pool.last_accrual_ts {
        return Ok((0, 0));
    }

    let r1 = remaining_tau(pool.last_accrual_ts, end_ts, pool.tau_min) as u128;
    let r2 = remaining_tau(now_ts, end_ts, pool.tau_min) as u128;
    pool.last_accrual_ts = now_ts;

    if r2 >= r1 {
        return Ok((0, 0));
    }

    // alpha = floor(sqrt(r2 * ALPHA_SCALE^2 / r1))
    let num = r2
        .checked_mul(ALPHA_SCALE)
        .and_then(|v| v.checked_mul(ALPHA_SCALE))
        .ok_or(SchismError::MathOverflow)?;
    let alpha = isqrt_u128(num / r1);

    let new_x = div_ceil_u128(
        pool.reserve_alpha
            .checked_mul(alpha)
            .ok_or(SchismError::MathOverflow)?,
        ALPHA_SCALE,
    )?
    .min(pool.reserve_alpha);
    let new_y = div_ceil_u128(
        pool.reserve_omega
            .checked_mul(alpha)
            .ok_or(SchismError::MathOverflow)?,
        ALPHA_SCALE,
    )?
    .min(pool.reserve_omega);
    let new_l = (pool
        .l_eff
        .checked_mul(alpha)
        .ok_or(SchismError::MathOverflow)?
        / ALPHA_SCALE)
        .max(1);

    let retired_x = pool
        .reserve_alpha
        .checked_sub(new_x)
        .ok_or(SchismError::MathOverflow)?;
    let retired_y = pool
        .reserve_omega
        .checked_sub(new_y)
        .ok_or(SchismError::MathOverflow)?;

    pool.reserve_alpha = new_x;
    pool.reserve_omega = new_y;
    pool.escrow_alpha = pool
        .escrow_alpha
        .checked_add(retired_x)
        .ok_or(SchismError::MathOverflow)?;
    pool.escrow_omega = pool
        .escrow_omega
        .checked_add(retired_y)
        .ok_or(SchismError::MathOverflow)?;
    pool.l_eff = new_l;

    Ok((retired_x, retired_y))
}

/// Solve `g(u) = t_lut` on `[-Z_SWAP_MAX_LUT, +Z_SWAP_MAX_LUT]`, returning the largest
/// `u_lo` such that `g_lut_eval(u_lo) <= t_lut` (rounded DOWN against the trader).
///
/// Uses up to 8 bracketed Newton-Raphson iterations (`g'(u) = Phi(u) > 0`), seamlessly
/// finishing with exact bisection fallback so convergence is 100% guaranteed for every input.
pub fn solve_g_lower(t_lut: i128) -> Result<i128> {
    let g_min = g_lut_eval(-Z_SWAP_MAX_LUT);
    let g_max = g_lut_eval(Z_SWAP_MAX_LUT);
    require!(
        t_lut >= g_min && t_lut <= g_max,
        SchismError::RiftSkewLimitExceeded
    );

    if t_lut == g_min {
        return Ok(-Z_SWAP_MAX_LUT);
    }
    if t_lut == g_max {
        return Ok(Z_SWAP_MAX_LUT);
    }

    let mut lo: i128 = -Z_SWAP_MAX_LUT;
    let mut hi: i128 = Z_SWAP_MAX_LUT;

    // Smart initial guess: for t >= phi(0), g(u) ~= u (asymptote); for t < phi(0), start near 0.
    let mut u: i128 = if t_lut >= PHI_ZERO_LUT {
        (t_lut - PHI_ZERO_LUT).clamp(lo, hi)
    } else {
        // Linear chord from (0, phi(0)) downward
        (-2 * (PHI_ZERO_LUT - t_lut)).clamp(lo, hi)
    };

    // Bracketed Newton-Raphson (6-8 steps typically converge to 1e-12 precision)
    for _ in 0..NEWTON_ITERS {
        let gu = g_lut_eval(u);
        if gu <= t_lut {
            lo = u;
        } else {
            hi = u;
        }
        if hi - lo <= 1 {
            return Ok(lo);
        }

        let deriv = cdf_lut_eval(u); // g'(u) = Phi(u) in LUT_SCALE
        if deriv <= 1 {
            // Very flat tail: jump to midpoint
            u = lo + (hi - lo) / 2;
            continue;
        }
        let diff = gu - t_lut; // signed
        let step_num = diff.checked_mul(LUT_SCALE);
        let next = match step_num {
            Some(n) => u - n / deriv,
            None => lo + (hi - lo) / 2,
        };

        // Keep strictly inside bracket; otherwise bisect
        if next > lo && next < hi {
            u = next;
        } else {
            u = lo + (hi - lo) / 2;
        }
    }

    // Guaranteed bisection fallback to exact 1-unit `LUT_SCALE` (`1e-12`) lower bracket
    for _ in 0..BISECTION_ITERS {
        if hi - lo <= 1 {
            break;
        }
        let mid = lo + (hi - lo) / 2;
        if g_lut_eval(mid) <= t_lut {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    Ok(lo)
}

#[derive(Clone, Copy, Debug)]
pub struct SwapQuote {
    pub fee_bps: u16,
    pub fee_in: u64,
    pub effective_in: u64,
    pub amount_out: u64,
    pub new_reserve_alpha: u128,
    pub new_reserve_omega: u128,
}

/// Execute a dynamic `ALPHA <-> OMEGA` swap on `pool` at timestamp `now_ts`.
///
/// Steps:
/// 1. Shrink active liquidity via `accrue_dynamic_shrink`.
/// 2. Compute `base_fee_bps + late_30s_surge_bps`, deduct `fee_in = ceil(amount_in * fee_bps / 10_000)`,
///    and park `fee_in` in `escrow_{from_world}`.
/// 3. Solve `g(u') = in_new / L_eff` via `solve_g_lower` (rounded DOWN).
/// 4. Compute `out_new = ceil(L_eff * g(-u'))`, enforce post-swap invariant `f(x', y'; L_eff) <= 0`.
/// 5. Return `amount_out = out_old - out_new` (strictly rounded DOWN against trader).
pub fn swap_alpha_omega(
    pool: &mut RiftPool,
    in_is_alpha: bool,
    amount_in: u64,
    now_ts: i64,
    end_ts: i64,
) -> Result<SwapQuote> {
    require!(amount_in > 0, SchismError::ZeroAmount);

    // 1. Dynamic sqrt(T - t) liquidity shrink
    accrue_dynamic_shrink(pool, now_ts, end_ts)?;
    require!(pool.l_eff > 0, SchismError::RiftLiquidityExhausted);

    // 2. Fee calculation (ceil when fee_bps > 0 so dust splitting cannot bypass fees)
    let fee_bps = compute_rift_fee_bps(pool, now_ts, end_ts);
    let fee_in_u128 = if fee_bps > 0 {
        div_ceil_u128((amount_in as u128) * (fee_bps as u128), 10_000)?
            .min(amount_in as u128)
    } else {
        0
    };
    let fee_in = fee_in_u128 as u64;
    let effective_in = amount_in
        .checked_sub(fee_in)
        .ok_or(SchismError::MathOverflow)?;

    if effective_in == 0 {
        if in_is_alpha {
            pool.escrow_alpha = pool
                .escrow_alpha
                .checked_add(fee_in_u128)
                .ok_or(SchismError::MathOverflow)?;
        } else {
            pool.escrow_omega = pool
                .escrow_omega
                .checked_add(fee_in_u128)
                .ok_or(SchismError::MathOverflow)?;
        }
        pool.total_rift_volume = pool
            .total_rift_volume
            .checked_add(amount_in as u128)
            .ok_or(SchismError::MathOverflow)?;
        return Ok(SwapQuote {
            fee_bps,
            fee_in,
            effective_in: 0,
            amount_out: 0,
            new_reserve_alpha: pool.reserve_alpha,
            new_reserve_omega: pool.reserve_omega,
        });
    }

    let (in_old, out_old) = if in_is_alpha {
        (pool.reserve_alpha, pool.reserve_omega)
    } else {
        (pool.reserve_omega, pool.reserve_alpha)
    };
    require!(out_old > 0, SchismError::RiftLiquidityExhausted);

    let in_new = in_old
        .checked_add(effective_in as u128)
        .ok_or(SchismError::MathOverflow)?;

    // Floor target t_lut = floor(in_new * LUT_SCALE / l_eff) => smaller u_lo => larger out_new => smaller amount_out
    let t_lut_u128 = in_new
        .checked_mul(LUT_SCALE as u128)
        .ok_or(SchismError::MathOverflow)?
        / pool.l_eff;
    let t_lut = i128::try_from(t_lut_u128).map_err(|_| error!(SchismError::RiftSkewLimitExceeded))?;

    let u_lo = solve_g_lower(t_lut)?;

    // Exact curve dual with conservative upper-bound margin (`500` = `5e-10` > verified `3.13e-10`
    // max Hermite LUT error), guaranteeing `out_new >= exact_real_out_new` and strictly
    // trader-adverse `amount_out <= exact_real_out` across all reserve scales and swap sizes.
    const G_LUT_ERR_GUARD: u128 = 500;
    let g_dual = (g_lut_eval(-u_lo) as u128).saturating_add(G_LUT_ERR_GUARD);
    let mut out_new = div_ceil_u128(
        pool.l_eff
            .checked_mul(g_dual)
            .ok_or(SchismError::MathOverflow)?,
        LUT_SCALE as u128,
    )?;

    // Never allow out_new to exceed out_old (would imply negative output on rounding dust)
    if out_new > out_old {
        out_new = out_old;
    }

    // Strict post-swap invariant guard (0 or at most 1-2 iterations on boundary ticks)
    let mut guard_steps = 0u8;
    loop {
        let (x_c, y_c) = if in_is_alpha {
            (in_new, out_new)
        } else {
            (out_new, in_new)
        };
        if invariant_holds(x_c, y_c, pool.l_eff)? {
            break;
        }
        if out_new >= out_old || guard_steps >= 8 {
            return err!(SchismError::RiftInvariantViolation);
        }
        out_new = out_new.checked_add(1).ok_or(SchismError::MathOverflow)?;
        guard_steps += 1;
    }

    let amount_out_u128 = out_old
        .checked_sub(out_new)
        .ok_or(SchismError::MathOverflow)?;
    let amount_out = u64::try_from(amount_out_u128).map_err(|_| error!(SchismError::MathOverflow))?;

    // Commit pool state (exact token conservation: in_old + effective_in + fee_in = new_in + new_fee)
    if in_is_alpha {
        pool.reserve_alpha = in_new;
        pool.reserve_omega = out_new;
        pool.escrow_alpha = pool
            .escrow_alpha
            .checked_add(fee_in_u128)
            .ok_or(SchismError::MathOverflow)?;
    } else {
        pool.reserve_omega = in_new;
        pool.reserve_alpha = out_new;
        pool.escrow_omega = pool
            .escrow_omega
            .checked_add(fee_in_u128)
            .ok_or(SchismError::MathOverflow)?;
    }
    pool.total_rift_volume = pool
        .total_rift_volume
        .checked_add(amount_in as u128)
        .ok_or(SchismError::MathOverflow)?;

    Ok(SwapQuote {
        fee_bps,
        fee_in,
        effective_in,
        amount_out,
        new_reserve_alpha: pool.reserve_alpha,
        new_reserve_omega: pool.reserve_omega,
    })
}
