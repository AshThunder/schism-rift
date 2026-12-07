# SCHISM: RIFT

> **Split $1 into two parallel leveraged realities (`1 αUSDC + 1 ωUSDC`), survive liquidations in the wrong timeline for $0 real loss, and teleport margin across a shrinking Gaussian `pm-AMM` Rift before wavefunction collapse.**

**🌐 [Live Demo (Vercel)](https://schism-rift.vercel.app/)** *(mirror: [GitHub Pages](https://ashthunder.github.io/schism-rift/))* · **📦 [GitHub Repository](https://github.com/AshThunder/schism-rift)** · **🔍 [Devnet Program (`8Lf2ha...RHVb`)](https://solscan.io/account/8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb?cluster=devnet)** · **⚡ [Active Judging Epoch `#1`](https://solscan.io/account/9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp?cluster=devnet)**

Built for the **Solana Perps & Prediction Markets Hackathon** (Main Track + PREDICT Spark `pm-AMM` Bounty).

---

## What We Are Building

**SCHISM: RIFT** is a Solana-native **conditional split-reality perpetuals protocol and tactile 60fps trading arena**. Instead of forcing traders to choose between unconditional leveraged perps and static binary bets, `SCHISM: RIFT` fuses both at the collateral and risk-engine layer:

1. **Split Collateral Across Two Realities (`1 USDC ⇌ 1 αUSDC + 1 ωUSDC`):** Every `1 USDC` deposited into the `PrismVault` mints two mutually exclusive collateral timelines for a 300-second binary epoch (`BTC > K` or `SOL 5m% > ETH 5m%`) — **`1 αUSDC`** (worth `$1` if `BTC > K` at `T = 0`, else `$0`) and **`1 ωUSDC`** (worth `$1` if `BTC ≤ K`, else `$0`). Because exactly one timeline survives collapse, 100% of winning balances stay backed **1:1** by real SPL collateral.
2. **Parallel Isolated `1–50×` `SOL/USD` Perps:** Inside each universe, traders run independent leveraged `SOL/USD` perpetuals off the *same* dollar — e.g., `25× LONG SOL` inside **ALPHA** (`BTC > K`) and `25× SHORT SOL` inside **OMEGA** (`BTC ≤ K`) simultaneously. Each world has its own isolated margin engine, House Vault, and destructible liquidation glass floor.
3. **Dynamic Gaussian `pm-AMM` Margin-Rescue Rift (`teleport_margin`):** The two timelines are linked by a live Paradigm dynamic `pm-AMM` whose liquidity shrinks toward expiry as **`L(t) = L₀√(T − t)`**. Mid-epoch, if `SOL` dips toward liquidation inside your winning universe, hold **`← SIPHON`** (`Q` / `ArrowLeft`) to swap free margin from the dying branch (`ωUSDC → αUSDC`, `0%` base fee) and atomically push your surviving liquidation floor out of danger in a single Solana transaction.

---

## The Problem It Solves

Crypto derivatives and prediction markets currently break down across three structural gaps:

1. **Macro Event-Whipsaw Liquidations:** Perpetuals enforce *unconditional* exposure. Traders with a correct relative-value or conditional thesis (e.g., *"SOL rips if BTC breaks resistance, and dumps harder if BTC fails"*) get permanently liquidated by binary macro catalysts before their directional view can play out.
2. **Siloed Prediction Capital & Binary Rigidity:** Prediction markets (`Polymarket`, `Kalshi`) and static cross-margin hybrids (`Drift BET`, `Hyperliquid HIP-4`) trap collateral in passive `0/1` outcome shares — offering neither isolated leveraged perpetuals inside each conditional branch off the same collateral nor mid-event risk teleportation between branches.
3. **Passive LP LVR Bleed & Missing On-Chain Correlation Pricing:** Static CPMMs bleed loss-versus-rebalancing (LVR) sharply as binary markets approach expiry, and DeFi has no real-time, market-cleared on-chain signal for **conditional cross-asset correlation** (how leveraged demand to long `SOL` shifts given `BTC` up vs. `BTC` down).

### Landscape Comparison

| Venue | Mechanism | Opposing Conditional Perps on Same `$1`? | Live Cross-Timeline Liquidation Rescue? | Emergent Correlation Signal? |
|---|---|---:|---:|---:|
| **SCHISM: RIFT** | Complete-set split collateral + isolated dual perps + dynamic Gaussian `pm-AMM` | **Yes** | **Yes (`0%` base swap)** | **Yes (`Δr_f = r_{f,α} − r_{f,ω}`)** |
| Drift BET / Hyperliquid HIP-4 | Static cross-margin with binary shares | No | No | No |
| MetaDAO Futarchy | Spot conditional AMMs for governance | No (no leverage/perps) | No | Price spread only |
| Polymarket / Kalshi | Binary CLOB outcome shares | No | No | No |
| Jupiter Perps / Phoenix | Unconditional spot/perp execution | No | No | No |

---

## Why This Matters (Importance)

- **Zero-Loss Wrong-Timeline Liquidations:** Redefines perp risk management — getting liquidated inside the dead branch costs **`$0` real USDC**. A trader running `25× LONG SOL` in `ALPHA` and `25× SHORT SOL` in `OMEGA` off the same `$100` can watch their `OMEGA` glass floor shatter on a `BTC` breakout while `ALPHA` wins and redeems 1:1, turning previously untradeable high-leverage macro setups into strictly bounded conditional strategies.
- **First Live On-Chain Implied Correlation Oracle (`Δr_f = r_{f,α} − r_{f,ω}`):** Steep skew funding inside each isolated world makes crowded conditional flow (`BETA RIDER`) pay contrarian flow (`DECOUPLE`). The resulting spread `Δr_f` naturally clears conditional cross-asset correlation on-chain as a composable DeFi primitive.
- **Real Utility for Paradigm's Dynamic `pm-AMM` (PREDICT Spark):** Turns `L(t) = L₀√(T − t)` (capping cumulative expected LVR at `½ V₀(P₀)`) and PREDICT's **`0%` `YES ↔ NO`** swap fee from abstract market-microstructure math into a live, visceral mid-epoch liquidation-rescue rail (`teleport_margin`).
- **Only Possible on Solana:** Continuous mid-epoch timeline rescue inside 5-minute binary epochs is economically and technically viable only on Solana — combining sub-second finality, **`13.6k–90.4k CU`** verified Devnet execution cost (`13.6k CU` for `open_cond_perp` / `collapse_epoch`; `60.4k–90.4k CU` for full `i128` Gaussian `pm-AMM` swap + atomic margin top-up), zero-CPI Pyth `PriceUpdateV2` reads, and single-tx atomic swap + perp rescue with zero cross-rollup settlement lag.

### Protocol at a Glance

| Dimension | Specification |
|---|---|
| **Core Primitive** | Conditional Split-Reality Perpetuals × Dynamic Gaussian `pm-AMM` Margin Bridge |
| **Epoch Structure** | 300s (5-min) terminal European binary gates (`BTC > K` or `SOL 5m% > ETH 5m%`) |
| **Perp Market** | Isolated `1–50×` `SOL/USD` perpetuals inside both **ALPHA** (`YES`) & **OMEGA** (`NO`) worlds |
| **Signature Mechanic** | `teleport_margin` — live cross-timeline `αUSDC ⇌ ωUSDC` plasma siphon (`0%` base fee) + atomic margin top-up |
| **Endogenous Output** | Live **Implied Correlation Oracle** `Δr_f = r_{f,α} − r_{f,ω}` |
| **Smart Contract** | Anchor `0.32.1` ([`8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb`](https://solscan.io/account/8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb?cluster=devnet)), pure `i128` (`1e9`/`1e12`) fixed-point math, zero floats, zero-CPI Pyth `PriceUpdateV2` reads |
| **Active Judging Epoch (`#1`)** | [`9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp`](https://solscan.io/account/9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp?cluster=devnet) — Live `mUSDC` (`BTC > $47,790`), open through **Dec 21, 2026** |
| **PREDICT Spark `pm-AMM`** | Live Devnet [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet) (`mUSDC` 6dp · live `usdcToYes` + `0%` `yesToNo` swaps verified) |
| **Frontend UX** | Zero-scroll 60fps Canvas 2D Prism Cockpit · Auto-funded Devnet Burner + Phantom / Solflare support |

---

## Visual Showcase (Live Cockpit Captures)

> Captured directly from the running Vite + Canvas 2D cockpit at `1440×900` against live Solana Devnet oracles and the `TURBO SIM 10×` Beta Squeeze climax.

![SCHISM: RIFT Prism Cockpit Landing](docs/screenshots/01-landing.png)
*Dual-reality Prism Cockpit: live Pyth `BTC/USD` & `SOL/USD`, balanced `51%/49%` Gaussian `pm-AMM` Rift, destructible liquidation glass floors, and 1-click presets.*

| Dead-Timeline Shatter (`$0` Real Loss) | Hold-to-Siphon Rift Beam (`teleport_margin`) |
|---|---|
| ![OMEGA Glass Shatter — $0 Real Loss](docs/screenshots/03-turbo-shatter.png) | ![Hold-to-Siphon Plasma Beam](docs/screenshots/04-siphon-beam.png) |
| *`OMEGA` 25× short shatters its glass floor — `$0` real USDC lost while `ALPHA` wins.* | *Holding `← SIPHON` (`Q`) teleports free `ωUSDC → αUSDC` across the shrinking Rift and pushes the `ALPHA` liquidation floor down.* |

| Wavefunction Collapse Replay Card | Protocol & Dynamic `pm-AMM` Proof Drawer |
|---|---|
| ![Wavefunction Collapse Summary](docs/screenshots/05-collapse-card.png) | ![Protocol & pm-AMM Proof Drawer](docs/screenshots/06-protocol-drawer.png) |
| *`T = 0` collapse settles `ALPHA` 1:1 in SPL collateral with exportable 1200×675 replay card.* | *Live Gaussian `pm-AMM` vs CPMM curve, `M = Supply(α) = Supply(ω)` solvency proof, and verified Solscan tx log.* |

---

## Architecture

```mermaid
flowchart LR
    User["Trader / Auto-Burner / Phantom & Solflare"] -->|"1. Deposit M USDC (mint_split)"| Vault["PrismVault SPL Escrow (Exact 1:1 Backing)"]
    Vault -->|"+M αUSDC"| Alpha["ALPHA World (BTC > K)<br/>Isolated SOL/USD Perp (1-50x)<br/>Glass Liq Floors + House Vault"]
    Vault -->|"+M ωUSDC"| Omega["OMEGA World (BTC <= K)<br/>Isolated SOL/USD Perp (1-50x)<br/>Glass Liq Floors + House Vault"]

    Alpha <-->|"teleport_margin (0% base fee)<br/>Atomic Target Top-Up"| Rift["Dynamic Gaussian pm-AMM Rift<br/>L(t) = L0 * sqrt(T - t)<br/>i128 LUT + Newton-Raphson"]
    Omega <-->|"Free Margin Only<br/>(No Unrealized PnL)"| Rift

    Pyth["Live Devnet Pyth PriceUpdateV2<br/>Zero-CPI Account Read<br/>(BTC/USD, SOL/USD, ETH/USD)"] --> Alpha
    Pyth --> Omega
    Pyth -->|"T >= end_ts"| Collapse["collapse_epoch & claim_payout<br/>Winner Pays 1:1 SPL · Loser -> 0"]

    Alpha -.->|"r_f,alpha"| Corr["Implied Correlation Oracle<br/>Δr_f = r_f,alpha - r_f,omega"]
    Omega -.->|"r_f,omega"| Corr

    Rift -.->|"Composable Mirror / Read"| Predict["PREDICT Spark pm-AMM<br/>GV1FM...N16y (Devnet & Mainnet)"]
```

### Repository Structure

```text
solanap/
├── programs/schism/        # Anchor 0.32.1 on-chain program (i128 pm-AMM, Pyth zero-CPI, 9 instructions)
├── tests/                  # Rust unit + LiteSVM integration & solvency conservation tests
├── app/                    # Vite 7 + React + TypeScript + Tailwind 60fps Canvas 2D cockpit
│   └── src/
│       ├── types/          # Shared frozen protocol.ts interface contract
│       ├── lib/            # Exact TS pm-AMM/perp math, 3-tier oracle feed, PREDICT adapter, Solana client
│       ├── canvas/         # 60fps PrismArenaCanvas, glass-shatter liquidation physics, Rift plasma beam
│       ├── audio/          # Zero-asset Web Audio API procedural synthesizer
│       └── components/     # TopBar, ArenaOverlayHud, CommandDock, CollapseModal, ProtocolDrawer
├── scripts/
│   ├── check-predict-pmamm.ts  # Live Devnet health & Pyth PriceUpdateV2 byte-offset verifier (zero deps)
│   ├── seed-judging-epoch.ts   # Active 14-day mUSDC Judging Epoch #1 seeder & fresh burner E2E verifier
│   ├── verify-predict-swap.ts  # Live PREDICT GV1FM... usdcToYes + 0% yesToNo on-chain swap proof runner
│   └── seed-devnet.ts          # End-to-end Devnet 300s epoch seeder & collapse/claim lifecycle runner
├── vercel.json             # Zero-config SPA deployment config targeting app/dist
├── DEMO_SCRIPT.md          # 90s demo climax, <=3m pitch video & <=5m technical walkthrough scripts
└── SUBMISSION_CHECKLIST.md # Official submission fields, deadlines, perks & pre-flight checklist
```

---

## Mathematical Specification

All on-chain state transitions execute in **checked `i128` / `u128` fixed-point arithmetic** (`SCALE = 1_000_000_000`, internal LUT `LUT_SCALE = 1_000_000_000_000`). **Zero floating-point types (`f32`/`f64`) exist anywhere in the Solana program.**

### 1. Paradigm Dynamic `pm-AMM` Gaussian Invariant

Let `x` be active `αUSDC` reserves, `y` be active `ωUSDC` reserves, and `L_eff(t)` be effective liquidity at timestamp `t < T`. Defining normalized score `z = (y - x) / L_eff` and cancellation-free helper `g(u) = u · Φ(u) + φ(u)`:

```text
f(x, y; L_eff) = (y - x) · Φ(z) + L_eff · φ(z) - y <= 0
               ⟺  min(x, y) >= L_eff · g(-|y - x| / L_eff)
```

- **Standard Normal PDF / CDF:** `φ(z) = (1/√(2π)) e^(-z²/2)`, `Φ(z) = ∫_{-∞}^{z} φ(u) du`
- **Marginal Implied Probability:** `P_α = Φ(z)`, `P_ω = 1 - P_α = Φ(-z)`
- **Pool Value:** `V_t = L_eff(t) · φ(Φ⁻¹(P_α))`
- **On-Chain Evaluation (`programs/schism/src/math/gaussian.rs` & `pm_amm.rs`):** 256-segment symmetric lookup table on `|z| ∈ [0, 6]` at `1e12` scale with **cubic Hermite interpolation** reusing exact analytic derivatives (`φ'(z) = -z·φ(z)`, `sf'(z) = -φ(z)`, `d/dz[g(-z)] = -sf(z)`). Verified max error vs `f64` reference: **`< 1e-8`** (`g(u)`: **`< 3.2e-10`**). Swaps solve `f(x', y'; L_eff) <= 0` over safe domain `|z'| <= 5.8σ` via **8 Newton-Raphson iterations** with a **64-step bisection fallback**.
- **Trader-Adverse Rounding:** `amount_out` is **strictly floored** (rounded down) on every swap and verified against `f(x', y'; L_eff) <= 0` across 200 unit-tested swap sizes + 200 zero-arb round-trips.

### 2. Dynamic Time-Decay Shrink (`L(t) = L₀√(T - t)`)

Per Paradigm's dynamic `pm-AMM`, keeping constant `L` causes runaway LVR as a binary approaches expiry `T`. On every interaction advancing from `t₁` to `t₂ < T` (`ALPHA_SCALE = 1e12`):

```text
τ(t) = max(T - t, τ_min)
α    = isqrt( (τ(t₂) · ALPHA_SCALE²) / τ(t₁) )
(x', y') = (⌊α·x / ALPHA_SCALE⌋, ⌊α·y / ALPHA_SCALE⌋)
(escrow_α, escrow_ω) += (x - x', y - y')
```

Because `y' - x' = α(y - x)` and `L_eff(t₂) = α · L_eff(t₁)`, the ratio `z = (y - x)/L_eff` — and therefore **spot probability `P_α = Φ(z)` — is invariant across liquidity decay** (verified `<= 2e-8` drift across 60 sequential shrink steps). Expected instantaneous loss-versus-rebalancing flattens to a uniform rate:

```text
E[dLVR_t] = V₀(P₀) / (2T) dt   ⟹   ∫₀ᵀ E[dLVR_t] = ½ V₀(P₀)
```

### 3. Implied Correlation Oracle (`Δr_f`)

Inside each isolated world `w ∈ {α, ω}`, steep skew funding charges the dominant side proportional to net open interest imbalance:

```text
r_{f,w} = k_f · (OI_{long,w} - OI_{short,w}) / max(OI_{long,w} + OI_{short,w}, OI_floor)
```

When traders crowd **Long SOL in `ALPHA` (`BTC > K`)** and **Short SOL in `OMEGA` (`BTC ≤ K`)**, their funding rates diverge. The resulting spread is a **real-time, market-cleared conditional correlation oracle**:

```text
Δr_f = r_{f,α} − r_{f,ω}
```

- `Δr_f > 0`: Market prices positive `BTC–SOL` beta (`ρ_implied > 0`) — `BETA RIDER` pays `DECOUPLE`.
- `Δr_f < 0`: Market prices decoupling (`ρ_implied < 0`) — `DECOUPLE` pays `BETA RIDER`.
- `Δr_f ≈ 0`: Market prices conditional independence.

### 4. Solvency & Exploit-Prevention Invariants

| Invariant | Exact Formula / Enforcement | Exploit Prevented |
|---|---|---|
| **Complete-Set Supply Conservation** | `M_total = Σ(free_α + locked_α) + x + escrow_α + house_α = Σ(free_ω + locked_ω) + y + escrow_ω + house_ω` | Unbacked conditional token printing; winning world always redeems 1:1 against `PrismVault` SPL tokens |
| **Anti-Double-Siphon Cap** | `teleportable_w = free_w` (strictly excludes locked position margin & unrealized PnL; generalized bound `max(0, min(m_w, E_w) − IM_w)`) | Draining the surviving world using paper/unrealized perp gains before collapse |
| **Residual-Equity Liquidation Clamp** | `penalty = min(μ_mm · m_w, max(0, m_w + pnl_w))` | Phantom bounty / bad-debt leak when a sharp wick gaps equity negative |
| **Isolated Reality Liquidation** | `liquidate_in_world(w)` mutates **only** `pos_w` and `world_w` | Cross-world contagion (liquidating `OMEGA` leaves `ALPHA` untouched) |
| **ADL-Capped House Vault** | `payout_w = min(margin_w + realized_pnl_w, margin_w + house_vault_w)` | Vault underflow (`house_vault_w >= 0` & `total_spl_out <= total_spl_in` always hold) |
| **Net-OI Cap + Imbalance Fee** | `|OI_long − OI_short| <= max_net_oi` + dynamic entry fee into `house_vault_w` | Free correlation farming draining passive house LPs |

---

## Verified Live Devnet Addresses & Transaction Proofs

> **Policy:** Every address and transaction link below is verified directly against `https://api.devnet.solana.com`. Zero fabricated hashes. Live UI receipts also distinguish `mode: 'devnet'` (real Solscan URL) from `mode: 'sim'` (`TURBO SIM 10×`).

### On-Chain Programs, Mints & Oracles (Solana Devnet)

| Component | Address | Verified Status | Explorer |
|---|---|---|---|
| **SCHISM: RIFT Anchor Program (sBPFv3)** | `8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb` | **Live (`executable: true`, 442,800B sBPFv3 ELF)** | [Solscan](https://solscan.io/account/8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb?cluster=devnet) |
| **SCHISM ProgramData Account** | `7DF3kc4kqCarMQnNR3xHdZitfDSQ25ZDi1AomrW8cggZ` | **Live (Agave 4.5 SIMD-0500 compliant)** | [Solscan](https://solscan.io/account/7DF3kc4kqCarMQnNR3xHdZitfDSQ25ZDi1AomrW8cggZ?cluster=devnet) |
| **SCHISM Active Judging Epoch (`#1`, `mUSDC`)** | `9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp` | **Active through Dec 21, 2026 (`BTC > $47,790`, 14d, `mUSDC`, `$500k` OI cap)** | [Solscan](https://solscan.io/account/9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp?cluster=devnet) |
| **SCHISM Judging PrismVault PDA (`#1`)** | `HqVhdb7UiZ2PPxUfpoaFShirhwqn8NHxxfSyHHTDPFrb` | **Active (`700+ mUSDC` 1:1 complete-set SPL escrow)** | [Solscan](https://solscan.io/account/HqVhdb7UiZ2PPxUfpoaFShirhwqn8NHxxfSyHHTDPFrb?cluster=devnet) |
| **SCHISM 300s Smoke Epoch (`#1796671432`)** | `3Tc4m7G2fCAsVHcsaoNunN3jhyHofkzCm7dayfkQAmiV` | **Verified (`BTC > $47,600`, `300s`, `is_sim_mode: false`)** | [Solscan](https://solscan.io/account/3Tc4m7G2fCAsVHcsaoNunN3jhyHofkzCm7dayfkQAmiV?cluster=devnet) |
| **SCHISM Collapsed Demo Epoch (`#1796671467`)** | `7fkUqoPeQHg4ibe7UwifLHMth5P5v3RWhZ8DXUa46DGq` | **Resolved (`ALPHA` won + 1:1 SPL claimed)** | [Solscan](https://solscan.io/account/7fkUqoPeQHg4ibe7UwifLHMth5P5v3RWhZ8DXUa46DGq?cluster=devnet) |
| **PREDICT Spark `pm-AMM` (Official)** | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | **Live (`executable: true`, 13,364 markets)** | [Solscan](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet) |
| **PREDICT Active Market Used for Swap Proof** | `8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya` | **Live (`BTC > $50,500 on Dec 10 20:00 UTC`, `mUSDC`)** | [Solscan](https://solscan.io/account/8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya?cluster=devnet) |
| **PREDICT Devnet `mUSDC` (6dp)** | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` | **Live (SPL Token, 6 decimals, judging collateral)** | [Solscan](https://solscan.io/account/3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ?cluster=devnet) |
| **Pyth Receiver Owner** | `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` | **Live (zero-CPI read)** | [Solscan](https://solscan.io/account/rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ?cluster=devnet) |
| **Pyth `SOL/USD` `PriceUpdateV2`** | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` | **Live (`134B`, `Full`, `msgOffset: 41`, exp `-8`)** | [Solscan](https://solscan.io/account/7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE?cluster=devnet) |
| **Pyth `BTC/USD` `PriceUpdateV2`** | `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` | **Live (`134B`, `Full`, `msgOffset: 41`, exp `-8`)** | [Solscan](https://solscan.io/account/4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo?cluster=devnet) |
| **Pyth `ETH/USD` `PriceUpdateV2`** | `42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC` | **Live (`134B`, `Full`, `msgOffset: 41`, exp `-8`)** | [Solscan](https://solscan.io/account/42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC?cluster=devnet) |

### Verified Active `mUSDC` Judging Epoch (`#1`) & Fresh Burner Proofs

Initialized via `scripts/seed-judging-epoch.ts` using official PREDICT `mUSDC` (`3WQ8hCq...`, open Dec 7–21, 2026) and immediately exercised end-to-end by a brand-new ephemeral browser-style burner (`87Ky2j6...a4ra`, auto-dripped `1,000 mUSDC` via the PREDICT faucet):

| Step | Instruction | Slot | Measured CU | Action | Solscan Devnet Proof |
|---|---|---:|---:|---|---|
| J0 | `init_epoch` | `530574110` | `26,751` | Seeded 14-day live `mUSDC` Judging Epoch `#1` (`BTC > $47,790`, `400 mUSDC` vault + `300 mUSDC` Rift) | [`5udQmWm3...LRfs9W`](https://solscan.io/tx/5udQmWm3CaSmBVY3Rqd6yndy9xjuLSJuF8Mn4ztZq9AEG7XcJr4R9omcuKLp6ccTapxF7Kbekaj7Wq492iLRfs9W?cluster=devnet) |
| J1 | `mint_split` | `530574152` | `18,072` | Fresh burner split `20.00 mUSDC` → `20.00 αUSDC + 20.00 ωUSDC` | [`vPATzpEB...bX9udi`](https://solscan.io/tx/vPATzpEB8gasn29gE5RyCGzfHgCEpXD7D3cHLjzCm98YZfcTQMfun52puTNprmEU1X9oMsCsFpMwSSjXZbX9udi?cluster=devnet) |
| J2 | `open_cond_perp` | `530574160` | `13,655` | Fresh burner `ALPHA` 25× LONG `SOL/USD` (`$10.00 αUSDC`, live zero-CPI Pyth) | [`4QQRN2Bd...7tTB2`](https://solscan.io/tx/4QQRN2Bd29iJuF9WsaSQEJHESDKysHhDMgfPwV2F7kgNyEQFRWZbo7UpajRAoFqYdtGBZXDgG4tLoAYeBZw7tTB2?cluster=devnet) |
| J3 | `open_cond_perp` | `530574168` | `13,637` | Fresh burner `OMEGA` 25× SHORT `SOL/USD` (`$10.00 ωUSDC`, live zero-CPI Pyth) | [`4r5bybb9...cx6ijc`](https://solscan.io/tx/4r5bybb9ZipfCQMef5JoZKAw8snswLqo7zWTGYgWZHLrMoNHgZgvwHUGzjck1cMc9k9q5uHPRTobrfNedPcx6ijc?cluster=devnet) |
| J4 | `teleport_margin` | `530574174` | `90,440` | Fresh burner teleported `5.00` free `ωUSDC → 4.947504 αUSDC` (`0%` fee) + atomic `ALPHA` rescue | [`4tCLSrYQ...qZsZgh`](https://solscan.io/tx/4tCLSrYQKqGqixxWcc5dz2NQ4ZarwT64t9waFZkzrQMHkQvPqDJhvVN5Hq5xXNiVygV7VrtFz3WUZLVwHtqZsZgh?cluster=devnet) |

### Verified Live On-Chain PREDICT Spark `pm-AMM` (`GV1FM...`) Swap Proofs

Executed directly against PREDICT's deployed Devnet `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` market [`8UrGyFkj...cjnya`](https://solscan.io/account/8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya?cluster=devnet) (`BTC > $50,500 on Dec 10 20:00 UTC`) via `scripts/verify-predict-swap.ts` and verified `meta.err === null`:

| Swap | Direction | Fee | On-Chain Delta | Slot | Measured CU | Solscan Devnet Proof |
|---|---|---|---|---:|---:|---|
| 1 | `usdcToYes` | `2%` USDC leg | `5.00 mUSDC → 18.631074 YES` | `530574495` | `695,927` | [`4ST72are...r5U55LZ`](https://solscan.io/tx/4ST72are9pMdLYxjF2MLNUYGh7WirzxND6HpL4wc62Ji2BVNGwXjnD2H1AjGG3dVW1acLFTtLTxbJR7Yur5U55LZ?cluster=devnet) |
| 2 | `yesToNo` | **`0%` outcome swap** | `18.631074 YES → 6.640759 NO` | `530574518` | `665,062` | [`5Mqnsh6Q...2e3Eui`](https://solscan.io/tx/5Mqnsh6QWZCakw2JAAbCHec5AMkXwjaD9tbkdY6xGWhC7Agfq6fzVRB54FrfzfaxPq3bWj3mkfuaiYtjsd2e3Eui?cluster=devnet) |

### Verified Devnet Lifecycle Transactions (Deploy + 300s Smoke + Collapse/Claim)

Every signature below was executed live against `https://api.devnet.solana.com` via `scripts/seed-devnet.ts` and verified `meta.err === null`. Steps 2–6 execute on **live epoch `#1796671432` (`is_sim_mode: false`)** reading real zero-CPI Devnet Pyth `PriceUpdateV2` prices (`SOL $59.5637`, `BTC $47,608.58`). Steps 7–8 verify full wavefunction collapse & 1:1 SPL payout on epoch `#1796671467`.

| Step | Instruction | Slot | Measured CU | Action | Solscan Devnet Proof |
|---|---|---:|---:|---|---|
| 0 | `deploy` | `530565826` | `2,670` | Deployed `schism` Anchor `0.32.1` sBPFv3 program | [`pMgPGfaP...jarP39`](https://solscan.io/tx/pMgPGfaPpunnVoowDnMHnDqiWKpNStYb6GHUvrktuLS8xo8VTfJbXV6bVnzXnhxCESC9SbxLCfXP1z3edjarP39?cluster=devnet) |
| 1 | `spl_token::mint_to` | — | — | Minted `25,000.00 sUSDC` (6dp) Devnet collateral | [`gfKsfyjt...vD8NRpE`](https://solscan.io/tx/gfKsfyjtxqrACLRLuwDsStbo9ydouAgsEXFe1CfSdD7n4t1PHNsxAmhwF21kzFxFiEBovzDqkgFY5wavvD8NRpE?cluster=devnet) |
| 2 | `init_epoch` | `530566363` | `29,750` | Seeded live 300s epoch `#1796671432` (`BTC > $47,600`) + vaults + Rift | [`21SCiQ6g...EwtavWh`](https://solscan.io/tx/21SCiQ6g82aFu6kLbvQ1XbJZZH8nuCUzbik7Hnj85Vu5JCG96XUCtFXJ3SpUCSuAYioJThdu5zwtJGsDaEwtavWh?cluster=devnet) |
| 3 | `mint_split` | `530566377` | `19,572` | Split `200.00 sUSDC` → `200.00 αUSDC + 200.00 ωUSDC` | [`4ejs5vzX...PaCuiDa`](https://solscan.io/tx/4ejs5vzXW7LZjcq3QMH912daNprKWjbTEWsFww3hRNx9j4GuTDN1ruGt58snnKDCmvMAQsmWPXbZq1WArPaCuiDa?cluster=devnet) |
| 4 | `open_cond_perp` | `530566382` | `13,655` | `ALPHA` 25× LONG `SOL/USD` (`$100 αUSDC`, live zero-CPI Pyth) | [`3Cdxf6Hq...uikhgJe`](https://solscan.io/tx/3Cdxf6HqGFCjH3Fj8nh7igLEZrQfsQ32Dpgam1EGroKx2PgYtaj3FEhgJDbkHRRQoyzvE5aazLnJncxmZuikhgJe?cluster=devnet) |
| 5 | `open_cond_perp` | `530566388` | `13,637` | `OMEGA` 25× SHORT `SOL/USD` (`$100 ωUSDC`, live zero-CPI Pyth) | [`4wvyfc8Y...TsE6K21a`](https://solscan.io/tx/4wvyfc8Yx6PVi5vpfhiGnXYFogAsSnHouYtM6ivXTgBAUgzySvZqwXzDauunfvujDhgjk8B45ytQ4eVUTsE6K21a?cluster=devnet) |
| 6 | `teleport_margin` | `530566393` | `60,392` | Swapped `50.00` free `ωUSDC → αUSDC` via dynamic `pm-AMM` + atomic ALPHA top-up | [`8EPynQ9q...RTLRuLv`](https://solscan.io/tx/8EPynQ9qUjSjTQnQHRWzzy2yxG5QKfZNkC7m2LTQbEDQyKaTaEkFmniUvRhGaW6aK4rdFqg8mDcQP1vfRTLRuLv?cluster=devnet) |
| 7 | `collapse_epoch` | `530566517` | `13,572` | Resolved epoch `#1796671467` → `ALPHA` wins (wavefunction collapse) | [`5xCkuEDu...NFkRfP3j`](https://solscan.io/tx/5xCkuEDuY5eUL6igGMty41bYepdLwk5cTEF8UiMJjwk8gTDDRf8vCpEN8qqLaDPYwGdAxMgb2GGDq2oVNFkRfP3j?cluster=devnet) |
| 8 | `claim_payout` | `530566568` | `15,527` | Auto-settled surviving `ALPHA` perp + redeemed `free_α` 1:1 to SPL `sUSDC` | [`4LnvsytR...GgUV7TN`](https://solscan.io/tx/4LnvsytRw3NqE8TzoA3aXGPzULgJmErd6YPszbrN5QaygzEq6CwPfCMrcgcEfoDqCVpyfSH7aJQwkUUMfGgUV7TN?cluster=devnet) |

Full structured deployment manifest saved in [`scripts/devnet-deployment.json`](./scripts/devnet-deployment.json).

Re-verify live Devnet infrastructure health anytime with zero private keys:

```bash
node scripts/check-predict-pmamm.ts
```

---

## PREDICT Spark `pm-AMM` Integration

Why `SCHISM: RIFT` is a **textbook native fit** for Paradigm's & PREDICT's `pm-AMM` (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`):

1. **Exact Mathematical Optimality (Single Terminal Binary):** Paradigm's dynamic `pm-AMM` is LVR-optimal specifically for **terminal European binary outcomes** driven by random-walk belief processes — *not* early-terminating one-touch barriers and *not* drifting multi-outcome leg sets. Each `SCHISM: RIFT` epoch needs exactly **one** 300-second terminal binary market (`BTC > K` or `SOL 5m% > ETH 5m%`), matching PREDICT's `300s` minimum market duration natively.
2. **`0%` `YES ↔ NO` Swap Fee:** PREDICT charges a 2% fee only on `USDC` entry/exit legs while charging **`0%` on direct `YES ↔ NO` swaps**. In `SCHISM: RIFT`, traders split complete sets (`1:1`) and use `teleport_margin` exclusively as a **`YES ↔ NO` (`αUSDC ⇌ ωUSDC`) swap** — meaning mid-epoch liquidation rescue avoids paying round-trip entry fees!
3. **Why Hybrid Composition (Honest Engineering Note):** The upstream `sparkfun-labs/pm-amm` repository targets `anchor-lang = 1.0` (`@anchor-lang/core`), whereas the Solana CLI/Anchor toolchain for `programs/schism` is `anchor-cli 0.32.1`. Rather than forking unstable cross-version crates, `SCHISM: RIFT` implements:
   - An exact `i128` 256-entry LUT dynamic `pm-AMM` **in-program** (`programs/schism/src/pm_amm.rs`) so `teleport_margin` + atomic perp margin top-up executes atomically in a single instruction with strict on-chain rounding and solvency guarantees; **and**
   - Live client-side inspection, **verified live on-chain swaps** (`usdcToYes` [`4ST72are...r5U55LZ`](https://solscan.io/tx/4ST72are9pMdLYxjF2MLNUYGh7WirzxND6HpL4wc62Ji2BVNGwXjnD2H1AjGG3dVW1acLFTtLTxbJR7Yur5U55LZ?cluster=devnet) & **`0%`-fee** `yesToNo` [`5Mqnsh6Q...2e3Eui`](https://solscan.io/tx/5Mqnsh6QWZCakw2JAAbCHec5AMkXwjaD9tbkdY6xGWhC7Agfq6fzVRB54FrfzfaxPq3bWj3mkfuaiYtjsd2e3Eui?cluster=devnet)), and auto-funded burner faucet integration against PREDICT's deployed Devnet `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` program (`443`-byte market layout filter) and `mUSDC` mint (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, faucet `POST https://pm-amm-devnet.vercel.app/api/faucet`).

---

## Security & Oracle Latency Disclosure

We disclose real Devnet microstructure constraints up front rather than hiding them behind mocks:

1. **Pyth Hermes `HTTP 401` & Live Devnet `PriceUpdateV2` Cadence:**
   - Unauthenticated `hermes.pyth.network` (REST & SSE) now requires Bearer API authentication (`HTTP 401`). `SCHISM: RIFT` makes **zero** calls to Hermes or DNS-restricted CEX endpoints.
   - Instead, both the on-chain Anchor program (zero-CPI) and browser cockpit read live, free, unauthenticated Devnet Pyth `PriceUpdateV2` accounts (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`).
   - **Observed Latency:** During active periods Devnet `PriceUpdateV2` updates every **9–16s**, during quieter Devnet intervals `SOL`/`BTC` lag **30–65s** (and `ETH` can occasionally pause several minutes on Devnet, creating a ~10–46 bps basis vs `lite-api.jup.ag/price/v3` spot). On-chain `oracle.rs` enforces `VerificationLevel::Full`, `MAX_ORACLE_AGE_SECS = 180s`, and `MAX_CONF_BPS = 500`.
2. **Stale-Oracle Late-Window Siphon Defense:**
   - An informed trader seeing `BTC` cross strike `K` off-chain before the next Devnet oracle post could attempt to dump dying `ωUSDC` across the Rift.
   - **Mitigations implemented:** (a) **Dynamic late-window Rift fee ramp** activating in the final **30 seconds** of each epoch (up to `late_fee_max_bps`); (b) automatic **Gaussian `L_eff(t) = L₀√(T - t)` liquidity shrink**, increasing price impact near expiry; (c) strict **free-margin teleport cap** blocking unrealized PnL extraction.
3. **Free Correlation Farming Defense:**
   - Because `BTC` and `SOL` exhibit high positive beta (`~0.85`), flat-funding conditional perps would let traders systematically drain passive House LPs with `ALPHA Long + OMEGA Short`.
   - **Mitigations implemented:** Steep **skew-funding slope `k_f`** (making crowded `BETA RIDER` flow pay `DECOUPLE`), **dynamic entry-imbalance fee** routed to `house_vault`, **hard net-OI caps**, and **ADL payout caps**.
4. **Mainnet Production Path:**
   - Upgrade from polled Devnet `PriceUpdateV2` to **Pyth Lazer** (sub-100ms signed price updates posted atomically via Jito/SWQoS staked RPC inside the same transaction as `teleport_margin` / `liquidate_in_world`).
   - Add multi-LP permissionless House Vault shares (ERC-4626 style per-world vault tokens), third-party security audit, and on-chain keeper incentives for `liquidate_in_world` and `collapse_epoch`.
5. **Key Hygiene:**
   - Auto-funded browser burner wallets are strictly labeled **`DEVNET BURNER`** and intended solely for frictionless Devnet evaluation. Never send mainnet funds to a burner address.

---

## Quickstart & Local Verification

### Prerequisites
- **Node.js** `>= 22.6` (tested on `v24.21.0`) & **pnpm** (`>= 10`)
- **Rust / Cargo**, **Solana CLI `2.3.0`**, **Anchor CLI `0.32.1`** (for contract build/tests)

### 1. Run the Web Cockpit

```bash
pnpm --dir app install
pnpm --dir app dev
```

Build for production:

```bash
pnpm --dir app exec tsc --noEmit
pnpm --dir app run build
```

**Cockpit Controls & Shortcuts:**
- `1` / `2` / `3`: Instant 1-click presets (`BETA RIDER`, `DECOUPLE`, `CHAOS LONG` — auto-splits collateral if free balance is zero)
- `Q` / `ArrowLeft` (hold): Siphon margin `ωUSDC → αUSDC` through the Rift
- `E` / `ArrowRight` (hold): Siphon margin `αUSDC → ωUSDC` through the Rift
- `M`: Mute/unmute procedural Web Audio SFX · `?`: Toggle Protocol & `pm-AMM` Proof Drawer · `Esc`: Close drawer/modal
- **4 Built-In `TURBO SIM 10×` Scenarios** (anchored to live spot for instant weekend/flat-market demos): `BETA SQUEEZE`, `FLASH DECOUPLE`, `WHIPSAW COLLAPSE`, `SOL vs ETH SPRINT`

### 2. Run On-Chain Unit & LiteSVM Solvency Tests (13/13 Passing)

> Use `-j 2` on hosts with ≤ 16 GiB RAM. No `solana-test-validator` required — integration tests run in-process via `litesvm`.

```bash
# 9 Rust fixed-point math, Hermite LUT, skew funding & Pyth fixture unit tests
cargo test -j 2 -p schism --lib

# 4 LiteSVM end-to-end lifecycle, complete-set solvency & exploit-guard tests
cargo test --manifest-path tests/litesvm/Cargo.toml -j 2

# Build SBF artifact (Devnet Agave 4.5 SIMD-0500 requires sBPFv3: --tools-version v1.54 --arch v3)
cargo build-sbf -j 2
```

### 3. Verify Live Devnet Feeds & Seed an Epoch

```bash
# Read-only health check (SCHISM program + PREDICT pm-AMM + mUSDC + Pyth SOL/BTC/ETH + Jupiter v3)
node scripts/check-predict-pmamm.ts

# Seed a live 300s Devnet epoch & execute full lifecycle smoke test (prints Solscan URLs)
node scripts/seed-devnet.ts --write-manifest
```

Optional flags: `--sim`, `--use-musdc`, `--faucet`, `--duration 300`, `--with-collapse`, `--dry-run`, `--keypair ~/.config/solana/deployer.json`.

---

## Documentation

- [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) — Timestamped **90-second demo climax**, **≤ 3-min Pitch Video**, and **≤ 5-min Technical Walkthrough**
- [`SUBMISSION_CHECKLIST.md`](./SUBMISSION_CHECKLIST.md) — Hackathon portal fields, deadline, prize tracks, RPC perks, and pre-flight QA checklist
- [`vercel.json`](./vercel.json) — Zero-config static SPA deployment targeting `app/dist`

---

## License

[MIT](./LICENSE) — Copyright (c) 2026 SCHISM: RIFT Contributors.
