import { useEffect, useEffectEvent, useRef, useState } from 'react';
import * as maplibregl from '../lib/maplibre';
import { Camera, ExternalLink, MapPin, Route, Sparkles, X } from 'lucide-react';
import type { SightingTrackResponse } from '../../../shared/types';
import { altitudeColor, sightingFlightAwareUrl, sightingFr24Url } from '../utils/format';

interface SightingTrackModalProps {
  sightingId: number;
  onClose: () => void;
}

type ModalMapStyle = 'dark' | 'gsi';

const GSI_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    gsiStd: {
      type: 'raster',
      tiles: ['https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '&copy; 国土地理院 (GSI)',
    },
  },
  layers: [
    {
      id: 'gsi-layer',
      type: 'raster',
      source: 'gsiStd',
      minzoom: 2,
      maxzoom: 18,
      paint: {
        'raster-brightness-max': 0.55,
        'raster-saturation': -0.45,
        'raster-contrast': 0.15,
      },
    },
  ],
};

function createCircleRing(lat: number, lon: number, radiusKm: number, points = 64): [number, number][] {
  const coords: [number, number][] = [];
  const R = 6371;
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const d = radiusKm / R;
  for (let i = 0; i <= points; i++) {
    const brg = (i / points) * 2 * Math.PI;
    const lat2 = Math.asin(
      Math.sin(latRad) * Math.cos(d) + Math.cos(latRad) * Math.sin(d) * Math.cos(brg)
    );
    const lon2 =
      lonRad +
      Math.atan2(
        Math.sin(brg) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(lat2)
      );
    coords.push([(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return coords;
}

export function SightingTrackModal({ sightingId, onClose }: SightingTrackModalProps) {
  const [data, setData] = useState<SightingTrackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mapStyle, setMapStyle] = useState<ModalMapStyle>(() =>
    window.localStorage.getItem('skywatch:mapStyle') === 'gsi' ? 'gsi' : 'dark'
  );
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const fittedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    fittedRef.current = false;
    fetch(`/api/sightings/${sightingId}/track`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((res: SightingTrackResponse) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(`航跡データの読み込みに失敗しました: ${String(err)}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sightingId]);

  const getInitialMapStyle = useEffectEvent(() =>
    mapStyle === 'dark' ? 'https://tiles.openfreemap.org/styles/dark' : GSI_STYLE
  );

  useEffect(() => {
    if (!data || data.points.length === 0 || !mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getInitialMapStyle(),
      center: [data.home.lon, data.home.lat],
      zoom: 9,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    const renderTrack = () => {
      // Home rings
      if (!map.getSource('replay-rings')) {
        map.addSource('replay-rings', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [10, 50, 100].map((r) => ({
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: createCircleRing(data.home.lat, data.home.lon, r),
              },
            })),
          },
        });
        map.addLayer({
          id: 'replay-rings-line',
          type: 'line',
          source: 'replay-rings',
          paint: {
            'line-color': '#38bdf8',
            'line-width': 1,
            'line-opacity': 0.25,
            'line-dasharray': [4, 4],
          },
        });
      }

      // Altitude-colored track segments
      const segFeatures = [];
      for (let i = 1; i < data.points.length; i++) {
        const prev = data.points[i - 1];
        const curr = data.points[i];
        segFeatures.push({
          type: 'Feature' as const,
          properties: {
            color: altitudeColor(curr.altFt ?? prev.altFt, false, false),
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: [
              [prev.lon, prev.lat],
              [curr.lon, curr.lat],
            ],
          },
        });
      }

      if (!map.getSource('replay-track')) {
        map.addSource('replay-track', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: segFeatures },
        });
        map.addLayer({
          id: 'replay-track-line',
          type: 'line',
          source: 'replay-track',
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 3.5,
            'line-opacity': 0.95,
          },
        });
      }

      // Rebuild markers cleanly on style load
      for (const m of markersRef.current) {
        m.remove();
      }
      markersRef.current = [];

      const homeEl = document.createElement('div');
      homeEl.style.width = '10px';
      homeEl.style.height = '10px';
      homeEl.style.borderRadius = '9999px';
      homeEl.style.background = '#38bdf8';
      homeEl.style.border = '2px solid #070b14';
      homeEl.style.boxShadow = '0 0 10px #38bdf8';
      markersRef.current.push(
        new maplibregl.Marker({ element: homeEl }).setLngLat([data.home.lon, data.home.lat]).addTo(map)
      );

      if (data.points.length > 0) {
        const first = data.points[0];
        const last = data.points[data.points.length - 1];

        const makeBadge = (text: string, bg: string, fg: string) => {
          const el = document.createElement('div');
          el.style.padding = '1px 5px';
          el.style.borderRadius = '4px';
          el.style.background = bg;
          el.style.color = fg;
          el.style.fontSize = '10px';
          el.style.fontWeight = '700';
          el.style.fontFamily = 'JetBrains Mono, monospace';
          el.textContent = text;
          return el;
        };

        markersRef.current.push(
          new maplibregl.Marker({ element: makeBadge('IN', 'rgba(16,185,129,0.9)', '#022c22') })
            .setLngLat([first.lon, first.lat])
            .addTo(map)
        );

        if (data.points.length > 1) {
          markersRef.current.push(
            new maplibregl.Marker({ element: makeBadge('OUT', 'rgba(245,158,11,0.92)', '#451a03') })
              .setLngLat([last.lon, last.lat])
              .addTo(map)
          );
        }

        if (!fittedRef.current) {
          fittedRef.current = true;
          const bounds = new maplibregl.LngLatBounds([data.home.lon, data.home.lat], [data.home.lon, data.home.lat]);
          for (const pt of data.points) {
            bounds.extend([pt.lon, pt.lat]);
          }
          map.fitBounds(bounds, { padding: 48, maxZoom: 11.5, duration: 0 });
        }
      }
    };

    map.on('style.load', renderTrack);
    mapRef.current = map;

    return () => {
      for (const m of markersRef.current) {
        m.remove();
      }
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [data]);

  const handleChangeMapStyle = (next: ModalMapStyle) => {
    setMapStyle(next);
    mapRef.current?.setStyle(next === 'dark' ? 'https://tiles.openfreemap.org/styles/dark' : GSI_STYLE);
  };

  const s = data?.sighting;
  const label = s ? s.callsign || s.registration || s.hex.toUpperCase() : '...';
  const fr24Href = s ? sightingFr24Url(s) : 'https://www.flightradar24.com/';
  const faHref = s ? sightingFlightAwareUrl(s) : 'https://www.flightaware.com/live/';

  // Build SVG altitude/speed profile
  const renderProfile = () => {
    if (!data || data.points.length < 2) return null;
    const pts = data.points;
    const w = 520;
    const h = 72;
    const padX = 6;
    const padY = 8;
    const alts = pts.map((p) => p.altFt).filter((v): v is number => v !== null);
    const speeds = pts.map((p) => p.gsKt).filter((v): v is number => v !== null);
    const minAlt = alts.length ? Math.min(...alts) : 0;
    const maxAlt = alts.length ? Math.max(...alts, minAlt + 500) : 10000;
    const minSpd = speeds.length ? Math.min(...speeds) : 0;
    const maxSpd = speeds.length ? Math.max(...speeds, minSpd + 30) : 400;
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (w - padX * 2);

    const altLine = pts
      .map((p, i) =>
        p.altFt !== null
          ? `${toX(i).toFixed(1)},${(h - padY - ((p.altFt - minAlt) / (maxAlt - minAlt || 1)) * (h - padY * 2)).toFixed(1)}`
          : null
      )
      .filter(Boolean)
      .join(' ');
    const spdLine = pts
      .map((p, i) =>
        p.gsKt !== null
          ? `${toX(i).toFixed(1)},${(h - padY - ((p.gsKt - minSpd) / (maxSpd - minSpd || 1)) * (h - padY * 2)).toFixed(1)}`
          : null
      )
      .filter(Boolean)
      .join(' ');

    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1 text-sky-300">
              <span className="h-1.5 w-3 rounded-full bg-sky-400" />
              高度 {minAlt.toLocaleString()}–{maxAlt.toLocaleString()} ft
            </span>
            {speeds.length > 0 && (
              <span className="flex items-center gap-1 text-emerald-300">
                <span className="h-1.5 w-3 rounded-full bg-emerald-400" />
                速度 {minSpd}–{maxSpd} kt
              </span>
            )}
          </div>
          <span className="font-mono-num text-[10px] text-slate-400">{pts.length} 点記録</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" role="img" aria-label="Altitude and speed profile">
          {altLine && (
            <polyline fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinejoin="round" points={altLine} />
          )}
          {spdLine && (
            <polyline
              fill="none"
              stroke="#34d399"
              strokeWidth="1.5"
              strokeDasharray="4 2"
              strokeLinejoin="round"
              points={spdLine}
            />
          )}
        </svg>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <button
        type="button"
        aria-label="閉じる"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-xs"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0a0f1c] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Route className="h-4 w-4 text-sky-400" />
              <h3 className="font-mono-num text-base font-bold text-white">{label}</h3>
              {s?.typeCode && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-xs text-slate-200">
                  {s.typeCode}
                </span>
              )}
              {s?.registration && (
                <span className="font-mono-num text-xs text-sky-300">{s.registration}</span>
              )}
              {s?.originIata || s?.destIata ? (
                <span className="font-mono-num text-xs font-semibold text-amber-300">
                  {s.originIata ?? '?'} → {s.destIata ?? '?'}
                </span>
              ) : null}
              {s?.isRare && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  <Sparkles className="h-3 w-3" />
                  RARE
                </span>
              )}
            </div>
            {s && (
              <p className="mt-0.5 text-xs text-slate-400">
                観測日時: {new Date(s.firstSeen).toLocaleString('ja-JP')} 〜{' '}
                {new Date(s.lastSeen).toLocaleTimeString('ja-JP')}
                {s.airline ? ` · ${s.airline}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Map Area */}
        <div className="relative h-72 w-full bg-[#070b14] sm:h-96">
          {loading ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              航跡データを読み込み中...
            </div>
          ) : errorMsg ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-xs text-amber-300">
              {errorMsg}
            </div>
          ) : data && data.points.length > 0 ? (
            <>
              <div ref={mapContainerRef} className="h-full w-full" />
              <div className="absolute right-3 top-3 z-10 flex items-center rounded-lg border border-slate-700/80 bg-slate-950/85 p-0.5 text-[11px] backdrop-blur-md">
                {(
                  [
                    ['dark', 'Dark'],
                    ['gsi', '地理院'],
                  ] as const
                ).map(([id, text]) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => handleChangeMapStyle(id)}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      mapStyle === id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-slate-400">
              <MapPin className="h-6 w-6 text-slate-600" />
              <p>この通過ログには永続化された位置座標がまだありません。</p>
              <p className="text-[11px] text-slate-500">
                位置情報付きの機体が受信されると、3秒ごとに航跡が保存されここから地図表示できます。
              </p>
            </div>
          )}
        </div>

        {/* Footer Details + Profile + External Links */}
        {s && (
          <div className="space-y-3 overflow-y-auto border-t border-slate-800 p-4">
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-[10px] text-slate-400">最接近距離</div>
                <div className="font-mono-num text-sm font-bold text-emerald-300">
                  {s.minDistanceKm !== null ? `${s.minDistanceKm} km` : '---'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-[10px] text-slate-400">最長受信距離</div>
                <div className="font-mono-num text-sm font-bold text-cyan-300">
                  {s.maxDistanceKm !== null ? `${s.maxDistanceKm} km` : '---'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-[10px] text-slate-400">観測最高高度</div>
                <div className="font-mono-num text-sm font-bold text-sky-300">
                  {s.maxAltFt !== null ? `${s.maxAltFt.toLocaleString()} ft` : '---'}
                </div>
              </div>
            </div>

            {renderProfile()}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <a
                href={fr24Href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <span>Flightradar24</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <a
                href={faHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/20"
              >
                <span>FlightAware</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              {s.registration && (
                <a
                  href={`https://flyteam.jp/registration/${encodeURIComponent(s.registration)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                >
                  <Camera className="h-3 w-3" />
                  <span>FlyTeam ({s.registration})</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
