import {
  CandlesResponse,
  OptionsChainResponse,
  OverviewResponse,
  SearchInstrumentItem,
} from '../types';

const DEFAULT_SUPABASE_API = 'https://opmkursqgkqvqvlwtzin.supabase.co/functions/v1/trader-api';
let websiteSessionToken = '';

function getApiBase(): string {
  const envUrl = (import.meta as any)?.env?.VITE_API_BASE_URL;
  if (typeof envUrl === 'string' && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    if (window.location.pathname.startsWith('/about/ai-trader')) {
      return '/about/ai-trader/api';
    }
    if (window.location.hostname.endsWith('github.io')) {
      return DEFAULT_SUPABASE_API;
    }
  }
  return '/api';
}

export function hasWebsiteSession(): boolean {
  return Boolean(websiteSessionToken);
}

export function clearWebsiteSession(): void {
  websiteSessionToken = '';
}

export async function loginWithWebsitePassword(password: string): Promise<void> {
  const base = getApiBase();
  const isCrossOrigin = base.startsWith('http://') || base.startsWith('https://');
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    credentials: isCrossOrigin ? 'omit' : 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.token) {
    throw new Error(data?.error || 'Invalid website password');
  }
  websiteSessionToken = String(data.token);
}

export class ApiAuthError extends Error {
  status = 401;
  constructor(message = 'Authentication required') {
    super(message);
    this.name = 'ApiAuthError';
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBase();
  const url = `${base}${path}`;
  const isCrossOrigin = base.startsWith('http://') || base.startsWith('https://');
  const res = await fetch(url, {
    credentials: isCrossOrigin ? 'omit' : 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(websiteSessionToken ? { Authorization: `Bearer ${websiteSessionToken}` } : {}),
      ...(init?.headers || {}),
    },
    ...init,
  });

  if (res.status === 401) {
    websiteSessionToken = '';
    throw new ApiAuthError('Authentication required — please enter the website password.');
  }

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchOverview(watchSymbol?: string): Promise<OverviewResponse> {
  const q = watchSymbol ? `?symbol=${encodeURIComponent(watchSymbol)}` : '';
  return requestJson<OverviewResponse>(`/overview${q}`);
}

export async function fetchAgentsStatus(): Promise<{
  ok: boolean;
  strategy_version: string;
  total_agents: number;
  paper_only: boolean;
  realtime_real_enabled: boolean;
  agents: import('../types').AgentTelemetryEntry[];
}> {
  return requestJson('/agents/status');
}

export async function fetchAgentDecisionTraces(): Promise<{
  ok: boolean;
  strategy_version: string;
  traces: import('../types').DecisionExplainabilityRecord[];
}> {
  return requestJson('/agents/decision-trace');
}

export async function runPreviousSessionReplay(params: {
  symbol: string;
  date?: string;
  timeframe: string;
  risk_profile: string;
  target_mode: string;
  initial_capital?: number;
  spread_mult?: number;
  slippage_mult?: number;
}): Promise<any> {
  return requestJson('/replay/previous-session', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchQuotes(symbols: string[]): Promise<any> {
  const q = symbols.length ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
  return requestJson(`/quotes${q}`);
}

export async function fetchCandles(params: {
  symbol: string;
  timeframe: string;
  exchange?: string;
  token?: string;
}): Promise<CandlesResponse> {
  const qs = new URLSearchParams({
    symbol: params.symbol,
    timeframe: params.timeframe,
  });
  if (params.exchange) qs.set('exchange', params.exchange);
  if (params.token) qs.set('token', params.token);
  return requestJson<CandlesResponse>(`/candles?${qs.toString()}`);
}

export async function fetchOptionsChain(underlying: string, expiry?: string): Promise<OptionsChainResponse> {
  const qs = new URLSearchParams({ underlying });
  if (expiry) qs.set('expiry', expiry);
  return requestJson<OptionsChainResponse>(`/options-chain?${qs.toString()}`);
}

export async function searchInstruments(query: string): Promise<SearchInstrumentItem[]> {
  const res = await requestJson<{ results: SearchInstrumentItem[] }>(
    `/search?q=${encodeURIComponent(query)}`
  );
  return res.results || [];
}

export async function toggleAutoTrade(active: boolean, instrument?: string): Promise<any> {
  return requestJson('/auto-trade/toggle', {
    method: 'POST',
    body: JSON.stringify({ active, instrument }),
  });
}

export async function updateAccountSettings(patch: Record<string, unknown>): Promise<any> {
  return requestJson('/settings', {
    method: 'POST',
    body: JSON.stringify(patch),
  });
}

export async function manageFunds(action: 'ADD' | 'WITHDRAW' | 'RESET', amount?: number): Promise<any> {
  return requestJson('/funds', {
    method: 'POST',
    body: JSON.stringify({ action, amount }),
  });
}

export async function closePosition(positionId?: string, closeAll = false): Promise<any> {
  return requestJson('/positions/close', {
    method: 'POST',
    body: JSON.stringify({ position_id: positionId, close_all: closeAll }),
  });
}

export async function placeManualPaperOrder(payload: {
  underlying: string;
  direction: 'BUY' | 'SELL' | 'BUY_CE' | 'BUY_PE';
  lots?: number;
  token?: string;
  exchange?: string;
  option_symbol?: string;
  strike?: number;
  expiry?: string;
  lot_size?: number;
}): Promise<any> {
  return requestJson('/paper-order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function toggleKillSwitch(active: boolean): Promise<any> {
  return requestJson('/risk/kill-switch', {
    method: 'POST',
    body: JSON.stringify({ active }),
  });
}

export async function triggerEngineRunNow(): Promise<any> {
  return requestJson('/engine/run-now', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function fetchReports(): Promise<any> {
  return requestJson('/reports');
}

export async function fetchHistoricalCandles(params: {
  symbol: string;
  date: string;
  timeframe: string;
}): Promise<import('../types').HistoricalCandlesResponse> {
  const q = new URLSearchParams({
    symbol: params.symbol,
    date: params.date,
    timeframe: params.timeframe,
  });
  return requestJson(`/historical-candles?${q.toString()}`);
}

export async function runHistoricalReplay(params: {
  symbol: string;
  date: string;
  timeframe: string;
}): Promise<{ ok: boolean; session: import('../types').ReplaySession }> {
  return requestJson('/replay/run', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchReplaySessions(): Promise<{ sessions: import('../types').ReplaySession[] }> {
  return requestJson('/replay/sessions');
}

export async function fetchSystemHealth(): Promise<import('../types').SystemHealthResponse> {
  return requestJson('/system/health');
}
