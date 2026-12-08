import { Compass, Eye, Sparkles } from 'lucide-react';
import type { Aircraft } from '../../../shared/types';
import { formatAlt, formatApproachState } from '../utils/format';

interface LookUpGuideProps {
  aircraft: Aircraft | null;
  onFocus: (hex: string) => void;
  compact?: boolean;
}

export function LookUpGuide({ aircraft, onFocus, compact = false }: LookUpGuideProps) {
  if (!aircraft) {
    return (
      <div className="rounded-xl border border-slate-700/60 bg-slate-950/80 px-3.5 py-2.5 text-xs text-slate-400 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-slate-500" />
          <span>現在、位置情報付きの観測機体はありません</span>
        </div>
      </div>
    );
  }

  const callsign = aircraft.callsign || aircraft.meta?.registration || aircraft.hex.toUpperCase();
  const bearing = aircraft.bearingDeg ?? 0;
  const elev = Math.max(0, Math.min(90, aircraft.elevationDeg ?? 0));
  const approach = formatApproachState(aircraft.approachState);
  const route =
    aircraft.route?.originIata && aircraft.route?.destIata
      ? `${aircraft.route.originIata} → ${aircraft.route.destIata}`
      : aircraft.route?.airlineName || aircraft.meta?.operator || '';

  // Visual elevation arc endpoint
  const elevRad = (elev * Math.PI) / 180;
  const arcX = 12 + Math.cos(elevRad) * 34;
  const arcY = 44 - Math.sin(elevRad) * 34;

  const visibilityHint =
    aircraft.distanceKm !== null && aircraft.distanceKm <= 8 && elev >= 12
      ? '窓やベランダから肉眼で見えるチャンス！'
      : aircraft.distanceKm !== null && aircraft.distanceKm <= 20 && elev >= 6
        ? '晴れていれば空に見える距離です'
        : 'レーダー圏内を飛行中';

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => onFocus(aircraft.hex)}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-slate-900/90 px-3 py-2 text-left transition active:scale-[0.99]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/10">
            <svg viewBox="0 0 36 36" className="h-8 w-8" aria-hidden="true">
              <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(148,163,184,0.25)" strokeWidth="1" />
              <g transform={`rotate(${bearing} 18 18)`}>
                <path d="M18 5 L22 15 L18 12.5 L14 15 Z" fill="#10b981" />
              </g>
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">最接近</span>
              <span className="font-mono-num text-sm font-bold text-white truncate">{callsign}</span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${approach.colorClass}`}>
                {approach.label}
              </span>
            </div>
            <div className="text-xs text-slate-300 truncate">
              <span className="font-semibold text-emerald-300">{aircraft.bearingLabelJa ?? '--'}</span>{' '}
              <span className="font-mono-num">{aircraft.distanceKm?.toFixed(1) ?? '--'}km</span>
              {' · '}
              <span className="font-mono-num text-sky-300">仰角 {elev.toFixed(0)}°</span>
              {' · '}
              <span className="font-mono-num text-slate-400">{formatAlt(aircraft.altFt, aircraft.onGround)}</span>
            </div>
          </div>
        </div>
        <Eye className="h-4 w-4 shrink-0 text-emerald-400" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onFocus(aircraft.hex)}
      className="group w-72 rounded-2xl border border-emerald-500/35 bg-slate-950/85 p-3 text-left shadow-xl shadow-black/40 backdrop-blur-md transition hover:border-emerald-400/60 hover:bg-slate-900/90"
    >
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
          <Eye className="h-3.5 w-3.5" />
          <span>今いちばん近い機体・見上げガイド</span>
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${approach.colorClass}`}>
          {approach.label}
        </span>
      </div>

      <div className="flex items-center gap-3">
        {/* Mini Compass + Elevation Gauge */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Compass */}
          <div className="relative flex h-12 w-12 items-center justify-center rounded-full border border-slate-700/80 bg-slate-900/90">
            <span className="absolute top-0.5 text-[8px] font-bold text-slate-400">N</span>
            <svg viewBox="0 0 44 44" className="h-11 w-11" aria-hidden="true">
              <circle cx="22" cy="22" r="17" fill="none" stroke="rgba(148,163,184,0.2)" strokeWidth="1" strokeDasharray="2 2" />
              <g transform={`rotate(${bearing} 22 22)`}>
                <line x1="22" y1="22" x2="22" y2="7" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
                <polygon points="22,5 25.5,12 22,10 18.5,12" fill="#34d399" />
              </g>
              <circle cx="22" cy="22" r="2.5" fill="#38bdf8" />
            </svg>
          </div>
          {/* Elevation Arc */}
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90">
            <svg viewBox="0 0 54 52" className="h-11 w-11" aria-hidden="true">
              <path d="M 12 44 A 34 34 0 0 1 46 10" fill="none" stroke="rgba(148,163,184,0.2)" strokeWidth="1.5" strokeDasharray="2 2" />
              <line x1="12" y1="44" x2="48" y2="44" stroke="rgba(148,163,184,0.4)" strokeWidth="1.2" />
              <line x1="12" y1="44" x2={arcX} y2={arcY} stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
              <circle cx={arcX} cy={arcY} r="3" fill="#38bdf8" />
              <text x="14" y="14" fill="#7dd3fc" fontSize="9" fontFamily="JetBrains Mono, monospace" fontWeight="700">
                {elev.toFixed(0)}°
              </text>
            </svg>
          </div>
        </div>

        {/* Info */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-mono-num text-base font-bold text-white group-hover:text-emerald-300 transition">
              {callsign}
            </span>
            {aircraft.isRare && <Sparkles className="h-3.5 w-3.5 text-amber-400" />}
            {aircraft.meta?.typeCode && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-[10px] text-slate-300">
                {aircraft.meta.typeCode}
              </span>
            )}
          </div>
          {route && <div className="truncate text-xs text-sky-300/90">{route}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-semibold text-emerald-300">
              {aircraft.bearingLabelJa ?? '--'} ({bearing}°)
            </span>
            <span className="font-mono-num text-slate-200">{aircraft.distanceKm?.toFixed(1) ?? '--'} km</span>
            <span className="font-mono-num text-slate-400">{formatAlt(aircraft.altFt, aircraft.onGround)}</span>
          </div>
        </div>
      </div>

      <div className="mt-2 border-t border-slate-800/80 pt-1.5 text-[11px] text-slate-400">
        {visibilityHint}
      </div>
    </button>
  );
}
