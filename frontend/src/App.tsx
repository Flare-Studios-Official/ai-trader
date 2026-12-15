import React, { useEffect, useState, useCallback } from 'react';
import {
  AISignalRecord,
  ChartTabSpec,
  MainTab,
  OrdersSubTab,
  OverviewResponse,
  PositionsSubTab,
  SearchInstrumentItem,
} from './types';
import { ApiAuthError, fetchOverview, getStoredGatewayKey, setStoredGatewayKey, toggleAutoTrade } from './services/api';
import { TopHeader } from './components/TopHeader';
import { BottomNav } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { ChartsView } from './components/ChartsView';
import { PositionsView } from './components/PositionsView';
import { OrdersView } from './components/OrdersView';
import { AccountView } from './components/AccountView';
import { AutoTradeModal } from './components/AutoTradeModal';
import { InstrumentSearchModal } from './components/InstrumentSearchModal';
import { DecisionChainModal } from './components/DecisionChainModal';

const INITIAL_CHART_TABS: ChartTabSpec[] = [
  { id: 'NIFTY', symbol: 'NIFTY', label: 'NIFTY', exchange: 'NSE', token: '99926000' },
  { id: 'BANKNIFTY', symbol: 'BANKNIFTY', label: 'BANKNIFTY', exchange: 'NSE', token: '99926009' },
  { id: 'SENSEX', symbol: 'SENSEX', label: 'SENSEX', exchange: 'BSE', token: '99919000' },
  { id: 'BITCOIN', symbol: 'BITCOIN', label: 'BITCOIN', exchange: 'CRYPTO', token: 'BTCUSDT', subLabel: '24/7' },
];

