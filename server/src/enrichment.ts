import type { SkyWatchDB } from './db.js';
import type { AircraftMeta, AircraftPhoto, RouteInfo } from '../../shared/types.js';

const AIRLINE_ICAO_MAP: Record<string, { name: string; iata: string }> = {
  ANA: { name: 'All Nippon Airways', iata: 'NH' },
  JAL: { name: 'Japan Airlines', iata: 'JL' },
  SKY: { name: 'Skymark Airlines', iata: 'BC' },
  ADO: { name: 'AIRDO', iata: 'HD' },
  SNJ: { name: 'Solaseed Air', iata: '6J' },
  SFJ: { name: 'StarFlyer', iata: '7G' },
  APJ: { name: 'Peach Aviation', iata: 'MM' },
  JJP: { name: 'Jetstar Japan', iata: 'GK' },
  TZP: { name: 'ZIPAIR Tokyo', iata: 'ZG' },
  SJO: { name: 'Spring Japan', iata: 'IJ' },
  FDA: { name: 'Fuji Dream Airlines', iata: 'JH' },
  IBX: { name: 'IBEX Airlines', iata: 'FW' },
  AKX: { name: 'ANA Wings', iata: 'EH' },
  JLJ: { name: 'J-AIR', iata: 'XM' },
  JTA: { name: 'Japan Transocean Air', iata: 'NU' },
  NCA: { name: 'Nippon Cargo Airlines', iata: 'KZ' },
  AJX: { name: 'Air Japan', iata: 'NQ' },
  UAL: { name: 'United Airlines', iata: 'UA' },
  DAL: { name: 'Delta Air Lines', iata: 'DL' },
  AAL: { name: 'American Airlines', iata: 'AA' },
  ACA: { name: 'Air Canada', iata: 'AC' },
  KAL: { name: 'Korean Air', iata: 'KE' },
  AAR: { name: 'Asiana Airlines', iata: 'OZ' },
  CPA: { name: 'Cathay Pacific', iata: 'CX' },
  CAL: { name: 'China Airlines', iata: 'CI' },
  EVA: { name: 'EVA Air', iata: 'BR' },
  SJX: { name: 'STARLUX Airlines', iata: 'JX' },
  SIA: { name: 'Singapore Airlines', iata: 'SQ' },
  THA: { name: 'Thai Airways', iata: 'TG' },
  MAS: { name: 'Malaysia Airlines', iata: 'MH' },
  QFA: { name: 'Qantas', iata: 'QF' },
  ANZ: { name: 'Air New Zealand', iata: 'NZ' },
  BAW: { name: 'British Airways', iata: 'BA' },
  AFR: { name: 'Air France', iata: 'AF' },
  DLH: { name: 'Lufthansa', iata: 'LH' },
  KLM: { name: 'KLM Royal Dutch Airlines', iata: 'KL' },
  FIN: { name: 'Finnair', iata: 'AY' },
  UAE: { name: 'Emirates', iata: 'EK' },
  QTR: { name: 'Qatar Airways', iata: 'QR' },
  ETD: { name: 'Etihad Airways', iata: 'EY' },
  THY: { name: 'Turkish Airlines', iata: 'TK' },
  FDX: { name: 'FedEx Express', iata: 'FX' },
  UPS: { name: 'UPS Airlines', iata: '5X' },
  GTI: { name: 'Atlas Air', iata: '5Y' },
  CLX: { name: 'Cargolux', iata: 'CV' },
  CCA: { name: 'Air China', iata: 'CA' },
  CES: { name: 'China Eastern Airlines', iata: 'MU' },
  CSN: { name: 'China Southern Airlines', iata: 'CZ' },
  PAL: { name: 'Philippine Airlines', iata: 'PR' },
  HVN: { name: 'Vietnam Airlines', iata: 'VN' },
  VJC: { name: 'VietJet Air', iata: 'VJ' },
  GIA: { name: 'Garuda Indonesia', iata: 'GA' },
};

export function inferAirlineFromCallsign(callsign: string | null): {
  name: string;
  iata: string;
  icao: string;
} | null {
  if (!callsign) return null;
  const clean = callsign.trim().toUpperCase();
  if (clean.length < 3) return null;
  const prefix = clean.slice(0, 3);
  const found = AIRLINE_ICAO_MAP[prefix];
  if (!found) return null;
  return { name: found.name, iata: found.iata, icao: prefix };
}

