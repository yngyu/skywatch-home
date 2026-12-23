import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  List,
  Map as MapIcon,
  Plane,
  Radar,
  Radio,
  Thermometer,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { AlertItem, CoverageBin, LiveStatePayload } from '../../shared/types';
import { RadarMap } from './components/RadarMap';
import { LookUpGuide } from './components/LookUpGuide';
import { FidsBoard } from './components/FidsBoard';
import { AircraftDetail } from './components/AircraftDetail';
import { FeederHealthDrawer } from './components/FeederHealthDrawer';
import { CollectionView } from './components/CollectionView';
import { AlertsSettingsView } from './components/AlertsSettingsView';

type ActiveTab = 'radar' | 'collection' | 'settings';
type MobilePane = 'map' | 'board';

async function requestCoverage(): Promise<CoverageBin[] | null> {
  try {
    const res = await fetch('/api/coverage');
    if (!res.ok) return null;
    const data = (await res.json()) as { bins?: CoverageBin[] };
    return data.bins ?? [];
  } catch {
    return null;
  }
}

async function requestLiveState(): Promise<LiveStatePayload | null> {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) return null;
    return (await res.json()) as LiveStatePayload;
  } catch {
    return null;
  }
}

function parseStateMessage(raw: string): LiveStatePayload | null {
  try {
    const msg = JSON.parse(raw) as { type?: string; payload?: LiveStatePayload };
    if (msg.type === 'state' && msg.payload) {
      return msg.payload;
    }
    return null;
  } catch {
    return null;
  }
}

