# SCHISM: RIFT — Hackathon Submission Checklist

## Official Event Facts (Verified Live)

| Field | Value |
|---|---|
| **Hackathon** | Solana **Perps and Prediction Markets** (*"Long the future. $50K in prizes."*) |
| **Event Page** | <https://hackathons.solana.com/hackathons/perps-and-prediction-markets> |
| **Submission Portal** | <https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit> *(login required; private until post-judging; 1 submission per team; edits allowed until deadline)* |
| **Submission Deadline** | **`2026-12-08T21:00:00Z`** — **Tue Dec 8, 2026 · 4:00 PM EST · 10:00 PM CET** *(no late submissions!)* |
| **Judging Window Ends** | `2026-12-15T21:00:00Z` (Dec 15, 2026, 4:00 PM EST) |
| **Main Track Prize Pool** | **$50,000 USDC** (Solana Foundation, flat Top-6: 1st `$9,900` · 2nd `$9,000` · 3rd `$8,500` · 4th `$8,000` · 5th `$7,500` · 6th `$7,100`) |
| **Main Track Judging Partners** | **World** · **Phoenix** · **Solflare** · **Phantom** |
| **Sponsor Bounty (Optional)** | **Best use of the pm-AMM by PREDICT — Spark** (`$1,000` *investment, NOT a grant* + support toward raising up to `$25k` on Backable; public GitHub repo required; traction is highest-weighted criterion) |

---

## Non-Judged Infrastructure Perks (Optional RPC Upgrades)

If public `https://api.devnet.solana.com` rate-limits during video recording or judging traffic, claim either free RPC developer plan and set `VITE_SOLANA_RPC_URL` / `SOLANA_RPC_URL`:

1. **OrbitFlare — 1 Week Free Developer Plan (`$49/mo` value)**
   - Docs: <https://docs.orbitflare.com/>
   - Claim: Sign up at <https://orbitflare.com/> and open a claim ticket in <https://discord.gg/orbitflare>
2. **Helius — 1 Month Free Developer Plan (`$49/mo` value, 10M credits, 50 RPS, staked connections)**
   - Docs: <https://www.helius.dev/docs>
   - Claim: Sign up at <https://dashboard.helius.dev/signup> and message <https://t.me/bradyowen>

---

## Portal Submission Form — Ready-to-Paste Copy

- **Project Name:** `SCHISM: RIFT`
- **One-Line Tagline (≤ 120 chars):**
  `Split $1 into parallel conditional perps, survive wrong-timeline liquidations for $0 loss, and teleport margin via pm-AMM.`
- **Primary Track:** `Main Track` (Wedge: *Perpetuals × Prediction Markets Fusion*)
- **Sponsor Track (1 of up to 3):** `Best use of the pm-AMM by PREDICT — Spark` *(confirm public repo + note live `GV1FM...` integration & why single 300s terminal binary + 0% `YES↔NO` swap fits `pm-AMM`)*
- **Public GitHub Repo URL:** <https://github.com/AshThunder/schism-rift> *(public on `main`)*
- **Live Demo URL (Primary — Vercel):** <https://schism-rift.vercel.app/> *(Mirror — GitHub Pages: <https://ashthunder.github.io/schism-rift/>)*
- **Pitch Video URL (≤ 3 min):** *(YouTube unlisted / Loom / X video — target `2:45` using [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md))*
- **Technical Walkthrough Video URL (≤ 5 min):** *(target `4:45` using [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md))*
- **Pitch Deck:** *Not required* (all math, architecture, and Solscan proofs live in [`README.md`](./README.md)).

### Short Description (Paste into Portal Body)