const FAILED_CACHE_TTL_MS = 15 * 60 * 1000;

export class EnrichmentService {
  private inflightHex = new Set<string>();
  private inflightCallsign = new Set<string>();
  private inflightPhoto = new Map<string, Promise<AircraftPhoto | null>>();
  private failedHexAt = new Map<string, number>();
  private failedCallsignAt = new Map<string, number>();
  private failedPhotoAt = new Map<string, number>();
  private lastExternalFetchAt = 0;
  private rateLimitQueue: Promise<void> = Promise.resolve();

  constructor(private db: SkyWatchDB) {}

  private rateLimitWait(): Promise<void> {
    const minIntervalMs = 350;
    const next = this.rateLimitQueue.then(async () => {
      const now = Date.now();
      const wait = this.lastExternalFetchAt + minIntervalMs - now;
      if (wait > 0) {
        await new Promise((r) => setTimeout(r, wait));
      }
      this.lastExternalFetchAt = Date.now();
    });
    this.rateLimitQueue = next.catch(() => {});
    return next;
  }

  pruneFailedCaches(now = Date.now()): void {
    for (const [k, ts] of this.failedHexAt.entries()) {
      if (now - ts > FAILED_CACHE_TTL_MS) this.failedHexAt.delete(k);
    }
    for (const [k, ts] of this.failedCallsignAt.entries()) {
      if (now - ts > FAILED_CACHE_TTL_MS) this.failedCallsignAt.delete(k);
    }
    for (const [k, ts] of this.failedPhotoAt.entries()) {
      if (now - ts > FAILED_CACHE_TTL_MS) this.failedPhotoAt.delete(k);
    }
  }

  getCachedMeta(hex: string): AircraftMeta | null {
    return this.db.getCachedAircraftMeta(hex);
  }

  getCachedRoute(callsign: string): RouteInfo | null {
    return this.db.getCachedRoute(callsign);
  }

  /**
   * Non-blocking background enrichment using free APIs (adsbdb + planespotters).
   */
  scheduleFreeEnrichment(
    hex: string,
    callsign: string | null,
    onUpdate?: (meta: AircraftMeta | null, route: RouteInfo | null) => void
  ): void {
    const h = hex.toLowerCase();
    const cs = callsign?.trim().toUpperCase() || null;

    const cachedMeta = this.db.getCachedAircraftMeta(h);
    const failedMetaAt = this.failedHexAt.get(h) ?? 0;
    const needMeta = !cachedMeta && !this.inflightHex.has(h) && Date.now() - failedMetaAt > FAILED_CACHE_TTL_MS;

    const cachedRoute = cs ? this.db.getCachedRoute(cs) : null;
    const failedCsAt = cs ? (this.failedCallsignAt.get(cs) ?? 0) : 0;
    const needRoute =
      Boolean(cs) &&
      !cachedRoute &&
      !this.inflightCallsign.has(cs!) &&
      Date.now() - failedCsAt > FAILED_CACHE_TTL_MS;

    if (!needMeta && !needRoute) return;

    void (async () => {
      let updatedMeta: AircraftMeta | null = cachedMeta;
      let updatedRoute: RouteInfo | null = cachedRoute;

      if (needMeta) {
        this.inflightHex.add(h);
        try {
          updatedMeta = await this.fetchFreeAircraftMeta(h);
          if (updatedMeta) {
            this.db.saveAircraftMeta(updatedMeta);
          } else {
            this.failedHexAt.set(h, Date.now());
          }
        } catch {
          this.failedHexAt.set(h, Date.now());
        } finally {
          this.inflightHex.delete(h);
        }
      }

      if (needRoute && cs) {
        this.inflightCallsign.add(cs);
        try {
          updatedRoute = await this.fetchFreeRoute(cs);
          if (updatedRoute) {
            this.db.saveRoute(updatedRoute);
          } else {
            this.failedCallsignAt.set(cs, Date.now());
          }
        } catch {
          this.failedCallsignAt.set(cs, Date.now());
        } finally {
          this.inflightCallsign.delete(cs);
        }
      }

      if (onUpdate && (updatedMeta !== cachedMeta || updatedRoute !== cachedRoute)) {
        onUpdate(updatedMeta, updatedRoute);
      }
    })();
  }

