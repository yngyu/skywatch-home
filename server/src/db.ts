import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AeroApiUsage,
  AircraftMeta,
  AlertItem,
  AppSettings,
  CollectionStats,
  CoverageBin,
  RouteInfo,
  SightingSummary,
  SightingTrackPoint,
  SightingsPageResponse,
} from '../../shared/types.js';

export const DEFAULT_RARE_TYPES = [
  'A388', // Airbus A380
  'B744', // Boeing 747-400
  'B748', // Boeing 747-8
  'B742', // Boeing 747-200
  'BLCF', // Boeing 747 Dreamlifter
  'A346', // Airbus A340-600
  'A343', // Airbus A340-300
  'AN12', // Antonov An-12
  'A124', // Antonov An-124
  'C17',  // Boeing C-17 Globemaster
  'C5M',  // Lockheed C-5 Galaxy
  'A3ST', // Beluga
  'A337', // BelugaXL
  'MD11', // MD-11
  'B77L', // 777-200LR / Freighter
  'CONC',
  'EC35', // Doctor Heli
  'BK17', // Doctor Heli
  'AW13', // AW139
  'S76',
];

export const DEFAULT_RARE_CALLSIGN_PREFIXES = [
  'JF001', // Japanese Air Force One
  'JF002',
  'CYGNUS',
  'RCH',   // USAF Reach
  'SAM',   // Special Air Mission
  'JA6',   // Guard/Heli examples
  'DOC',
  'JCG',   // Japan Coast Guard
];

