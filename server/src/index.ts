import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { SkyWatchDB } from './db.js';
import { EnrichmentService } from './enrichment.js';
import { FeederHealthMonitor } from './feederHealth.js';
import { AlertEngine } from './alerts.js';
import { AdsbIngestor } from './ingestor.js';

// Load local .env if present (existing process.env variables take precedence)
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const FEEDER_HOST = process.env.FEEDER_HOST || '127.0.0.1';
const SBS_PORT = Number(process.env.SBS_PORT || 30003);
const FR24_FLIGHTS_URL = process.env.FR24_FLIGHTS_URL || `http://${FEEDER_HOST}:8754/flights.json`;
const NODE_EXPORTER_URL = process.env.NODE_EXPORTER_URL || `http://${FEEDER_HOST}:9100/metrics`;
const READSB_JSON_URL = process.env.READSB_JSON_URL || '';

const db = new SkyWatchDB(DATA_DIR);
const enrichment = new EnrichmentService(db);
const health = new FeederHealthMonitor(FEEDER_HOST, NODE_EXPORTER_URL);
const alertEngine = new AlertEngine(db);
const ingestor = new AdsbIngestor(
  {
    feederHost: FEEDER_HOST,
    sbsPort: SBS_PORT,
    fr24FlightsUrl: FR24_FLIGHTS_URL,
    readsbJsonUrl: READSB_JSON_URL || undefined,
  },
  db,
  enrichment,
  health,
  alertEngine
);

health.start();
ingestor.start();

const app = express();
app.use(express.json());

// --- Health Check (k8s liveness/readiness compatible) ---
app.get('/api/healthz', (_req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.floor(process.uptime()),
  });
});

// --- Live State ---
app.get('/api/state', (_req, res) => {
  res.json(ingestor.getLiveState());
});

// --- 24h Reception Coverage Outline ---
app.get('/api/coverage', (_req, res) => {
  res.json({
    home: {
      lat: db.getSettings().homeLat,
      lon: db.getSettings().homeLon,
    },
    bins: ingestor.getCoverage(),
  });
});

// --- Collection & Statistics ---
app.get('/api/stats/collection', (_req, res) => {
  res.json(db.getCollectionStats());
});

// --- Paginated Sightings Log (DB-side LIMIT/OFFSET) ---
app.get('/api/sightings', (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);
  const onlyRare = req.query.onlyRare === 'true' || req.query.onlyRare === '1';
  res.json(
    db.getSightingsPage(
      Number.isFinite(page) ? page : 1,
      Number.isFinite(limit) ? limit : 20,
      onlyRare
    )
  );
});

// --- Persisted Track Replay for a Sighting ---
app.get('/api/sightings/:id/track', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'invalid sighting id' });
    return;
  }
  const sighting = db.getSightingById(id);
  if (!sighting) {
    res.status(404).json({ error: 'sighting not found' });
    return;
  }
  const settings = db.getSettings();
  const points = db.getSightingTrack(id);
  res.json({
    sighting,
    home: { lat: settings.homeLat, lon: settings.homeLon, altM: settings.homeAltM },
    points,
  });
});

// --- Alerts ---
app.get('/api/alerts', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
  res.json({ alerts: db.getRecentAlerts(limit) });
});

app.post('/api/alerts/test-webhook', async (_req, res) => {
  const url = db.getRawWebhookUrl();
  if (!url) {
    res.status(400).json({ ok: false, error: '環境変数 ALERT_WEBHOOK_URL が設定されていません' });
    return;
  }
  const ok = await alertEngine.sendWebhook(url, {
    title: '✈️ SkyWatch Home テスト通知',
    message: '自宅 ADS-B フィーダーからの Webhook 通知テストに成功しました。',
    severity: 'info',
  });
  res.json({ ok, error: ok ? undefined : 'Webhook 送信に失敗しました（HTTPS URL を確認してください）' });
});

// --- On-Demand Aircraft Photo by Hex / Registration (Planespotters) ---
app.get('/api/aircraft/:hex/photo', async (req, res) => {
  const hex = String(req.params.hex || '').trim().toLowerCase();
  const reg = typeof req.query.reg === 'string' ? req.query.reg.trim().toUpperCase() : null;
  if (!hex) {
    res.status(400).json({ photo: null });
    return;
  }
  const photo = await enrichment.fetchPhotoByHexOrReg(hex, reg);
  if (photo) {
    ingestor.applyEnrichmentUpdate(hex, '', null, { photo });
  }
  res.json({ photo });
});

// --- On-Demand FlightAware AeroAPI Lookup ---
app.post('/api/flights/:callsign/aeroapi', async (req, res) => {
  const callsign = String(req.params.callsign || '').trim().toUpperCase();
  const hex = typeof req.body?.hex === 'string' ? req.body.hex : undefined;
  const forceRefresh = Boolean(req.body?.forceRefresh);

  const result = await enrichment.fetchAeroApiFlight(callsign, hex, forceRefresh);
  if (result.route || result.metaPatch) {
    ingestor.applyEnrichmentUpdate(hex, callsign, result.route, result.metaPatch);
  }
  res.json({
    ...result,
    usage: db.getAeroApiUsage(),
  });
});

// --- Settings ---
app.get('/api/settings', (_req, res) => {
  res.json({
    settings: db.getSettings(),
    aeroApiUsage: db.getAeroApiUsage(),
  });
});

app.put('/api/settings', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const updated = db.updateSettings(body);
  res.json({
    settings: updated,
    aeroApiUsage: db.getAeroApiUsage(),
  });
});

// --- Unknown API Routes ---
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not found' });
});

// --- Serve Static Client Build in Production ---
const clientDistDir = path.resolve(__dirname, '../../client');
if (fs.existsSync(path.join(clientDistDir, 'index.html'))) {
  app.use(express.static(clientDistDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// --- HTTP + WebSocket Server ---
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'state', payload: ingestor.getLiveState() }));
  }
});

const broadcastTimer = setInterval(() => {
  if (wss.clients.size === 0) return;
  const message = JSON.stringify({ type: 'state', payload: ingestor.getLiveState() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}, 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SkyWatch Home server listening on http://0.0.0.0:${PORT}`);
  console.log(`Feeder: SBS ${FEEDER_HOST}:${SBS_PORT} | NodeExporter: ${NODE_EXPORTER_URL}`);
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(broadcastTimer);
  ingestor.stop();
  health.stop();
  for (const client of wss.clients) {
    client.terminate();
  }
  wss.close();
  const forceExit = setTimeout(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  }, 3000);
  forceExit.unref();
  server.close(() => {
    clearTimeout(forceExit);
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
