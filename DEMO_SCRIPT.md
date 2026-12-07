# SCHISM: RIFT — Video & Live Demo Scripts

Prepared for the **Solana Perps & Prediction Markets Hackathon** (`Perps and Prediction Markets` — deadline `2026-12-08T21:00:00Z`).
Judging partners: **Phoenix**, **Phantom**, **Solflare**, **World**, and **Solana Foundation** (+ **Spark / PREDICT** bounty).

---

## Recording Pre-Flight Checklist

- **Resolution:** `1440×900` (16:10) or `1920×1080` (16:9 scaled to crisp `1440×900` viewport, dark OS chrome, no bookmarks bar)
- **Browser State:** Fresh profile or cleared `localStorage` so the zero-friction **`DEVNET BURNER`** badge + first-run quick-start ribbon appear cleanly
- **Audio:** Toggle Web Audio SFX **ON** (low enough that voiceover stays dominant — glass shatter & plasma siphon shimmer sell the tactility!)
- **Pre-verify Live Devnet:** Run `node scripts/check-predict-pmamm.ts` in a clean terminal before starting the technical walkthrough
- **Never expose:** Private keys, `~/.config/solana/deployer.json`, or personal browser notifications

---

## Part 1: The 90-Second Demo Climax (Live Stage / GIF / Judge Hook)

*Goal: Explain conditional split-reality perps, dead-timeline zero-loss liquidations, dynamic `pm-AMM` margin rescue, and wavefunction collapse in under 90 seconds.*

| Time | On-Screen Action | Visual Beat to Highlight | Voiceover / Script |
|---|---|---|---|
| **0:00–0:10** | Load `SCHISM: RIFT` desktop cockpit (`LIVE ORACLE` active). Point cursor briefly at `BTC > $K` gate, `ALPHA` (cyan) & `OMEGA` (magenta) towers, and `DEVNET BURNER` pill. | Full-viewport split-screen Prism Arena breathing at 60fps; zero wallet popup required. | *"One dollar. Two parallel leveraged realities. On SCHISM: RIFT, every USDC splits into an ALPHA universe where BTC finishes above strike, and an OMEGA universe where it finishes below — no wallet popup needed."* |
| **0:10–0:22** | Switch mode to **`TURBO SIM 10×`** → select **`BETA SQUEEZE`** (or click **`▶ PLAY 45s DEMO CLIMAX`**). Click **`SPLIT REALITY`** on `$100` (or click preset directly to show auto-split). | Crystalline split chime; balances tick to `FREE α: $100.00 | FREE ω: $100.00`. Center Rift glows at ~50/50. | *"Watch what happens when I split $100. I now hold 100 αUSDC in ALPHA and 100 ωUSDC in OMEGA, both backed 1:1 by the same $100 in escrow."* |
| **0:22–0:34** | Click **`BETA RIDER`** (`1` hotkey). | Both beveled capsule pods launch simultaneously — **25× LONG SOL** in ALPHA, **25× SHORT SOL** in OMEGA — each with a razor-bright glass liquidation floor. | *"One click launches BETA RIDER: 25× long SOL if BTC pumps, 25× short SOL if BTC dumps. Notice the Δr_f funding spread immediately pricing implied BTC-SOL correlation."* |
| **0:34–0:48** | Let BTC break above `K` and SOL surge upward into the `OMEGA` 25× short glass floor. Pause 1 second on impact! | **60ms hitstop**, camera shake, Voronoi glass shards raining down, bold stamp: **`LIQUIDATED IN OMEGA — $0 REAL LOSS`**. Rift glides rightward as ALPHA widens. | *"BTC rips past strike, SOL squeezes — boom! My OMEGA short just shattered its glass liquidation floor. On any other perp DEX, I'm wrecked. Here? Because OMEGA dies if BTC stays up, that liquidation costs me zero real dollars."* |
| **0:48–1:04** | SOL pulls back sharply toward the `ALPHA` long liquidation floor. **Hold `← SIPHON TO α`** (`Q` / `ArrowLeft`) for ~2.5s! | Plasma arc bends through the visibly thinning `L₀√(T-t)` pm-AMM Rift straight into the ALPHA pod. Floating callouts: `+αUSDC`, `LIQ FLOOR PUSHED ↓`, `0% FEE`. | *"Now SOL wicks down and threatens my winning ALPHA position. I hold SIPHON to teleport free ωUSDC through Paradigm's shrinking Gaussian pm-AMM — 0% base fee — and atomically push my ALPHA liquidation floor to safety."* |
| **1:04–1:18** | Final 3s countdown into `T = 0` **Wavefunction Collapse**. | White-gold singularity flash; OMEGA dissolves into rising magenta ash; ALPHA expands full-screen gold; **Replay Card Modal** lands with net PnL & `$0 REAL LOSS` chip. | *"Time expires — wavefunction collapse. OMEGA turns to ash, ALPHA settles 1:1 to real SPL collateral, and my net return is locked in on Solana."* |
| **1:18–1:30** | Click **Proof & Math** (`?`) drawer briefly → show live SVG Gaussian `pm-AMM` curve & click a real Devnet **Solscan** tx receipt. | Live verified `schism` Program ID (`8Lf2ha76...GeRHVb`) + PREDICT `GV1FM...` + Solscan Devnet confirmation. | *"Zero floats, pure i128 on-chain math, verified on Solana Devnet. That's SCHISM: RIFT."* |