  private async fetchFreeAircraftMeta(hex: string): Promise<AircraftMeta | null> {
    await this.rateLimitWait();
    let registration: string | null = null;
    let typeCode: string | null = null;
    let typeName: string | null = null;
    let manufacturer: string | null = null;
    let operator: string | null = null;
    let operatorIcao: string | null = null;
    let country: string | null = null;

    try {
      const res = await fetch(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(hex)}`, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'SkyWatchHome/0.1' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          response?: {
            aircraft?: {
              registration?: string;
              icao_type?: string;
              type?: string;
              manufacturer?: string;
              registered_owner?: string;
              registered_owner_operator_flag_code?: string;
              registered_owner_country_name?: string;
            };
          };
        };
        const ac = data.response?.aircraft;
        if (ac) {
          registration = ac.registration || null;
          typeCode = ac.icao_type || null;
          typeName = ac.type || null;
          manufacturer = ac.manufacturer || null;
          operator = ac.registered_owner || null;
          operatorIcao = ac.registered_owner_operator_flag_code || null;
          country = ac.registered_owner_country_name || null;
        }
      }
    } catch {
      // ignore network error
    }

    const photo = await this.fetchPlanespottersPhoto(hex, registration);

    if (!registration && !typeCode && !operator && !photo) {
      return null;
    }

    return {
      hex,
      registration,
      typeCode,
      typeName,
      manufacturer,
      operator,
      operatorIcao,
      country,
      photo,
      source: 'adsbdb',
      fetchedAt: Date.now(),
    };
  }

  async fetchPhotoByHexOrReg(hex: string, registration?: string | null): Promise<AircraftPhoto | null> {
    const h = hex.toLowerCase();
    const cached = this.db.getCachedAircraftMeta(h);
    if (cached?.photo) return cached.photo;

    const reg = registration?.trim().toUpperCase() || cached?.registration || null;
    const cacheKey = `${h}:${reg ?? ''}`;

    const failedAt = this.failedPhotoAt.get(cacheKey) ?? 0;
    if (Date.now() - failedAt <= FAILED_CACHE_TTL_MS) {
      return null;
    }

    const existingPromise = this.inflightPhoto.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async (): Promise<AircraftPhoto | null> => {
      const photo = await this.fetchPlanespottersPhoto(h, reg);
      if (photo) {
        const latestCached = this.db.getCachedAircraftMeta(h);
        const updated: AircraftMeta = {
          hex: h,
          registration: latestCached?.registration ?? reg,
          typeCode: latestCached?.typeCode ?? null,
          typeName: latestCached?.typeName ?? null,
          manufacturer: latestCached?.manufacturer ?? null,
          operator: latestCached?.operator ?? null,
          operatorIcao: latestCached?.operatorIcao ?? null,
          country: latestCached?.country ?? null,
          photo,
          source: latestCached?.source ?? 'adsbdb',
          fetchedAt: Date.now(),
        };
        this.db.saveAircraftMeta(updated);
      } else {
        this.failedPhotoAt.set(cacheKey, Date.now());
      }
      return photo;
    })().finally(() => {
      this.inflightPhoto.delete(cacheKey);
    });

    this.inflightPhoto.set(cacheKey, task);
    return task;
  }

  private async fetchPlanespottersPhoto(
    hex?: string | null,
    registration?: string | null
  ): Promise<AircraftPhoto | null> {
    const headers = {
      'User-Agent': 'SkyWatchHome/0.1 (+https://localhost/skywatch-home)',
      Accept: 'application/json',
    };

    const queryUrl = async (url: string): Promise<AircraftPhoto | null> => {
      await this.rateLimitWait();
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          photos?: Array<{
            thumbnail_large?: { src?: string };
            thumbnail?: { src?: string };
            photographer?: string;
            link?: string;
          }>;
        };
        const first = data.photos?.[0];
        if (!first) return null;
        const src = first.thumbnail_large?.src || first.thumbnail?.src;
        if (!src) return null;
        return {
          url: src,
          thumbnailUrl: first.thumbnail?.src || src,
          photographer: first.photographer || 'Planespotters.net',
          link: first.link || 'https://www.planespotters.net/',
        };
      } catch {
        return null;
      }
    };

    if (registration) {
      const cleanReg = registration.trim().toUpperCase();
      if (cleanReg) {
        const byReg = await queryUrl(`https://api.planespotters.net/pub/photos/reg/${encodeURIComponent(cleanReg)}`);
        if (byReg) return byReg;
      }
    }