> **SCHISM: RIFT** lets traders split `1 USDC` into two parallel leveraged realities (`1 αUSDC + 1 ωUSDC`) anchored to a 300-second binary event (`BTC > K` or `SOL 5m% > ETH 5m%`). Inside each isolated timeline runs a `1–50×` `SOL/USD` perpetual market rendered as destructible glass liquidation towers. Getting liquidated inside the losing timeline costs **$0 real USDC**. Mid-epoch, traders hold **`← SIPHON`** to teleport free margin across a dynamically shrinking Paradigm Gaussian **`pm-AMM` Rift** (`L(t) = L₀√(T−t)`, `0%` base `YES↔NO` swap fee) and atomically push their surviving liquidation floor out of danger. Meanwhile, steep skew funding across the two worlds produces a live, market-cleared **Implied Correlation Oracle** (`Δr_f = r_{f,α} − r_{f,ω}`).
>
> Built with a self-contained **Anchor `0.32.1`** sBPFv3 program deployed live on **Solana Devnet** (`8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb` — pure `i128` 256-segment cubic-Hermite Gaussian LUT `< 1e-8` error + Newton-Raphson solver, strict complete-set conservation, anti-double-siphon free-margin cap, residual-equity liquidation clamp, zero-CPI Pyth `PriceUpdateV2` reads, 13/13 Rust & LiteSVM tests passing), integrated with PREDICT Spark's live Devnet `pm-AMM` (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) and `mUSDC` faucet, and paired with a zero-popup 60fps Canvas 2D cockpit supporting auto-funded Devnet burner wallets plus Phantom and Solflare.

### PREDICT Spark Bounty Justification (Paste if Prompted)

