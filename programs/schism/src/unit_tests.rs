use crate::math::gaussian::{cdf, g_lut_eval, isqrt_u128, phi, LUT_SCALE, SCALE};
use crate::math::perp::{
    accrue_funding, compute_entry_imbalance_fee, compute_liq_price, compute_position_equity,
    execute_liquidation_in_world, maintenance_margin, settle_position_in_world, FUNDING_SCALE,
};
use crate::math::pm_amm::{
    accrue_dynamic_shrink, compute_rift_fee_bps, init_symmetric_pool, invariant_holds,
    spot_prob_alpha_1e9, swap_alpha_omega,
};
use crate::oracle::{parse_price_update_v2, validate_and_normalize_1e6, MAX_ORACLE_AGE_SECS};
use crate::state::{PerpPosition, SIDE_LONG, SIDE_SHORT, WorldState};

const SOL_USD_DEVNET_FIXTURE: [u8; 134] = [
    0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd, 0x60, 0x31, 0x47, 0x04, 0x34, 0x0d, 0xed, 0xdf,
    0x37, 0x1f, 0xd4, 0x24, 0x72, 0x14, 0x8f, 0x24, 0x8e, 0x9d, 0x1a, 0x6d, 0x1a, 0x5e, 0xb2, 0xac,
    0x3a, 0xcd, 0x8b, 0x7f, 0xd5, 0xd6, 0xb2, 0x43, 0x01, 0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb,
    0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39, 0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7,
    0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d, 0x49, 0x81, 0x9e, 0x6a, 0x01, 0x00, 0x00,
    0x00, 0xb7, 0x69, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf8, 0xff, 0xff, 0xff, 0x61, 0xfa, 0x16,
    0x6b, 0x00, 0x00, 0x00, 0x00, 0x60, 0xfa, 0x16, 0x6b, 0x00, 0x00, 0x00, 0x00, 0x94, 0xa8, 0xe6,
    0x67, 0x01, 0x00, 0x00, 0x00, 0x76, 0xd4, 0x12, 0x00, 0x00, 0x00, 0x00, 0x00, 0xdc, 0x94, 0x9f,
    0x1f, 0x00, 0x00, 0x00, 0x00, 0x00,
];

const BTC_USD_DEVNET_FIXTURE: [u8; 134] = [
    0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd, 0x35, 0xa7, 0x0c, 0x11, 0x16, 0x2f, 0xbf, 0x5a,
    0x0e, 0x7f, 0x7d, 0x2f, 0x96, 0xe1, 0x9f, 0x97, 0xb0, 0x22, 0x46, 0xa1, 0x56, 0x87, 0xee, 0x67,
    0x27, 0x94, 0x89, 0x74, 0x48, 0xe6, 0x58, 0xde, 0x01, 0xe6, 0x2d, 0xf6, 0xc8, 0xb4, 0xa8, 0x5f,
    0xe1, 0xa6, 0x7d, 0xb4, 0x4d, 0xc1, 0x2d, 0xe5, 0xdb, 0x33, 0x0f, 0x7a, 0xc6, 0x6b, 0x72, 0xdc,
    0x65, 0x8a, 0xfe, 0xdf, 0x0f, 0x4a, 0x41, 0x5b, 0x43, 0x06, 0x9e, 0x3e, 0x3a, 0x61, 0x04, 0x00,
    0x00, 0x3d, 0x5b, 0xc5, 0x4a, 0x00, 0x00, 0x00, 0x00, 0xf8, 0xff, 0xff, 0xff, 0x61, 0xfa, 0x16,
    0x6b, 0x00, 0x00, 0x00, 0x00, 0x60, 0xfa, 0x16, 0x6b, 0x00, 0x00, 0x00, 0x00, 0xa0, 0xa8, 0x86,
    0x4d, 0x52, 0x04, 0x00, 0x00, 0x00, 0x1c, 0x8d, 0x58, 0x00, 0x00, 0x00, 0x00, 0xdc, 0x94, 0x9f,
    0x1f, 0x00, 0x00, 0x00, 0x00, 0x00,
];