    if (hex) {
      const byHex = await queryUrl(`https://api.planespotters.net/pub/photos/hex/${encodeURIComponent(hex)}`);
      if (byHex) return byHex;
    }

    return null;
  }

  private async fetchFreeRoute(callsign: string): Promise<RouteInfo | null> {
    await this.rateLimitWait();
    const airlineGuess = inferAirlineFromCallsign(callsign);

    try {
      const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'SkyWatchHome/0.1' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          response?: {
            flightroute?: {
              airline?: { name?: string; iata?: string; icao?: string };
              origin?: { iata_code?: string; icao_code?: string; name?: string; municipality?: string };
              destination?: { iata_code?: string; icao_code?: string; name?: string; municipality?: string };
            };
          };
        };
        const fr = data.response?.flightroute;
        if (fr && (fr.origin || fr.destination)) {
          return {
            callsign,
            originIata: fr.origin?.iata_code || null,
            originIcao: fr.origin?.icao_code || null,
            originName: fr.origin?.name || null,
            originCity: fr.origin?.municipality || null,
            destIata: fr.destination?.iata_code || null,
            destIcao: fr.destination?.icao_code || null,
            destName: fr.destination?.name || null,
            destCity: fr.destination?.municipality || null,
            airlineName: fr.airline?.name || airlineGuess?.name || null,
            airlineIata: fr.airline?.iata || airlineGuess?.iata || null,
            airlineIcao: fr.airline?.icao || airlineGuess?.icao || null,
            status: 'En Route',
            scheduledOut: null,
            estimatedOut: null,
            scheduledIn: null,
            estimatedIn: null,
            arrivalDelaySec: null,
            progressPercent: null,
            source: 'adsbdb',
            fetchedAt: Date.now(),
          };
        }
      }
    } catch {
      // ignore
    }

    if (airlineGuess) {
      return {
        callsign,
        originIata: null,
        originIcao: null,
        originName: null,
        originCity: null,
        destIata: null,
        destIcao: null,
        destName: null,
        destCity: null,
        airlineName: airlineGuess.name,
        airlineIata: airlineGuess.iata,
        airlineIcao: airlineGuess.icao,
        status: null,
        scheduledOut: null,
        estimatedOut: null,
        scheduledIn: null,
        estimatedIn: null,
        arrivalDelaySec: null,
        progressPercent: null,
        source: 'builtin',
        fetchedAt: Date.now(),
      };
    }

    return null;
  }

  /**
   * On-demand FlightAware AeroAPI lookup with SQLite cache and monthly budget protection.
   */
  async fetchAeroApiFlight(
    callsign: string,
    hex?: string,
    forceRefresh = false
  ): Promise<{
    route: RouteInfo | null;
    metaPatch?: Partial<AircraftMeta>;
    cached: boolean;
    error?: string;
  }> {
    const cs = callsign.trim().toUpperCase();
    if (!cs) return { route: null, cached: false, error: 'コールサインが指定されていません' };

    if (!forceRefresh) {
      const existing = this.db.getCachedRoute(cs, 3 * 3600 * 1000);
      if (existing && existing.source === 'aeroapi') {
        return { route: existing, cached: true };
      }
    }

    const { key } = this.db.getRawAeroApiKey();
    if (!key) {
      return {
        route: this.db.getCachedRoute(cs),
        cached: true,
        error: 'FlightAware AeroAPI キーが未設定です（環境変数 FLIGHTAWARE_API_KEY で設定してください）',
      };
    }

    const usage = this.db.getAeroApiUsage();
    if (usage.estimatedCostUsd >= usage.budgetUsd) {
      return {
        route: this.db.getCachedRoute(cs),
        cached: true,
        error: `今月の AeroAPI 予算上限 ($${usage.budgetUsd.toFixed(2)}) に達したため自動停止しました`,
      };
    }

    try {
      const url = `https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(cs)}?max_pages=1`;
      const fetchOnce = () =>
        fetch(url, {
          signal: AbortSignal.timeout(8000),
          headers: {
            'x-apikey': key,
            Accept: 'application/json',
          },
        });

      let res = await fetchOnce();
      // Retry once on transient 502/503 upstream errors
      if (res.status === 502 || res.status === 503) {
        await new Promise((r) => setTimeout(r, 1200));
        res = await fetchOnce();
      }

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          route: this.db.getCachedRoute(cs),
          cached: false,
          error: `AeroAPI エラー (${res.status}): ${body.slice(0, 140)}`,
        };
      }

      // Personal AeroAPI /flights/{ident} is ~$0.005 per query
      this.db.incrementAeroApiUsage(0.005);

      const data = (await res.json()) as {
        flights?: Array<{
          ident?: string;
          operator?: string;
          operator_iata?: string;
          operator_icao?: string;
          registration?: string;
          aircraft_type?: string;
          status?: string;
          progress_percent?: number;
          arrival_delay?: number;
          scheduled_out?: string;
          estimated_out?: string;
          actual_out?: string;
          scheduled_in?: string;
          estimated_in?: string;
          actual_in?: string;
          origin?: { code_iata?: string; code_icao?: string; name?: string; city?: string };
          destination?: { code_iata?: string; code_icao?: string; name?: string; city?: string };
        }>;
      };

      const flights = data.flights ?? [];
      if (flights.length === 0) {
        return {
          route: this.db.getCachedRoute(cs),
          cached: false,
          error: `AeroAPI で便名 ${cs} のデータが見つかりませんでした`,
        };
      }

      // Prefer an active / en-route flight
      const active =
        flights.find((f) => (f.progress_percent ?? 0) > 0 && (f.progress_percent ?? 0) < 100) ??
        flights.find((f) => f.status?.toLowerCase().includes('en route')) ??
        flights[0];

      const airlineGuess = inferAirlineFromCallsign(cs);
      const route: RouteInfo = {
        callsign: cs,
        originIata: active.origin?.code_iata || null,
        originIcao: active.origin?.code_icao || null,
        originName: active.origin?.name || null,
        originCity: active.origin?.city || null,
        destIata: active.destination?.code_iata || null,
        destIcao: active.destination?.code_icao || null,
        destName: active.destination?.name || null,
        destCity: active.destination?.city || null,
        airlineName: airlineGuess?.name || active.operator || null,
        airlineIata: active.operator_iata || airlineGuess?.iata || null,
        airlineIcao: active.operator_icao || airlineGuess?.icao || null,
        status: active.status || null,
        scheduledOut: active.scheduled_out || null,
        estimatedOut: active.actual_out || active.estimated_out || null,
        scheduledIn: active.scheduled_in || null,
        estimatedIn: active.actual_in || active.estimated_in || null,
        arrivalDelaySec: typeof active.arrival_delay === 'number' ? active.arrival_delay : null,
        progressPercent: typeof active.progress_percent === 'number' ? active.progress_percent : null,
        source: 'aeroapi',
        fetchedAt: Date.now(),
      };

      this.db.saveRoute(route);

      let metaPatch: Partial<AircraftMeta> | undefined;
      if (hex && (active.registration || active.aircraft_type)) {
        const existingMeta = this.db.getCachedAircraftMeta(hex);
        const reg = active.registration || existingMeta?.registration || null;
        const photo = existingMeta?.photo ?? (await this.fetchPlanespottersPhoto(hex, reg));
        const merged: AircraftMeta = {
          hex: hex.toLowerCase(),
          registration: reg,
          typeCode: active.aircraft_type || existingMeta?.typeCode || null,
          typeName: existingMeta?.typeName || active.aircraft_type || null,
          manufacturer: existingMeta?.manufacturer || null,
          operator: existingMeta?.operator || airlineGuess?.name || null,
          operatorIcao: active.operator_icao || existingMeta?.operatorIcao || null,
          country: existingMeta?.country || null,
          photo,
          source: 'aeroapi',
          fetchedAt: Date.now(),
        };
        this.db.saveAircraftMeta(merged);
        metaPatch = merged;
      }

      return { route, metaPatch, cached: false };
    } catch (err) {
      return {
        route: this.db.getCachedRoute(cs),
        cached: false,
        error: `AeroAPI 通信エラー: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
