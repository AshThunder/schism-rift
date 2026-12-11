/**
 * SCHISM: RIFT — Frozen Shared Protocol & Engine Types
 * Owned exclusively by `sdk-feeds`. Consumed by `ui-cockpit` and `canvas-fx`.
 */

export type WorldId = 'ALPHA' | 'OMEGA';

export type PerpSide = 'LONG' | 'SHORT';

export type EventGateKind = 'BTC_STRIKE' | 'SOL_ETH_RACE';

export type FeedMode = 'LIVE' | 'TURBO_SIM';

export type SimScenarioId =
  | 'BETA_SQUEEZE'
  | 'FLASH_DECOUPLE'
  | 'WHIPSAW_COLLAPSE'
  | 'SOL_ETH_SPRINT';

export type OracleSource = 'pyth_devnet' | 'jupiter_v3' | 'turbo_sim';

export type EpochPhase = 'LIVE' | 'COLLAPSING' | 'SETTLED';

export type PresetStrategy = 'BETA_RIDER' | 'DECOUPLE' | 'CHAOS_LONG';

export type SiphonDirection = 'TO_ALPHA' | 'TO_OMEGA';

export type TxMode = 'devnet' | 'sim';

export type TxStatus = 'pending' | 'confirmed' | 'failed' | 'sim';

export interface PricePoint {
  t: number; // epoch ms
  price: number;
}

export interface OracleSnapshot {
  btc: number;
  sol: number;
  eth: number;
  btcConf: number;
  solConf: number;
  ethConf: number;
  btcStart: number;
  solStart: number;
  ethStart: number;
  slot: number;
  publishTime: number; // unix seconds
  source: OracleSource;
  liveConnected: boolean;
  freshnessSec: number;
  btcHistory: PricePoint[];
  solHistory: PricePoint[];
  ethHistory: PricePoint[];
  /** Last verified live spot snapshot (even when running TURBO_SIM) */
  liveAnchor: {
    btc: number;
    sol: number;
    eth: number;
    source: 'pyth_devnet' | 'jupiter_v3' | 'seed';
    updatedAtMs: number;
  };
}

export interface PmAmmCurvePoint {
  x: number; // reserveAlpha (YES)
  y: number; // reserveOmega (NO)
  pAlpha: number; // marginal price Phi((y-x)/L)
}

export interface RiftPoolState {
  reserveAlpha: number; // x (αUSDC inside pm-AMM)
  reserveOmega: number; // y (ωUSDC inside pm-AMM)
  escrowAlpha: number; // collateral escrowed outside active dynamic band
  escrowOmega: number;
  l0: number; // initial Gaussian liquidity L_0
  lEff: number; // dynamic liquidity L_eff = L_0 * sqrt(tau / T)
  lEffRatio: number; // lEff / l0 in [0, 1]
  pAlpha: number; // Φ((y - x) / L_eff) in (0.01, 0.99)
  pOmega: number; // 1 - pAlpha
  tauMin: number; // remaining minutes
  tauSec: number; // remaining seconds
  totalDurationSec: number;
  lateFeeBps: number; // 0 normally (0% YES<->NO on PREDICT pm-AMM), ramps in final 30s
  isLateWindow: boolean;
  totalVolume: number; // cumulative notional swapped through Rift (USD)
  swapCount: number;
  lvrSavedUsd: number; // cumulative LVR saved vs static CPMM/pm-AMM
  quoteAlphaPerOmega: number; // marginal/10u output α per 1 ω
  quoteOmegaPerAlpha: number; // marginal/10u output ω per 1 α
  predictMarketPubkey?: string;
  predictMarketLabel?: string;
  predictSynced?: boolean;
}

export interface SiphonQuote {
  fromWorld: WorldId;
  toWorld: WorldId;
  amountIn: number;
  amountOut: number;
  effectiveRate: number; // amountOut / amountIn
  feeBps: number;
  feeUsd: number;
  priceImpactBps: number;
  postPAlpha: number;
  postPOmega: number;
  lvrSavedDelta: number;
  projectedNewLiqPrice?: number;
  canExecute: boolean;
  reason?: string;
}