---

## Part 2: Pitch Video Script (≤ 3 Minutes — Target `2:45`)

*Required hackathon framing: Real user & problem · Working end-to-end demo · Why Solana · Execution quality.*

### `[0:00–0:25]` Hook — The Event-Risk Whipsaw
- **Visual:** Clean dark title frame dissolving straight into a live glass-shatter liquidation frame (`LIQUIDATED IN OMEGA — $0 REAL LOSS`).
- **Narration:**
  > *"Every perp trader knows the worst feeling in crypto: calling the macro relationship right, getting wicked out in a 5-minute CPI or BTC spike, and watching your thesis print without you. Meanwhile, prediction-market hybrids like Drift BET and Hyperliquid HIP-4 just stick binary tokens into static cross-margin. We asked: what if one dollar could trade **both** sides of an event simultaneously — with leverage — and only the surviving reality counts? This is **SCHISM: RIFT**."*

### `[0:25–0:55]` The Mechanism (100% Solvency, Zero Magic)
- **Visual:** Show `README.md` Mermaid diagram or Protocol Drawer SVG curve cleanly while splitting `$100`.
- **Narration:**
  > *"Deposit $100 USDC into the Prism Vault, and the Anchor program mints 100 αUSDC for the **ALPHA** universe — BTC above strike — and 100 ωUSDC for the **OMEGA** universe — BTC at or below strike. Inside each universe runs a completely isolated 1-to-50× SOL perpetual market. Because exactly one universe survives at T = 0, every winning dollar is backed 1:1 by real SPL collateral. Between the two timelines sits a single 300-second Paradigm dynamic Gaussian `pm-AMM` — the exact terminal binary structure where `L(t) = L₀√(T-t)` achieves flat LVR decay — letting traders teleport free margin across realities at **0% base fee**."*

