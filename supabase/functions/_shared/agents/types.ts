// V10 Multi-Agent Type Contracts (Agents 01–54).
import type { CandleBar } from "../angelOne.ts";
import type { SmartScalpSignal, MarketRegime, StrategyFamily, QualityTier } from "../quantEngine.ts";

export type AgentGroup =
  | "DATA_INFRA"
  | "MARKET_INTEL"
  | "STRATEGY"
  | "OPTIONS_DIRECTION"
  | "RISK_EXECUTION"
  | "QA_RESEARCH";

export type AgentMode = "DETERMINISTIC" | "SUPERVISORY";
export type AgentStatus = "OK" | "VETO" | "WARN" | "ERROR" | "SKIPPED";
export type DataQualityStatus = "VALID" | "DEGRADED" | "UNAVAILABLE";

export interface MarketSnapshot {
  eventId: string;
  idempotencyKey: string;
  timestampSec: number;
  symbol: string;
  timeframe: string;
  candles1m: CandleBar[];
  candles5m: CandleBar[];
  candles15m: CandleBar[];
  livePrice: number;
  quoteFreshnessSec: number;
  isCrypto: boolean;
  isReplay: boolean;
  accountState: {
    initialCapitalInr: number;
    availableCashInr: number;
    investedInr: number;
    riskPerTradePct: number;
    dailyRealizedPnlInr: number;
    maxDailyLossInr: number;
    openPositionsCount: number;
    openSymbols: string[];
  };
}

export interface AgentResult<T = Record<string, unknown>> {
  agentId: string;
  agentName: string;
  group: AgentGroup;
  status: AgentStatus;
  dataQuality: DataQualityStatus;
  durationMs: number;
  summary: string;
  reasons: string[];
  payload: T;
}

export interface AgentContext {
  signal?: SmartScalpSignal;
  results: Map<string, AgentResult>;
}

export interface SpecialistAgent<T = Record<string, unknown>> {
  id: string;
  name: string;
  group: AgentGroup;
  mode: AgentMode;
  owner: string;
  responsibility: string;
  permissions: string[];
  timeBudgetMs: number;
  inputSchema: string;
  outputSchema: string;
  run: (snapshot: MarketSnapshot, ctx: AgentContext) => AgentResult<T>;
}

export interface AgentTelemetryEntry {
  id: string;
  name: string;
  group: AgentGroup;
  mode: AgentMode;
  owner: string;
  responsibility: string;
  status: "ACTIVE" | "DEGRADED" | "IDLE";
  invocations: number;
  completed: number;
  failed: number;
  vetoes: number;
  avgMs: number;
  lastRunAt: string | null;
  lastSummary: string;
  dataQuality: DataQualityStatus;
}

export interface DecisionExplainabilityRecord {
  eventId: string;
  idempotencyKey: string;
  timestampSec: number;
  symbol: string;
  finalAction: "BUY_CE" | "BUY_PE" | "BUY_SPOT" | "SELL_SPOT" | "NO_TRADE";
  strategy: StrategyFamily;
  regime: MarketRegime;
  qualityTier: QualityTier;
  calibratedConfidencePct: number;
  bullishEvidence: string[];
  bearishEvidence: string[];
  opposingEvidence: string[];
  adversarialNotes: string[];
  costCheckPassed: boolean;
  riskVetoReason: string | null;
  expectedGrossRewardInr: number;
  expectedNetRewardInr: number;
  maxExpectedLossInr: number;
  agentSummaries: Array<{ agentId: string; agentName: string; status: AgentStatus; summary: string }>;
  finalReason: string;
}