export interface PerpPosition {
  id: string;
  world: WorldId;
  side: PerpSide;
  leverage: number;
  margin: number; // isolated world collateral locked (αUSDC or ωUSDC)
  notional: number; // margin * leverage at open (fixed size * entryPrice)
  sizeSol: number; // notional / entryPrice
  entryPrice: number;
  markPrice: number;
  liqPrice: number;
  equity: number; // max(0, margin + unrealizedPnl - fundingPaid)
  unrealizedPnl: number;
  pnlPct: number; // (equity - margin) / margin * 100
  fundingPaid: number; // cumulative funding (positive = paid, negative = earned)
  maintenanceMargin: number;
  distanceToLiqPct: number; // positive % away from liqPrice; 0 when breached
  liquidated: boolean;
  liquidatedAtMs?: number;
  liquidatedPrice?: number;
  openedAtMs: number;
  /** True when liquidated inside a world currently priced <= 50% (visual clarity badge) */
  isZeroRealLossLikely: boolean;
  /** Margin pushed into this position via Rift siphon */
  rescuedMarginAdded: number;
}

export interface NpcCapsule {
  id: string;
  handle: string;
  avatarColor: string;
  world: WorldId;
  side: PerpSide;
  leverage: number;
  margin: number;
  entryPrice: number;
  liqPrice: number;
  equity: number;
  pnlPct: number;
  liquidated: boolean;
  liquidatedAtMs?: number;
  distanceToLiqPct: number;
}

export interface GlassFloor {
  id: string;
  world: WorldId;
  side: PerpSide; // 'SHORT' floors sit above price, 'LONG' floors below price
  levelPrice: number;
  leverage: number;
  leverageLabel: string; // e.g. '50×', '35×', '25×', '15×', '10×'
  totalMarginAtRisk: number;
  capsuleCount: number;
  crackedPct: number; // 0 (intact) -> 1 (imminent breach)
  shattered: boolean;
  shatteredAtMs?: number;
  isUserFloor?: boolean;
}

export interface WorldState {
  id: WorldId;
  label: string; // 'ALPHA' | 'OMEGA'
  tokenSymbol: 'αUSDC' | 'ωUSDC';
  conditionLabel: string; // e.g. 'BTC > $47,400' or 'SOL 5m% > ETH 5m%'
  freeMargin: number; // unencumbered user world tokens (αUSDC or ωUSDC)
  lockedMargin: number; // user margin currently inside active position
  /** Anti-double-siphon safe extractable from open position: max(0, min(m, E) - IM) */
  positionExtractable: number;
  /** Total user collateral eligible to teleport across Rift right now */
  maxSiphonOut: number;
  houseVault: number;
  houseVaultInitial: number;
  longOi: number;
  shortOi: number;
  netOi: number; // longOi - shortOi
  oiLongRatio: number; // [0, 1]
  fundingRateApr: number; // signed % APR (positive = longs pay shorts)
  fundingRatePerHourBps: number;
  userPos: PerpPosition | null;
  npcCapsules: NpcCapsule[];
  floors: GlassFloor[];
  totalLiquidations: number;
  totalLiquidatedMargin: number;
}

export interface CorrelationMetrics {
  /** Δr_f = r_{f,α} − r_{f,ω} (% APR) — the novel on-chain implied correlation spread */
  fundingSpreadApr: number;
  /** Normalized implied correlation ρ_implied ∈ [-1, 1] */
  impliedCorr: number;
  regimeLabel: 'HIGH POSITIVE BETA' | 'MODERATE BETA' | 'NEUTRAL' | 'DECOUPLED' | 'INVERSE HEDGE';
  skewAlpha: number; // netOi / totalOi in [-1, 1]
  skewOmega: number;
}

export interface SolvencyProof {
  totalSplitUsdc: number;
  alphaBackingUsdc: number;
  omegaBackingUsdc: number;
  userSplitUsdc: number;
  npcSplitUsdc: number;
  riftInvariantResidual: number; // |f(x,y;L_eff)|
  isSolvent: boolean;
}

export type KillfeedKind =
  | 'LIQ'
  | 'USER_LIQ'
  | 'SIPHON'
  | 'OPEN'
  | 'CLOSE'
  | 'SPLIT'
  | 'MERGE'
  | 'COLLAPSE'
  | 'PREDICT_SYNC';

