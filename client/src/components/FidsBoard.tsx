import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Minus,
  Plane,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Aircraft } from '../../../shared/types';
import { altitudeColor, formatAlt, formatApproachState, formatVRate } from '../utils/format';

interface FidsBoardProps {
  aircraft: Aircraft[];
  selectedHex: string | null;
  onSelect: (hex: string) => void;
}

type SortKey = 'distance' | 'altitude' | 'speed' | 'rare';

export function FidsBoard({ aircraft, selectedHex, onSelect }: FidsBoardProps) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('distance');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = aircraft.filter((ac) => {
      if (!q) return true;
      return (
        ac.hex.toLowerCase().includes(q) ||
        (ac.callsign ?? '').toLowerCase().includes(q) ||
        (ac.meta?.registration ?? '').toLowerCase().includes(q) ||
        (ac.meta?.typeCode ?? '').toLowerCase().includes(q) ||
        (ac.meta?.operator ?? '').toLowerCase().includes(q) ||
        (ac.route?.airlineName ?? '').toLowerCase().includes(q) ||
        (ac.route?.originIata ?? '').toLowerCase().includes(q) ||
        (ac.route?.destIata ?? '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (a.isEmergencySquawk !== b.isEmergencySquawk) return a.isEmergencySquawk ? -1 : 1;
      if (sortKey === 'rare') {
        if (a.isRare !== b.isRare) return a.isRare ? -1 : 1;
      }
      if (sortKey === 'altitude') {
        return (b.altFt ?? -1) - (a.altFt ?? -1);
      }
      if (sortKey === 'speed') {
        return (b.gsKt ?? -1) - (a.gsKt ?? -1);
      }
      // default: distance
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (a.distanceKm !== null) return -1;
      if (b.distanceKm !== null) return 1;
      return b.lastSeen - a.lastSeen;
    });
  }, [aircraft, query, sortKey]);

  return (
    <div className="flex h-full flex-col bg-[#0a0f1c]">
      {/* FIDS Board Header */}
      <div className="border-b border-slate-800/80 bg-slate-950/60 px-3.5 py-3">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_#f59e0b]" />
            <h2 className="font-mono-num text-xs font-bold uppercase tracking-widest text-amber-300/95">
              OVERHEAD FLIGHT BOARD
            </h2>
          </div>
          <span className="font-mono-num text-xs text-slate-400">
            {filtered.length} / {aircraft.length} 機
          </span>
        </div>

        {/* Search + Sort */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="便名・空港・機種・航空会社..."
              className="w-full rounded-lg border border-slate-700/70 bg-slate-900/90 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 outline-none transition focus:border-sky-500/70"
            />
          </div>
          <div className="flex rounded-lg border border-slate-800 bg-slate-900/80 p-0.5 text-[11px]">
            {(
              [
                ['distance', '距離'],
                ['altitude', '高度'],
                ['speed', '速度'],
                ['rare', 'レア'],
              ] as const
            ).map(([key, label]) => (
              <button
                type="button"
                key={key}
                onClick={() => setSortKey(key)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  sortKey === key ? 'bg-sky-500/25 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Flight Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {filtered.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center px-6 text-center text-slate-500">
            <Plane className="mb-2 h-7 w-7 opacity-40" />
            <p className="text-sm font-medium text-slate-400">該当する飛行機がありません</p>
            <p className="mt-1 text-xs text-slate-500">
              ADS-B Feeder が飛行機を受信すると自動でここに表示されます。
            </p>
          </div>
        ) : (
          filtered.map((ac) => {
            const isSelected = ac.hex === selectedHex;
            const callsign = ac.callsign || ac.meta?.registration || ac.hex.toUpperCase();
            const altColor = altitudeColor(ac.altFt, ac.onGround, ac.isEmergencySquawk);
            const vrate = formatVRate(ac.vRateFpm);
            const approach = formatApproachState(ac.approachState);
            const airline = ac.route?.airlineName || ac.meta?.operator || '';

            return (
              <button
                type="button"
                key={ac.hex}
                onClick={() => onSelect(ac.hex)}
                className={`w-full px-3.5 py-2.5 text-left transition ${
                  isSelected
                    ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/40'
                    : ac.isEmergencySquawk
                      ? 'bg-red-500/10 hover:bg-red-500/15'
                      : 'hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  {/* Left: Split-Flap Callsign & Route */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: altColor }}
                      />
                      <span className="fids-tile rounded px-2 py-0.5 font-mono-num text-sm font-bold tracking-wider text-amber-200">
                        {callsign}
                      </span>
                      {ac.meta?.typeCode && (
                        <span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-slate-300">
                          {ac.meta.typeCode}
                        </span>
                      )}
                      {ac.isEmergencySquawk && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-400">
                          <AlertTriangle className="h-3 w-3" />
                          {ac.squawk}
                        </span>
                      )}
                      {ac.isRare && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          <Sparkles className="h-3 w-3" />
                          RARE
                        </span>
                      )}
                    </div>

                    {/* Route & Airline */}
                    <div className="mt-1.5 flex items-center gap-2 text-xs">
                      {ac.route?.originIata || ac.route?.destIata ? (
                        <span className="inline-flex items-center gap-1 font-mono-num font-semibold text-sky-300">
                          <span>{ac.route.originIata ?? '???'}</span>
                          <ArrowRight className="h-3 w-3 text-slate-500" />
                          <span>{ac.route.destIata ?? '???'}</span>
                        </span>
                      ) : (
                        <span className="font-mono-num text-[11px] text-slate-500">
                          {ac.meta?.registration ?? `HEX ${ac.hex.toUpperCase()}`}
                        </span>
                      )}
                      {airline && <span className="truncate text-[11px] text-slate-400">{airline}</span>}
                    </div>
                  </div>

                  {/* Right: Distance, Direction, Altitude */}
                  <div className="shrink-0 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {ac.distanceKm !== null ? (
                        <>
                          <span className="text-[11px] font-semibold text-emerald-300">
                            {ac.bearingLabelJa}
                          </span>
                          <span className="font-mono-num text-sm font-bold text-slate-100">
                            {ac.distanceKm.toFixed(1)}
                            <span className="ml-0.5 text-[10px] font-normal text-slate-400">km</span>
                          </span>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-500">位置未受信</span>
                      )}
                    </div>

                    <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px] font-mono-num">
                      <span className="inline-flex items-center gap-0.5 text-slate-300">
                        {vrate.dir === 'up' ? (
                          <ArrowUpRight className="h-3 w-3 text-emerald-400" />
                        ) : vrate.dir === 'down' ? (
                          <ArrowDownRight className="h-3 w-3 text-amber-400" />
                        ) : (
                          <Minus className="h-3 w-3 text-slate-500" />
                        )}
                        {formatAlt(ac.altFt, ac.onGround)}
                      </span>
                      {ac.gsKt !== null && <span className="text-slate-500">{ac.gsKt}kt</span>}
                    </div>

                    {ac.elevationDeg !== null && ac.distanceKm !== null && ac.distanceKm < 35 && (
                      <div className="mt-0.5 flex items-center justify-end gap-1">
                        <span className={`rounded border px-1 py-0 text-[9px] ${approach.colorClass}`}>
                          {approach.label}
                        </span>
                        <span className="font-mono-num text-[10px] text-sky-400">
                          仰角 {Math.max(0, ac.elevationDeg).toFixed(0)}°
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
