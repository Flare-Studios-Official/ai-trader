import React, { useEffect, useState, useCallback } from 'react';
import { AgentTelemetryEntry, DecisionExplainabilityRecord } from '../types';
import { fetchAgentDecisionTraces, fetchAgentsStatus } from '../services/api';
import { Bot, ShieldCheck, AlertTriangle, RefreshCw, Activity } from 'lucide-react';

const GROUP_LABELS: Record<AgentTelemetryEntry['group'], string> = {
  DATA_INFRA: 'Group A — Market Data & Infrastructure (01–08)',
  MARKET_INTEL: 'Group B — Market Intelligence (09–18)',
  STRATEGY: 'Group C — Strategy Specialists (19–26)',
  OPTIONS_DIRECTION: 'Group D — Options & Direction Analysis (27–34)',
  RISK_EXECUTION: 'Group E — Verification, Risk & Execution (35–43)',
  QA_RESEARCH: 'Group F — Replay, Research & QA (44–54)',
};

export const AgentCentreView: React.FC = () => {
  const [agents, setAgents] = useState<AgentTelemetryEntry[]>([]);
  const [traces, setTraces] = useState<DecisionExplainabilityRecord[]>([]);
  const [version, setVersion] = useState<string>('v10.0_quantum_agents');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [st, tr] = await Promise.all([fetchAgentsStatus(), fetchAgentDecisionTraces()]);
      setAgents(st.agents || []);
      setVersion(st.strategy_version || 'v10.0_quantum_agents');
      setTraces(tr.traces || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load agent telemetry');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = Object.keys(GROUP_LABELS) as AgentTelemetryEntry['group'][];
  const visibleGroups = selectedGroup === 'ALL' ? groups : groups.filter((g) => g === selectedGroup);

  const activeCount = agents.filter((a) => a.status === 'ACTIVE').length;
  const vetoCount = agents.reduce((s, a) => s + a.vetoes, 0);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#3F5BD9]" />
            <h2 className="text-base font-bold text-slate-900">Flare Studios V10 Agent Centre</h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#3F5BD9] border border-blue-200">
              {agents.length} Specialist Agents • {version}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Paper-only execution (`REALTIME_REAL` disabled). Active: {activeCount}/{agents.length} • Total Vetoes: {vetoCount}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="ALL">All 6 Groups (54 Agents)</option>
            {groups.map((g) => (
              <option key={g} value={g}>{GROUP_LABELS[g]}</option>
            ))}
          </select>
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#3F5BD9] text-white hover:bg-[#334bc0] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {traces.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Activity className="w-4 h-4 text-[#3F5BD9]" />
            Recent Multi-Agent Decision Traces
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {traces.slice(0, 8).map((t) => (
              <div key={t.eventId} className="border border-slate-200 rounded-xl p-2.5 text-xs bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    {t.symbol} • {t.finalAction} ({t.strategy} / {t.regime})
                  </span>
                  <span className={`px-2 py-0.5 rounded-full font-semibold text-[10px] ${
                    t.finalAction === 'NO_TRADE' ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {t.qualityTier} • {t.calibratedConfidencePct}%
                  </span>
                </div>
                <p className="text-slate-600 mt-1">{t.finalReason}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {visibleGroups.map((g) => {
        const list = agents.filter((a) => a.group === g);
        return (
          <div key={g} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">{GROUP_LABELS[g]}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {list.map((a) => (
                <div key={a.id} className="border border-slate-200 rounded-xl p-3 bg-slate-50/60 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-bold text-[#3F5BD9]">{a.id}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        a.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-700'
                          : a.status === 'DEGRADED'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-slate-200 text-slate-600'
                      }`}>
                        {a.status}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 mt-1">{a.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{a.responsibility}</div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-200 text-[10px] text-slate-600 flex items-center justify-between">
                    <span>Runs: {a.invocations} • Vetoes: {a.vetoes}</span>
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-600" />
                      {a.avgMs}ms
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};