export interface KillfeedEvent {
  id: string;
  timestamp: number;
  kind: KillfeedKind;
  world?: WorldId;
  handle: string;
  summary: string;
  amountUsd?: number;
  leverage?: number;
  txSig?: string;
}

export type TxActionKind =
  | 'faucet'
  | 'init_epoch'
  | 'split'
  | 'merge'
  | 'open_perp'
  | 'close_perp'
  | 'siphon'
  | 'predict_swap'
  | 'collapse'
  | 'claim';

export interface TxReceipt {
  id: string;
  label: string;
  detail: string;
  signature?: string;
  mode: TxMode;
  status: TxStatus;
  solscanUrl?: string;
  timestamp: number;
  epochNumber?: number;
  /** True for Devnet receipts restored from localStorage from a prior browser session */
  fromPriorSession?: boolean;
  actionKind?: TxActionKind;
  world?: WorldId;
  program?: 'schism' | 'predict_pm_amm' | 'faucet';
}

export type CanvasEvent =
  | {
      type: 'LIQUIDATION_SHATTER';
      id: string;
      timestamp: number;
      world: WorldId;
      side: PerpSide;
      levelPrice: number;
      leverageLabel: string;
      isUser: boolean;
      handle?: string;
      marginLost: number;
      otherWorldProb: number;
    }
  | {
      type: 'SIPHON_PULSE';
      id: string;
      timestamp: number;
      fromWorld: WorldId;
      toWorld: WorldId;
      amountIn: number;
      amountOut: number;
      feeUsd: number;
      lvrSavedDelta: number;
      newLiqPrice?: number;
      isAuto: boolean;
      isUser: boolean;
    }
  | {
      type: 'CAPSULE_LAUNCH';
      id: string;
      timestamp: number;
      world: WorldId;
      side: PerpSide;
      leverage: number;
      margin: number;
      entryPrice: number;
      liqPrice: number;
      isUser: boolean;
      handle?: string;
    }
  | {
      type: 'SPLIT_FLASH';
      id: string;
      timestamp: number;
      amountUsdc: number;
    }
  | {
      type: 'COLLAPSE_BEGIN';
      id: string;
      timestamp: number;
      winner: WorldId;
      loser: WorldId;
    }
  | {
      type: 'COLLAPSE_DONE';
      id: string;
      timestamp: number;
      winner: WorldId;
      loser: WorldId;
      userNetPnl: number;
    }
  | {
      type: 'LVR_POPUP';
      id: string;
      timestamp: number;
      world?: WorldId;
      text: string;
      subtext?: string;
      accent: 'cyan' | 'magenta' | 'gold' | 'amber';
    };

export interface PresetStrategyConfig {
  id: PresetStrategy;
  name: string;
  tagline: string;
  alpha: { side: PerpSide; leverage: number };
  omega: { side: PerpSide; leverage: number };
  bestFor: string;
}

export interface SimScenarioConfig {
  id: SimScenarioId;
  name: string;
  shortLabel: string;
  durationSec: number;
  gateKind: EventGateKind;
  recommendedPreset: PresetStrategy;
  description: string;
}

export interface CollapseSummary {
  epochNumber: number;
  winner: WorldId;
  loser: WorldId;
  gateKind: EventGateKind;
  strikePrice: number;
  finalBtcPrice: number;
  finalSolPrice: number;
  finalEthPrice: number;
  solChangePct: number;
  ethChangePct: number;
  totalSplitUsdc: number;
  totalPayoutUsdc: number;
  netPnlUsd: number;
  netPnlPct: number;
  liquidatedInDeadWorld: boolean;
  liquidatedInWinningWorld: boolean;
  deadWorldMarginLost: number;
  riftMarginRescuedUsd: number;
  riftSwapCount: number;
  lvrSavedUsd: number;
  finalFundingSpreadApr: number;
  finalImpliedCorr: number;
  mode: TxMode;
  /** True while collapse_epoch + claim_payout are confirming live on Solana Devnet */
  settlingOnChain?: boolean;
  /** Concise failure note if an attempted Devnet settlement failed */
  settlementError?: string;
  /** On-chain EpochState PDA settled for this round (when user-owned) */
  epochPda?: string;
  settlementTxSig?: string;
  solscanUrl?: string;
  claimTxSig?: string;
  claimSolscanUrl?: string;
  /** Verified on-chain SPL mUSDC payout redeemed by claim_payout */
  onChainPayoutUsdc?: number;
  timestamp: number;
}