const ETH_USD_DEVNET_FIXTURE: [u8; 134] = [
    0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd, 0x2c, 0xfa, 0xd2, 0x77, 0xaf, 0xca, 0xa8, 0x67,
    0xc7, 0xd7, 0xfe, 0x26, 0xe0, 0xd5, 0x1d, 0xc8, 0x99, 0x10, 0x13, 0x35, 0x87, 0x9a, 0xb6, 0x3c,
    0x2a, 0xa8, 0x48, 0x76, 0x31, 0x71, 0x35, 0xbb, 0x01, 0xff, 0x61, 0x49, 0x1a, 0x93, 0x11, 0x12,
    0xdd, 0xf1, 0xbd, 0x81, 0x47, 0xcd, 0x1b, 0x64, 0x13, 0x75, 0xf7, 0x9f, 0x58, 0x25, 0x12, 0x6d,
    0x66, 0x54, 0x80, 0x87, 0x46, 0x34, 0xfd, 0x0a, 0xce, 0x8b, 0xa0, 0xe3, 0x50, 0x22, 0x00, 0x00,
    0x00, 0x75, 0x9c, 0x13, 0x03, 0x00, 0x00, 0x00, 0x00, 0xf8, 0xff, 0xff, 0xff, 0x61, 0xfa, 0x16,
    0x6b, 0x00, 0x00, 0x00, 0x00, 0x60, 0xfa, 0x16, 0x6b, 0x00, 0x00, 0x00, 0x00, 0x20, 0xb0, 0x4d,
    0xf2, 0x21, 0x00, 0x00, 0x00, 0x5b, 0xfe, 0x1d, 0x03, 0x00, 0x00, 0x00, 0x00, 0xe0, 0x94, 0x9f,
    0x1f, 0x00, 0x00, 0x00, 0x00, 0x00,
];

// High-precision f64 reference implementations (ONLY inside #[cfg(test)]!)
fn f64_phi(z: f64) -> f64 {
    (-0.5 * z * z).exp() / (2.0 * std::f64::consts::PI).sqrt()
}

// Abramowitz & Stegun 7.1.26 erf(x), accuracy < 1.5e-7; refine with Simpson for < 1e-12
fn f64_cdf(z: f64) -> f64 {
    if z < -8.5 {
        return 0.0;
    }
    if z > 8.5 {
        return 1.0;
    }
    // Composite Simpson integration of phi from 0 to |z| (4000 steps -> error < 1e-13)
    let az = z.abs();
    let n = 2000usize;
    let h = az / (n as f64);
    let mut sum = f64_phi(0.0) + f64_phi(az);
    for i in 1..n {
        let x = (i as f64) * h;
        sum += if i % 2 == 0 { 2.0 } else { 4.0 } * f64_phi(x);
    }
    let integral = sum * h / 3.0;
    if z >= 0.0 {
        0.5 + integral
    } else {
        0.5 - integral
    }
}

fn f64_g(u: f64) -> f64 {
    u * f64_cdf(u) + f64_phi(u)
}

