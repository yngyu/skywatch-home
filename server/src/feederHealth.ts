import type { FeederHealth } from '../../shared/types.js';

function parsePromValue(line: string): number {
  const closeBrace = line.lastIndexOf('}');
  const rest = (closeBrace >= 0 ? line.slice(closeBrace + 1) : line.slice(line.search(/\s/))).trim();
  const valueToken = rest.split(/\s+/)[0] ?? '';
  return parseFloat(valueToken);
}

export class FeederHealthMonitor {
  private msgTimestamps: number[] = [];
  private msgRateHistory: Array<{ ts: number; rate: number }> = [];
  private sbsConnected = false;
  private sbsLastMessageAt: number | null = null;
  private fr24Reachable = false;
  private nodeExporterReachable = false;
  private cpuTempC: number | null = null;
  private memUsedMb: number | null = null;
  private memTotalMb: number | null = null;
  private memPercent: number | null = null;
  private load1: number | null = null;
  private uptimeSec: number | null = null;
  private checkedAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private rateTimer: NodeJS.Timeout | null = null;

  constructor(
    private feederHost: string,
    private nodeExporterUrl: string
  ) {}

  start(): void {
    void this.pollNodeExporter();
    this.timer = setInterval(() => {
      void this.pollNodeExporter();
    }, 15_000);

    this.rateTimer = setInterval(() => {
      const rate = this.computeMessagesPerSec();
      this.msgRateHistory.push({ ts: Date.now(), rate });
      if (this.msgRateHistory.length > 60) {
        this.msgRateHistory.shift();
      }
    }, 2_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.rateTimer) clearInterval(this.rateTimer);
  }

  setSbsConnected(connected: boolean): void {
    this.sbsConnected = connected;
  }

  setFr24Reachable(reachable: boolean): void {
    this.fr24Reachable = reachable;
  }

  recordMessage(count = 1): void {
    const now = Date.now();
    this.sbsLastMessageAt = now;
    for (let i = 0; i < count; i++) {
      this.msgTimestamps.push(now);
    }
    if (this.msgTimestamps.length > 10_000) {
      this.pruneOldTimestamps(now);
    }
  }

  private pruneOldTimestamps(now: number): void {
    const cutoff = now - 10_000;
    let idx = 0;
    while (idx < this.msgTimestamps.length && this.msgTimestamps[idx] < cutoff) {
      idx++;
    }
    if (idx > 0) {
      this.msgTimestamps.splice(0, idx);
    }
  }

  private computeMessagesPerSec(): number {
    const now = Date.now();
    this.pruneOldTimestamps(now);
    return Math.round((this.msgTimestamps.length / 10) * 10) / 10;
  }

  private async pollNodeExporter(): Promise<void> {
    if (!this.nodeExporterUrl) return;
    try {
      const res = await fetch(this.nodeExporterUrl, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        this.nodeExporterReachable = false;
        return;
      }
      const text = await res.text();
      this.nodeExporterReachable = true;
      this.checkedAt = Date.now();

      let memTotal: number | null = null;
      let memAvail: number | null = null;
      let bootTime: number | null = null;
      let temp: number | null = null;
      let load1: number | null = null;

      for (const line of text.split('\n')) {
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('node_thermal_zone_temp') || line.startsWith('node_hwmon_temp_celsius')) {
          const val = parsePromValue(line);
          if (Number.isFinite(val) && temp === null) temp = val;
        } else if (line.startsWith('node_memory_MemTotal_bytes ')) {
          memTotal = parsePromValue(line);
        } else if (line.startsWith('node_memory_MemAvailable_bytes ')) {
          memAvail = parsePromValue(line);
        } else if (line.startsWith('node_load1 ')) {
          load1 = parsePromValue(line);
        } else if (line.startsWith('node_boot_time_seconds ')) {
          bootTime = parsePromValue(line);
        }
      }

      this.cpuTempC = temp !== null ? Math.round(temp * 10) / 10 : null;
      this.load1 = load1 !== null && Number.isFinite(load1) ? Math.round(load1 * 100) / 100 : null;
      if (memTotal && memAvail !== null) {
        const used = memTotal - memAvail;
        this.memTotalMb = Math.round(memTotal / (1024 * 1024));
        this.memUsedMb = Math.round(used / (1024 * 1024));
        this.memPercent = Math.round((used / memTotal) * 100);
      }
      if (bootTime && Number.isFinite(bootTime)) {
        this.uptimeSec = Math.max(0, Math.floor(Date.now() / 1000 - bootTime));
      }
    } catch {
      this.nodeExporterReachable = false;
    }
  }

  getSnapshot(activeAircraft: number, aircraftWithPos: number): FeederHealth {
    return {
      feederHost: this.feederHost,
      sbsConnected: this.sbsConnected,
      sbsLastMessageAt: this.sbsLastMessageAt,
      messagesPerSec: this.computeMessagesPerSec(),
      msgRateHistory: this.msgRateHistory,
      activeAircraft,
      aircraftWithPos,
      fr24Reachable: this.fr24Reachable,
      nodeExporterReachable: this.nodeExporterReachable,
      cpuTempC: this.cpuTempC,
      memUsedMb: this.memUsedMb,
      memTotalMb: this.memTotalMb,
      memPercent: this.memPercent,
      load1: this.load1,
      uptimeSec: this.uptimeSec,
      checkedAt: this.checkedAt,
    };
  }
}