export interface WalletState {
  kind: 'burner' | 'phantom' | 'solflare';
  connected: boolean;
  publicKey: string | null;
  shortAddress: string;
  solBalance: number;
  mUsdcBalance: number;
  simUsdcBalance: number;
  /** Balance available for splitting in the active experience */
  activeUsdcBalance: number;
  faucetStatus: 'idle' | 'requesting' | 'funded' | 'rate_limited' | 'error';
  faucetMessage?: string;
  availableWallets: {
    phantom: boolean;
    solflare: boolean;
  };
  /** True when connected wallet/burner has Devnet SOL to sign real txs */
  isDevnetReady: boolean;
  lastBalanceSyncMs: number;
}

export interface PredictMarketSummary {
  pubkey: string;
  label: string;
  yesMint: string;
  noMint: string;
  collateralMint: string;
  reserveYes: number;
  reserveNo: number;
  liquidity: number;
  lEff: number;
  pYes: number;
  pNo: number;
  expiryTs: number;
  resolved: boolean;
  lastAccrualTs: number;
  source: 'devnet_live' | 'unavailable';
}

export interface OnChainStatus {
  schismProgramId: string | null;
  schismDeployed: boolean;
  epochPda: string | null;
  /** True when `epochPda` is a user-owned round PDA (`authority === connected wallet`) */
  isUserOwnedEpoch?: boolean;
  predictProgramId: string;
  mUsdcMint: string;
  activePredictMarket: PredictMarketSummary | null;
  predictMarketsCount: number;
  predictMirrorEnabled: boolean;
  confirmedDevnetTxCount: number;
  rpcEndpoint: string;
  rpcLatencyMs: number | null;
  pythFeeds: {
    sol: string;
    btc: string;
    eth: string;
  };
}

export interface DemoGuideState {
  active: boolean;
  elapsedSec: number;
  durationSec: number;
  stepIndex: number;
  headline: string;
  subline: string;
  suggestedAction?: 'SPLIT' | 'PRESET' | 'SIPHON_ALPHA' | 'SIPHON_OMEGA' | 'HOLD' | 'COLLAPSE';
}

export type HoverTarget =
  | {
      kind: 'capsule';
      world: WorldId;
      isUser: boolean;
      handle: string;
      side: PerpSide;
      leverage: number;
      margin: number;
      entryPrice: number;
      liqPrice: number;
      pnlPct: number;
      distanceToLiqPct: number;
      liquidated: boolean;
      screenX: number;
      screenY: number;
    }
  | {
      kind: 'floor';
      world: WorldId;
      floor: GlassFloor;
      screenX: number;
      screenY: number;
    };

/**
 * High-frequency mutable snapshot read inside requestAnimationFrame by PrismArenaCanvas.
 * Avoids React reconciliation on every animation tick.
 */
export interface FrameSnapshot {
  nowMs: number;
  epochNumber: number;
  phase: EpochPhase;
  winnerWorld: WorldId | null;
  collapseProgress: number; // 0..1 during COLLAPSING -> 1 when SETTLED
  gateKind: EventGateKind;
  feedMode: FeedMode;
  strikePrice: number;
  btcPrice: number;
  btcDeltaUsd: number;
  btcDeltaPct: number;
  solPrice: number;
  solStartPrice: number;
  ethPrice: number;
  ethStartPrice: number;
  solChangePct: number;
  ethChangePct: number;
  solEthSpreadPct: number;
  solHistory: PricePoint[];
  pAlpha: number;
  pOmega: number;
  l0: number;
  lEff: number;
  lEffRatio: number;
  isLateWindow: boolean;
  lateFeeBps: number;
  timeRemainingSec: number;
  totalDurationSec: number;
  alpha: WorldState;
  omega: WorldState;
  correlation: CorrelationMetrics;
  activeSiphon: SiphonDirection | null;
  siphonCharge01: number; // 0..1 while user holds siphon button
  autoSiphonEnabled: boolean;
  demoActive: boolean;
  lvrSavedUsd: number;
}