### `[0:55–2:00]` Live End-to-End Demo (Beta Squeeze Climax)
- **Visual:** Execute the exact live cockpit sequence:
  1. Show `LIVE ORACLE` badge reading real Devnet Pyth `PriceUpdateV2` (`SOL`, `BTC`, `ETH`).
  2. Switch to **`TURBO SIM 10×` → `BETA SQUEEZE`** (explaining briefly that it replays high-vol action anchored to live spot so judges don't wait 5 minutes on a flat weekend).
  3. Click **`BETA RIDER`** (`α 25× LONG · ω 25× SHORT`) — auto-splits and launches dual pods.
  4. Watch `OMEGA` glass floor shatter (`LIQUIDATED IN OMEGA — $0 REAL LOSS`).
  5. Hold **`← SIPHON`** to bend plasma margin across the thinning Rift into `ALPHA`.
  6. Hit `T = 0` **Wavefunction Collapse** and show the exportable PNG Replay Card.
  7. Point out **`Δr_f = r_{f,α} − r_{f,ω}`** — an endogenous implied correlation oracle created simply by traders expressing conditional perp flow.

### `[2:00–2:30]` Why Solana & Built for Real Users
- **Visual:** Open **Proof & Math** drawer → scroll to verified Devnet Program ID, PREDICT `GV1FM...`, Pyth `PriceUpdateV2` addresses, and Solscan Devnet tx links; briefly show wallet dropdown (`DEVNET BURNER` + Phantom/Solflare) and responsive mobile view.
- **Narration:**
  > *"SCHISM: RIFT only works on Solana. Live mid-epoch liquidation rescue requires sub-second finality and single-transaction composability between a Gaussian AMM swap and a perpetual margin top-up. Our Anchor 0.32.1 sBPFv3 program — live on Devnet at `8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb` — executes isolated conditional perps in 13.6k compute units and full cubic-Hermite Gaussian pm-AMM swaps plus atomic margin rescue in 60.4k compute units, reading Pyth PriceUpdateV2 with zero CPI. And for users opening inside Phantom or Solflare, auto-funded Devnet burner mode plus 1-click strategy presets drop time-to-first-trade to three seconds."*

### `[2:30–2:45]` Closing
- **Visual:** Full-screen resting Prism Arena + crisp slide/overlay showing live demo URL, GitHub repo, and Devnet Program ID.
- **Narration:**
  > *"Conditional split-reality perpetuals. Emergent implied correlation. Air-tight complete-set solvency wrapped in a 60fps tactile cockpit. Try SCHISM: RIFT live on Solana Devnet today."*

---

## Part 3: Technical Walkthrough Script (≤ 5 Minutes — Target `4:45`)

*Audience: Protocol & smart-contract engineers (Phoenix, Solana Foundation, Spark / PREDICT).*

### `[0:00–0:40]` Architecture & Repo Tour
- **Screen:** VS Code / editor tree showing `programs/schism/src/`, `tests/`, `app/src/`, and `scripts/`.
- **Talking Points:**
  - Clean separation: self-contained Anchor `0.32.1` program (`programs/schism`), LiteSVM in-process test suite (`tests/`), Vite 7 + React + Canvas 2D cockpit (`app/`), and zero-dependency Node 24 verification scripts (`scripts/`).
  - Explain our **9 core instructions**: `init_epoch`, `mint_split`, `merge_split`, `open_cond_perp`, `close_cond_perp`, `teleport_margin`, `liquidate_in_world`, `collapse_epoch`, `claim_payout`.

### `[0:40–1:50]` `gaussian.rs` & `pm_amm.rs` — Pure `i128` Paradigm Dynamic `pm-AMM`
- **Screen:** Open `programs/schism/src/math/gaussian.rs` and `programs/schism/src/math/pm_amm.rs` (highlight cubic-Hermite LUT, `accrue_dynamic_shrink`, and `swap_alpha_omega`).
- **Talking Points:**
  - Zero `f32`/`f64` anywhere on-chain. Public values at `1e9` scale, internal LUT at `1e12` scale (`ALPHA_SCALE = 1e12`) to eliminate tail cancellation.
  - 256-segment symmetric LUT for `φ(z)`, `Φ(z)`, and cancellation-free `g(u) = u·Φ(u) + φ(u)` over `|z| ∈ [0, 6]` with **cubic Hermite interpolation** reusing exact analytic derivatives — verified max error **`< 1e-8`** (`g(u)`: **`< 3.2e-10`**) vs `f64` reference!
  - Dynamic shrink: `α = isqrt((T - t₂) * 1e24 / (T - t₁))`, moving retired liquidity `((1-α)x, (1-α)y)` into `(escrow_alpha, escrow_omega)` so marginal probability `P_α = Φ((y-x)/L_eff)` stays mathematically identical (`<= 2e-8` drift across 60 steps).
  - Swap solver: `min(x', y') >= L_eff · g(-|y'-x'|/L_eff)` solved over safe domain `|z'| <= 5.8σ` via 8 Newton-Raphson iterations + 64-step bisection fallback. Point directly at the **strict floor rounding** of `amount_out` (always against trader, verified across 200 swap sizes + 200 zero-arb round-trips).

### `[1:50–2:50]` Solvency Invariants & Exploit Defenses (`lib.rs` / `perp.rs`)
- **Screen:** Open instruction handlers for `teleport_margin`, `liquidate_in_world`, `open_cond_perp`, and `claim_payout`.
- **Talking Points:**
  - **Anti-double-siphon:** `teleport_margin` debits *only* `free_w` — never locked margin or unrealized PnL — so traders cannot siphon paper gains out of a dying timeline before collapse.
  - **Atomic rescue:** When `auto_top_up_target_pos == true`, `amount_out` goes straight onto the opposing world's open position margin and immediately recomputes its safer `liq_price` in the same instruction.
  - **Residual-equity liquidation clamp:** `penalty = min(μ_mm · m, max(0, m + pnl))` eliminates phantom bad debt on gap wicks. Opposite world's struct is never touched.
  - **Correlation-farming defense:** Steep skew-funding slope `k_f` makes crowded `ALPHA Long / OMEGA Short` pay `DECOUPLE`, while `imbalance_fee_bps` feeds `house_vault`, `max_net_oi` caps directional exposure, and ADL caps `payout <= margin + house_vault`.
  - **Honest PREDICT Spark integration note:** Why a single 300s terminal binary with `0%` `YES ↔ NO` fee aligns with `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, and why we keep an in-program `i128` curve alongside client-side `GV1FM...` / `mUSDC` composition (avoiding Anchor `0.32.1` vs `1.0` crate conflicts).

### `[2:50–3:40]` Zero-CPI Pyth `PriceUpdateV2` & Honest Oracle Latency Disclosure
- **Screen:** Open `oracle.rs` side-by-side with a live terminal running:
  ```bash
  node scripts/check-predict-pmamm.ts
  ```
- **Talking Points:**
  - Pyth Hermes (`hermes.pyth.network`) returns `HTTP 401` without a Bearer API key, so we read live unauthenticated Devnet `PriceUpdateV2` accounts directly (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`, discriminator `22f123639d7ef4cd`, `msgOffset = 41` for `Full` verification, `exponent = -8`).
  - Point out the live `ageSec` and basis vs Jupiter v3 in the JSON output! Explain honestly that Devnet Pyth updates every ~11–16s active (up to ~30–94s quiet), which is why `teleport_margin` enforces a **late-30s dynamic fee surge** (`late_fee_max_bps`) on top of `L_eff(t)` decay — and why mainnet upgrades cleanly to **Pyth Lazer** atomic updates.