export class SkyWatchDB {
  private db: DatabaseSync;
  private dbPath: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'skywatch.db');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sightings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hex TEXT NOT NULL,
        callsign TEXT,
        registration TEXT,
        type_code TEXT,
        type_name TEXT,
        airline TEXT,
        origin_iata TEXT,
        dest_iata TEXT,
        min_distance_km REAL,
        max_distance_km REAL,
        max_alt_ft INTEGER,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        is_rare INTEGER NOT NULL DEFAULT 0,
        rare_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sightings_hex_last ON sightings(hex, last_seen);
      CREATE INDEX IF NOT EXISTS idx_sightings_first_seen ON sightings(first_seen);
      CREATE INDEX IF NOT EXISTS idx_sightings_last_seen ON sightings(last_seen DESC);
      CREATE INDEX IF NOT EXISTS idx_sightings_rare_last_seen ON sightings(is_rare, last_seen DESC);
      CREATE INDEX IF NOT EXISTS idx_sightings_max_distance ON sightings(max_distance_km DESC);

      CREATE TABLE IF NOT EXISTS sighting_tracks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sighting_id INTEGER NOT NULL,
        ts INTEGER NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        alt_ft INTEGER,
        gs_kt INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_sighting_tracks_sid_ts ON sighting_tracks(sighting_id, ts);

      CREATE TABLE IF NOT EXISTS aircraft_cache (
        hex TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS route_cache (
        callsign TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        source TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS coverage_samples (
        sector INTEGER NOT NULL,
        hour_bucket INTEGER NOT NULL,
        max_distance_km REAL NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (sector, hour_bucket)
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        severity TEXT NOT NULL,
        hex TEXT NOT NULL,
        callsign TEXT,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        distance_km REAL,
        alt_ft INTEGER,
        webhook_sent INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts(ts DESC);

      CREATE TABLE IF NOT EXISTS api_usage (
        month TEXT PRIMARY KEY,
        calls INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS kv_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // --- Settings ---
  private getKV(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM kv_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  private setKV(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  getRawAeroApiKey(): { key: string | null; source: 'env' | 'none' } {
    const envKey = process.env.FLIGHTAWARE_API_KEY?.trim();
    if (envKey) return { key: envKey, source: 'env' };
    return { key: null, source: 'none' };
  }

  getRawWebhookUrl(): string {
    return process.env.ALERT_WEBHOOK_URL?.trim() || '';
  }

  getSettings(): AppSettings {
    const envNum = (envName: string, fallback: number): number => {
      const ev = process.env[envName];
      if (ev && !Number.isNaN(Number(ev))) return Number(ev);
      return fallback;
    };

    const num = (key: string, envName: string, fallback: number): number => {
      const v = this.getKV(key);
      if (v !== null && !Number.isNaN(Number(v))) return Number(v);
      const ev = process.env[envName];
      if (ev && !Number.isNaN(Number(ev))) return Number(ev);
      return fallback;
    };

    const bool = (key: string, fallback: boolean): boolean => {
      const v = this.getKV(key);
      if (v === null) return fallback;
      return v === 'true';
    };

    const jsonArr = (key: string, fallback: string[]): string[] => {
      const v = this.getKV(key);
      if (!v) return fallback;
      try {
        const parsed = JSON.parse(v);
        return Array.isArray(parsed) ? parsed.map(String) : fallback;
      } catch {
        return fallback;
      }
    };

    const apiKeyInfo = this.getRawAeroApiKey();
    const webhookConfigured = Boolean(this.getRawWebhookUrl());

    return {
      // Sample default coordinates: Tokyo Tower area
      homeLat: envNum('HOME_LAT', 35.6580),
      homeLon: envNum('HOME_LON', 139.7516),
      homeAltM: envNum('HOME_ALT_M', 0),
      proximityAlertKm: num('proximityAlertKm', 'PROXIMITY_ALERT_KM', 6),
      proximityAlertMaxAltFt: num('proximityAlertMaxAltFt', 'PROXIMITY_ALERT_MAX_ALT_FT', 10000),
      rareTypeCodes: jsonArr('rareTypeCodes', DEFAULT_RARE_TYPES),
      rareCallsignPrefixes: jsonArr('rareCallsignPrefixes', DEFAULT_RARE_CALLSIGN_PREFIXES),
      webhookConfigured,
      webhookEnabled: bool('webhookEnabled', webhookConfigured),
      aeroApiKeyConfigured: Boolean(apiKeyInfo.key),
      aeroApiKeySource: apiKeyInfo.source,
      aeroApiMonthlyBudgetUsd: num('aeroApiMonthlyBudgetUsd', 'AEROAPI_MONTHLY_BUDGET_USD', 9.0),
    };
  }

  updateSettings(patch: Record<string, unknown>): AppSettings {
    if (typeof patch.proximityAlertKm === 'number' && Number.isFinite(patch.proximityAlertKm)) {
      const clamped = Math.min(200, Math.max(0.5, Math.round(patch.proximityAlertKm * 10) / 10));
      this.setKV('proximityAlertKm', String(clamped));
    }
    if (typeof patch.proximityAlertMaxAltFt === 'number' && Number.isFinite(patch.proximityAlertMaxAltFt)) {
      const clamped = Math.min(60000, Math.max(500, Math.round(patch.proximityAlertMaxAltFt)));
      this.setKV('proximityAlertMaxAltFt', String(clamped));
    }
    if (Array.isArray(patch.rareTypeCodes)) {
      const cleaned = patch.rareTypeCodes
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0 && s.length <= 16)
        .slice(0, 200);
      this.setKV('rareTypeCodes', JSON.stringify(cleaned));
    }
    if (Array.isArray(patch.rareCallsignPrefixes)) {
      const cleaned = patch.rareCallsignPrefixes
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0 && s.length <= 16)
        .slice(0, 200);
      this.setKV('rareCallsignPrefixes', JSON.stringify(cleaned));
    }
    if (typeof patch.webhookEnabled === 'boolean') {
      this.setKV('webhookEnabled', String(patch.webhookEnabled));
    }
    if (typeof patch.aeroApiMonthlyBudgetUsd === 'number' && Number.isFinite(patch.aeroApiMonthlyBudgetUsd)) {
      const clamped = Math.min(500, Math.max(0.5, Math.round(patch.aeroApiMonthlyBudgetUsd * 100) / 100));
      this.setKV('aeroApiMonthlyBudgetUsd', String(clamped));
    }
    return this.getSettings();
  }

  // --- Aircraft Meta Cache ---
  getCachedAircraftMeta(hex: string, maxAgeMs = 7 * 24 * 3600 * 1000): AircraftMeta | null {
    const row = this.db
      .prepare('SELECT payload_json, updated_at FROM aircraft_cache WHERE hex = ?')
      .get(hex.toLowerCase()) as { payload_json: string; updated_at: number } | undefined;
    if (!row) return null;
    if (Date.now() - row.updated_at > maxAgeMs) return null;
    try {
      return JSON.parse(row.payload_json) as AircraftMeta;
    } catch {
      return null;
    }
  }

  saveAircraftMeta(meta: AircraftMeta): void {
    this.db
      .prepare(
        `INSERT INTO aircraft_cache (hex, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(hex) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      )
      .run(meta.hex.toLowerCase(), JSON.stringify(meta), Date.now());
  }

  // --- Route Cache ---
  getCachedRoute(callsign: string, maxAgeMs = 6 * 3600 * 1000): RouteInfo | null {
    const key = callsign.trim().toUpperCase();
    const row = this.db
      .prepare('SELECT payload_json, updated_at FROM route_cache WHERE callsign = ?')
      .get(key) as { payload_json: string; updated_at: number } | undefined;
    if (!row) return null;
    if (Date.now() - row.updated_at > maxAgeMs) return null;
    try {
      return JSON.parse(row.payload_json) as RouteInfo;
    } catch {
      return null;
    }
  }

  saveRoute(route: RouteInfo): void {
    const key = route.callsign.trim().toUpperCase();
    this.db
      .prepare(
        `INSERT INTO route_cache (callsign, payload_json, source, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(callsign) DO UPDATE SET payload_json = excluded.payload_json, source = excluded.source, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(route), route.source, Date.now());
  }

  // --- Sightings (Collection Log) ---
  upsertSighting(input: {
    hex: string;
    callsign: string | null;
    registration: string | null;
    typeCode: string | null;
    typeName: string | null;
    airline: string | null;
    originIata: string | null;
    destIata: string | null;
    distanceKm: number | null;
    altFt: number | null;
    now: number;
    isRare: boolean;
    rareReason: string | null;
  }): { sightingId: number; isNewMaxRangeRecord: boolean; previousMaxRangeKm: number } {
    const hex = input.hex.toLowerCase();
    const sessionGapMs = 20 * 60 * 1000; // 20 min gap starts a new sighting session
    const validDistanceKm =
      input.distanceKm !== null &&
      Number.isFinite(input.distanceKm) &&
      input.distanceKm >= 0 &&
      input.distanceKm < 550
        ? input.distanceKm
        : null;

    const prevMaxRow = this.db
      .prepare('SELECT MAX(max_distance_km) as max_d FROM sightings WHERE max_distance_km < 550')
      .get() as { max_d: number | null } | undefined;
    const previousMaxRangeKm = prevMaxRow?.max_d ?? 0;

    const existing = this.db
      .prepare(
        'SELECT * FROM sightings WHERE hex = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 1'
      )
      .get(hex, input.now - sessionGapMs) as Record<string, unknown> | undefined;

    let sightingId: number;

    if (existing) {
      sightingId = Number(existing.id);
      const curMin = existing.min_distance_km as number | null;
      const curMax = existing.max_distance_km as number | null;
      const curMaxAlt = existing.max_alt_ft as number | null;

      const newMin =
        validDistanceKm !== null
          ? curMin !== null
            ? Math.min(curMin, validDistanceKm)
            : validDistanceKm
          : curMin;
      const newMax =
        validDistanceKm !== null
          ? curMax !== null
            ? Math.max(curMax, validDistanceKm)
            : validDistanceKm
          : curMax;
      const newMaxAlt =
        input.altFt !== null
          ? curMaxAlt !== null
            ? Math.max(curMaxAlt, input.altFt)
            : input.altFt
          : curMaxAlt;

      this.db
        .prepare(
          `UPDATE sightings SET
            callsign = COALESCE(?, callsign),
            registration = COALESCE(?, registration),
            type_code = COALESCE(?, type_code),
            type_name = COALESCE(?, type_name),
            airline = COALESCE(?, airline),
            origin_iata = COALESCE(?, origin_iata),
            dest_iata = COALESCE(?, dest_iata),
            min_distance_km = ?,
            max_distance_km = ?,
            max_alt_ft = ?,
            last_seen = ?,
            is_rare = MAX(is_rare, ?),
            rare_reason = COALESCE(?, rare_reason)
          WHERE id = ?`
        )
        .run(
          input.callsign,
          input.registration,
          input.typeCode,
          input.typeName,
          input.airline,
          input.originIata,
          input.destIata,
          newMin,
          newMax,
          newMaxAlt,
          input.now,
          input.isRare ? 1 : 0,
          input.rareReason,
          sightingId
        );
    } else {
      const res = this.db
        .prepare(
          `INSERT INTO sightings (
            hex, callsign, registration, type_code, type_name, airline,
            origin_iata, dest_iata, min_distance_km, max_distance_km, max_alt_ft,
            first_seen, last_seen, is_rare, rare_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          hex,
          input.callsign,
          input.registration,
          input.typeCode,
          input.typeName,
          input.airline,
          input.originIata,
          input.destIata,
          validDistanceKm,
          validDistanceKm,
          input.altFt,
          input.now,
          input.now,
          input.isRare ? 1 : 0,
          input.rareReason
        );
      sightingId = Number(res.lastInsertRowid);
    }

    const isNewMaxRangeRecord =
      validDistanceKm !== null &&
      previousMaxRangeKm >= 30 && // require meaningful baseline
      validDistanceKm > previousMaxRangeKm + 2;

    return { sightingId, isNewMaxRangeRecord, previousMaxRangeKm };
  }

  // --- Persisted Flight Track Points ---
  insertTrackPoint(
    sightingId: number,
    ts: number,
    lat: number,
    lon: number,
    altFt: number | null,
    gsKt: number | null
  ): void {
    this.db
      .prepare(
        `INSERT INTO sighting_tracks (sighting_id, ts, lat, lon, alt_ft, gs_kt)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(sightingId, ts, lat, lon, altFt, gsKt);
  }

  getSightingById(id: number): SightingSummary | null {
    const r = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM sighting_tracks t WHERE t.sighting_id = s.id) as track_points
         FROM sightings s WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return this.mapSightingRow(r);
  }

  getSightingTrack(sightingId: number): SightingTrackPoint[] {
    const rows = this.db
      .prepare(
        `SELECT ts, lat, lon, alt_ft, gs_kt
         FROM sighting_tracks
         WHERE sighting_id = ?
         ORDER BY ts ASC`
      )
      .all(sightingId) as Array<{
      ts: number;
      lat: number;
      lon: number;
      alt_ft: number | null;
      gs_kt: number | null;
    }>;

    return rows.map((r) => ({
      ts: Number(r.ts),
      lat: Number(r.lat),
      lon: Number(r.lon),
      altFt: r.alt_ft !== null ? Number(r.alt_ft) : null,
      gsKt: r.gs_kt !== null ? Number(r.gs_kt) : null,
    }));
  }

  getRecentTrackForHex(hex: string, maxAgeMs = 20 * 60 * 1000, limit = 120): {
    sightingId: number;
    points: SightingTrackPoint[];
  } | null {
    const cutoff = Date.now() - maxAgeMs;
    const row = this.db
      .prepare(
        `SELECT id FROM sightings WHERE hex = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 1`
      )
      .get(hex.toLowerCase(), cutoff) as { id: number } | undefined;
    if (!row) return null;

    const rows = this.db
      .prepare(
        `SELECT ts, lat, lon, alt_ft, gs_kt
         FROM sighting_tracks
         WHERE sighting_id = ?
         ORDER BY ts DESC
         LIMIT ?`
      )
      .all(row.id, limit) as Array<{
      ts: number;
      lat: number;
      lon: number;
      alt_ft: number | null;
      gs_kt: number | null;
    }>;

    return {
      sightingId: Number(row.id),
      points: rows.reverse().map((r) => ({
        ts: Number(r.ts),
        lat: Number(r.lat),
        lon: Number(r.lon),
        altFt: r.alt_ft !== null ? Number(r.alt_ft) : null,
        gsKt: r.gs_kt !== null ? Number(r.gs_kt) : null,
      })),
    };
  }

  private getDbSizeBytes(): number {
    let total = 0;
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        total += fs.statSync(this.dbPath + suffix).size;
      } catch {
        // ignore missing wal/shm
      }
    }
    return total;
  }

  private mapSightingRow(r: Record<string, unknown>): SightingSummary {
    return {
      id: Number(r.id),
      hex: String(r.hex),
      callsign: r.callsign ? String(r.callsign) : null,
      registration: r.registration ? String(r.registration) : null,
      typeCode: r.type_code ? String(r.type_code) : null,
      typeName: r.type_name ? String(r.type_name) : null,
      airline: r.airline ? String(r.airline) : null,
      originIata: r.origin_iata ? String(r.origin_iata) : null,
      destIata: r.dest_iata ? String(r.dest_iata) : null,
      minDistanceKm: r.min_distance_km !== null ? Math.round(Number(r.min_distance_km) * 10) / 10 : null,
      maxDistanceKm: r.max_distance_km !== null ? Math.round(Number(r.max_distance_km) * 10) / 10 : null,
      maxAltFt: r.max_alt_ft !== null ? Number(r.max_alt_ft) : null,
      firstSeen: Number(r.first_seen),
      lastSeen: Number(r.last_seen),
      isRare: Boolean(r.is_rare),
      rareReason: r.rare_reason ? String(r.rare_reason) : null,
      trackPoints: Number(r.track_points ?? 0),
    };
  }

  // --- Coverage Outline (24h rolling, 72 sectors of 5 deg) ---
  recordCoverageSample(sector: number, distanceKm: number, lat: number, lon: number, now: number): void {
    if (distanceKm <= 0 || distanceKm > 550) return;
    const hourBucket = Math.floor(now / 3600000);
    const existing = this.db
      .prepare('SELECT max_distance_km FROM coverage_samples WHERE sector = ? AND hour_bucket = ?')
      .get(sector, hourBucket) as { max_distance_km: number } | undefined;

    if (!existing || distanceKm > existing.max_distance_km) {
      this.db
        .prepare(
          `INSERT INTO coverage_samples (sector, hour_bucket, max_distance_km, lat, lon, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(sector, hour_bucket) DO UPDATE SET
             max_distance_km = excluded.max_distance_km,
             lat = excluded.lat,
             lon = excluded.lon,
             updated_at = excluded.updated_at`
        )
        .run(sector, hourBucket, distanceKm, lat, lon, now);
    }
  }

  pruneOldCoverage(hours = 24): void {
    const cutoffBucket = Math.floor(Date.now() / 3600000) - hours;
    this.db.prepare('DELETE FROM coverage_samples WHERE hour_bucket < ?').run(cutoffBucket);
  }

  getCoverage24h(): CoverageBin[] {
    const cutoffBucket = Math.floor(Date.now() / 3600000) - 24;
    const rows = this.db
      .prepare(
        `SELECT sector, max_distance_km, lat, lon
         FROM coverage_samples
         WHERE hour_bucket >= ?
         ORDER BY sector ASC, max_distance_km DESC`
      )
      .all(cutoffBucket) as Array<{
      sector: number;
      max_distance_km: number;
      lat: number;
      lon: number;
    }>;

    const bestBySector = new Map<number, CoverageBin>();
    for (const row of rows) {
      if (!bestBySector.has(row.sector)) {
        bestBySector.set(row.sector, {
          sector: row.sector,
          bearingDeg: row.sector * 5 + 2.5,
          maxDistanceKm: Math.round(row.max_distance_km * 10) / 10,
          lat: row.lat,
          lon: row.lon,
        });
      }
    }
    return Array.from(bestBySector.values()).sort((a, b) => a.sector - b.sector);
  }

  // --- Alerts ---
  insertAlert(alert: Omit<AlertItem, 'id'>): AlertItem {
    const res = this.db
      .prepare(
        `INSERT INTO alerts (ts, kind, severity, hex, callsign, title, message, distance_km, alt_ft, webhook_sent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        alert.ts,
        alert.kind,
        alert.severity,
        alert.hex,
        alert.callsign,
        alert.title,
        alert.message,
        alert.distanceKm,
        alert.altFt,
        alert.webhookSent ? 1 : 0
      );
    return { ...alert, id: Number(res.lastInsertRowid) };
  }

  updateAlertWebhookSent(id: number, sent: boolean): void {
    this.db.prepare('UPDATE alerts SET webhook_sent = ? WHERE id = ?').run(sent ? 1 : 0, id);
  }

  getRecentAlerts(limit = 50): AlertItem[] {
    const rows = this.db
      .prepare('SELECT * FROM alerts ORDER BY ts DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      ts: Number(r.ts),
      kind: r.kind as AlertItem['kind'],
      severity: r.severity as AlertItem['severity'],
      hex: String(r.hex),
      callsign: r.callsign ? String(r.callsign) : null,
      title: String(r.title),
      message: String(r.message),
      distanceKm: r.distance_km !== null ? Number(r.distance_km) : null,
      altFt: r.alt_ft !== null ? Number(r.alt_ft) : null,
      webhookSent: Boolean(r.webhook_sent),
    }));
  }

  // --- AeroAPI Usage ---
  private currentMonth(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  getAeroApiUsage(): AeroApiUsage {
    const month = this.currentMonth();
    const row = this.db
      .prepare('SELECT calls, estimated_cost_usd FROM api_usage WHERE month = ?')
      .get(month) as { calls: number; estimated_cost_usd: number } | undefined;
    const settings = this.getSettings();
    return {
      month,
      calls: row?.calls ?? 0,
      estimatedCostUsd: Math.round((row?.estimated_cost_usd ?? 0) * 1000) / 1000,
      budgetUsd: settings.aeroApiMonthlyBudgetUsd,
      hasApiKey: settings.aeroApiKeyConfigured,
    };
  }

  incrementAeroApiUsage(costUsd = 0.005): AeroApiUsage {
    const month = this.currentMonth();
    this.db
      .prepare(
        `INSERT INTO api_usage (month, calls, estimated_cost_usd) VALUES (?, 1, ?)
         ON CONFLICT(month) DO UPDATE SET
           calls = calls + 1,
           estimated_cost_usd = estimated_cost_usd + excluded.estimated_cost_usd`
      )
      .run(month, costUsd);
    return this.getAeroApiUsage();
  }

  // --- Collection & Statistics ---
  getCollectionStats(): CollectionStats {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    const todayRow = this.db
      .prepare('SELECT COUNT(DISTINCT hex) as c FROM sightings WHERE last_seen >= ?')
      .get(startOfToday) as { c: number };

    const totalRow = this.db
      .prepare('SELECT COUNT(DISTINCT hex) as uniq, COUNT(*) as total, SUM(is_rare) as rare FROM sightings')
      .get() as { uniq: number; total: number; rare: number | null };

    const maxRangeRow = this.db
      .prepare(
        `SELECT hex, callsign, type_code, airline, max_distance_km, last_seen
         FROM sightings WHERE max_distance_km IS NOT NULL AND max_distance_km < 550
         ORDER BY max_distance_km DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    const closestRow = this.db
      .prepare(
        `SELECT hex, callsign, type_code, min_distance_km, max_alt_ft, last_seen
         FROM sightings WHERE min_distance_km IS NOT NULL
         ORDER BY min_distance_km ASC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    const topTypes = this.db
      .prepare(
        `SELECT type_code, MAX(type_name) as type_name, COUNT(*) as cnt
         FROM sightings WHERE type_code IS NOT NULL AND type_code != ''
         GROUP BY type_code ORDER BY cnt DESC LIMIT 12`
      )
      .all() as Array<{ type_code: string; type_name: string | null; cnt: number }>;

    const topAirlines = this.db
      .prepare(
        `SELECT airline, COUNT(*) as cnt
         FROM sightings WHERE airline IS NOT NULL AND airline != ''
         GROUP BY airline ORDER BY cnt DESC LIMIT 12`
      )
      .all() as Array<{ airline: string; cnt: number }>;

    // Last 24 hours hourly histogram (keyed by epoch hour bucket to avoid 24h wrap-around collisions)
    const currentHourBucket = Math.floor(Date.now() / 3600000);
    const startBucket = currentHourBucket - 23;
    const recentRows = this.db
      .prepare('SELECT first_seen FROM sightings WHERE first_seen >= ?')
      .all(startBucket * 3600000) as Array<{ first_seen: number }>;

    const hourBuckets = new Map<number, { hour: string; count: number }>();
    for (let b = startBucket; b <= currentHourBucket; b++) {
      const d = new Date(b * 3600000);
      const label = `${String(d.getHours()).padStart(2, '0')}:00`;
      hourBuckets.set(b, { hour: label, count: 0 });
    }
    for (const r of recentRows) {
      const b = Math.floor(r.first_seen / 3600000);
      const entry = hourBuckets.get(b);
      if (entry) {
        entry.count += 1;
      }
    }

    const trackCountRow = this.db
      .prepare('SELECT COUNT(*) as c FROM sighting_tracks')
      .get() as { c: number };

    return {
      todayUniqueAircraft: todayRow.c,
      totalUniqueAircraft: totalRow.uniq,
      totalSightings: totalRow.total,
      rareSightingsCount: Number(totalRow.rare ?? 0),
      dbSizeBytes: this.getDbSizeBytes(),
      trackPointCount: Number(trackCountRow.c ?? 0),
      maxRangeRecord: maxRangeRow
        ? {
            distanceKm: Math.round(Number(maxRangeRow.max_distance_km) * 10) / 10,
            hex: String(maxRangeRow.hex),
            callsign: maxRangeRow.callsign ? String(maxRangeRow.callsign) : null,
            typeCode: maxRangeRow.type_code ? String(maxRangeRow.type_code) : null,
            airline: maxRangeRow.airline ? String(maxRangeRow.airline) : null,
            ts: Number(maxRangeRow.last_seen),
          }
        : null,
      closestRecord: closestRow
        ? {
            distanceKm: Math.round(Number(closestRow.min_distance_km) * 10) / 10,
            hex: String(closestRow.hex),
            callsign: closestRow.callsign ? String(closestRow.callsign) : null,
            typeCode: closestRow.type_code ? String(closestRow.type_code) : null,
            altFt: closestRow.max_alt_ft !== null ? Number(closestRow.max_alt_ft) : null,
            ts: Number(closestRow.last_seen),
          }
        : null,
      topTypes: topTypes.map((r) => ({
        typeCode: r.type_code,
        typeName: r.type_name,
        count: r.cnt,
      })),
      topAirlines: topAirlines.map((r) => ({
        airline: r.airline,
        count: r.cnt,
      })),
      hourlyActivity: Array.from(hourBuckets.values()),
    };
  }

  getSightingsPage(page = 1, limit = 20, onlyRare = false): SightingsPageResponse {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    const whereClause = onlyRare ? 'WHERE s.is_rare = 1' : '';

    const countRow = this.db
      .prepare(`SELECT COUNT(*) as c FROM sightings s ${whereClause}`)
      .get() as { c: number };
    const total = Number(countRow.c ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const safePage = Math.min(totalPages, Math.max(1, Math.floor(page)));
    const offset = (safePage - 1) * safeLimit;

    const rows = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM sighting_tracks t WHERE t.sighting_id = s.id) as track_points
         FROM sightings s
         ${whereClause}
         ORDER BY s.last_seen DESC
         LIMIT ? OFFSET ?`
      )
      .all(safeLimit, offset) as Array<Record<string, unknown>>;

    return {
      items: rows.map((r) => this.mapSightingRow(r)),
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
      onlyRare,
    };
  }
}
