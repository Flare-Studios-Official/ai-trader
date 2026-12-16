import React, { useEffect, useState, useCallback } from 'react';
import { fetchReplaySessions, runPreviousSessionReplay } from '../services/api';
import { formatInr } from '../utils/format';
import { FlaskConical, Play, RefreshCw, AlertTriangle } from 'lucide-react';

export const StrategyLabView: React.FC = () => {
  const [symbol, setSymbol] = useState('NIFTY');
  const [date, setDate] = useState('');
  const [timeframe, setTimeframe] = useState('1m');
  const [riskProfile, setRiskProfile] = useState('BALANCED');
  const [targetMode, setTargetMode] = useState('AUTO');
  const [spreadMult, setSpreadMult] = useState('1');
  const [slippageMult, setSlippageMult] = useState('1');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<any | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);

  const loadSessions = useCallback(async () => {
    try {
      const res = await fetchReplaySessions();
      setSessions(res.sessions || []);
    } catch {
      // ignore initial load errors
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await runPreviousSessionReplay({
        symbol,
        ...(date.trim() ? { date: date.trim() } : {}),
        timeframe,
        risk_profile: riskProfile,
        target_mode: targetMode,
        initial_capital: 30000,
        spread_mult: Number(spreadMult) || 1,
        slippage_mult: Number(slippageMult) || 1,
      });
      setLatestRun(res);
      await loadSessions();
    } catch (err: any) {
      setError(err?.message || 'Replay failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <FlaskConical className="w-5 h-5 text-[#3F5BD9]" />
          <h2 className="text-base font-bold text-slate-900">V10 Strategy Lab & Previous-Session Replay</h2>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
            ₹30,000 Paper Capital • Zero Lookahead
          </span>
        </div>

        <form onSubmit={handleRun} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Market</label>
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="w-full text-xs border border-slate-300 rounded-lg px-2 py-2 bg-white">
              <option value="NIFTY">NIFTY</option>
              <option value="BANKNIFTY">BANKNIFTY</option>
              <option value="SENSEX">SENSEX</option>
              <option value="BANKEX">BANKEX</option>
              <option value="BITCOIN">BITCOIN (24/7)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Date (blank=Prev)</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Timeframe</label>
            <select value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className="w-full text-xs border border-slate-300 rounded-lg px-2 py-2 bg-white">
              <option value="1m">1m</option>
              <option value="3m">3m</option>
              <option value="5m">5m</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Risk Profile</label>
            <select value={riskProfile} onChange={(e) => setRiskProfile(e.target.value)} className="w-full text-xs border border-slate-300 rounded-lg px-2 py-2 bg-white">
              <option value="CONSERVATIVE">Conservative (1%)</option>
              <option value="BALANCED">Balanced (1.5%)</option>
              <option value="AGGRESSIVE">Aggressive (2%)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Target Mode</label>
            <select value={targetMode} onChange={(e) => setTargetMode(e.target.value)} className="w-full text-xs border border-slate-300 rounded-lg px-2 py-2 bg-white">
              <option value="AUTO">AUTO (Brain)</option>
              <option value="200-300">₹200–₹300</option>
              <option value="300-400">₹300–₹400</option>
              <option value="400-500">₹400–₹500</option>
              <option value="500-750">₹500–₹750</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Stress (Spr/Slp)</label>
            <div className="flex gap-1">
              <input value={spreadMult} onChange={(e) => setSpreadMult(e.target.value)} className="w-1/2 text-xs border border-slate-300 rounded-lg px-1.5 py-1.5" title="Spread multiplier" />
              <input value={slippageMult} onChange={(e) => setSlippageMult(e.target.value)} className="w-1/2 text-xs border border-slate-300 rounded-lg px-1.5 py-1.5" title="Slippage multiplier" />
            </div>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-[#3F5BD9] text-white hover:bg-[#334bc0] disabled:opacity-60"
          >
            {running ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {running ? 'Running...' : 'Run Replay'}
          </button>
        </form>

        {error && (
          <div className="mt-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {latestRun?.session && (
          <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div className="font-bold text-slate-900">
              Latest Run: {latestRun.session.symbol} {latestRun.session.session_date} ({latestRun.session.timeframe}) • {latestRun.session.replay_mode} • {latestRun.session.strategy_version}
            </div>
            <div className="flex flex-wrap gap-4 text-slate-700">
              <span>Trades: <b>{latestRun.session.total_trades}</b> ({latestRun.session.wins}W / {latestRun.session.losses}L)</span>
              <span>Win Rate: <b>{latestRun.session.win_rate}%</b></span>
              <span>Net P&amp;L: <b className={latestRun.session.net_pnl >= 0 ? 'text-emerald-700' : 'text-red-700'}>{formatInr(latestRun.session.net_pnl)}</b></span>
              <span>Max DD: <b>{formatInr(latestRun.session.max_drawdown)}</b></span>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-800">Saved Replay &amp; Version Comparison</h3>
          <button onClick={loadSessions} className="text-xs font-semibold text-[#3F5BD9] hover:underline">Refresh</button>
        </div>
        <table className="w-full text-xs text-left">
          <thead className="text-[11px] text-slate-500 border-b border-slate-200">
            <tr>
              <th className="py-2 pr-3">Market</th>
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">TF</th>
              <th className="py-2 pr-3">Version</th>
              <th className="py-2 pr-3">Mode</th>
              <th className="py-2 pr-3">Trades</th>
              <th className="py-2 pr-3">WR</th>
              <th className="py-2 pr-3">Net P&amp;L</th>
              <th className="py-2 pr-3">Max DD</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sessions.slice(0, 20).map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="py-2 pr-3 font-bold text-slate-900">{s.symbol}</td>
                <td className="py-2 pr-3">{s.session_date}</td>
                <td className="py-2 pr-3">{s.timeframe}</td>
                <td className="py-2 pr-3 font-mono text-[11px]">{s.strategy_version}</td>
                <td className="py-2 pr-3">{s.replay_mode}</td>
                <td className="py-2 pr-3">{s.total_trades} ({s.wins}W/{s.losses}L)</td>
                <td className="py-2 pr-3">{s.win_rate}%</td>
                <td className={`py-2 pr-3 font-bold ${Number(s.net_pnl) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {formatInr(Number(s.net_pnl || 0))}
                </td>
                <td className="py-2 pr-3">{formatInr(Number(s.max_drawdown || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
