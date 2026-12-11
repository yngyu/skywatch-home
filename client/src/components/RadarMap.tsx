import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from '../lib/maplibre';
import { Crosshair, Eye, Layers, Radio, Route } from 'lucide-react';
import type { Aircraft, CoverageBin } from '../../../shared/types';
import { altitudeColor } from '../utils/format';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HELI_TYPES = new Set(['EC35', 'BK17', 'AW13', 'S76', 'B412', 'H145', 'R44']);

interface PlaneMarkerEntry {
  marker: maplibregl.Marker;
  wrapper: HTMLDivElement;
  renderKey: string;
}

interface RadarMapProps {
  home: { lat: number; lon: number; altM: number };
  aircraft: Aircraft[];
  selectedHex: string | null;
  closestHex: string | null;
  coverageBins: CoverageBin[];
  onSelectAircraft: (hex: string) => void;
}

function createCircleRing(lat: number, lon: number, radiusKm: number, points = 72): [number, number][] {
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

function computeMarkerRenderKey(
  ac: Aircraft,
  isSelected: boolean,
  isClosest: boolean,
  showLabel: boolean
): string {
  const color = altitudeColor(ac.altFt, ac.onGround, ac.isEmergencySquawk);
  const track = Math.round(ac.trackDeg ?? 0);
  const isHeli = HELI_TYPES.has(ac.meta?.typeCode ?? '') ? 1 : 0;
  const callsign = ac.callsign || ac.meta?.registration || ac.hex.toUpperCase();
  const altShort = ac.onGround ? 'GND' : ac.altFt !== null ? `FL${Math.round(ac.altFt / 100)}` : '';
  const routeBadge =
    isSelected && ac.route?.originIata && ac.route?.destIata
      ? `${ac.route.originIata}→${ac.route.destIata}`
      : '';

  return `${color}|${track}|${isHeli}|${isSelected ? 1 : 0}|${isClosest ? 1 : 0}|${ac.isRare ? 1 : 0}|${ac.isEmergencySquawk ? 1 : 0}|${showLabel ? 1 : 0}|${callsign}|${altShort}|${routeBadge}`;
}

function renderPlaneMarkerContent(
  wrapper: HTMLDivElement,
  ac: Aircraft,
  isSelected: boolean,
  isClosest: boolean,
  showLabel: boolean
): void {
  wrapper.style.zIndex = isSelected ? '40' : ac.isEmergencySquawk ? '35' : ac.isRare ? '25' : '10';

  const color = altitudeColor(ac.altFt, ac.onGround, ac.isEmergencySquawk);
  const track = ac.trackDeg ?? 0;
  const isHeli = HELI_TYPES.has(ac.meta?.typeCode ?? '');
  const size = isSelected ? 30 : ac.isRare ? 26 : 22;

  const inner = document.createElement('div');
  inner.style.position = 'relative';
  inner.style.display = 'flex';
  inner.style.alignItems = 'center';
  inner.style.justifyContent = 'center';

  if (isSelected || ac.isEmergencySquawk || ac.isRare || isClosest) {
    const ring = document.createElement('div');
    ring.style.position = 'absolute';
    ring.style.borderRadius = '9999px';
    if (isSelected) {
      ring.style.inset = '-6px';
      ring.style.border = '2px solid #38bdf8';
      ring.style.boxShadow = '0 0 14px rgba(56,189,248,0.85)';
    } else if (ac.isEmergencySquawk) {
      ring.className = 'animate-radar-pulse';
      ring.style.inset = '-8px';
      ring.style.border = '2px solid #ef4444';
    } else if (ac.isRare) {
      ring.style.inset = '-5px';
      ring.style.border = '1.5px dashed #f59e0b';
    } else {
      ring.style.inset = '-5px';
      ring.style.border = '1.5px solid rgba(16,185,129,0.75)';
    }
    inner.appendChild(ring);
  }

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', color);
  svg.style.transform = `rotate(${track}deg)`;
  svg.style.filter = `drop-shadow(0 0 ${isHeli ? 5 : 6}px ${color}88)`;

  const pathEl = document.createElementNS(SVG_NS, 'path');
  pathEl.setAttribute(
    'd',
    isHeli
      ? 'M12 2L14 9H21V11H14L13 19L16 21V22L12 21L8 22V21L11 19L10 11H3V9H10L12 2Z'
      : 'M12 2C12.8 2 13.4 2.7 13.4 3.5V9.2L20.5 13.4V15.5L13.4 13.1V18.3L16 20.1V21.7L12 20.5L8 21.7V20.1L10.6 18.3V13.1L3.5 15.5V13.4L10.6 9.2V3.5C10.6 2.7 11.2 2 12 2Z'
  );
  pathEl.setAttribute('stroke', '#070b14');
  pathEl.setAttribute('stroke-width', isHeli ? '0.9' : '0.8');
  svg.appendChild(pathEl);
  inner.appendChild(svg);

  if (showLabel || isSelected || ac.isRare || ac.isEmergencySquawk) {
    const callsign = ac.callsign || ac.meta?.registration || ac.hex.toUpperCase();
    const altShort = ac.onGround ? 'GND' : ac.altFt !== null ? `FL${Math.round(ac.altFt / 100)}` : '';
    const routeBadge =
      ac.route?.originIata && ac.route?.destIata ? `${ac.route.originIata}→${ac.route.destIata}` : '';

    const label = document.createElement('div');
    label.style.position = 'absolute';
    label.style.left = '50%';
    label.style.top = 'calc(100% + 2px)';
    label.style.transform = 'translateX(-50%)';
    label.style.whiteSpace = 'nowrap';
    label.style.padding = '1px 5px';
    label.style.borderRadius = '4px';
    label.style.fontSize = '10px';
    label.style.lineHeight = '1.25';
    label.style.fontFamily = "'JetBrains Mono',monospace";
    label.style.background = isSelected
      ? 'rgba(14,116,144,0.92)'
      : ac.isEmergencySquawk
        ? 'rgba(185,28,28,0.92)'
        : 'rgba(7,11,20,0.82)';
    label.style.border = `1px solid ${
      isSelected ? '#38bdf8' : ac.isRare ? 'rgba(245,158,11,0.7)' : 'rgba(100,116,139,0.4)'
    }`;
    label.style.color = '#f8fafc';
    label.style.pointerEvents = 'none';
    label.style.boxShadow = '0 2px 6px rgba(0,0,0,0.5)';

    const csSpan = document.createElement('span');
    csSpan.style.fontWeight = '700';
    csSpan.textContent = callsign;
    label.appendChild(csSpan);

    if (altShort) {
      const altSpan = document.createElement('span');
      altSpan.style.color = '#94a3b8';
      altSpan.style.marginLeft = '4px';
      altSpan.textContent = altShort;
      label.appendChild(altSpan);
    }

    if (isSelected && routeBadge) {
      const routeSpan = document.createElement('span');
      routeSpan.style.color = '#7dd3fc';
      routeSpan.style.marginLeft = '4px';
      routeSpan.textContent = routeBadge;
      label.appendChild(routeSpan);
    }

    inner.appendChild(label);
  }

  wrapper.replaceChildren(inner);
}

type BaseMapStyle = 'dark' | 'gsi';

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

function getMapStyle(style: BaseMapStyle): string | maplibregl.StyleSpecification {
  if (style === 'dark') return 'https://tiles.openfreemap.org/styles/dark';
  return GSI_STYLE;
}

export function RadarMap({
  home,
  aircraft,
  selectedHex,
  closestHex,
  coverageBins,
  onSelectAircraft,
}: RadarMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<string, PlaneMarkerEntry>>(new Map());
  const homeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const onSelectRef = useRef(onSelectAircraft);
  onSelectRef.current = onSelectAircraft;
  const [styleEpoch, setStyleEpoch] = useState(0);

  const [baseStyle, setBaseStyle] = useState<BaseMapStyle>(() => {
    const saved = window.localStorage.getItem('skywatch:mapStyle');
    return saved === 'gsi' ? 'gsi' : 'dark';
  });
  const [showRings, setShowRings] = useState(true);
  const [showCoverage, setShowCoverage] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showAllTrails, setShowAllTrails] = useState(true);

  const positioned = useMemo(
    () => aircraft.filter((a) => a.lat !== null && a.lon !== null),
    [aircraft]
  );
  const positionedRef = useRef(positioned);
  positionedRef.current = positioned;
  const initialStyleRef = useRef(baseStyle);
  const initialHomeRef = useRef(home);

  // Initialize MapLibre
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: getMapStyle(initialStyleRef.current),
      center: [initialHomeRef.current.lon, initialHomeRef.current.lat],
      zoom: 9.2,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, showZoom: true }), 'bottom-right');

    const ensureCustomLayers = () => {
      if (!map.getSource('range-rings')) {
        map.addSource('range-rings', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'range-rings-line',
          type: 'line',
          source: 'range-rings',
          paint: {
            'line-color': '#38bdf8',
            'line-width': 1,
            'line-opacity': 0.3,
            'line-dasharray': [4, 4],
          },
        });
      }

      if (!map.getSource('coverage-outline')) {
        map.addSource('coverage-outline', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'coverage-fill',
          type: 'fill',
          source: 'coverage-outline',
          paint: {
            'fill-color': '#06b6d4',
            'fill-opacity': 0.09,
          },
        });
        map.addLayer({
          id: 'coverage-line',
          type: 'line',
          source: 'coverage-outline',
          paint: {
            'line-color': '#22d3ee',
            'line-width': 1.6,
            'line-opacity': 0.6,
          },
        });
      }

      if (!map.getSource('all-trails')) {
        map.addSource('all-trails', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'all-trails-line',
          type: 'line',
          source: 'all-trails',
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['case', ['==', ['get', 'selected'], true], 3.2, 1.5],
            'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.92, 0.38],
          },
        });
      }

      setStyleEpoch((n) => n + 1);
    };

    map.on('style.load', ensureCustomLayers);

    mapRef.current = map;

    return () => {
      for (const entry of markersRef.current.values()) {
        entry.marker.remove();
      }
      markersRef.current.clear();
      homeMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch base map style
  const handleChangeStyle = (next: BaseMapStyle) => {
    setBaseStyle(next);
    window.localStorage.setItem('skywatch:mapStyle', next);
    mapRef.current?.setStyle(getMapStyle(next));
  };

  // Home marker & Range rings
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleEpoch === 0) return;

    homeMarkerRef.current?.remove();
    const el = document.createElement('div');
    const homeInner = document.createElement('div');
    homeInner.style.position = 'relative';
    homeInner.style.width = '16px';
    homeInner.style.height = '16px';
    homeInner.style.display = 'flex';
    homeInner.style.alignItems = 'center';
    homeInner.style.justifyContent = 'center';
    const pulse = document.createElement('div');
    pulse.className = 'animate-radar-pulse';
    pulse.style.position = 'absolute';
    pulse.style.inset = '-6px';
    pulse.style.borderRadius = '9999px';
    pulse.style.border = '1.5px solid #38bdf8';
    const dot = document.createElement('div');
    dot.style.width = '10px';
    dot.style.height = '10px';
    dot.style.borderRadius = '9999px';
    dot.style.background = '#38bdf8';
    dot.style.border = '2px solid #070b14';
    dot.style.boxShadow = '0 0 10px #38bdf8';
    homeInner.appendChild(pulse);
    homeInner.appendChild(dot);
    el.appendChild(homeInner);
    homeMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([home.lon, home.lat])
      .addTo(map);

    const ringSrc = map.getSource('range-rings') as maplibregl.GeoJSONSource | undefined;
    if (ringSrc) {
      const radii = [10, 50, 100, 200];
      ringSrc.setData({
        type: 'FeatureCollection',
        features: showRings
          ? radii.map((r) => ({
              type: 'Feature',
              properties: { radiusKm: r },
              geometry: {
                type: 'LineString',
                coordinates: createCircleRing(home.lat, home.lon, r),
              },
            }))
          : [],
      });
    }
  }, [home.lat, home.lon, showRings, styleEpoch]);

  // Coverage outline polygon
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleEpoch === 0) return;
    const src = map.getSource('coverage-outline') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!showCoverage || coverageBins.length < 3) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const coords: [number, number][] = coverageBins.map((b) => [b.lon, b.lat]);
    coords.push(coords[0]);

    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [coords],
          },
        },
      ],
    });
  }, [coverageBins, showCoverage, styleEpoch]);

  // Trails GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleEpoch === 0) return;
    const src = map.getSource('all-trails') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const features = positioned
      .filter((ac) => (showAllTrails || ac.hex === selectedHex) && ac.trail.length >= 2)
      .map((ac) => ({
        type: 'Feature' as const,
        properties: {
          hex: ac.hex,
          selected: ac.hex === selectedHex,
          color: altitudeColor(ac.altFt, ac.onGround, ac.isEmergencySquawk),
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: ac.trail.map((pt) => [pt.lon, pt.lat]),
        },
      }));

    src.setData({ type: 'FeatureCollection', features });
  }, [positioned, selectedHex, showAllTrails, styleEpoch]);

  // Update Aircraft Markers incrementally (reuse Marker instances & DOM where unchanged)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleEpoch === 0) return;

    const activeHexes = new Set<string>();
    for (const ac of positioned) {
      if (ac.lat === null || ac.lon === null) continue;
      activeHexes.add(ac.hex);
      const existing = markersRef.current.get(ac.hex);
      const isSelected = ac.hex === selectedHex;
      const isClosest = ac.hex === closestHex;
      const renderKey = computeMarkerRenderKey(ac, isSelected, isClosest, showLabels);

      if (existing) {
        existing.marker.setLngLat([ac.lon, ac.lat]);
        if (existing.renderKey !== renderKey) {
          renderPlaneMarkerContent(existing.wrapper, ac, isSelected, isClosest, showLabels);
          existing.renderKey = renderKey;
        }
      } else {
        const wrapper = document.createElement('div');
        wrapper.className = 'cursor-pointer select-none group';
        const hex = ac.hex;
        wrapper.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectRef.current(hex);
        });
        renderPlaneMarkerContent(wrapper, ac, isSelected, isClosest, showLabels);
        const marker = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
          .setLngLat([ac.lon, ac.lat])
          .addTo(map);
        markersRef.current.set(ac.hex, { marker, wrapper, renderKey });
      }
    }

    for (const [hex, entry] of markersRef.current.entries()) {
      if (!activeHexes.has(hex)) {
        entry.marker.remove();
        markersRef.current.delete(hex);
      }
    }
  }, [positioned, selectedHex, closestHex, showLabels, styleEpoch]);

  // Pan gently when a new aircraft is selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedHex) return;
    const ac = positionedRef.current.find((a) => a.hex === selectedHex);
    if (ac && ac.lat !== null && ac.lon !== null) {
      map.easeTo({
        center: [ac.lon, ac.lat],
        duration: 600,
      });
    }
  }, [selectedHex]);

  const recenterHome = () => {
    mapRef.current?.easeTo({
      center: [home.lon, home.lat],
      zoom: 9.2,
      duration: 600,
    });
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#070b14]">
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-right Map Layer Controls */}
      <div className="absolute right-3 top-3 z-20 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-700/60 bg-slate-950/80 p-1.5 backdrop-blur-md">
        <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5 text-[11px]">
          {(
            [
              ['dark', 'Dark'],
              ['gsi', '地理院'],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              onClick={() => handleChangeStyle(id)}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                baseStyle === id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={recenterHome}
          title="自宅中心に戻す"
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-sky-300"
        >
          <Crosshair className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">自宅</span>
        </button>
        <button
          type="button"
          onClick={() => setShowRings((v) => !v)}
          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            showRings ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">リング</span>
        </button>
        <button
          type="button"
          onClick={() => setShowCoverage((v) => !v)}
          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            showCoverage ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <Radio className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">24h範囲</span>
        </button>
        <button
          type="button"
          onClick={() => setShowAllTrails((v) => !v)}
          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            showAllTrails ? 'bg-indigo-500/20 text-indigo-300' : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <Route className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">航跡</span>
        </button>
        <button
          type="button"
          onClick={() => setShowLabels((v) => !v)}
          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            showLabels ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">ラベル</span>
        </button>
      </div>

      {/* Bottom-left Altitude Color Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 hidden rounded-xl border border-slate-700/50 bg-slate-950/75 px-3 py-2 backdrop-blur-md sm:block">
        <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-slate-400">
          <span>高度カラー (ft)</span>
          <span className="font-mono-num text-cyan-400/80">Rings: 10/50/100/200km</span>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono-num text-slate-300">
          {[
            { label: '<3k', color: '#f97316' },
            { label: '8k', color: '#f59e0b' },
            { label: '15k', color: '#10b981' },
            { label: '25k', color: '#06b6d4' },
            { label: '34k', color: '#38bdf8' },
            { label: '34k+', color: '#a855f7' },
          ].map((item) => (
            <div key={item.label} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