export default function App() {
  const [state, setState] = useState<LiveStatePayload | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('radar');
  const [mobilePane, setMobilePane] = useState<MobilePane>('map');
  const [selectedHex, setSelectedHex] = useState<string | null>(null);
  const [coverageBins, setCoverageBins] = useState<CoverageBin[]>([]);
  const [showHealthDrawer, setShowHealthDrawer] = useState(false);
  const [toastAlert, setToastAlert] = useState<AlertItem | null>(null);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const alertsInitializedRef = useRef(false);
  const lastAlertIdRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const fetchCoverage = async () => {
    const bins = await requestCoverage();
    if (bins) setCoverageBins(bins);
  };

  const fetchStateOnce = async () => {
    const data = await requestLiveState();
    if (data) setState(data);
  };

  // WebSocket live stream with auto-reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (evt) => {
        const payload = parseStateMessage(String(evt.data));
        if (!payload) return;
        setState(payload);
        const newest = payload.recentAlerts[0];
        if (!alertsInitializedRef.current) {
          alertsInitializedRef.current = true;
          lastAlertIdRef.current = newest?.id ?? 0;
        } else if (newest && newest.id !== lastAlertIdRef.current) {
          lastAlertIdRef.current = newest.id;
          setToastAlert(newest);
          if (toastTimerRef.current !== null) {
            window.clearTimeout(toastTimerRef.current);
          }
          toastTimerRef.current = window.setTimeout(() => {
            setToastAlert((cur) => (cur?.id === newest.id ? null : cur));
            toastTimerRef.current = null;
          }, 8000);
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => ws?.close();
    };

    void requestLiveState().then((data) => {
      if (!closed && data) setState(data);
    });
    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // Refresh coverage outline every 30s
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const bins = await requestCoverage();
      if (!cancelled && bins) setCoverageBins(bins);
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const selectedAircraft = state?.aircraft.find((a) => a.hex === selectedHex) ?? null;

  const closestAircraft = state?.aircraft.find((a) => a.hex === state.closestAircraftHex) ?? null;

  const latestAlertId = state?.recentAlerts[0]?.id ?? null;

  const handleSelectAircraft = (hex: string) => {
    setSelectedHex(hex);
  };

  const handleSettingsSaved = () => {
    void fetchStateOnce();
    void fetchCoverage();
  };

  if (!state) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-[#070b14] text-slate-300">
        <Radar className="h-10 w-10 animate-spin text-sky-400" />
        <p className="font-mono-num text-sm">SkyWatch Home 接続中...</p>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#070b14] text-slate-100">
      {/* Top Navigation Header */}
      <header className="z-30 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950 px-3 sm:px-4">
        {/* Brand + Feeder Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 ring-1 ring-sky-500/40">
              <Radar className="h-4.5 w-4.5 text-sky-400" />
            </div>
            <div className="hidden sm:block leading-tight">
              <div className="font-mono-num text-sm font-bold tracking-wider text-white">SKYWATCH</div>
              <div className="text-[10px] text-slate-400">Home ADS-B Radar</div>
            </div>
          </div>

          {/* Live Feeder Status Badge */}
          <div
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono-num text-[11px] font-semibold ${
              state.feeder.sbsConnected
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                state.feeder.sbsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
              }`}
            />
            LIVE
          </div>
        </div>

        {/* Center Tabs */}
        <nav className="flex items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-900/70 p-1">
          {(
            [
              { id: 'radar', label: 'レーダー', icon: MapIcon },
              { id: 'collection', label: '図鑑・統計', icon: BookOpen },
              { id: 'settings', label: 'アラート・設定', icon: Bell },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                type="button"
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  active ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Aircraft Count & Feeder Health Button */}
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-xs sm:flex">
            <Plane className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-mono-num font-bold text-white">{state.aircraft.length}</span>
            <span className="text-[10px] text-slate-400">機</span>
          </div>

          <button
            type="button"
            onClick={() => setShowHealthDrawer(true)}
            title="ADS-B Feeder の状態を表示"
            className="flex items-center gap-2 rounded-xl border border-slate-700/70 bg-slate-900/80 px-2.5 py-1.5 text-xs transition hover:border-cyan-500/50 hover:bg-slate-800"
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                state.feeder.sbsConnected ? 'text-emerald-400' : 'text-slate-500'
              }`}
            />
            <span className="hidden font-mono-num text-cyan-300 lg:inline">
              <Activity className="mr-0.5 inline h-3 w-3" />
              {state.feeder.messagesPerSec}/s
            </span>
            {state.feeder.cpuTempC !== null && (
              <span className="hidden font-mono-num text-slate-300 sm:inline">
                <Thermometer className="mr-0.5 inline h-3 w-3 text-emerald-400" />
                {state.feeder.cpuTempC.toFixed(0)}°C
              </span>
            )}
            {wsConnected ? (
              <Wifi className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-red-400" />
            )}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative flex-1 overflow-hidden" style={{ contain: 'layout paint style' }}>
        {activeTab === 'radar' && (
          <div className="flex h-full flex-col lg:flex-row">
            {/* Mobile Compact Look-Up Bar + Map/Board Switch */}
            <div className="shrink-0 space-y-2 border-b border-slate-800 bg-slate-950/90 p-2 lg:hidden">
              <LookUpGuide aircraft={closestAircraft} onFocus={handleSelectAircraft} compact />
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setMobilePane('map')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
                    mobilePane === 'map' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
                  }`}
                >
                  <MapIcon className="h-3.5 w-3.5" />
                  レーダー地図
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePane('board')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
                    mobilePane === 'board' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  通過ボード ({state.aircraft.length})
                </button>
              </div>
            </div>

            {/* Map Pane */}
            <div
              className={`relative flex-1 ${
                mobilePane === 'map' ? 'block' : 'hidden lg:block'
              }`}
            >
              <RadarMap
                home={state.home}
                aircraft={state.aircraft}
                selectedHex={selectedHex}
                closestHex={state.closestAircraftHex}
                coverageBins={coverageBins}
                onSelectAircraft={handleSelectAircraft}
              />

              {/* Desktop Floating Look-Up Guide Card */}
              <div className="absolute left-3 top-3 z-20 hidden lg:block">
                <LookUpGuide aircraft={closestAircraft} onFocus={handleSelectAircraft} />
              </div>
            </div>

            {/* Right Sidebar (Desktop: FIDS Board or Detail; Mobile: Board pane) */}
            <aside
              className={`h-full w-full shrink-0 border-l border-slate-800/90 lg:w-[400px] xl:w-[430px] ${
                mobilePane === 'board' ? 'block flex-1 lg:flex-none' : 'hidden lg:block'
              }`}
            >
              {isDesktop && selectedAircraft ? (
                <AircraftDetail
                  aircraft={selectedAircraft}
                  aeroApiUsage={state.aeroApiUsage}
                  onClose={() => setSelectedHex(null)}
                  onAeroApiUpdated={fetchStateOnce}
                />
              ) : (
                <FidsBoard
                  aircraft={state.aircraft}
                  selectedHex={selectedHex}
                  onSelect={handleSelectAircraft}
                />
              )}
            </aside>

            {/* Mobile Detail Slide-Over Sheet when an aircraft is tapped */}
            {!isDesktop && selectedAircraft && (
              <div className="fixed inset-x-0 bottom-0 top-13 z-40 bg-[#0a0f1c]">
                <AircraftDetail
                  aircraft={selectedAircraft}
                  aeroApiUsage={state.aeroApiUsage}
                  onClose={() => setSelectedHex(null)}
                  onAeroApiUpdated={fetchStateOnce}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === 'collection' && <CollectionView />}

        {activeTab === 'settings' && (
          <AlertsSettingsView
            latestAlertId={latestAlertId}
            onSettingsSaved={handleSettingsSaved}
          />
        )}

        {/* Real-time Alert Toast */}
        {toastAlert && (
          <div className="fixed bottom-4 right-4 z-50 w-80 rounded-2xl border border-amber-500/50 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-amber-300">{toastAlert.title}</div>
                <p className="mt-1 text-xs text-slate-300">{toastAlert.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToastAlert(null)}
                className="rounded p-0.5 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Feeder Health Drawer */}
      {showHealthDrawer && (
        <FeederHealthDrawer feeder={state.feeder} onClose={() => setShowHealthDrawer(false)} />
      )}
    </div>
  );
}
