// V10 Chief Intelligence Orchestrator (AGENT_54).
// Coordinates Groups A–E on an immutable MarketSnapshot with idempotency, veto enforcement, and explainability.
import type { SmartScalpSignal } from "../quantEngine.ts";
import { AGENT_REGISTRY, recordAgentTelemetry } from "./registry.ts";
import type {
  AgentContext,
  AgentResult,
  DecisionExplainabilityRecord,
  MarketSnapshot,
} from "./types.ts";

const RECENT_TRACES: DecisionExplainabilityRecord[] = [];
const IDEMPOTENCY_CACHE = new Map<string, { atMs: number; record: DecisionExplainabilityRecord }>();

export function getRecentDecisionTraces(limit = 30): DecisionExplainabilityRecord[] {
  return RECENT_TRACES.slice(0, limit);
}

export function clearOrchestratorCaches(): void {
  RECENT_TRACES.length = 0;
  IDEMPOTENCY_CACHE.clear();
}

export function orchestrateTradeDecision(
  snapshot: MarketSnapshot,
  signal: SmartScalpSignal,
  opts: { recordTrace?: boolean } = {}
): {
  approved: boolean;
  vetoReason: string | null;
  record: DecisionExplainabilityRecord;
} {
  const cached = IDEMPOTENCY_CACHE.get(snapshot.idempotencyKey);
  if (cached && Date.now() - cached.atMs < 60_000) {
    return {
      approved: cached.record.finalAction !== "NO_TRADE",
      vetoReason: cached.record.riskVetoReason,
      record: cached.record,
    };
  }

  const ctx: AgentContext = { signal, results: new Map<string, AgentResult>() };
  const activeAgents = AGENT_REGISTRY.filter((a) => a.group !== "QA_RESEARCH" || a.id === "AGENT_45" || a.id === "AGENT_54");

  let firstVeto: string | null = null;
  for (const agent of activeAgents) {
    const res = agent.run(snapshot, ctx);
    ctx.results.set(agent.id, res);
    recordAgentTelemetry(agent, res);
    if ((res.status === "VETO" || res.status === "ERROR") && !firstVeto) {
      firstVeto = `${agent.id} (${agent.name}): ${res.summary}`;
    }
  }

  const isHold = signal.signal === "HOLD";
  const approved = !isHold && firstVeto === null;

  let finalAction: DecisionExplainabilityRecord["finalAction"] = "NO_TRADE";
  if (approved) {
    if (snapshot.isCrypto) finalAction = signal.signal === "BUY" ? "BUY_SPOT" : "SELL_SPOT";
    else finalAction = signal.signal === "BUY" ? "BUY_CE" : "BUY_PE";
  }

  const bullRes = ctx.results.get("AGENT_31");
  const bearRes = ctx.results.get("AGENT_32");
  const advRes = ctx.results.get("AGENT_35");
  const dirRes = ctx.results.get("AGENT_33");
  const costRes = ctx.results.get("AGENT_36");

  const opposingEvidence: string[] = [];
  if (signal.signal === "BUY" && signal.sellScore >= 40) {
    opposingEvidence.push(`Opposing SELL score ${signal.sellScore}/100`);
  } else if (signal.signal === "SELL" && signal.buyScore >= 40) {
    opposingEvidence.push(`Opposing BUY score ${signal.buyScore}/100`);
  }
  if (dirRes && dirRes.status === "VETO") opposingEvidence.push(dirRes.summary);

  const record: DecisionExplainabilityRecord = {
    eventId: snapshot.eventId,
    idempotencyKey: snapshot.idempotencyKey,
    timestampSec: snapshot.timestampSec,
    symbol: snapshot.symbol,
    finalAction,
    strategy: signal.selectedStrategy,
    regime: signal.marketRegime,
    qualityTier: signal.qualityTier ?? "NO_TRADE",
    calibratedConfidencePct: signal.confidence,
    bullishEvidence: bullRes?.reasons ?? [],
    bearishEvidence: bearRes?.reasons ?? [],
    opposingEvidence,
    adversarialNotes: advRes?.reasons?.length ? advRes.reasons : [advRes?.summary ?? "OK"],
    costCheckPassed: costRes?.status !== "VETO",
    riskVetoReason: firstVeto,
    expectedGrossRewardInr: 0,
    expectedNetRewardInr: 0,
    maxExpectedLossInr: 0,
    agentSummaries: Array.from(ctx.results.values()).map((r) => ({
      agentId: r.agentId,
      agentName: r.agentName,
      status: r.status,
      summary: r.summary,
    })),
    finalReason: isHold
      ? signal.decisionReason
      : firstVeto
      ? `Blocked by ${firstVeto}`
      : `Approved ${finalAction} [${signal.selectedStrategy}/${signal.marketRegime}]`,
  };

  if (IDEMPOTENCY_CACHE.size > 500) IDEMPOTENCY_CACHE.clear();
  IDEMPOTENCY_CACHE.set(snapshot.idempotencyKey, { atMs: Date.now(), record });

  if (opts.recordTrace !== false) {
    RECENT_TRACES.unshift(record);
    if (RECENT_TRACES.length > 50) RECENT_TRACES.length = 50;
  }

  return { approved, vetoReason: firstVeto, record };
}
