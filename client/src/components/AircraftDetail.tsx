import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Compass,
  ExternalLink,
  Gauge,
  Plane,
  Radio,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { AeroApiUsage, Aircraft, AircraftPhoto } from '../../../shared/types';
import {
  altitudeColor,
  flightAwareUrl,
  formatAlt,
  formatAltMeters,
  formatApproachState,
  formatSpeed,
  formatSpeedKmh,
  formatVRate,
  fr243dUrl,
  fr24Url,
} from '../utils/format';

interface AircraftDetailProps {
  aircraft: Aircraft;
  aeroApiUsage: AeroApiUsage;
  onClose: () => void;
  onAeroApiUpdated: () => void;
}

type AeroApiResult = { ok: true; cached: boolean } | { ok: false; error: string };

async function requestAeroApiFlight(
  callsign: string,
  hex: string,
  forceRefresh: boolean
): Promise<AeroApiResult> {
  try {
    const res = await fetch(`/api/flights/${encodeURIComponent(callsign)}/aeroapi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hex, forceRefresh }),
    });
    const data = (await res.json()) as { error?: string; cached?: boolean };
    if (data.error) {
      return { ok: false, error: data.error };
    }
    return { ok: true, cached: Boolean(data.cached) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function TelemetryChart({ points }: { points: Aircraft['telemetry'] }) {
  if (points.length < 2) {
    return (
      <div className="flex h-24 items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/50 text-xs text-slate-500">
        テレメトリ履歴を収集中...
      </div>
    );
  }

  const w = 320;
  const h = 88;
  const padX = 6;
  const padY = 10;

  const alts = points.map((p) => p.altFt).filter((v): v is number => v !== null);
  const speeds = points.map((p) => p.gsKt).filter((v): v is number => v !== null);

  const minAlt = alts.length ? Math.min(...alts) : 0;
  const maxAlt = alts.length ? Math.max(...alts, minAlt + 500) : 10000;
  const minSpd = speeds.length ? Math.min(...speeds) : 0;
  const maxSpd = speeds.length ? Math.max(...speeds, minSpd + 30) : 400;

  const toX = (i: number) => padX + (i / (points.length - 1)) * (w - padX * 2);
  const altPath = points
    .map((p, i) => {
      if (p.altFt === null) return null;
      const y = h - padY - ((p.altFt - minAlt) / (maxAlt - minAlt || 1)) * (h - padY * 2);
      return `${toX(i).toFixed(1)},${y.toFixed(1)}`;
    })
    .filter(Boolean)
    .join(' ');

  const spdPath = points
    .map((p, i) => {
      if (p.gsKt === null) return null;
      const y = h - padY - ((p.gsKt - minSpd) / (maxSpd - minSpd || 1)) * (h - padY * 2);
      return `${toX(i).toFixed(1)},${y.toFixed(1)}`;
    })
    .filter(Boolean)
    .join(' ');

  return (
    <div className="rounded-xl border border-slate-800/80 bg-slate-900/60 p-2.5">
      <div className="mb-1 flex items-center justify-between text-[10px]">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-sky-300">
            <span className="h-1.5 w-3 rounded-full bg-sky-400" />
            高度 ({minAlt.toLocaleString()}–{maxAlt.toLocaleString()} ft)
          </span>
          <span className="flex items-center gap-1 text-emerald-300">
            <span className="h-1.5 w-3 rounded-full bg-emerald-400" />
            速度 ({minSpd}–{maxSpd} kt)
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-20 w-full" role="img" aria-label="Altitude and speed profile">
        <line x1={padX} y1={padY} x2={w - padX} y2={padY} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
        <line x1={padX} y1={h / 2} x2={w - padX} y2={h / 2} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
        <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
        {altPath && (
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={altPath}
          />
        )}
        {spdPath && (
          <polyline
            fill="none"
            stroke="#34d399"
            strokeWidth="1.6"
            strokeDasharray="4 2"
            strokeLinejoin="round"
            points={spdPath}
          />
        )}
      </svg>
    </div>
  );
}

export function AircraftDetail({
  aircraft,
  aeroApiUsage,
  onClose,
  onAeroApiUpdated,
}: AircraftDetailProps) {
  const [aeroLoading, setAeroLoading] = useState(false);
  const [aeroMsg, setAeroMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [fetchedPhoto, setFetchedPhoto] = useState<{ hex: string; photo: AircraftPhoto | null } | null>(null);
  const [photoLoading, setPhotoLoading] = useState(false);

  const photo =
    aircraft.meta?.photo ?? (fetchedPhoto?.hex === aircraft.hex ? fetchedPhoto.photo : null);

  // Auto-fetch registration/hex photo when missing
  useEffect(() => {
    if (aircraft.meta?.photo) {
      setPhotoLoading(false);
      return;
    }
    let cancelled = false;
    setPhotoLoading(true);
    const params = aircraft.meta?.registration
      ? `?reg=${encodeURIComponent(aircraft.meta.registration)}`
      : '';
    fetch(`/api/aircraft/${encodeURIComponent(aircraft.hex)}/photo${params}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: { photo?: AircraftPhoto | null }) => {
        if (!cancelled) {
          setFetchedPhoto({ hex: aircraft.hex, photo: data.photo ?? null });
        }
      })
      .catch(() => {
        if (!cancelled) setFetchedPhoto({ hex: aircraft.hex, photo: null });
      })
      .finally(() => {
        if (!cancelled) setPhotoLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [aircraft.hex, aircraft.meta?.registration, aircraft.meta?.photo]);

  const callsign = aircraft.callsign || aircraft.meta?.registration || aircraft.hex.toUpperCase();
  const altColor = altitudeColor(aircraft.altFt, aircraft.onGround, aircraft.isEmergencySquawk);
  const vrate = formatVRate(aircraft.vRateFpm);
  const approach = formatApproachState(aircraft.approachState);

  const fetchAeroApi = async (forceRefresh = false) => {
    if (!aircraft.callsign) return;
    setAeroLoading(true);
    setAeroMsg(null);
    const result = await requestAeroApiFlight(aircraft.callsign, aircraft.hex, forceRefresh);
    setAeroLoading(false);
    if (!result.ok) {
      setAeroMsg({ type: 'err', text: result.error });
    } else {
      setAeroMsg({
        type: 'ok',
        text: result.cached
          ? 'キャッシュ済みの AeroAPI データを表示しました'
          : 'FlightAware AeroAPI から最新便情報を取得しました',
      });
      onAeroApiUpdated();
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#0a0f1c]">
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/70 px-3.5 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>通過ボードに戻る</span>
        </button>
        <span className="font-mono-num text-[11px] text-slate-500">ICAO {aircraft.hex.toUpperCase()}</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {/* Emergency Banner */}
        {aircraft.isEmergencySquawk && (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/15 px-3 py-2 text-xs text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <div>
              <div className="font-bold">緊急スクウォーク {aircraft.squawk}</div>
              <div>{aircraft.emergencyLabel}</div>
            </div>
          </div>
        )}

        {/* Photo or Sleek Banner */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950/60">
          {photo ? (
            <div className="relative h-48 w-full bg-slate-950">
              <a href={photo.link} target="_blank" rel="noreferrer" className="block h-full w-full">
                <img
                  src={photo.url}
                  alt={`${callsign} ${aircraft.meta?.registration ?? ''}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition duration-300 hover:scale-[1.02]"
                />
              </a>
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent" />
              <a
                href={photo.link}
                target="_blank"
                rel="noreferrer"
                className="absolute right-2 top-2 rounded-md bg-black/65 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur-xs hover:text-white"
              >
                © {photo.photographer} · Planespotters
              </a>
            </div>
          ) : (
            <div className="flex h-28 items-center justify-between px-4">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-sky-400/80">
                  {aircraft.route?.airlineName || aircraft.meta?.operator || 'Unknown Operator'}
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  {aircraft.meta?.typeName || aircraft.meta?.typeCode || '機種情報取得中'}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Camera className="h-3 w-3" />
                  <span>{photoLoading ? '機体記号の実機写真を検索中...' : '登録写真が見つかりませんでした'}</span>
                </div>
              </div>
              <Plane
                className="h-12 w-12 opacity-25"
                style={{ color: altColor, transform: `rotate(${(aircraft.trackDeg ?? 45) - 45}deg)` }}
              />
            </div>
          )}

          {/* Callsign Overlay */}
          <div className="flex items-end justify-between px-4 pb-3 pt-1">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-mono-num text-2xl font-bold tracking-wider text-white">{callsign}</h3>
                {aircraft.isRare && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/40">
                    <Sparkles className="h-3 w-3" />
                    {aircraft.rareReason ?? 'RARE'}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-300">
                {aircraft.meta?.registration && (
                  <span className="font-mono-num font-semibold text-sky-300">{aircraft.meta.registration}</span>
                )}
                {aircraft.meta?.typeCode && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-[11px] text-slate-200">
                    {aircraft.meta.typeCode}
                  </span>
                )}
                <span className="text-slate-400 truncate">
                  {aircraft.meta?.typeName || aircraft.route?.airlineName || ''}
                </span>
              </div>
            </div>
          </div>

          {/* Registration Photo Links (FlyTeam / JetPhotos) */}
          {aircraft.meta?.registration && (
            <div className="flex items-center gap-2 border-t border-slate-800/80 bg-slate-950/50 px-4 py-2 text-[11px]">
              <Camera className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-slate-400">機体写真:</span>
              <a
                href={`https://flyteam.jp/registration/${encodeURIComponent(aircraft.meta.registration)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-sky-300 hover:text-sky-200"
              >
                FlyTeam <ExternalLink className="h-2.5 w-2.5" />
              </a>
              <span className="text-slate-700">·</span>
              <a
                href={`https://www.jetphotos.com/registration/${encodeURIComponent(aircraft.meta.registration)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-sky-300 hover:text-sky-200"
              >
                JetPhotos <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>
          )}
        </div>

        {/* Route Card */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3.5">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-400">ルート & 運航状況</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-[10px] text-slate-400">
              {aircraft.route ? `via ${aircraft.route.source}` : 'ルート未取得'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-mono-num text-2xl font-bold text-white">
                {aircraft.route?.originIata || '---'}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {aircraft.route?.originName || aircraft.route?.originCity || '出発地不明'}
              </div>
            </div>

            <div className="flex flex-col items-center px-2">
              <ArrowRight className="h-5 w-5 text-sky-400" />
              {aircraft.route?.status && (
                <span className="mt-0.5 text-[10px] text-emerald-300 whitespace-nowrap">
                  {aircraft.route.status}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 text-right">
              <div className="font-mono-num text-2xl font-bold text-white">
                {aircraft.route?.destIata || '---'}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {aircraft.route?.destName || aircraft.route?.destCity || '到着地不明'}
              </div>
            </div>
          </div>

          {/* Progress Bar (AeroAPI) */}
          {aircraft.route?.progressPercent !== null && aircraft.route?.progressPercent !== undefined && (
            <div className="mt-3">
              <div className="mb-1 flex justify-between text-[10px] font-mono-num text-slate-400">
                <span>進行率 {aircraft.route.progressPercent}%</span>
                {aircraft.route.arrivalDelaySec ? (
                  <span className={aircraft.route.arrivalDelaySec > 300 ? 'text-amber-400' : 'text-emerald-400'}>
                    {aircraft.route.arrivalDelaySec > 0
                      ? `+${Math.round(aircraft.route.arrivalDelaySec / 60)}分遅れ`
                      : `${Math.round(Math.abs(aircraft.route.arrivalDelaySec) / 60)}分早着`}
                  </span>
                ) : (
                  <span className="text-emerald-400">定刻通り</span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                  style={{ width: `${Math.min(100, Math.max(0, aircraft.route.progressPercent))}%` }}
                />
              </div>
            </div>
          )}

          {/* On-demand FlightAware AeroAPI button */}
          {aircraft.callsign && (
            <div className="mt-3 border-t border-slate-800/80 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => fetchAeroApi(aircraft.route?.source === 'aeroapi')}
                  disabled={aeroLoading}
                  className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${aeroLoading ? 'animate-spin' : ''}`} />
                  <span>
                    {aircraft.route?.source === 'aeroapi'
                      ? 'AeroAPI で再取得'
                      : 'FlightAware AeroAPI で詳細取得'}
                  </span>
                </button>
                <span className="font-mono-num text-[10px] text-slate-400">
                  今月 ${aeroApiUsage.estimatedCostUsd.toFixed(2)} / ${aeroApiUsage.budgetUsd.toFixed(0)}
                </span>
              </div>
              {aeroMsg && (
                <p
                  className={`mt-1.5 text-[11px] ${
                    aeroMsg.type === 'err' ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {aeroMsg.text}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Look-up Position Relative to Home */}
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-950/15 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <Compass className="h-4 w-4" />
              自宅からの位置・見上げガイド
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${approach.colorClass}`}>
              {approach.label}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">距離</div>
              <div className="font-mono-num text-sm font-bold text-white">
                {aircraft.distanceKm !== null ? `${aircraft.distanceKm.toFixed(1)} km` : '---'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">方位</div>
              <div className="font-mono-num text-sm font-bold text-emerald-300">
                {aircraft.bearingLabelJa ?? '---'}
                {aircraft.bearingDeg !== null && (
                  <span className="ml-1 text-[10px] text-slate-400">{aircraft.bearingDeg}°</span>
                )}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-400">仰角</div>
              <div className="font-mono-num text-sm font-bold text-sky-300">
                {aircraft.elevationDeg !== null ? `${Math.max(0, aircraft.elevationDeg).toFixed(1)}°` : '---'}
              </div>
            </div>
          </div>
        </div>

        {/* Live Telemetry Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-2.5">
            <div className="text-[10px] text-slate-400">気圧/GPS 高度</div>
            <div className="mt-0.5 font-mono-num text-base font-bold" style={{ color: altColor }}>
              {formatAlt(aircraft.altFt, aircraft.onGround)}
            </div>
            <div className="font-mono-num text-[10px] text-slate-500">{formatAltMeters(aircraft.altFt)}</div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-2.5">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Gauge className="h-3 w-3" />
              対地速度
            </div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-white">
              {formatSpeed(aircraft.gsKt)}
            </div>
            <div className="font-mono-num text-[10px] text-slate-500">{formatSpeedKmh(aircraft.gsKt)}</div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-2.5">
            <div className="text-[10px] text-slate-400">上昇 / 降下率</div>
            <div className="mt-0.5 flex items-center gap-1 font-mono-num text-sm font-bold text-slate-100">
              {vrate.dir === 'up' && <TrendingUp className="h-4 w-4 text-emerald-400" />}
              {vrate.dir === 'down' && <TrendingDown className="h-4 w-4 text-amber-400" />}
              <span>{vrate.text}</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-2.5">
            <div className="text-[10px] text-slate-400">針路 / スクウォーク</div>
            <div className="mt-0.5 font-mono-num text-sm font-bold text-slate-100">
              {aircraft.trackDeg !== null ? `${Math.round(aircraft.trackDeg)}°` : '---'}
              <span className="mx-1.5 text-slate-600">/</span>
              <span className={aircraft.isEmergencySquawk ? 'text-red-400' : 'text-amber-300'}>
                {aircraft.squawk ?? '----'}
              </span>
            </div>
          </div>
        </div>

        {/* Live Telemetry Chart */}
        <TelemetryChart points={aircraft.telemetry} />

        {/* Signal & Messages */}
        <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/40 px-3 py-2 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-cyan-400" />
            受信メッセージ: <strong className="font-mono-num text-slate-200">{aircraft.messages.toLocaleString()}</strong>
          </span>
          <span className="font-mono-num">
            RSSI: <strong className="text-slate-200">{aircraft.rssi !== null ? `${aircraft.rssi} dBFS` : 'SBS'}</strong>
          </span>
        </div>

        {/* External Links: FR24 / FR24 3D / FlightAware */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          <a
            href={fr24Url(aircraft)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/10 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
          >
            <span>FR24</span>
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={fr243dUrl(aircraft)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/10 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
          >
            <span>FR24 3D</span>
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={flightAwareUrl(aircraft)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/20"
          >
            <span>FlightAware</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