export function App() {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authBlocked, setAuthBlocked] = useState(false);
  const [gatewayKeyInput, setGatewayKeyInput] = useState(() => getStoredGatewayKey());
  const [activeTab, setActiveTab] = useState<MainTab>(() => {
    try {
      const saved = localStorage.getItem('ai_trader_active_tab');
      if (saved === 'home' || saved === 'charts' || saved === 'positions' || saved === 'orders' || saved === 'account') {
        return saved;
      }
    } catch {}
    return 'home';
  });
  const [positionsSubTab, setPositionsSubTab] = useState<PositionsSubTab>(() => {
    try {
      const saved = localStorage.getItem('ai_trader_positions_subtab');
      if (saved) return saved as PositionsSubTab;
    } catch {}
    return 'positions';
  });
  const [ordersSubTab, setOrdersSubTab] = useState<OrdersSubTab>(() => {
    try {
      const saved = localStorage.getItem('ai_trader_orders_subtab');
      if (saved) return saved as OrdersSubTab;
    } catch {}
    return 'trades';
  });
  const [chainUnderlying, setChainUnderlying] = useState<string>(() => {
    try {
      return localStorage.getItem('ai_trader_chain_underlying') || 'NIFTY';
    } catch {
      return 'NIFTY';
    }
  });

  const [chartTabs, setChartTabs] = useState<ChartTabSpec[]>(INITIAL_CHART_TABS);
  const [activeChartId, setActiveChartId] = useState<string>(() => {
    try {
      return localStorage.getItem('ai_trader_active_chart_id') || 'NIFTY';
    } catch {
      return 'NIFTY';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('ai_trader_active_tab', activeTab);
      localStorage.setItem('ai_trader_positions_subtab', positionsSubTab);
      localStorage.setItem('ai_trader_orders_subtab', ordersSubTab);
      localStorage.setItem('ai_trader_chain_underlying', chainUnderlying);
      localStorage.setItem('ai_trader_active_chart_id', activeChartId);
    } catch {}
  }, [activeTab, positionsSubTab, ordersSubTab, chainUnderlying, activeChartId]);

  const [showAutoTradeModal, setShowAutoTradeModal] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [inspectedSignal, setInspectedSignal] = useState<AISignalRecord | null>(null);

  const activeChartTab = chartTabs.find((t) => t.id === activeChartId) || chartTabs[0];

  const refreshOverview = useCallback(async () => {
    try {
      const data = await fetchOverview(activeChartTab?.symbol);
      setOverview(data);
      setLoadError(null);
      setAuthBlocked(false);
    } catch (e: any) {
      if (e instanceof ApiAuthError || e?.status === 401) {
        setAuthBlocked(true);
      }
      setLoadError(e?.message || 'Unable to connect to cloud trading engine');
    }
  }, [activeChartTab?.symbol]);

  useEffect(() => {
    if (authBlocked) return;
    refreshOverview();
    const iv = setInterval(refreshOverview, 1000);
    return () => clearInterval(iv);
  }, [refreshOverview, authBlocked]);

  const openSymbolChart = (symbol: string, exchange: string, token: string, label?: string) => {
    const id = symbol;
    setChartTabs((prev) => {
      if (prev.some((t) => t.id === id)) return prev;
      return [...prev, { id, symbol, label: label || symbol.replace('-EQ', ''), exchange, token }];
    });
    setActiveChartId(id);
    setActiveTab('charts');
  };

  const handleCloseChartTab = (id: string) => {
    setChartTabs((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (activeChartId === id) {
        setActiveChartId(next[0].id);
      }
      return next;
    });
  };

  const handleSearchSelectChart = (item: SearchInstrumentItem) => {
    openSymbolChart(item.symbol, item.exchange, item.token, item.symbol.replace('-EQ', ''));
  };

  const handleSearchSelectAutoTrade = async (symbol: string) => {
    await toggleAutoTrade(true, symbol);
    await refreshOverview();
  };

  const handleToggleAutoTrade = async (active: boolean, instrument: string) => {
    await toggleAutoTrade(active, instrument);
    await refreshOverview();
  };

  if (!overview) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-6 max-w-sm w-full text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#3F5BD9] text-white font-bold flex items-center justify-center mx-auto">
            AI
          </div>
          {loadError ? (
            <>
              <div className="text-sm font-bold text-slate-900">Connection Notice</div>
              <p className="text-xs text-slate-500">{loadError}</p>
              {authBlocked && !(typeof window !== 'undefined' && window.location.pathname.startsWith('/about/ai-trader')) && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setStoredGatewayKey(gatewayKeyInput);
                    setAuthBlocked(false);
                    setLoadError(null);
                    refreshOverview();
                  }}
                  className="space-y-2 text-left"
                >
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Gateway Key
                  </label>
                  <input
                    type="password"
                    value={gatewayKeyInput}
                    onChange={(e) => setGatewayKeyInput(e.target.value)}
                    placeholder="Enter your AI Trader gateway key"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#3F5BD9]/30"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 rounded-xl bg-[#3F5BD9] text-white text-xs font-bold"
                  >
                    Connect with Gateway Key
                  </button>
                </form>
              )}
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => {
                    setAuthBlocked(false);
                    refreshOverview();
                  }}
                  className="w-full py-2 rounded-xl bg-[#3F5BD9] text-white text-xs font-bold"
                >
                  Retry Cloud Sync
                </button>
                {authBlocked && typeof window !== 'undefined' && window.location.pathname.startsWith('/about/ai-trader') && (
                  <a
                    href="/about/ai-trader"
                    className="w-full py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold block"
                  >
                    Re-open Sign-In Gate
                  </a>
                )}
              </div>
            </>
          ) : (
            <div className="text-xs font-semibold text-slate-500 animate-pulse">
              Connecting to Cloud Trading Engine...
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 pb-20">
      <TopHeader
        account={overview.account}
        quotes={overview.quotes}
        indexMeta={overview.indexMeta}
        indianSession={overview.sessions.indian}
        angelConnected={overview.angelConnected}
        onOpenSearch={() => setShowSearchModal(true)}
        onOpenAutoTradeModal={() => setShowAutoTradeModal(true)}
        onSelectSymbolForChart={openSymbolChart}
        onGoAccount={() => setActiveTab('account')}
      />

      <main className="max-w-6xl mx-auto px-3 sm:px-5 pt-4">
        {activeTab === 'home' && (
          <HomeView
            overview={overview}
            onNavigateTab={setActiveTab}
            onOpenAutoTradeModal={() => setShowAutoTradeModal(true)}
            onSelectSymbolForChart={openSymbolChart}
          />
        )}

        {activeTab === 'charts' && (
          <ChartsView
            overview={overview}
            tabs={chartTabs}
            activeTabId={activeChartId}
            onSelectChartTab={setActiveChartId}
            onCloseChartTab={handleCloseChartTab}
            onOpenSearch={() => setShowSearchModal(true)}
            onNavigateTab={setActiveTab}
            onGoOptionChain={(u) => {
              setChainUnderlying(u);
              setPositionsSubTab('chain');
              setActiveTab('positions');
            }}
            onToggleAutoTradeModal={() => setShowAutoTradeModal(true)}
            onRefreshOverview={refreshOverview}
          />
        )}

        {activeTab === 'positions' && (
          <PositionsView
            overview={overview}
            subTab={positionsSubTab}
            chainUnderlying={chainUnderlying}
            onChangeSubTab={setPositionsSubTab}
            onChangeChainUnderlying={setChainUnderlying}
            onNavigateTab={setActiveTab}
            onSelectSymbolForChart={openSymbolChart}
            onInspectSignal={setInspectedSignal}
            onRefreshOverview={refreshOverview}
          />
        )}

        {activeTab === 'orders' && (
          <OrdersView
            overview={overview}
            subTab={ordersSubTab}
            onChangeSubTab={setOrdersSubTab}
            onInspectSignal={setInspectedSignal}
          />
        )}

        {activeTab === 'account' && (
          <AccountView
            overview={overview}
            onRefreshOverview={refreshOverview}
            onOpenReport={setOrdersSubTab}
            onNavigateTab={setActiveTab}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        openPositionsCount={overview.openPositions.length}
      />

      <AutoTradeModal
        isOpen={showAutoTradeModal}
        onClose={() => setShowAutoTradeModal(false)}
        account={overview.account}
        indianSession={overview.sessions.indian}
        indexMeta={overview.indexMeta}
        onToggle={handleToggleAutoTrade}
        onOpenSearch={() => setShowSearchModal(true)}
      />

      <InstrumentSearchModal
        isOpen={showSearchModal}
        onClose={() => setShowSearchModal(false)}
        onSelectForChart={handleSearchSelectChart}
        onSelectForAutoTrade={handleSearchSelectAutoTrade}
      />

      <DecisionChainModal
        signal={inspectedSignal}
        onClose={() => setInspectedSignal(null)}
      />
    </div>
  );
}

export default App;
