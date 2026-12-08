import type { Aircraft, ApproachState, SightingSummary } from '../../../shared/types';

const ICAO_TO_IATA_AIRLINE: Record<string, string> = {
  ANA: 'NH',
  JAL: 'JL',
  SKY: 'BC',
  ADO: 'HD',
  SNJ: '6J',
  SFJ: '7G',
  APJ: 'MM',
  JJP: 'GK',
  TZP: 'ZG',
  SJO: 'IJ',
  FDA: 'JH',
  IBX: 'FW',
  AKX: 'EH',
  JLJ: 'XM',
  JTA: 'NU',
  NCA: 'KZ',
  AJX: 'NQ',
  UAL: 'UA',
  DAL: 'DL',
  AAL: 'AA',
  ACA: 'AC',
  KAL: 'KE',
  AAR: 'OZ',
  JNA: 'LJ',
  TWB: 'TW',
  JJA: '7C',
  ABL: 'BX',
  CPA: 'CX',
  HKE: 'UO',
  CRK: 'HX',
  CAL: 'CI',
  EVA: 'BR',
  SJX: 'JX',
  TTW: 'IT',
  SIA: 'SQ',
  TGW: 'TR',
  THA: 'TG',
  AIQ: 'FD',
  MAS: 'MH',
  XAX: 'D7',
  QFA: 'QF',
  JST: 'JQ',
  ANZ: 'NZ',
  BAW: 'BA',
  AFR: 'AF',
  DLH: 'LH',
  KLM: 'KL',
  FIN: 'AY',
  SWR: 'LX',
  SAS: 'SK',
  LOT: 'LO',
  ITY: 'AZ',
  UAE: 'EK',
  QTR: 'QR',
  ETD: 'EY',
  THY: 'TK',
  FDX: 'FX',
  UPS: '5X',
  GTI: '5Y',
  CLX: 'CV',
  ICV: 'C8',
  CCA: 'CA',
  CES: 'MU',
  CSN: 'CZ',
  DKH: 'HO',
  CQH: '9C',
  CXA: 'MF',
  PAL: 'PR',
  CEB: '5J',
  HVN: 'VN',
  VJC: 'VJ',
  GIA: 'GA',
  HAL: 'HA',
  AIC: 'AI',
  MGL: 'OM',
  UZB: 'HY',
};

/**
 * Convert an ADS-B ICAO callsign (e.g. "ANA877", "JAL41") into an IATA flight number (e.g. "NH877", "JL41").
 */
export function callsignToIataFlight(callsign: string | null): string | null {
  if (!callsign) return null;
  const clean = callsign.trim().toUpperCase();
  const m = clean.match(/^([A-Z]{3})(\d+[A-Z]?)$/);
  if (!m) return null;
  const iata = ICAO_TO_IATA_AIRLINE[m[1]];
  if (!iata) return null;
  return `${iata}${m[2]}`;
}

export function sightingFr24Url(s: Pick<SightingSummary, 'registration' | 'callsign'>): string {
  // 1. Prefer aircraft registration page (most reliable on FR24)
  if (s.registration) {
    return `https://www.flightradar24.com/data/aircraft/${encodeURIComponent(s.registration.trim().toLowerCase())}`;
  }
  // 2. Fallback to IATA flight number if convertible from ICAO callsign
  const iataFlight = callsignToIataFlight(s.callsign);
  if (iataFlight) {
    return `https://www.flightradar24.com/data/flights/${encodeURIComponent(iataFlight.toLowerCase())}`;
  }
  // 3. Fallback to raw callsign
  if (s.callsign) {
    return `https://www.flightradar24.com/data/flights/${encodeURIComponent(s.callsign.trim().toLowerCase())}`;
  }
  return 'https://www.flightradar24.com/';
}

export function sightingFlightAwareUrl(s: Pick<SightingSummary, 'registration' | 'callsign'>): string {
  if (s.callsign) {
    return `https://www.flightaware.com/live/flight/${encodeURIComponent(s.callsign.trim())}`;
  }
  if (s.registration) {
    return `https://www.flightaware.com/live/flight/${encodeURIComponent(s.registration.trim())}`;
  }
  return 'https://www.flightaware.com/live/';
}

export function altitudeColor(altFt: number | null, onGround = false, isEmergency = false): string {
  if (isEmergency) return '#ef4444';
  if (onGround || altFt === null) return '#94a3b8';
  if (altFt < 3000) return '#f97316'; // orange
  if (altFt < 8000) return '#f59e0b'; // amber
  if (altFt < 15000) return '#10b981'; // emerald
  if (altFt < 25000) return '#06b6d4'; // cyan
  if (altFt < 34000) return '#38bdf8'; // sky
  return '#a855f7'; // violet (high cruise)
}

export function formatAlt(altFt: number | null, onGround = false): string {
  if (onGround) return 'GND';
  if (altFt === null) return '---';
  return `${altFt.toLocaleString()} ft`;
}

export function formatAltMeters(altFt: number | null): string {
  if (altFt === null) return '---';
  return `${Math.round(altFt * 0.3048).toLocaleString()} m`;
}

export function formatSpeed(gsKt: number | null): string {
  if (gsKt === null) return '---';
  return `${gsKt} kt`;
}

export function formatSpeedKmh(gsKt: number | null): string {
  if (gsKt === null) return '---';
  return `${Math.round(gsKt * 1.852)} km/h`;
}

export function formatVRate(vRateFpm: number | null): { text: string; dir: 'up' | 'down' | 'level' } {
  if (vRateFpm === null) return { text: '0 fpm', dir: 'level' };
  if (vRateFpm > 128) return { text: `+${vRateFpm.toLocaleString()} fpm`, dir: 'up' };
  if (vRateFpm < -128) return { text: `${vRateFpm.toLocaleString()} fpm`, dir: 'down' };
  return { text: '水平', dir: 'level' };
}

export function formatApproachState(state: ApproachState): { label: string; colorClass: string } {
  switch (state) {
    case 'approaching':
      return { label: '接近中', colorClass: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30' };
    case 'receding':
      return { label: '離脱中', colorClass: 'text-slate-400 bg-slate-700/40 border-slate-600/40' };
    case 'passing':
      return { label: '横切り中', colorClass: 'text-sky-400 bg-sky-500/15 border-sky-500/30' };
    default:
      return { label: '観測中', colorClass: 'text-slate-400 bg-slate-800/60 border-slate-700/50' };
  }
}

export function formatUptime(sec: number | null): string {
  if (sec === null) return '---';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'たった今';
  if (diffSec < 60) return `${diffSec}秒前`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}時間前`;
  return new Date(ts).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fr24Url(ac: Aircraft): string {
  if (ac.callsign) {
    return `https://www.flightradar24.com/${encodeURIComponent(ac.callsign)}`;
  }
  if (ac.lat !== null && ac.lon !== null) {
    return `https://www.flightradar24.com/${ac.lat.toFixed(2)},${ac.lon.toFixed(2)}/11`;
  }
  return 'https://www.flightradar24.com/';
}

export function fr243dUrl(ac: Aircraft): string {
  if (ac.callsign) {
    return `https://www.flightradar24.com/${encodeURIComponent(ac.callsign)}/3d`;
  }
  return fr24Url(ac);
}

export function flightAwareUrl(ac: Aircraft): string {
  if (ac.callsign) {
    return `https://www.flightaware.com/live/flight/${encodeURIComponent(ac.callsign)}`;
  }
  if (ac.meta?.registration) {
    return `https://www.flightaware.com/live/flight/${encodeURIComponent(ac.meta.registration)}`;
  }
  return 'https://www.flightaware.com/live/';
}
