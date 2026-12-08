export type ApproachState = 'approaching' | 'receding' | 'passing' | 'unknown';

export interface TelemetryPoint {
  ts: number;
  altFt: number | null;
  gsKt: number | null;
  vRateFpm: number | null;
  rssi: number | null;
}

export interface TrailPoint {
  lat: number;
  lon: number;
  altFt: number | null;
  ts: number;
}

export interface AircraftPhoto {
  url: string;
  thumbnailUrl: string;
  photographer: string;
  link: string;
}

export interface RouteInfo {
  callsign: string;
  originIata: string | null;
  originIcao: string | null;
  originName: string | null;
  originCity: string | null;
  destIata: string | null;
  destIcao: string | null;
  destName: string | null;
  destCity: string | null;
  airlineName: string | null;
  airlineIata: string | null;
  airlineIcao: string | null;
  status: string | null;
  scheduledOut: string | null;
  estimatedOut: string | null;
  scheduledIn: string | null;
  estimatedIn: string | null;
  arrivalDelaySec: number | null;
  progressPercent: number | null;
  source: 'adsbdb' | 'aeroapi' | 'builtin';
  fetchedAt: number;
}

export interface AircraftMeta {
  hex: string;
  registration: string | null;
  typeCode: string | null;
  typeName: string | null;
  manufacturer: string | null;
  operator: string | null;
  operatorIcao: string | null;
  country: string | null;
  photo: AircraftPhoto | null;
  source: 'adsbdb' | 'aeroapi' | 'builtin';
  fetchedAt: number;
}

export interface Aircraft {
  hex: string;
  callsign: string | null;
  lat: number | null;
  lon: number | null;
  altFt: number | null;
  gsKt: number | null;
  trackDeg: number | null;
  vRateFpm: number | null;
  squawk: string | null;
  onGround: boolean;
  emergency: boolean;
  rssi: number | null;
  messages: number;
  firstSeen: number;
  lastSeen: number;
  lastPosSeen: number | null;
  // Computed relative to home
  distanceKm: number | null;
  bearingDeg: number | null;
  bearingLabel: string | null;
  bearingLabelJa: string | null;
  elevationDeg: number | null;
  approachState: ApproachState;
  // Enrichment
  meta: AircraftMeta | null;
  route: RouteInfo | null;
  isRare: boolean;
  rareReason: string | null;
  isEmergencySquawk: boolean;
  emergencyLabel: string | null;
  // Trail & telemetry
  trail: TrailPoint[];
  telemetry: TelemetryPoint[];
}

export interface AlertItem {
  id: number;
  ts: number;
  kind: 'emergency' | 'rare' | 'proximity' | 'record';
  severity: 'critical' | 'warning' | 'info';
  hex: string;
  callsign: string | null;
  title: string;
  message: string;
  distanceKm: number | null;
  altFt: number | null;
  webhookSent: boolean;
}

export interface CoverageBin {
  sector: number; // 0..71 (5 deg steps)
  bearingDeg: number;
  maxDistanceKm: number;
  lat: number;
  lon: number;
}

export interface FeederHealth {
  feederHost: string;
  sbsConnected: boolean;
  sbsLastMessageAt: number | null;
  messagesPerSec: number;
  msgRateHistory: Array<{ ts: number; rate: number }>;
  activeAircraft: number;
  aircraftWithPos: number;
  fr24Reachable: boolean;
  nodeExporterReachable: boolean;
  cpuTempC: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  memPercent: number | null;
  load1: number | null;
  uptimeSec: number | null;
  checkedAt: number | null;
}

export interface AeroApiUsage {
  month: string; // YYYY-MM
  calls: number;
  estimatedCostUsd: number;
  budgetUsd: number;
  hasApiKey: boolean;
}

export interface AppSettings {
  homeLat: number;
  homeLon: number;
  homeAltM: number;
  proximityAlertKm: number;
  proximityAlertMaxAltFt: number;
  rareTypeCodes: string[];
  rareCallsignPrefixes: string[];
  webhookConfigured: boolean;
  webhookEnabled: boolean;
  aeroApiKeyConfigured: boolean;
  aeroApiKeySource: 'env' | 'none';
  aeroApiMonthlyBudgetUsd: number;
}

export interface SightingSummary {
  id: number;
  hex: string;
  callsign: string | null;
  registration: string | null;
  typeCode: string | null;
  typeName: string | null;
  airline: string | null;
  originIata: string | null;
  destIata: string | null;
  minDistanceKm: number | null;
  maxDistanceKm: number | null;
  maxAltFt: number | null;
  firstSeen: number;
  lastSeen: number;
  isRare: boolean;
  rareReason: string | null;
  trackPoints: number;
}

export interface SightingTrackPoint {
  ts: number;
  lat: number;
  lon: number;
  altFt: number | null;
  gsKt: number | null;
}

export interface SightingTrackResponse {
  sighting: SightingSummary;
  home: { lat: number; lon: number; altM: number };
  points: SightingTrackPoint[];
}

export interface SightingsPageResponse {
  items: SightingSummary[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  onlyRare: boolean;
}

export interface CollectionStats {
  todayUniqueAircraft: number;
  totalUniqueAircraft: number;
  totalSightings: number;
  rareSightingsCount: number;
  dbSizeBytes: number;
  trackPointCount: number;
  maxRangeRecord: {
    distanceKm: number;
    hex: string;
    callsign: string | null;
    typeCode: string | null;
    airline: string | null;
    ts: number;
  } | null;
  closestRecord: {
    distanceKm: number;
    hex: string;
    callsign: string | null;
    typeCode: string | null;
    altFt: number | null;
    ts: number;
  } | null;
  topTypes: Array<{ typeCode: string; typeName: string | null; count: number }>;
  topAirlines: Array<{ airline: string; count: number }>;
  hourlyActivity: Array<{ hour: string; count: number }>;
}

export interface LiveStatePayload {
  now: number;
  home: { lat: number; lon: number; altM: number };
  aircraft: Aircraft[];
  closestAircraftHex: string | null;
  feeder: FeederHealth;
  aeroApiUsage: AeroApiUsage;
  recentAlerts: AlertItem[];
}