- **Why `pm-AMM` beats CLOB / LMSR / CPMM / Parimutuel:** Each epoch is a single 300-second terminal European binary — the exact regime where Paradigm's Gaussian invariant `(y-x)Φ(z) + L√(T-t)φ(z) = y` delivers uniform expected LVR (`½V₀`) without orderbook cold-start or late-expiry pool drain.
- **`0%` `YES ↔ NO` Fee Synergy:** Traders mint/merge complete sets 1:1 and route `teleport_margin` strictly between `YES` (`αUSDC`) and `NO` (`ωUSDC`), leveraging PREDICT's `0%` direct outcome-swap fee for mid-epoch liquidation rescue.
- **Official Links:** Spark (<https://justspark.fun/>) · TG (<https://t.me/sparkdotfun/4496>) · PREDICT `pm-AMM` Devnet & Mainnet Program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) · Devnet `mUSDC` (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`).
- **Live Verified Devnet `GV1FM...` Swap Proofs (Market `8UrGyFkjE9hRLBPm2eAytpmQktmh5LZtFQXxfv6cjnya`, `BTC > $50,500`):**
  - `usdcToYes` (`5.00 mUSDC → 18.631074 YES`): <https://solscan.io/tx/4ST72are9pMdLYxjF2MLNUYGh7WirzxND6HpL4wc62Ji2BVNGwXjnD2H1AjGG3dVW1acLFTtLTxbJR7Yur5U55LZ?cluster=devnet> (slot `530574495`)
  - `yesToNo` (`18.631074 YES → 6.640759 NO`, **`0%` fee**): <https://solscan.io/tx/5Mqnsh6QWZCakw2JAAbCHec5AMkXwjaD9tbkdY6xGWhC7Agfq6fzVRB54FrfzfaxPq3bWj3mkfuaiYtjsd2e3Eui?cluster=devnet> (slot `530574518`)
- **Live Active `mUSDC` Judging Epoch (`#1`, open through Dec 21, 2026):**
  - Epoch PDA: `9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp` (<https://solscan.io/account/9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp?cluster=devnet>)
  - `init_epoch`: <https://solscan.io/tx/5udQmWm3CaSmBVY3Rqd6yndy9xjuLSJuF8Mn4ztZq9AEG7XcJr4R9omcuKLp6ccTapxF7Kbekaj7Wq492iLRfs9W?cluster=devnet> (slot `530574110`)
  - Fresh burner E2E (`mint_split` + `ALPHA`/`OMEGA` `open_cond_perp` + `teleport_margin`): [`4tCLSrYQ...qZsZgh`](https://solscan.io/tx/4tCLSrYQKqGqixxWcc5dz2NQ4ZarwT64t9waFZkzrQMHkQvPqDJhvVN5Hq5xXNiVygV7VrtFz3WUZLVwHtqZsZgh?cluster=devnet) (slot `530574174`)

---

## Pre-Flight Verification Checklist

### 1. On-Chain Program & Live Devnet Proofs
- [x] `cargo test -j 2 -p schism --lib` (9/9) + `cargo test --manifest-path tests/litesvm/Cargo.toml -j 2` (4/4) pass 100% (13/13 total)
- [x] `cargo build-sbf -j 2` sBPFv3 (`--tools-version v1.54 --arch v3`) built cleanly
- [x] Anchor program deployed to Solana Devnet at `8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb` (`executable: true`, deploy tx `pMgPGfaP...jarP39`, slot `530565826`)
- [x] `node scripts/check-predict-pmamm.ts` returns `"ok": true` (`SCHISM` + `PREDICT GV1FM...` + `mUSDC` + Pyth `SOL/BTC/ETH`)
- [x] `node scripts/seed-devnet.ts --write-manifest` + `--sim --with-collapse` completed cleanly against live Devnet
- [x] Active 14-day `mUSDC` Judging Epoch `#1` (`9TsvVD3XxuVbQEVUWMzCeDtDCrf16EC2DJLPqbBxdBXp`, open through Dec 21, 2026) initialized and verified end-to-end with a fresh ephemeral burner (`mint_split`, `open_cond_perp` ALPHA/OMEGA, `teleport_margin`)
- [x] Two live on-chain PREDICT `GV1FM...` swaps (`usdcToYes` `4ST72are...r5U55LZ` + `0%`-fee `yesToNo` `5Mqnsh6Q...2e3Eui`) verified via `getTransaction` (`meta.err === null`) and saved in `scripts/devnet-deployment.json`
- [x] All Solscan Devnet links in `README.md` verified via `getTransaction` (`meta.err === null`) with exact measured CU
- [x] Verified UI screenshots copied to `docs/screenshots/`, embedded in `README.md`, and root MIT `LICENSE` added

### 2. Frontend Build, Feeds & Security Hygiene
- [x] `pnpm --dir app exec tsc -b --noEmit` exits `0`
- [x] `pnpm --dir app run build` exits `0` with hoisted `Buffer` polyfill verified in production bundle
- [x] Zero references to `hermes.pyth.network` (401), Binance, Coinbase, or Kraken in `app/src/`
- [x] Zero committed private keys, `.env` secrets, or `*.keypair.json` files (`.gitignore` active)
- [x] Live console check in Chromium: **0 errors**, **0 uncaught pageerrors**

### 3. Visual & Interactive QA (Desktop `1440×900` + Mobile `390×844`)
- [x] Landing cockpit loads cleanly with balanced `~51%` live oracle reading, crisp typography, zero clipping, no desktop scrollbars
- [x] `BETA RIDER` 1-click preset splits collateral and launches dual `ALPHA` & `OMEGA` capsules + glass liquidation floors
- [x] `TURBO SIM 10×` (`BETA SQUEEZE`) shatters `OMEGA` glass floor and stamps **`LIQUIDATED IN OMEGA — $0 REAL LOSS`**
- [x] Holding **`← SIPHON`** (`Q` / `ArrowLeft`) fires plasma beam across Rift, coalesces `+9.2 αUSDC`, pushes `ALPHA` floor down
- [x] `T = 0` **Wavefunction Collapse** triggers golden expansion + crisp Replay Card modal + 1200×675 PNG export
- [x] **Proof & Math** drawer shows live SVG Gaussian `pm-AMM` curve, exact solvency (`M = α = ω`), deployed Devnet Program ID, PREDICT `GV1FM...`, and tx receipt log
- [x] Mobile `390×844` passes with `scrollWidth <= clientWidth` (full `460px` arena height, zero horizontal overflow)

### 4. Git, Hosting & Videos
- [x] Public GitHub repo pushed (`main` branch at <https://github.com/AshThunder/schism-rift>; MIT `LICENSE` & `README.md` screenshots + Mermaid diagram live)
- [x] Static SPA deployed live on Vercel (<https://schism-rift.vercel.app/> via `app/vercel.json`) and mirrored on GitHub Pages (<https://ashthunder.github.io/schism-rift/> via `.github/workflows/deploy-pages.yml`)
- [ ] Pitch video recorded (`≤ 3 min`), uploaded & verified viewable in incognito
- [ ] Technical walkthrough recorded (`≤ 5 min`), uploaded & verified viewable in incognito
- [ ] Early draft submitted at <https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit> **at least 2 hours before `2026-12-08T21:00:00Z`** (remember: edits remain open until exact close!)