export interface SchismEngineState {
  epochNumber: number;
  phase: EpochPhase;
  winnerWorld: WorldId | null;
  gateKind: EventGateKind;
  feedMode: FeedMode;
  scenarioId: SimScenarioId;
  strikePrice: number;
  epochStartMs: number;
  epochEndMs: number;
  timeRemainingSec: number;
  totalDurationSec: number;
  /** User's cumulative USDC split into α+ω during current epoch */
  userEpochSplitUsdc: number;
  /** User's cumulative margin rescued across the Rift this epoch */
  userRiftRescuedUsd: number;
  userRiftSwapCount: number;
  oracle: OracleSnapshot;
  rift: RiftPoolState;
  alpha: WorldState;
  omega: WorldState;
  correlation: CorrelationMetrics;
  solvency: SolvencyProof;
  killfeed: KillfeedEvent[];
  txReceipts: TxReceipt[];
  activeToasts: TxReceipt[];
  wallet: WalletState;
  onChain: OnChainStatus;
  autoSiphonEnabled: boolean;
  activeSiphon: SiphonDirection | null;
  siphonChunkUsdc: number;
  demoGuide: DemoGuideState;
  collapseSummary: CollapseSummary | null;
  lastPresetUsed: PresetStrategy | null;
  /** Quick-start pill visibility (dismissible) */
  showQuickStart: boolean;
}

export interface CustomDualLaunchParams {
  alphaSide: PerpSide;
  alphaLeverage: number;
  alphaMargin?: number;
  omegaSide: PerpSide;
  omegaLeverage: number;
  omegaMargin?: number;
  autoSplitAmount?: number;
}

export interface SchismActions {
  // Core protocol actions
  splitReality: (amountUsdc: number) => Promise<void>;
  mergeReality: (amountUsdc?: number) => Promise<void>;
  applyPreset: (preset: PresetStrategy, autoSplitUsdc?: number) => Promise<void>;
  launchCustomDual: (params: CustomDualLaunchParams) => Promise<void>;
  openPosition: (world: WorldId, side: PerpSide, leverage: number, marginUsdc?: number) => Promise<void>;
  closePosition: (world: WorldId) => Promise<void>;
  /** Single discrete siphon transfer across the pm-AMM Rift */
  siphonOnce: (direction: SiphonDirection, amountUsdc?: number, isAuto?: boolean) => Promise<void>;
  /** Start/stop continuous hold-to-siphon beam pulsing */
  startHoldSiphon: (direction: SiphonDirection) => void;
  stopHoldSiphon: () => void;
  setAutoSiphon: (enabled: boolean) => void;
  setSiphonChunkUsdc: (amount: number) => void;
  getSiphonQuote: (direction: SiphonDirection, amountUsdc?: number) => SiphonQuote;

  // Mode, gate & epoch controls
  setFeedMode: (mode: FeedMode) => void;
  setEventGate: (gate: EventGateKind) => void;
  setScenario: (scenario: SimScenarioId, autoStart?: boolean) => void;
  resetEpoch: () => void;
  claimAndNextEpoch: () => Promise<void>;
  dismissCollapseModal: () => void;
  dismissQuickStart: () => void;
  /** Triggers the signature curated 45s BETA_SQUEEZE demo climax */
  runDemoClimax: () => Promise<void>;
  stopDemoClimax: () => void;
  /** Force immediate collapse (useful for testing/demo recovery) */
  forceCollapseNow: () => void;

  // Wallet & on-chain actions
  requestFaucetDrip: () => Promise<void>;
  connectBrowserWallet: (provider: 'phantom' | 'solflare') => Promise<void>;
  switchToBurner: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  refreshPredictMarkets: () => Promise<void>;
  setPredictMirrorEnabled: (enabled: boolean) => void;
  dismissToast: (id: string) => void;
}

export interface MutableQueueRef<T> {
  current: T[];
}

export interface UseSchismEngineReturn {
  state: SchismEngineState;
  actions: SchismActions;
  getFrameState: () => FrameSnapshot;
  /** Canvas consumes and drains pushed VFX events each frame */
  eventQueueRef: MutableQueueRef<CanvasEvent>;
}

// ============================================================================
// Constants & Verified Devnet Addresses
// ============================================================================

