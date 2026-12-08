import type { SkyWatchDB } from './db.js';
import type { Aircraft, AlertItem, AppSettings } from '../../shared/types.js';

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^0\./.test(host) ||
      /^\[?(fe80|fc00|fd)/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const EMERGENCY_SQUAWKS: Record<string, string> = {
  '7700': '緊急事態 (General Emergency)',
  '7600': '無線通信途絶 (Radio Failure)',
  '7500': 'ハイジャック (Hijack)',
};

export class AlertEngine {
  private cooldowns = new Map<string, number>();

  constructor(private db: SkyWatchDB) {}

  evaluateRareStatus(
    callsign: string | null,
    typeCode: string | null,
    settings: AppSettings
  ): { isRare: boolean; reason: string | null } {
    const tc = typeCode?.trim().toUpperCase();
    if (tc && settings.rareTypeCodes.includes(tc)) {
      return { isRare: true, reason: `レア機種 (${tc})` };
    }
    const cs = callsign?.trim().toUpperCase();
    if (cs) {
      for (const prefix of settings.rareCallsignPrefixes) {
        if (prefix && cs.startsWith(prefix)) {
          return { isRare: true, reason: `特別コールサイン (${prefix}*)` };
        }
      }
    }
    return { isRare: false, reason: null };
  }

  checkAircraft(
    ac: Aircraft,
    settings: AppSettings,
    recordInfo?: { isNewMaxRangeRecord: boolean; previousMaxRangeKm: number }
  ): AlertItem[] {
    const triggered: AlertItem[] = [];
    const now = Date.now();
    const label = ac.callsign || ac.meta?.registration || ac.hex.toUpperCase();

    // 1. Emergency squawk
    if (ac.squawk && EMERGENCY_SQUAWKS[ac.squawk]) {
      const key = `emergency:${ac.hex}:${ac.squawk}`;
      if (this.canTrigger(key, 30 * 60 * 1000, now)) {
        const desc = EMERGENCY_SQUAWKS[ac.squawk];
        const alert = this.emitAlert(
          {
            ts: now,
            kind: 'emergency',
            severity: 'critical',
            hex: ac.hex,
            callsign: ac.callsign,
            title: `🚨 緊急スクウォーク ${ac.squawk} — ${label}`,
            message: `${desc} を発信中${ac.distanceKm !== null ? `（自宅から ${ac.distanceKm.toFixed(1)}km / ${ac.altFt ?? '?'}ft）` : ''}`,
            distanceKm: ac.distanceKm,
            altFt: ac.altFt,
            webhookSent: false,
          },
          settings
        );
        triggered.push(alert);
      }
    }

    // 2. Rare aircraft
    if (ac.isRare) {
      const key = `rare:${ac.hex}`;
      if (this.canTrigger(key, 60 * 60 * 1000, now)) {
        const typeStr = ac.meta?.typeName || ac.meta?.typeCode || '';
        const routeStr =
          ac.route?.originIata && ac.route?.destIata
            ? ` [${ac.route.originIata}→${ac.route.destIata}]`
            : '';
        const alert = this.emitAlert(
          {
            ts: now,
            kind: 'rare',
            severity: 'warning',
            hex: ac.hex,
            callsign: ac.callsign,
            title: `✨ レア機検知 — ${label}${typeStr ? ` (${typeStr})` : ''}`,
            message: `${ac.rareReason ?? 'レア機'}${routeStr}${ac.distanceKm !== null ? `・${ac.bearingLabelJa ?? ''} ${ac.distanceKm.toFixed(1)}km` : ''}`,
            distanceKm: ac.distanceKm,
            altFt: ac.altFt,
            webhookSent: false,
          },
          settings
        );
        triggered.push(alert);
      }
    }

    // 3. Close proximity overhead
    if (
      ac.distanceKm !== null &&
      ac.distanceKm <= settings.proximityAlertKm &&
      (ac.altFt === null || ac.altFt <= settings.proximityAlertMaxAltFt) &&
      !ac.onGround
    ) {
      const key = `proximity:${ac.hex}`;
      if (this.canTrigger(key, 20 * 60 * 1000, now)) {
        const elev = ac.elevationDeg !== null ? ` 仰角${ac.elevationDeg.toFixed(0)}°` : '';
        const alert = this.emitAlert(
          {
            ts: now,
            kind: 'proximity',
            severity: 'info',
            hex: ac.hex,
            callsign: ac.callsign,
            title: `👀 自宅上空接近 — ${label}`,
            message: `${ac.bearingLabelJa ?? ''} ${ac.distanceKm.toFixed(1)}km / 高度 ${ac.altFt?.toLocaleString() ?? '?'}ft${elev}（今見上げれば見えるかも！）`,
            distanceKm: ac.distanceKm,
            altFt: ac.altFt,
            webhookSent: false,
          },
          settings
        );
        triggered.push(alert);
      }
    }

    // 4. Max range record
    if (recordInfo?.isNewMaxRangeRecord && ac.distanceKm !== null) {
      const key = `record:${ac.hex}`;
      if (this.canTrigger(key, 60 * 60 * 1000, now)) {
        const alert = this.emitAlert(
          {
            ts: now,
            kind: 'record',
            severity: 'info',
            hex: ac.hex,
            callsign: ac.callsign,
            title: `🏆 最長受信距離レコード更新！ ${ac.distanceKm.toFixed(1)} km`,
            message: `${label} を ${ac.bearingLabelJa ?? ''} ${ac.distanceKm.toFixed(1)}km で受信（前回記録 ${recordInfo.previousMaxRangeKm.toFixed(1)}km）`,
            distanceKm: ac.distanceKm,
            altFt: ac.altFt,
            webhookSent: false,
          },
          settings
        );
        triggered.push(alert);
      }
    }

    return triggered;
  }

  pruneCooldowns(now = Date.now(), maxAgeMs = 2 * 60 * 60 * 1000): void {
    for (const [key, ts] of this.cooldowns.entries()) {
      if (now - ts > maxAgeMs) {
        this.cooldowns.delete(key);
      }
    }
  }

  private canTrigger(key: string, cooldownMs: number, now: number): boolean {
    const last = this.cooldowns.get(key) ?? 0;
    if (now - last < cooldownMs) return false;
    this.cooldowns.set(key, now);
    return true;
  }

  private emitAlert(
    alert: Omit<AlertItem, 'id'>,
    settings: AppSettings
  ): AlertItem {
    const webhookUrl = this.db.getRawWebhookUrl();
    const shouldSendWebhook = settings.webhookEnabled && Boolean(webhookUrl);
    const saved = this.db.insertAlert({ ...alert, webhookSent: false });

    if (shouldSendWebhook) {
      void this.sendWebhook(webhookUrl, saved).then((ok) => {
        if (ok) {
          this.db.updateAlertWebhookSent(saved.id, true);
        }
      });
    }
    return saved;
  }

  async sendWebhook(webhookUrl: string, alert: Pick<AlertItem, 'title' | 'message' | 'severity'>): Promise<boolean> {
    if (!isSafeWebhookUrl(webhookUrl)) return false;
    try {
      const isDiscord = webhookUrl.includes('discord.com/api/webhooks') || webhookUrl.includes('discordapp.com');
      const color =
        alert.severity === 'critical' ? 0xef4444 : alert.severity === 'warning' ? 0xf59e0b : 0x38bdf8;

      const payload = isDiscord
        ? {
            username: 'SkyWatch Home',
            embeds: [
              {
                title: alert.title,
                description: alert.message,
                color,
                timestamp: new Date().toISOString(),
              },
            ],
          }
        : {
            text: `*${alert.title}*\n${alert.message}`,
          };

      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
