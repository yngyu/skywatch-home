# SkyWatch Home

A responsive local-network ADS-B radar, airport FIDS flight board, and aircraft sighting log web application designed to connect to your home ADS-B feeder (`readsb` / `dump1090` SBS-1 stream, optional `fr24feed`, and optional Prometheus `node_exporter`).

## Features

- **Live ADS-B Radar (MapLibre GL)**
  - Switchable basemaps: **OpenFreeMap Dark** and **GSI (Geospatial Information Authority of Japan)**
  - Altitude-colored aircraft & helicopter icons, live trails, concentric range rings (10 / 50 / 100 / 200 km), and a **rolling 24-hour measured reception coverage outline**
- **Overhead FIDS Flight Board**
  - Airport departure-board style list with callsign, route (`HND → LHR`), aircraft type, airline, altitude/vertical rate, distance & bearing from home, plus search and sorting
- **Look-Up Guide**
  - Highlights the closest airborne aircraft with 16-point compass bearing, **Earth-curvature-corrected elevation angle**, and approaching/passing/receding state
- **Aircraft Detail & Live Telemetry**
  - Registration-first aircraft photos via Planespotters.net, real-time altitude & ground speed SVG chart, and quick links to Flightradar24, FR24 3D, FlightAware, FlyTeam, and JetPhotos
- **Sighting Collection, Statistics & Track Replay**
  - Persists sightings, caches, alerts, and 3-second flight track points in SQLite using Node.js built-in `node:sqlite` (WAL mode)
  - Daily/total unique aircraft counts, rare aircraft count, longest reception range & closest approach records, 24-hour hourly traffic bar chart, top aircraft types & airlines, DB-paginated sightings log, and an interactive **persisted track replay modal**
- **Alerts & Webhook Notifications**
  - Detects emergency squawks (`7700` / `7600` / `7500`), configurable rare aircraft types and callsign prefixes, close overhead proximity, and new max reception range records
  - Optional Discord or Slack HTTPS webhook notifications with a test-send button
- **External Enrichment & Optional FlightAware AeroAPI**
  - Automatic background enrichment via free APIs (`adsbdb.com` and `planespotters.net`) with SQLite caching and serialized rate limiting
  - Optional on-demand **FlightAware AeroAPI** lookup with SQLite cache and a configurable monthly USD budget cap (auto-stops at budget limit)
- **ADS-B Feeder Health Monitor**
  - Tracks SBS-1 message rate history, feeder connectivity, and optional `node_exporter` metrics (CPU temperature, memory usage, 1-minute load average, uptime)

## Tech Stack

- **Runtime**: Node.js 26 LTS (`node:sqlite`, `process.loadEnvFile`)
- **Package Manager**: pnpm 12
- **Backend**: TypeScript, Express 5, `ws`
- **Frontend**: React 19, Vite 6, Tailwind CSS v4, MapLibre GL, Lucide Icons

## Getting Started

### Prerequisites

- Node.js `>= 26.0.0` (see `.nvmrc`)
- `pnpm` (`12.x`)
- A local ADS-B feeder exposing an SBS-1 / BaseStation TCP stream (default port `30003`)

### Local Setup

```bash
git clone <your-repo-url>
cd skywatch-home
nvm use
pnpm install

# Copy example environment file and edit your feeder host & home coordinates
cp .env.example .env
```

Run in development mode (Vite HMR on `http://localhost:5173`, API on `http://localhost:8080`):

```bash
pnpm run dev
```

Or build and run as a single production server on `http://localhost:8080`:

```bash
pnpm run build
pnpm start
```

## Configuration

Copy `.env.example` to `.env` or set environment variables directly. Existing OS environment variables always take precedence over `.env`.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | HTTP / WebSocket server port |
| `DATA_DIR` | `./data` | Directory for `skywatch.db` SQLite database |
| `HOME_LAT` | `35.6580` | Home antenna latitude (env-only; default is a sample coordinate) |
| `HOME_LON` | `139.7516` | Home antenna longitude (env-only; default is a sample coordinate) |
| `HOME_ALT_M` | `0` | Home antenna elevation in meters (env-only) |
| `FEEDER_HOST` | `127.0.0.1` | Hostname or IP of your ADS-B feeder |
| `SBS_PORT` | `30003` | SBS-1 / BaseStation TCP port (`readsb` / `dump1090`) |
| `FR24_FLIGHTS_URL` | `http://${FEEDER_HOST}:8754/flights.json` | Optional `fr24feed` local JSON endpoint |
| `NODE_EXPORTER_URL` | `http://${FEEDER_HOST}:9100/metrics` | Optional Prometheus `node_exporter` metrics endpoint |
| `READSB_JSON_URL` | *(empty)* | Optional `readsb` / `tar1090` `aircraft.json` URL |
| `FLIGHTAWARE_API_KEY` | *(empty)* | Optional FlightAware AeroAPI key (env-only) |
| `AEROAPI_MONTHLY_BUDGET_USD` | `9.0` | Initial monthly USD cap for on-demand AeroAPI lookups |
| `ALERT_WEBHOOK_URL` | *(empty)* | Optional Discord or Slack HTTPS webhook URL (env-only) |

> **Security Note**: Sensitive and station-specific settings (`HOME_LAT`, `HOME_LON`, `HOME_ALT_M`, `FLIGHTAWARE_API_KEY`, and `ALERT_WEBHOOK_URL`) are strictly read from environment variables and are never exposed as editable secrets in the web UI. Alert thresholds, rare aircraft rules, webhook enable/disable toggle, and the AeroAPI monthly budget cap can be adjusted in the web UI and persisted in SQLite.

## Docker

Build and run the container with a persistent `/data` volume:

```bash
docker build -t skywatch-home .

docker run -d \
  --name skywatch-home \
  -p 8080:8080 \
  --env-file .env \
  -v skywatch-data:/data \
  skywatch-home
```

A health endpoint is available at `GET /api/healthz`.

## Scripts

- `pnpm run dev` — Run backend (`tsx watch`) and frontend (`vite`) concurrently
- `pnpm run build` — Build frontend bundle and compile backend TypeScript
- `pnpm start` — Start production server from `dist/`
- `pnpm run typecheck` — Type-check both server and client TypeScript projects

## License

MIT — see [LICENSE](LICENSE).
