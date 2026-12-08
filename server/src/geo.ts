import type { ApproachState } from '../../shared/types.js';

const EARTH_RADIUS_KM = 6371.0;
const EFFECTIVE_EARTH_RADIUS_M = 6371000 * (4 / 3); // slight atmospheric refraction for visual/radio horizon
const FT_TO_M = 0.3048;

const COMPASS_EN = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW',
] as const;

const COMPASS_JA = [
  '北', '北北東', '北東', '東北東',
  '東', '東南東', '南東', '南南東',
  '南', '南南西', '南西', '西南西',
  '西', '西北西', '北西', '北北西',
] as const;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const lambda = toRad(lon2 - lon1);
  const y = Math.sin(lambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(lambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function compassLabel(deg: number): { en: string; ja: string } {
  const idx = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return { en: COMPASS_EN[idx], ja: COMPASS_JA[idx] };
}

/**
 * Elevation angle (degrees above horizon) from home observer to aircraft,
 * taking Earth curvature into account.
 */
export function elevationAngleDeg(
  distanceKm: number,
  aircraftAltFt: number | null,
  homeAltM: number
): number | null {
  if (aircraftAltFt === null || !Number.isFinite(aircraftAltFt)) return null;
  const dMeters = distanceKm * 1000;
  if (dMeters < 10) return 90;
  const altM = aircraftAltFt * FT_TO_M;
  const deltaH = altM - homeAltM - (dMeters * dMeters) / (2 * EFFECTIVE_EARTH_RADIUS_M);
  return Math.round(toDeg(Math.atan2(deltaH, dMeters)) * 10) / 10;
}

/**
 * Determine whether the aircraft is approaching, receding, or passing laterally relative to home.
 */
export function computeApproachState(
  homeToAircraftBearingDeg: number,
  aircraftTrackDeg: number | null,
  gsKt: number | null
): ApproachState {
  if (aircraftTrackDeg === null || (gsKt !== null && gsKt < 30)) return 'unknown';
  // Bearing from aircraft toward home is opposite of home->aircraft
  const aircraftToHome = (homeToAircraftBearingDeg + 180) % 360;
  let diff = Math.abs(aircraftTrackDeg - aircraftToHome);
  if (diff > 180) diff = 360 - diff;

  if (diff <= 55) return 'approaching';
  if (diff >= 125) return 'receding';
  return 'passing';
}

export function bearingToSector(deg: number): number {
  return Math.floor((((deg % 360) + 360) % 360) / 5) % 72;
}

export function destinationPoint(
  lat: number,
  lon: number,
  bearing: number,
  distanceKm: number
): { lat: number; lon: number } {
  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = toRad(bearing);
  const phi1 = toRad(lat);
  const lambda1 = toRad(lon);

  const phi2 = Math.asin(
    Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta)
  );
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2)
    );

  return {
    lat: toDeg(phi2),
    lon: ((toDeg(lambda2) + 540) % 360) - 180,
  };
}
