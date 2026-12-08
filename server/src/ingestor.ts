import net from 'node:net';
import type { SkyWatchDB } from './db.js';
import type { EnrichmentService } from './enrichment.js';
import type { FeederHealthMonitor } from './feederHealth.js';
import { type AlertEngine, EMERGENCY_SQUAWKS } from './alerts.js';
import {
  bearingDeg,
  bearingToSector,
  compassLabel,
  computeApproachState,
  elevationAngleDeg,
  haversineKm,
} from './geo.js';
import type {
  Aircraft,
  AircraftMeta,
  CoverageBin,
  LiveStatePayload,
  RouteInfo,
} from '../../shared/types.js';

interface InternalAircraft {
  hex: string;
  sightingId: number | null;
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
  meta: AircraftMeta | null;
  route: RouteInfo | null;
  trail: Aircraft['trail'];
  telemetry: Aircraft['telemetry'];
  lastDbPersistAt: number;
  lastTrackDbWriteAt: number;
}

export interface IngestorConfig {
  feederHost: string;
  sbsPort: number;
  fr24FlightsUrl: string;
  readsbJsonUrl?: string;
}

export class AdsbIngestor {
  private liveMap = new Map<string, InternalAircraft>();
  private socket: net.Socket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectDelayMs = 2000;
  private lineBuffer = '';
  private fr24Timer: NodeJS.Timeout | null = null;
  private readsbTimer: NodeJS.Timeout | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private config: IngestorConfig,
    private db: SkyWatchDB,
    private enrichment: EnrichmentService,
    private health: FeederHealthMonitor,
    private alertEngine: AlertEngine
  ) {}

  start(): void {
    this.connectSbs();

    if (this.config.fr24FlightsUrl) {
      void this.pollFr24Flights();
      this.fr24Timer = setInterval(() => {
        void this.pollFr24Flights();
      }, 10_000);
    }

    if (this.config.readsbJsonUrl) {
      void this.pollReadsbJson();
      this.readsbTimer = setInterval(() => {
        void this.pollReadsbJson();
      }, 2_000);
    }

    this.cleanupTimer = setInterval(() => {
      this.pruneStaleAircraft();
      this.db.pruneOldCoverage(24);
      this.alertEngine.pruneCooldowns();
      this.enrichment.pruneFailedCaches();
    }, 5_000);
  }

  stop(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.fr24Timer) clearInterval(this.fr24Timer);
    if (this.readsbTimer) clearInterval(this.readsbTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
  }

  private connectSbs(): void {
    if (!this.config.feederHost || !this.config.sbsPort) return;
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }

    const sock = net.createConnection({
      host: this.config.feederHost,
      port: this.config.sbsPort,
    });
    this.socket = sock;

    sock.setKeepAlive(true, 15_000);

    sock.on('connect', () => {
      this.reconnectDelayMs = 2000;
      this.health.setSbsConnected(true);
      console.log(`[SBS] Connected to ${this.config.feederHost}:${this.config.sbsPort}`);
    });

    sock.on('data', (chunk) => {
      this.lineBuffer += chunk.toString('utf8');
      if (this.lineBuffer.length > 65_536) {
        this.lineBuffer = '';
        return;
      }
      const lines = this.lineBuffer.split('\n');
      this.lineBuffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line) this.parseSbsLine(line);
      }
    });

    sock.on('error', (err) => {
      console.warn(`[SBS] Socket error: ${err.message}`);
    });

    sock.on('close', () => {
      this.health.setSbsConnected(false);
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      const delay = this.reconnectDelayMs;
      this.reconnectDelayMs = Math.min(30_000, this.reconnectDelayMs * 1.5);
      this.reconnectTimer = setTimeout(() => this.connectSbs(), delay);
    });
  }

  private parseSbsLine(line: string): void {
    // Format: MSG,type,session,aircraft,hex,flight,dateGen,timeGen,dateLog,timeLog,callsign,alt,gs,track,lat,lon,vrate,squawk,alert,emergency,spi,isOnGround
    const p = line.split(',');
    if (p[0] !== 'MSG' || p.length < 22) return;
    const hex = p[4]?.trim().toLowerCase();
    if (!hex || hex.length < 4) return;

    this.health.recordMessage(1);
    const now = Date.now();
    const ac = this.getOrCreateInternal(hex, now);
    ac.messages += 1;
    ac.lastSeen = now;

    const callsign = p[10]?.trim().toUpperCase();
    if (callsign) ac.callsign = callsign;

    const alt = p[11]?.trim();
    if (alt !== '') {
      const n = Number(alt);
      if (Number.isFinite(n)) ac.altFt = Math.round(n);
    }

    const gs = p[12]?.trim();
    if (gs !== '') {
      const n = Number(gs);
      if (Number.isFinite(n)) ac.gsKt = Math.round(n);
    }

    const trk = p[13]?.trim();
    if (trk !== '') {
      const n = Number(trk);
      if (Number.isFinite(n)) ac.trackDeg = Math.round(n * 10) / 10;
    }

    const latStr = p[14]?.trim();
    const lonStr = p[15]?.trim();
    if (latStr !== '' && lonStr !== '') {
      const lat = Number(latStr);
      const lon = Number(lonStr);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        if (!(lat === 0 && lon === 0)) {
          ac.lat = lat;
          ac.lon = lon;
          ac.lastPosSeen = now;
          this.appendTrailAndTelemetry(ac, now);
        }
      }
    }

    const vrate = p[16]?.trim();
    if (vrate !== '') {
      const n = Number(vrate);
      if (Number.isFinite(n)) ac.vRateFpm = Math.round(n);
    }

    const sqk = p[17]?.trim();
    if (sqk && sqk !== '0000') {
      ac.squawk = sqk.padStart(4, '0');
    }

    if (p[19]?.trim() === '-1' || p[19]?.trim() === '1') {
      ac.emergency = true;
    } else if (p[19]?.trim() === '0') {
      ac.emergency = false;
    }
    if (p[21]?.trim() === '-1' || p[21]?.trim() === '1') {
      ac.onGround = true;
    } else if (p[21]?.trim() === '0') {
      ac.onGround = false;
    }

    this.triggerEnrichmentAndPersist(ac, now);
  }

  private async pollFr24Flights(): Promise<void> {
    try {
      const res = await fetch(this.config.fr24FlightsUrl, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        this.health.setFr24Reachable(false);
        return;
      }
      this.health.setFr24Reachable(true);
      const data = (await res.json()) as Record<string, unknown[]>;
      const now = Date.now();

      for (const [key, arr] of Object.entries(data)) {
        if (!Array.isArray(arr) || arr.length < 17) continue;
        const hex = String(arr[0] || key).trim().toLowerCase();
        if (!hex) continue;
        const seenSec = Number(arr[10] || 0);
        // Skip stale entries (>120s old)
        if (seenSec > 0 && now / 1000 - seenSec > 120) {
          continue;
        }

        const ac = this.getOrCreateInternal(hex, now);
        ac.lastSeen = now;

        const lat = Number(arr[1]);
        const lon = Number(arr[2]);
        const track = Number(arr[3]);
        const alt = Number(arr[4]);
        const gs = Number(arr[5]);
        const squawk = String(arr[6] || '').trim();
        const callsign = String(arr[16] || '').trim().toUpperCase();

        if (callsign && !ac.callsign) ac.callsign = callsign;
        if (Number.isFinite(track) && track >= 0 && track <= 360 && ac.trackDeg === null) {
          ac.trackDeg = Math.round(track * 10) / 10;
        }
        if (Number.isFinite(alt) && alt >= 0 && ac.altFt === null) ac.altFt = Math.round(alt);
        if (Number.isFinite(gs) && gs >= 0 && ac.gsKt === null) ac.gsKt = Math.round(gs);
        if (squawk && squawk !== '0000' && !ac.squawk) ac.squawk = squawk;
        if (Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)) {
          if (ac.lat === null || ac.lon === null || (ac.lastPosSeen && now - ac.lastPosSeen > 12_000)) {
            ac.lat = lat;
            ac.lon = lon;
            ac.lastPosSeen = now;
            this.appendTrailAndTelemetry(ac, now);
          }
        }

        this.triggerEnrichmentAndPersist(ac, now);
      }
    } catch {
      this.health.setFr24Reachable(false);
    }
  }

  private async pollReadsbJson(): Promise<void> {
    if (!this.config.readsbJsonUrl) return;
    try {
      const res = await fetch(this.config.readsbJsonUrl, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return;
      const data = (await res.json()) as {
        aircraft?: Array<{
          hex?: string;
          flight?: string;
          lat?: number;
          lon?: number;
          alt_baro?: number | string;
          alt_geom?: number;
          gs?: number;
          track?: number;
          baro_rate?: number;
          geom_rate?: number;
          squawk?: string;
          rssi?: number;
          messages?: number;
          seen?: number;
        }>;
      };
      const now = Date.now();
      for (const item of data.aircraft ?? []) {
        const hex = item.hex?.trim().toLowerCase();
        if (!hex) continue;
        if (typeof item.seen === 'number' && item.seen > 60) continue;

        const ac = this.getOrCreateInternal(hex, now);
        ac.lastSeen = now - (item.seen ?? 0) * 1000;
        if (item.flight?.trim()) ac.callsign = item.flight.trim().toUpperCase();
        if (typeof item.alt_baro === 'number') {
          ac.altFt = Math.round(item.alt_baro);
          ac.onGround = false;
        } else if (item.alt_baro === 'ground') {
          ac.altFt = 0;
          ac.onGround = true;
        } else if (typeof item.alt_geom === 'number') {
          ac.altFt = Math.round(item.alt_geom);
        }
        if (typeof item.gs === 'number') ac.gsKt = Math.round(item.gs);
        if (typeof item.track === 'number') ac.trackDeg = Math.round(item.track * 10) / 10;
        if (typeof item.baro_rate === 'number') ac.vRateFpm = Math.round(item.baro_rate);
        else if (typeof item.geom_rate === 'number') ac.vRateFpm = Math.round(item.geom_rate);
        if (item.squawk) ac.squawk = item.squawk;
        if (typeof item.rssi === 'number') ac.rssi = Math.round(item.rssi * 10) / 10;
        if (typeof item.messages === 'number') ac.messages = Math.max(ac.messages, item.messages);
        if (typeof item.lat === 'number' && typeof item.lon === 'number') {
          ac.lat = item.lat;
          ac.lon = item.lon;
          ac.lastPosSeen = now;
          this.appendTrailAndTelemetry(ac, now);
        }
        this.triggerEnrichmentAndPersist(ac, now);
      }
    } catch {
      // ignore optional source error
    }
  }

  private getOrCreateInternal(hex: string, now: number): InternalAircraft {
    let ac = this.liveMap.get(hex);
    if (!ac) {
      // Restore recent persisted track points if this aircraft was seen within the last 20 minutes
      const restored = this.db.getRecentTrackForHex(hex, 20 * 60 * 1000, 120);
      ac = {
        hex,
        sightingId: restored?.sightingId ?? null,
        callsign: null,
        lat: null,
        lon: null,
        altFt: null,
        gsKt: null,
        trackDeg: null,
        vRateFpm: null,
        squawk: null,
        onGround: false,
        emergency: false,
        rssi: null,
        messages: 0,
        firstSeen: now,
        lastSeen: now,
        lastPosSeen: null,
        meta: this.enrichment.getCachedMeta(hex),
        route: null,
        trail: restored
          ? restored.points.map((p) => ({ lat: p.lat, lon: p.lon, altFt: p.altFt, ts: p.ts }))
          : [],
        telemetry: restored
          ? restored.points.slice(-80).map((p) => ({
              ts: p.ts,
              altFt: p.altFt,
              gsKt: p.gsKt,
              vRateFpm: null,
              rssi: null,
            }))
          : [],
        lastDbPersistAt: 0,
        lastTrackDbWriteAt: restored?.points.length
          ? restored.points[restored.points.length - 1].ts
          : 0,
      };
      this.liveMap.set(hex, ac);
    }
    return ac;
  }

  private appendTrailAndTelemetry(ac: InternalAircraft, now: number): void {
    if (ac.lat === null || ac.lon === null) return;
    const last = ac.trail[ac.trail.length - 1];
    if (!last || now - last.ts >= 2500 || haversineKm(last.lat, last.lon, ac.lat, ac.lon) > 0.15) {
      ac.trail.push({ lat: ac.lat, lon: ac.lon, altFt: ac.altFt, ts: now });
      if (ac.trail.length > 160) ac.trail.shift();

      ac.telemetry.push({
        ts: now,
        altFt: ac.altFt,
        gsKt: ac.gsKt,
        vRateFpm: ac.vRateFpm,
        rssi: ac.rssi,
      });
      if (ac.telemetry.length > 80) ac.telemetry.shift();

      // Persist track point to SQLite (at most once every 3s per aircraft)
      if (ac.sightingId !== null && now - ac.lastTrackDbWriteAt >= 3000) {
        ac.lastTrackDbWriteAt = now;
        this.db.insertTrackPoint(ac.sightingId, now, ac.lat, ac.lon, ac.altFt, ac.gsKt);
      }
    }
  }

  private triggerEnrichmentAndPersist(ac: InternalAircraft, now: number): void {
    if (ac.callsign && !ac.route) {
      ac.route = this.enrichment.getCachedRoute(ac.callsign);
    }

    this.enrichment.scheduleFreeEnrichment(ac.hex, ac.callsign, (meta, route) => {
      if (meta) ac.meta = meta;
      if (route) ac.route = route;
      ac.lastDbPersistAt = 0;
    });

    // Persist sighting & coverage at most every 5 seconds per aircraft (or immediately if sightingId is unset)
    if (ac.sightingId === null || now - ac.lastDbPersistAt >= 5000) {
      ac.lastDbPersistAt = now;
      const settings = this.db.getSettings();
      const view = this.toPublicAircraft(ac, settings);

      if (ac.lat !== null && ac.lon !== null && view.distanceKm !== null && view.bearingDeg !== null) {
        const sector = bearingToSector(view.bearingDeg);
        this.db.recordCoverageSample(sector, view.distanceKm, ac.lat, ac.lon, now);
      }

      const recordInfo = this.db.upsertSighting({
        hex: ac.hex,
        callsign: ac.callsign,
        registration: ac.meta?.registration ?? null,
        typeCode: ac.meta?.typeCode ?? null,
        typeName: ac.meta?.typeName ?? null,
        airline: ac.route?.airlineName ?? ac.meta?.operator ?? null,
        originIata: ac.route?.originIata ?? null,
        destIata: ac.route?.destIata ?? null,
        distanceKm: view.distanceKm,
        altFt: ac.altFt,
        now,
        isRare: view.isRare,
        rareReason: view.rareReason,
      });

      const wasNew = ac.sightingId === null;
      ac.sightingId = recordInfo.sightingId;
      if (wasNew && ac.lat !== null && ac.lon !== null && now - ac.lastTrackDbWriteAt >= 3000) {
        ac.lastTrackDbWriteAt = now;
        this.db.insertTrackPoint(ac.sightingId, now, ac.lat, ac.lon, ac.altFt, ac.gsKt);
      }

      this.alertEngine.checkAircraft(view, settings, recordInfo);
    }
  }

  private pruneStaleAircraft(): void {
    const cutoff = Date.now() - 75_000;
    for (const [hex, ac] of this.liveMap.entries()) {
      if (ac.lastSeen < cutoff) {
        this.liveMap.delete(hex);
      }
    }
  }

  private toPublicAircraft(ac: InternalAircraft, settings: ReturnType<SkyWatchDB['getSettings']>): Aircraft {
    let distanceKm: number | null = null;
    let brg: number | null = null;
    let brgEn: string | null = null;
    let brgJa: string | null = null;
    let elev: number | null = null;
    let approachState: Aircraft['approachState'] = 'unknown';

    if (ac.lat !== null && ac.lon !== null) {
      const d = haversineKm(settings.homeLat, settings.homeLon, ac.lat, ac.lon);
      distanceKm = Math.round(d * 10) / 10;
      const b = bearingDeg(settings.homeLat, settings.homeLon, ac.lat, ac.lon);
      brg = Math.round(b);
      const cmp = compassLabel(b);
      brgEn = cmp.en;
      brgJa = cmp.ja;
      elev = elevationAngleDeg(d, ac.altFt, settings.homeAltM);
      approachState = computeApproachState(b, ac.trackDeg, ac.gsKt);
    }

    const rare = this.alertEngine.evaluateRareStatus(ac.callsign, ac.meta?.typeCode ?? null, settings);
    const emergencyLabel = ac.squawk ? EMERGENCY_SQUAWKS[ac.squawk] ?? null : null;

    return {
      hex: ac.hex,
      callsign: ac.callsign,
      lat: ac.lat,
      lon: ac.lon,
      altFt: ac.altFt,
      gsKt: ac.gsKt,
      trackDeg: ac.trackDeg,
      vRateFpm: ac.vRateFpm,
      squawk: ac.squawk,
      onGround: ac.onGround,
      emergency: ac.emergency || Boolean(emergencyLabel),
      rssi: ac.rssi,
      messages: ac.messages,
      firstSeen: ac.firstSeen,
      lastSeen: ac.lastSeen,
      lastPosSeen: ac.lastPosSeen,
      distanceKm,
      bearingDeg: brg,
      bearingLabel: brgEn,
      bearingLabelJa: brgJa,
      elevationDeg: elev,
      approachState,
      meta: ac.meta,
      route: ac.route,
      isRare: rare.isRare,
      rareReason: rare.reason,
      isEmergencySquawk: Boolean(emergencyLabel),
      emergencyLabel,
      trail: ac.trail,
      telemetry: ac.telemetry,
    };
  }

  applyEnrichmentUpdate(hex: string | undefined, callsign: string, route: RouteInfo | null, metaPatch?: Partial<AircraftMeta>): void {
    const cs = callsign.trim().toUpperCase();
    for (const ac of this.liveMap.values()) {
      if ((hex && ac.hex === hex.toLowerCase()) || (ac.callsign && ac.callsign === cs)) {
        if (route) ac.route = route;
        if (metaPatch) {
          ac.meta = {
            hex: ac.hex,
            registration: metaPatch.registration ?? ac.meta?.registration ?? null,
            typeCode: metaPatch.typeCode ?? ac.meta?.typeCode ?? null,
            typeName: metaPatch.typeName ?? ac.meta?.typeName ?? null,
            manufacturer: metaPatch.manufacturer ?? ac.meta?.manufacturer ?? null,
            operator: metaPatch.operator ?? ac.meta?.operator ?? null,
            operatorIcao: metaPatch.operatorIcao ?? ac.meta?.operatorIcao ?? null,
            country: metaPatch.country ?? ac.meta?.country ?? null,
            photo: metaPatch.photo ?? ac.meta?.photo ?? null,
            source: metaPatch.source ?? ac.meta?.source ?? 'aeroapi',
            fetchedAt: Date.now(),
          };
        }
      }
    }
  }

  getCoverage(): CoverageBin[] {
    return this.db.getCoverage24h();
  }

  getLiveState(): LiveStatePayload {
    const settings = this.db.getSettings();
    const now = Date.now();

    const aircraft = Array.from(this.liveMap.values()).map((ac) => this.toPublicAircraft(ac, settings));

    // Sort by distance (positioned aircraft first, then nearest)
    aircraft.sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (a.distanceKm !== null) return -1;
      if (b.distanceKm !== null) return 1;
      return b.lastSeen - a.lastSeen;
    });

    const withPos = aircraft.filter((a) => a.lat !== null && a.lon !== null);
    const closestAirborne = withPos.find((a) => !a.onGround) ?? withPos[0] ?? null;

    const feeder = this.health.getSnapshot(aircraft.length, withPos.length);

    return {
      now,
      home: {
        lat: settings.homeLat,
        lon: settings.homeLon,
        altM: settings.homeAltM,
      },
      aircraft,
      closestAircraftHex: closestAirborne?.hex ?? null,
      feeder,
      aeroApiUsage: this.db.getAeroApiUsage(),
      recentAlerts: this.db.getRecentAlerts(20),
    };
  }
}
