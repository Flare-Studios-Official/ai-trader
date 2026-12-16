import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, Database, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { SystemHealthResponse } from '../types';
import { fetchSystemHealth } from '../services/api';

export const SystemHealthView: React.FC = () => {
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await fetchSystemHealth();
      setLatencyMs(Math.round(performance.now() - t0));
      setHealth(res);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Failed to reach /system/health');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="space-y-4">
      <section className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#3F5BD9]" />
            System Health &amp; API Reliability Monitor
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live Angel One SmartAPI telemetry, Supabase Edge Function health, paper-only safety lock, and 54-agent execution state.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#3F5BD9] hover:bg-[#324AB8] text-white text-xs font-semibold disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </section>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {health && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Database className="w-4 h-4 text-[#3F5BD9]" /> Backend &amp; Brain Version
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="w-3 h-3" /> ACTIVE
              </span>
            </div>
            <div className="text-sm font-bold text-slate-900 font-mono">{health.strategy_version}</div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">API Latency</div>
                <div className="font-bold text-slate-900 tabular-nums">{latencyMs ?? '—'} ms</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">Paper-Only Lock</div>
                <div className="font-bold text-emerald-700 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {health.realtime_real_enabled ? 'UNLOCKED' : 'ENFORCED'}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Wifi className="w-4 h-4 text-[#3F5BD9]" /> Angel One SmartAPI
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  health.angelConfigured ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                }`}
              >
                {health.angelConfigured ? 'CONFIGURED' : 'MISSING'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">Hist Calls</div>
                <div className="font-bold text-slate-900 tabular-nums">{health.angelTelemetry.histRequests}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">Cache Hits</div>
                <div className="font-bold text-emerald-700 tabular-nums">{health.angelTelemetry.histCacheHits}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">Cache Size</div>
                <div className="font-bold text-slate-900 tabular-nums">{health.angelTelemetry.cacheEntries}</div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              Rate-limit errors: <span className="font-semibold text-slate-800">{health.angelTelemetry.rateLimitErrors}</span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#3F5BD9]" /> 54-Agent Mesh Status
              </span>
              <span className="text-[10px] font-bold text-[#3F5BD9] bg-blue-50 px-2 py-0.5 rounded-full">
                {health.agentsSummary.total} AGENTS
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-emerald-50 rounded-xl p-2">
                <div className="text-emerald-700 text-[10px]">Active</div>
                <div className="font-bold text-emerald-900 tabular-nums">{health.agentsSummary.active}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-2">
                <div className="text-slate-500 text-[10px]">Waiting</div>
                <div className="font-bold text-slate-900 tabular-nums">{health.agentsSummary.waiting}</div>
              </div>
              <div className="bg-rose-50 rounded-xl p-2">
                <div className="text-rose-700 text-[10px]">Degraded</div>
                <div className="font-bold text-rose-900 tabular-nums">{health.agentsSummary.degraded}</div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              Indian Market: <span className="font-semibold text-slate-800">{health.indianSession.statusLabel}</span> • BTC 24/7 Live
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
