import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  KeyRound,
  Save,
  Send,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { AeroApiUsage, AlertItem, AppSettings } from '../../../shared/types';
import { formatRelativeTime } from '../utils/format';

interface AlertsSettingsViewProps {
  latestAlertId: number | null;
  onSettingsSaved: () => void;
}

type SettingsPayload = { settings: AppSettings; aeroApiUsage: AeroApiUsage };
type FetchResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function fetchSettings(): Promise<FetchResult<SettingsPayload>> {
  try {
    const res = await fetch('/api/settings');
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as SettingsPayload;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function fetchRecentAlerts(): Promise<AlertItem[] | null> {
  try {
    const res = await fetch('/api/alerts?limit=50');
    if (!res.ok) return null;
    const data = (await res.json()) as { alerts?: AlertItem[] };
    return data.alerts ?? [];
  } catch {
    return null;
  }
}

async function saveSettingsRequest(
  body: Record<string, unknown>
): Promise<FetchResult<SettingsPayload>> {
  try {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as SettingsPayload;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function sendTestWebhookRequest(): Promise<string> {
  try {
    const res = await fetch('/api/alerts/test-webhook', {
      method: 'POST',
    });
    const data = (await res.json()) as { ok: boolean; error?: string };
    return res.ok && data.ok
      ? 'テスト通知を送信しました！'
      : data.error || `送信に失敗しました (HTTP ${res.status})`;
  } catch (err) {
    return `送信に失敗しました: ${String(err)}`;
  }
}

export function AlertsSettingsView({
  latestAlertId,
  onSettingsSaved,
}: AlertsSettingsViewProps) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [usage, setUsage] = useState<AeroApiUsage | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [rareTypesText, setRareTypesText] = useState('');
  const [rarePrefixesText, setRarePrefixesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchSettings().then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setSettings(res.data.settings);
        setUsage(res.data.aeroApiUsage);
        setRareTypesText(res.data.settings.rareTypeCodes.join(', '));
        setRarePrefixesText(res.data.settings.rareCallsignPrefixes.join(', '));
        setLoadError(null);
      } else {
        setLoadError(`設定の読み込みに失敗しました: ${res.error}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void latestAlertId;
    let cancelled = false;
    void fetchRecentAlerts().then((list) => {
      if (!cancelled && list) setAlerts(list);
    });
    return () => {
      cancelled = true;
    };
  }, [latestAlertId]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setSaveMsg(null);
    const body: Record<string, unknown> = {
      proximityAlertKm: Number(settings.proximityAlertKm),
      proximityAlertMaxAltFt: Number(settings.proximityAlertMaxAltFt),
      rareTypeCodes: rareTypesText.split(/[,\s]+/).filter(Boolean),
      rareCallsignPrefixes: rarePrefixesText.split(/[,\s]+/).filter(Boolean),
      webhookEnabled: settings.webhookEnabled,
      aeroApiMonthlyBudgetUsd: Number(settings.aeroApiMonthlyBudgetUsd),
    };
    const res = await saveSettingsRequest(body);
    setSaving(false);
    if (res.ok) {
      setSettings(res.data.settings);
      setUsage(res.data.aeroApiUsage);
      setRareTypesText(res.data.settings.rareTypeCodes.join(', '));
      setRarePrefixesText(res.data.settings.rareCallsignPrefixes.join(', '));
      setSaveMsg({ type: 'ok', text: '設定を保存しました' });
      onSettingsSaved();
    } else {
      setSaveMsg({ type: 'err', text: `保存に失敗しました: ${res.error}` });
    }
  };

  const handleTestWebhook = async () => {
    if (!settings) return;
    setWebhookStatus('送信中...');
    const status = await sendTestWebhookRequest();
    setWebhookStatus(status);
  };

  const alertIcon = (kind: AlertItem['kind']) => {
    switch (kind) {
      case 'emergency':
        return <AlertTriangle className="h-4 w-4 text-red-400" />;
      case 'rare':
        return <Sparkles className="h-4 w-4 text-amber-400" />;
      case 'record':
        return <Trophy className="h-4 w-4 text-cyan-400" />;
      default:
        return <Bell className="h-4 w-4 text-emerald-400" />;
    }
  };

  return (
    <div
      className="h-full overflow-y-auto overscroll-contain p-4 sm:p-6"
      style={{ willChange: 'scroll-position' }}
    >
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-12">
        {/* Left: Settings Form */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-bold text-white">設定 & API 連携</h1>
              <p className="text-xs text-slate-400">
                FlightAware AeroAPI 上限・アラート条件・Webhook 通知を管理します
              </p>
            </div>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !settings}
              className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中...' : '設定を保存'}
            </button>
          </div>

          {loadError && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {saveMsg && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                saveMsg.type === 'err'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              {saveMsg.type === 'err' ? (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              )}
              <span>{saveMsg.text}</span>
            </div>
          )}

          {settings && (
            <>
              {/* FlightAware AeroAPI */}
              <section className="rounded-2xl border border-sky-500/30 bg-sky-950/10 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-sky-400" />
                    FlightAware AeroAPI 連携（月 $10 Feeder 無料枠対応）
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      settings.aeroApiKeyConfigured
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {settings.aeroApiKeyConfigured ? '設定済み' : '未設定'}
                  </span>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                  {usage && (
                    <div className="flex flex-1 flex-col justify-center rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400">今月 ({usage.month}) の利用状況</span>
                        <span className="font-mono-num text-sky-300">
                          {usage.calls} calls · 約 ${usage.estimatedCostUsd.toFixed(3)} / 上限 ${usage.budgetUsd.toFixed(2)}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-sky-400"
                          style={{
                            width: `${Math.min(100, (usage.estimatedCostUsd / Math.max(0.1, usage.budgetUsd)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <label className="flex shrink-0 flex-col justify-center rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs sm:w-40">
                    <span className="text-slate-400">月額安全上限 (USD)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="50"
                      value={settings.aeroApiMonthlyBudgetUsd}
                      onChange={(e) =>
                        setSettings({ ...settings, aeroApiMonthlyBudgetUsd: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono-num text-sm text-white outline-none focus:border-sky-500"
                    />
                  </label>
                </div>
              </section>

              {/* Alert Rules & Webhook */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Bell className="h-4 w-4 text-amber-400" />
                  アラート条件 & Discord / Slack Webhook 通知
                </h2>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs">
                    <span className="text-slate-400">超接近アラート半径 (km)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={settings.proximityAlertKm}
                      onChange={(e) => setSettings({ ...settings, proximityAlertKm: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-num text-sm text-white outline-none focus:border-sky-500"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="text-slate-400">超接近 最大高度 (ft)</span>
                    <input
                      type="number"
                      step="500"
                      value={settings.proximityAlertMaxAltFt}
                      onChange={(e) =>
                        setSettings({ ...settings, proximityAlertMaxAltFt: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-num text-sm text-white outline-none focus:border-sky-500"
                    />
                  </label>
                </div>

                <label className="block text-xs">
                  <span className="text-slate-400">レア機種コード (カンマ区切り・ICAO機種)</span>
                  <input
                    type="text"
                    value={rareTypesText}
                    onChange={(e) => setRareTypesText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-num text-xs text-white outline-none focus:border-sky-500"
                  />
                </label>

                <label className="block text-xs">
                  <span className="text-slate-400">特別コールサイン接頭辞 (カンマ区切り)</span>
                  <input
                    type="text"
                    value={rarePrefixesText}
                    onChange={(e) => setRarePrefixesText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-num text-xs text-white outline-none focus:border-sky-500"
                  />
                </label>

                <div className="border-t border-slate-800 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={settings.webhookEnabled}
                          onChange={(e) => setSettings({ ...settings, webhookEnabled: e.target.checked })}
                          className="rounded border-slate-600 bg-slate-900"
                        />
                        Discord / Slack Webhook 通知を有効化
                      </label>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          settings.webhookConfigured
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {settings.webhookConfigured ? '設定済み' : '未設定'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleTestWebhook}
                      disabled={!settings.webhookConfigured}
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      テスト送信
                    </button>
                  </div>
                  {!settings.webhookConfigured && (
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Webhook URL は環境変数 <code className="font-mono-num text-slate-400">ALERT_WEBHOOK_URL</code>{' '}
                      で設定します。
                    </p>
                  )}
                  {webhookStatus && <p className="mt-1.5 text-[11px] text-sky-300">{webhookStatus}</p>}
                </div>
              </section>
            </>
          )}
        </div>

        {/* Right: Alert History */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">アラート履歴</h2>
              <span className="font-mono-num text-xs text-slate-400">{alerts.length} 件</span>
            </div>

            {alerts.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                まだアラートはありません。レア機・緊急スクウォーク (7700/7600/7500)・超接近・距離記録更新時にここへ記録されます。
              </div>
            ) : (
              <div
                className="space-y-2 max-h-[640px] overflow-y-auto overscroll-contain pr-1"
                style={{ contain: 'content', willChange: 'scroll-position' }}
              >
                {alerts.map((a) => (
                  <div
                    key={a.id}
                    className={`rounded-xl border p-3 text-xs ${
                      a.severity === 'critical'
                        ? 'border-red-500/40 bg-red-950/20'
                        : a.severity === 'warning'
                          ? 'border-amber-500/35 bg-amber-950/15'
                          : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5 shrink-0">{alertIcon(a.kind)}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{a.title}</span>
                          <span className="shrink-0 font-mono-num text-[10px] text-slate-500">
                            {formatRelativeTime(a.ts)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-400">{a.message}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