### `[3:40–4:20]` Tests & Live Devnet Transaction Proofs
- **Screen:** Show `cargo test -j 2 -p schism --lib` (**9/9 passed**) and `cargo test --manifest-path tests/litesvm/Cargo.toml -j 2` (**4/4 passed** — 13/13 total), then click through the live Solscan Devnet tabs from [`scripts/devnet-deployment.json`](./scripts/devnet-deployment.json):
  - Deployed sBPFv3 Program (`8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb`, deploy tx `pMgPGfaP...jarP39`)
  - Live 300s Epoch `#1796671432`: `init_epoch` (`21SCiQ6g...`, `29.7k CU`) → `mint_split` (`4ejs5vzX...`, `19.6k CU`) → `open_cond_perp` ALPHA (`3Cdxf6Hq...`, `13.7k CU`) & OMEGA (`4wvyfc8Y...`, `13.6k CU`) → `teleport_margin` (`8EPynQ9q...`, `60.4k CU`)
  - Collapsed Epoch `#1796671467`: `collapse_epoch` (`5xCkuEDu...`, `13.6k CU`) → `claim_payout` (`4LnvsytR...`, `15.5k CU`)
- **Talking Points:**
  - Point directly to real SPL transfers, Anchor event logs (`SplitMinted`, `PerpOpened`, `MarginTeleported`, `EpochCollapsed`, `PayoutClaimed`), and exact measured CU consumed on Solana Devnet.

### `[4:20–4:45]` 60fps Frontend Architecture & Zero-Re-Render Loop
- **Screen:** Briefly show `useSchismEngine.ts` (`getFrameState()`) + `PrismArenaCanvas.tsx` + `soundEngine.ts`, ending on the running app.
- **Talking Points:**
  - Ref-pulled `requestAnimationFrame` snapshot keeps Canvas 2D at silky 60fps (DPR capped `<= 2`, pre-allocated particle pool `<= 260` shards) with zero React render thrashing.
  - Web Audio procedural synthesis = zero external audio files and instant bundle load.
  - Async on-chain submission with explicit `mode: 'devnet' | 'sim'` tagging ensures the UI **never** fabricates a transaction hash.
  - Sign off with repo link and live demo URL.