export const SOLANA_DEVNET_RPC = 'https://api.devnet.solana.com';
export const SOLANA_DEVNET_WS = 'wss://api.devnet.solana.com/';

/** Verified unauthenticated live Devnet Pyth PriceUpdateV2 accounts (owner: rec5EK...) */
export const PYTH_RECEIVER_PROGRAM_ID = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
export const PYTH_DEVNET_FEEDS = {
  sol: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
  btc: '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo',
  eth: '42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC',
} as const;

/** Companion live spot API (CORS verified; Hermes returns HTTP 401 — never call Hermes!) */
export const JUPITER_PRICE_V3_URL = 'https://lite-api.jup.ag/price/v3';
export const JUPITER_TOKEN_MINTS = {
  sol: 'So11111111111111111111111111111111111111112',
  wbtc: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
  weth: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
} as const;

/** Official PREDICT Spark dynamic pm-AMM (Devnet & Mainnet, verified executable) */
export const PREDICT_PM_AMM_PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
export const PREDICT_MUSDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
export const PREDICT_FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';

export const PRESET_STRATEGIES: Record<PresetStrategy, PresetStrategyConfig> = {
  BETA_RIDER: {
    id: 'BETA_RIDER',
    name: 'BETA RIDER',
    tagline: 'Ride positive BTC–SOL correlation',
    alpha: { side: 'LONG', leverage: 25 },
    omega: { side: 'SHORT', leverage: 25 },
    bestFor: 'Breakouts where SOL follows BTC direction',
  },
  DECOUPLE: {
    id: 'DECOUPLE',
    name: 'DECOUPLE',
    tagline: 'Fade consensus beta & earn Δr_f funding',
    alpha: { side: 'SHORT', leverage: 25 },
    omega: { side: 'LONG', leverage: 25 },
    bestFor: 'SOL/BTC divergence & collecting skew spread',
  },
  CHAOS_LONG: {
    id: 'CHAOS_LONG',
    name: 'CHAOS LONG',
    tagline: 'Asymmetric upside, hedged conviction',
    alpha: { side: 'LONG', leverage: 35 },
    omega: { side: 'LONG', leverage: 10 },
    bestFor: 'SOL strength regardless of BTC strike',
  },
};

export const SIM_SCENARIOS: Record<SimScenarioId, SimScenarioConfig> = {
  BETA_SQUEEZE: {
    id: 'BETA_SQUEEZE',
    name: 'Beta Squeeze Climax',
    shortLabel: 'BETA SQUEEZE',
    durationSec: 45,
    gateKind: 'BTC_STRIKE',
    recommendedPreset: 'BETA_RIDER',
    description:
      'BTC rallies past K & SOL squeezes OMEGA 25× shorts → pullback scares ALPHA for ← SIPHON rescue → breakout into gold collapse.',
  },
  FLASH_DECOUPLE: {
    id: 'FLASH_DECOUPLE',
    name: 'Flash Decouple',
    shortLabel: 'FLASH DECOUPLE',
    durationSec: 48,
    gateKind: 'BTC_STRIKE',
    recommendedPreset: 'DECOUPLE',
    description:
      'BTC grinds above K while SOL dumps hard across 3 long liquidation floors — rewards DECOUPLE contrarians.',
  },
  WHIPSAW_COLLAPSE: {
    id: 'WHIPSAW_COLLAPSE',
    name: 'Whipsaw Collapse',
    shortLabel: 'WHIPSAW',
    durationSec: 50,
    gateKind: 'BTC_STRIKE',
    recommendedPreset: 'BETA_RIDER',
    description:
      'Violent late reversal across Strike K in the final 18s as L_eff thins and late-window Rift fees surge.',
  },
  SOL_ETH_SPRINT: {
    id: 'SOL_ETH_SPRINT',
    name: 'SOL vs ETH Sprint',
    shortLabel: 'SOL vs ETH',
    durationSec: 45,
    gateKind: 'SOL_ETH_RACE',
    recommendedPreset: 'CHAOS_LONG',
    description:
      'Relative performance gate: ALPHA wins if SOL 5m% beats ETH 5m%. Neck-and-neck finish into expiry.',
  },
};

export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}?cluster=devnet`;
}