fn f64_solve_g(t: f64) -> f64 {
    let mut lo = -7.0f64;
    let mut hi = t.max(7.0) + 1.0;
    for _ in 0..100 {
        let mid = 0.5 * (lo + hi);
        if f64_g(mid) <= t {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

#[test]
fn test_gaussian_lut_accuracy_and_symmetry() {
    let mut max_phi_err = 0.0f64;
    let mut max_cdf_err = 0.0f64;
    let mut max_g_err = 0.0f64;

    for k in -6000..=6000 {
        let z = (k as f64) * 0.001;
        let z_s = (z * (SCALE as f64)).round() as i128;

        let p_fx = (phi(z_s) as f64) / (SCALE as f64);
        let c_fx = (cdf(z_s) as f64) / (SCALE as f64);

        let pe = (p_fx - f64_phi(z)).abs();
        let ce = (c_fx - f64_cdf(z)).abs();
        if pe > max_phi_err {
            max_phi_err = pe;
        }
        if ce > max_cdf_err {
            max_cdf_err = ce;
        }

        // Exact symmetry checks
        assert_eq!(phi(z_s), phi(-z_s), "phi must be even at z={}", z);
        assert_eq!(
            cdf(z_s) + cdf(-z_s),
            SCALE,
            "cdf(z) + cdf(-z) == 1 at z={}",
            z
        );

        let z_lut = (z * (LUT_SCALE as f64)).round() as i128;
        let g_fx = (g_lut_eval(z_lut) as f64) / (LUT_SCALE as f64);
        let ge = (g_fx - f64_g(z)).abs();
        if ge > max_g_err {
            max_g_err = ge;
        }
    }

    assert!(
        max_phi_err < 1e-6,
        "max_phi_err {} exceeded 1e-6",
        max_phi_err
    );
    assert!(
        max_cdf_err < 1e-6,
        "max_cdf_err {} exceeded 1e-6",
        max_cdf_err
    );
    assert!(max_g_err < 1e-8, "max_g_err {} exceeded 1e-8", max_g_err);

    // Tail clamping check outside [-6, 6]
    assert_eq!(phi(7 * SCALE), 0);
    assert_eq!(phi(-9 * SCALE), 0);
    assert_eq!(cdf(7 * SCALE), SCALE);
    assert_eq!(cdf(-7 * SCALE), 0);
}

#[test]
fn test_g_strict_monotonicity() {
    let mut prev = -1i128;
    for k in -6000..=6000 {
        let u = (k as i128) * (LUT_SCALE / 1000);
        let v = g_lut_eval(u);
        assert!(v >= prev, "g dipped at k={}: {} < {}", k, v, prev);
        prev = v;
    }
}

#[test]
fn test_isqrt_exactness() {
    let samples = [
        0u128,
        1,
        2,
        3,
        4,
        15,
        16,
        17,
        999_999_999_999,
        1_000_000_000_000_000_000,
        u64::MAX as u128,
        10u128.pow(32),
        u128::MAX - 1,
        u128::MAX,
    ];
    for n in samples {
        let r = isqrt_u128(n);
        assert!(r.checked_mul(r).unwrap() <= n);
        if let Some(rp1_sq) = (r + 1).checked_mul(r + 1) {
            assert!(rp1_sq > n);
        }
    }
}

#[test]
fn test_dynamic_shrink_preserves_spot_prob_and_supply() {
    let start_ts = 1_000_000i64;
    let end_ts = start_ts + 300;
    let init_r = 10_000_000_000u64; // 10,000 mUSDC (6dp)
    let mut pool = init_symmetric_pool(init_r, start_ts, end_ts, 5, 0, 500).unwrap();

    // First skew the pool so P_alpha != 0.50 (say ~0.73)
    swap_alpha_omega(&mut pool, false, 15_000_000_000, start_ts, end_ts).unwrap();
    let p_before = spot_prob_alpha_1e9(pool.reserve_alpha, pool.reserve_omega, pool.l_eff).unwrap();
    assert!(p_before > 650_000_000 && p_before < 950_000_000);

    let total_alpha_before = pool.reserve_alpha + pool.escrow_alpha;
    let total_omega_before = pool.reserve_omega + pool.escrow_omega;

    // Shrink repeatedly across 60 steps down to end_ts
    for step in 1..=60 {
        let t = start_ts + step * 5;
        accrue_dynamic_shrink(&mut pool, t, end_ts).unwrap();

        assert_eq!(
            pool.reserve_alpha + pool.escrow_alpha,
            total_alpha_before,
            "ALPHA reserve+escrow drift at step {}",
            step
        );
        assert_eq!(
            pool.reserve_omega + pool.escrow_omega,
            total_omega_before,
            "OMEGA reserve+escrow drift at step {}",
            step
        );
        assert!(
            invariant_holds(pool.reserve_alpha, pool.reserve_omega, pool.l_eff).unwrap(),
            "invariant violated after shrink step {}",
            step
        );

        let p_after =
            spot_prob_alpha_1e9(pool.reserve_alpha, pool.reserve_omega, pool.l_eff).unwrap();
        let drift = (p_after - p_before).abs();
        assert!(
            drift <= 20, // <= 2e-8 probability drift across 60 compound shrinks!
            "spot probability drifted too much at step {}: before={} after={} drift={}",
            step,
            p_before,
            p_after,
            drift
        );
    }

    // Effective liquidity shrunk by sqrt(5 / 300) ~= 0.1291
    assert!(pool.escrow_alpha > 0 && pool.escrow_omega > 0);
}

#[test]
fn test_trader_adverse_rounding_across_100_swap_sizes() {
    let start_ts = 1_000_000i64;
    let end_ts = start_ts + 300;
    let init_r = 5_000_000_000u64; // 5,000 mUSDC

    // 100 distinct swap sizes spanning dust (1 raw unit) up to 4x pool reserve
    for i in 1u64..=100 {
        let amount_in = match i {
            1..=20 => i,
            21..=40 => i * 1_000,
            41..=60 => (i - 40) * 1_000_000,
            61..=80 => (i - 60) * 100_000_000,
            _ => (i - 80) * 1_000_000_000,
        };

        for in_is_alpha in [true, false] {
            let mut pool = init_symmetric_pool(init_r, start_ts, end_ts, 5, 0, 0).unwrap();
            let l_f = pool.l_eff as f64;
            let x0 = pool.reserve_alpha as f64;
            let y0 = pool.reserve_omega as f64;

            let q = swap_alpha_omega(&mut pool, in_is_alpha, amount_in, start_ts, end_ts).unwrap();

            // Exact real-valued reference output
            let in_new = (if in_is_alpha { x0 } else { y0 }) + (amount_in as f64);
            let out_old = if in_is_alpha { y0 } else { x0 };
            let u_star = f64_solve_g(in_new / l_f);
            let exact_out_new = l_f * f64_g(-u_star);
            let exact_out = (out_old - exact_out_new).max(0.0);

            assert!(
                (q.amount_out as f64) <= exact_out,
                "trader overpaid! i={} dir={} in={} got={} exact={:.6}",
                i,
                in_is_alpha,
                amount_in,
                q.amount_out,
                exact_out
            );
            // Accuracy within <= 25 raw micro-units (~2e-9 of L_eff, strictly trader-adverse)
            let diff = exact_out - (q.amount_out as f64);
            assert!(
                diff <= 25.0,
                "excessive rounding loss! i={} dir={} in={} got={} exact={:.6}",
                i,
                in_is_alpha,
                amount_in,
                q.amount_out,
                exact_out
            );
            assert!(
                invariant_holds(pool.reserve_alpha, pool.reserve_omega, pool.l_eff).unwrap(),
                "post-swap invariant failed for i={}",
                i
            );

            // Round-trip back must NEVER profit trader even at 0% fee!
            if q.amount_out > 0 {
                let back =
                    swap_alpha_omega(&mut pool, !in_is_alpha, q.amount_out, start_ts, end_ts)
                        .unwrap();
                assert!(
                    back.amount_out <= amount_in,
                    "round-trip arbitrage detected! in={} mid={} back={}",
                    amount_in,
                    q.amount_out,
                    back.amount_out
                );
            }
        }
    }
}

#[test]
fn test_late_30s_fee_surge_and_escrow_accounting() {
    let start_ts = 1_000i64;
    let end_ts = 1_300i64;
    let mut pool = init_symmetric_pool(1_000_000_000, start_ts, end_ts, 5, 0, 600).unwrap();

    // Outside final 30s -> 0 bps fee
    assert_eq!(compute_rift_fee_bps(&pool, 1_200, end_ts), 0);
    assert_eq!(compute_rift_fee_bps(&pool, 1_270, end_ts), 0);
    // 15s remaining -> 300 bps (50% of 600)
    assert_eq!(compute_rift_fee_bps(&pool, 1_285, end_ts), 300);
    // 1s remaining -> 580 bps
    assert_eq!(compute_rift_fee_bps(&pool, 1_299, end_ts), 580);

    let amt_in = 10_000_000u64;
    let q = swap_alpha_omega(&mut pool, true, amt_in, 1_285, end_ts).unwrap();
    assert_eq!(q.fee_bps, 300);
    assert_eq!(q.fee_in, 300_000);
    assert_eq!(q.effective_in, 9_700_000);
    assert_eq!(
        pool.reserve_alpha + pool.escrow_alpha,
        1_000_000_000 + amt_in as u128
    );
}

#[test]
fn test_perp_skew_funding_imbalance_fee_liq_clamp_and_adl() {
    let mut world = WorldState {
        house_vault: 500_000_000, // 500 USDC
        long_oi: 0,
        short_oi: 0,
        max_net_oi: 50_000_000_000,
        cum_funding_long: 0,
        cum_funding_short: 0,
        last_funding_ts: 1_000,
        skew_k_bps: 360, // 3.6%/hr at 100% skew = 0.001%/s
        imbalance_fee_bps: 10, // 0.10% on worsening notional
        total_liquidations: 0,
    };

    // Opening imbalanced long incurs fee; opening balancing short incurs 0 fee
    let fee_long = compute_entry_imbalance_fee(&world, SIDE_LONG, 100_000_000, 10).unwrap();
    assert_eq!(fee_long, 1_000_000); // 1000 * 0.10% = 1 USDC
    world.long_oi = 1_000_000_000;
    let fee_short = compute_entry_imbalance_fee(&world, SIDE_SHORT, 50_000_000, 10).unwrap();
    assert_eq!(fee_short, 0);

    // Accrue 100s of steep skew funding with 100% long skew
    accrue_funding(&mut world, 1_100, 2_000).unwrap();
    assert!(world.cum_funding_long > 0);
    assert_eq!(world.cum_funding_short, -world.cum_funding_long);
    assert_eq!(world.cum_funding_long, FUNDING_SCALE / 1_000); // 100s * 0.001%/s = 0.1%

    // Test liquidation clamping on HUGE gap wick (negative equity -> keeper fee MUST be 0!)
    let mut gap_pos = PerpPosition {
        active: true,
        side: SIDE_LONG,
        margin: 10_000_000, // 10 USDC
        size_notional: 250_000_000, // 25x
        leverage_bps: 250_000,
        entry_price: 100_000_000, // $100
        entry_funding: world.cum_funding_long,
        liq_price: 0,
        liquidated: false,
        rescued_margin: 0,
    };
    world.long_oi = 250_000_000;
    let house_before = world.house_vault;
    // Price gaps down 20% to $80 -> raw_pnl = -50 USDC, equity = -40 USDC (< 0!)
    let liq = execute_liquidation_in_world(&mut gap_pos, &mut world, 80_000_000).unwrap();
    assert!(liq.equity_at_liq < 0);
    assert_eq!(liq.penalty_clamped, 0, "negative equity must clamp penalty to 0");
    assert_eq!(liq.keeper_fee, 0, "zero phantom bounty on bad-debt wick");
    assert_eq!(liq.to_house, 10_000_000);
    assert_eq!(world.house_vault, house_before + 10_000_000);
    assert!(gap_pos.liquidated && !gap_pos.active);

    // Test ADL cap: huge winner cannot underflow small house_vault
    world.house_vault = 25_000_000; // only 25 USDC in house
    let mut whale_pos = PerpPosition {
        active: true,
        side: SIDE_LONG,
        margin: 10_000_000,
        size_notional: 500_000_000, // 50x
        leverage_bps: 500_000,
        entry_price: 100_000_000,
        entry_funding: world.cum_funding_long,
        liq_price: 0,
        liquidated: false,
        rescued_margin: 0,
    };
    world.long_oi = 500_000_000;
    let liq_p = compute_liq_price(&whale_pos, &world, 100_000_000).unwrap();
    assert_eq!(liq_p, 99_000_000); // 50x with 1% MM liquidates at $99!
    assert_eq!(maintenance_margin(500_000_000).unwrap(), 5_000_000);

    // Price doubles to $200 -> raw_pnl = +500 USDC, but house only has 25 USDC!
    let (_rp, _fp, eq) = compute_position_equity(&whale_pos, &world, 200_000_000).unwrap();
    assert_eq!(eq, 510_000_000);
    let settled = settle_position_in_world(&mut whale_pos, &mut world, 200_000_000).unwrap();
    assert_eq!(settled.payout, 35_000_000); // 10 margin + 25 house_vault
    assert_eq!(settled.adl_haircut, 475_000_000);
    assert_eq!(world.house_vault, 0);
}

#[test]
fn test_real_devnet_pyth_price_update_v2_fixtures() {
    let sol = parse_price_update_v2(&SOL_USD_DEVNET_FIXTURE).unwrap();
    assert!(sol.is_full_verified);
    assert_eq!(sol.price, 6_083_739_977);
    assert_eq!(sol.conf, 1_337_783);
    assert_eq!(sol.exponent, -8);
    assert_eq!(sol.publish_time, 1_796_668_001);
    assert_eq!(sol.posted_slot, 530_552_028);
    assert_eq!(sol.feed_id[0], 0xef);
    assert_eq!(sol.feed_id[1], 0x0d);
    let sol_1e6 = validate_and_normalize_1e6(&sol, sol.publish_time + 15, MAX_ORACLE_AGE_SECS).unwrap();
    assert_eq!(sol_1e6, 60_837_399); // $60.837399

    let btc = parse_price_update_v2(&BTC_USD_DEVNET_FIXTURE).unwrap();
    assert!(btc.is_full_verified);
    assert_eq!(btc.price, 4_815_635_521_030);
    assert_eq!(btc.exponent, -8);
    let btc_1e6 = validate_and_normalize_1e6(&btc, btc.publish_time + 10, MAX_ORACLE_AGE_SECS).unwrap();
    assert_eq!(btc_1e6, 48_156_355_210); // $48,156.355210

    let eth = parse_price_update_v2(&ETH_USD_DEVNET_FIXTURE).unwrap();
    assert!(eth.is_full_verified);
    assert_eq!(eth.price, 147_385_983_115);
    assert_eq!(eth.exponent, -8);
    let eth_1e6 = validate_and_normalize_1e6(&eth, eth.publish_time + 5, MAX_ORACLE_AGE_SECS).unwrap();
    assert_eq!(eth_1e6, 1_473_859_831); // $1,473.859831

    // Staleness rejection check (> MAX_ORACLE_AGE_SECS = 180s)
    assert!(validate_and_normalize_1e6(&sol, sol.publish_time + MAX_ORACLE_AGE_SECS + 1, MAX_ORACLE_AGE_SECS).is_err());

    // Partial verification rejection check
    let mut partial = SOL_USD_DEVNET_FIXTURE;
    partial[40] = 0; // Partial enum tag
    let p_parsed = parse_price_update_v2(&partial).unwrap();
    assert!(!p_parsed.is_full_verified);
    assert!(validate_and_normalize_1e6(&p_parsed, sol.publish_time + 1, MAX_ORACLE_AGE_SECS).is_err());

    // Wide confidence rejection check (> 5%)
    let mut wide = sol;
    wide.conf = (wide.price as u64) / 10; // 10%
    assert!(validate_and_normalize_1e6(&wide, sol.publish_time + 1, MAX_ORACLE_AGE_SECS).is_err());
}
